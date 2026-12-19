import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { ApiError } from '../../../common/http/api-error';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { isUuid } from '../../../common/ids';
import { AppConfig } from '../../../config/app-config';
import { Executor } from '../../../db/db';
import type { EntitlementUpdate } from '../domain/appstore';
import { ourLineItem, playEntitlementFrom, playLifetimeFrom, VOIDED_ONE_TIME_PRODUCT } from '../domain/playstore';
import { developerNotificationSchema, pubSubPushSchema } from '../dto/entitlement.schemas';
import { GooglePlayClient } from '../providers/google-play.client';
import { PubSubPushVerifier } from '../providers/pubsub-push.verifier';
import { EntitlementRepository } from '../repositories/entitlement.repository';
import { EntitlementService } from './entitlement.service';
import { ANALYTICS_EVENT, ANALYTICS_STORE, SUBSCRIPTION_END_CAUSE } from '../../../common/constants/analytics';
import { playStoreEvent, purchaseEvent, type StoreEvent } from '../domain/store-events';
import { AnalyticsService } from '../../analytics/services/analytics.service';

const pushPipe = new ZodPipe(pubSubPushSchema, 'VALIDATION_FAILED');

@Injectable()
export class PlayStoreService {
  private readonly logger = new Logger(PlayStoreService.name);

  constructor(
    private readonly repository: EntitlementRepository,
    private readonly entitlements: EntitlementService,
    private readonly play: GooglePlayClient,
    private readonly push: PubSubPushVerifier,
    private readonly config: AppConfig,
    private readonly clock: Clock,
    private readonly analytics: AnalyticsService,
  ) {}

  /**
   * The app sends every purchase Play Billing reports (new, restored, renewed) and acknowledges it only after
   * this answers, so the server never acknowledges. Ownership follows the App Store rules: the first account
   * keeps the subscription, another live account gets 409, a deleted account frees it.
   */
  async syncPurchase(userId: string, purchaseToken: string, productId: string) {
    const now = this.clock.now();
    const found = await this.read(purchaseToken, productId, now);
    if (!found) throw new ApiError('PLAYSTORE_PURCHASE_INVALID', 'Unknown product or purchase token');
    // A pending purchase grants nothing yet; its notification or the next sync stores it.
    if (!found.update) return this.entitlements.plan(userId, now);

    const owner = await this.repository.transactionOwner(purchaseToken);
    if (owner && owner !== userId) throw new ApiError('PLAYSTORE_PURCHASE_OWNED');
    const { accountId } = found;
    if (accountId && accountId !== userId && (await this.repository.userExists(accountId))) throw new ApiError('PLAYSTORE_PURCHASE_OWNED');
    const inserted = await this.repository.upsertPlayStore(userId, found.update, found.replacedToken, now);
    this.send(userId, purchaseEvent(ANALYTICS_STORE.GOOGLE_PLAY, found.update, inserted, { lifetime: this.isLifetime(productId) }));
    return this.entitlements.plan(userId, now);
  }

  /**
   * Real-time Developer Notifications through a Pub/Sub push. Answers 200 once handled, seen or ignored;
   * a Google API failure answers 503 so Pub/Sub delivers it again.
   */
  async handleNotification(authorization: string | undefined, body: unknown) {
    await this.push.verify(authorization);
    const { message } = pushPipe.transform(body);
    const notification = decodeData(message.data);
    if (!notification) {
      this.logger.warn(`Unreadable Play notification ${message.messageId}`);
      return { applied: false };
    }
    if (notification.packageName !== this.config.playStorePackageName) {
      this.logger.warn(`Play notification ${message.messageId} for another package`);
      return { applied: false };
    }
    const subscription = notification.subscriptionNotification;
    const oneTime = notification.oneTimeProductNotification;
    // A refunded or charged-back one-time purchase; a voided subscription also gets its own SUBSCRIPTION_REVOKED.
    const voided = notification.voidedPurchaseNotification?.productType === VOIDED_ONE_TIME_PRODUCT ? notification.voidedPurchaseNotification : undefined;
    const token = subscription?.purchaseToken ?? oneTime?.purchaseToken ?? voided?.purchaseToken ?? null;
    const now = this.clock.now();
    // Read before recording the message, so a failure here is retried.
    const found = subscription ? await this.readSubscription(subscription.purchaseToken, now, subscription.notificationType)
      : oneTime ? await this.read(oneTime.purchaseToken, oneTime.sku, now) : null;
    const eventMs = notification.eventTimeMillis ?? (message.publishTime ? Date.parse(message.publishTime) : now.getTime());

    let sent = null as { userId: string; event: StoreEvent | null } | null;
    const applied = await this.repository.onceForPlayNotification({
      messageId: message.messageId,
      notificationType: subscription?.notificationType ?? null,
      purchaseToken: token,
      eventAt: new Date(eventMs),
    }, async (db) => {
      if (voided) {
        const revoked = await this.repository.revokePlayStore(voided.purchaseToken, now, db);
        if (revoked?.productId) {
          const properties = { store: ANALYTICS_STORE.GOOGLE_PLAY, product_id: revoked.productId, cause: SUBSCRIPTION_END_CAUSE.REFUNDED };
          sent = { userId: revoked.userId, event: { event: ANALYTICS_EVENT.SUBSCRIPTION_ENDED, properties } };
        }
        return;
      }
      if (!token || !found?.update) return;
      const userId = await this.ownerFor(token, found.accountId, db);
      if (!userId) {
        // Bought on an account that never synced it: the app's next sync links it.
        this.logger.warn(`No account for Play purchase token ${token.slice(0, 12)}…`);
        return;
      }
      const inserted = await this.repository.upsertPlayStore(userId, found.update, found.replacedToken, now, db);
      sent = { userId, event: playStoreEvent(subscription?.notificationType ?? null, found.update, inserted, this.isLifetime(found.update.productId)) };
    });
    // Once per Pub/Sub message, after its transaction committed.
    if (applied && sent) this.send(sent.userId, sent.event);
    return { applied };
  }

  private isLifetime(productId: string) {
    return this.config.playStoreLifetimeProductIds.includes(productId);
  }

  private send(userId: string, event: StoreEvent | null) {
    if (event) void this.analytics.captureForUser(userId, event.event, event.properties);
  }

  /** What Google says about a purchase of one of our products; null when it isn't ours or Google doesn't know it. */
  private async read(purchaseToken: string, productId: string, now: Date): Promise<PlayPurchase | null> {
    if (this.config.playStoreLifetimeProductIds.includes(productId)) {
      const purchase = await this.play.product(this.config.playStorePackageName, productId, purchaseToken);
      if (!purchase) return null;
      return {
        update: playLifetimeFrom(purchase, productId, purchaseToken, now),
        accountId: accountIdOf(purchase.obfuscatedExternalAccountId),
        replacedToken: null,
      };
    }
    if (!this.config.playStoreProductIds.includes(productId)) return null;
    return this.readSubscription(purchaseToken, now);
  }

  private async readSubscription(purchaseToken: string, now: Date, notificationType: number | null = null): Promise<PlayPurchase | null> {
    const sub = await this.play.subscription(this.config.playStorePackageName, purchaseToken);
    if (!sub) return null;
    const item = ourLineItem(sub, this.config.playStoreProductIds);
    if (!item) return null;
    return {
      update: playEntitlementFrom(sub, item, purchaseToken, now, notificationType),
      accountId: accountIdOf(sub.externalAccountIdentifiers?.obfuscatedExternalAccountId),
      replacedToken: sub.linkedPurchaseToken ?? null,
    };
  }

  private async ownerFor(token: string, accountId: string | null, db: Executor) {
    const owner = await this.repository.transactionOwner(token, db);
    if (owner) return owner;
    return accountId && (await this.repository.userExists(accountId, db)) ? accountId : null;
  }
}

interface PlayPurchase {
  /** Null while the purchase grants nothing yet (pending). */
  update: EntitlementUpdate | null;
  /** The user id the app set as `obfuscatedAccountId`, when it is one. */
  accountId: string | null;
  /** The subscription an upgrade, downgrade or resubscription replaced. */
  replacedToken: string | null;
}

/** The app launches billing with `obfuscatedAccountId` = the user id. */
function accountIdOf(id: string | undefined) {
  return id && isUuid(id) ? id : null;
}

function decodeData(data: string) {
  try {
    const parsed = developerNotificationSchema.safeParse(JSON.parse(Buffer.from(data, 'base64').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

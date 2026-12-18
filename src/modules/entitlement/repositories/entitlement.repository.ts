import { Inject, Injectable } from '@nestjs/common';
import { and, countDistinct, desc, eq, gt, inArray, isNull, lte, max, or, sql } from 'drizzle-orm';
import { ENTITLEMENT_SOURCE, ENTITLEMENT_STATUS } from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { DB, Db, Executor } from '../../../db/db';
import { appStoreNotifications, appUsers, limitOffers, meanings, playStoreNotifications, redeemCodeUses, redeemCodes, userEntitlements, userLearningScope, userMeaningProgress, wordTypes } from '../../../db/schema';
import { NOTIFICATION, REVOCATION_NOTIFICATIONS, type EntitlementUpdate } from '../domain/appstore';
import type { EntitlementRow } from '../domain/entitlement';
import { redeemExpiry } from '../domain/entitlement';

export interface NotificationRecord {
  notificationUuid: string;
  notificationType: string;
  subtype: string | null;
  environment: string | null;
  originalTransactionId: string | null;
  transactionId: string | null;
  signedAt: Date;
}

export interface PlayNotificationRecord {
  messageId: string;
  notificationType: number | null;
  purchaseToken: string | null;
  eventAt: Date;
}

/** The store subscriptions `upsertSubscription` writes. */
export type StoreSource = typeof ENTITLEMENT_SOURCE.APPSTORE | typeof ENTITLEMENT_SOURCE.PLAYSTORE;

export interface NewRedeemCode {
  code: string;
  durationDays: number;
  maxUses: number;
  expiresAt: Date | null;
  note: string | null;
}

@Injectable()
export class EntitlementRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  entitlements(userId: string): Promise<EntitlementRow[]> {
    return this.db
      .select({
        source: userEntitlements.source, status: userEntitlements.status, expiresAt: userEntitlements.expiresAt,
        productId: userEntitlements.productId, autoRenew: userEntitlements.autoRenew,
      })
      .from(userEntitlements)
      .where(eq(userEntitlements.userId, userId));
  }

  async scopeCollectionId(userId: string): Promise<string | null> {
    const [row] = await this.db.select({ collectionId: userLearningScope.collectionId }).from(userLearningScope).where(eq(userLearningScope.userId, userId));
    return row?.collectionId ?? null;
  }

  /** Words with at least one started Meaning, custom words and "I know this" included; further Meanings are free. */
  async learnedCount(userId: string) {
    const [{ n }] = await this.db.select({ n: countDistinct(wordTypes.wordId) }).from(userMeaningProgress)
      .innerJoin(meanings, eq(meanings.id, userMeaningProgress.meaningId))
      .innerJoin(wordTypes, eq(wordTypes.id, meanings.typeId))
      .where(eq(userMeaningProgress.userId, userId));
    return n;
  }

  /** Starts the learner's limit offer, or keeps the one already started; returns its expiry. */
  async startLimitOffer(userId: string, now: Date, expiresAt: Date): Promise<Date> {
    const [row] = await this.db.insert(limitOffers).values({ userId, startedAt: now, expiresAt })
      .onConflictDoUpdate({ target: limitOffers.userId, set: { userId: sql`excluded.user_id` } })
      .returning({ expiresAt: limitOffers.expiresAt });
    return row.expiresAt;
  }

  async transactionOwner(originalTransactionId: string, db: Executor = this.db) {
    const [row] = await db.select({ userId: userEntitlements.userId }).from(userEntitlements)
      .where(eq(userEntitlements.originalTransactionId, originalTransactionId));
    return row?.userId ?? null;
  }

  async userExists(userId: string, db: Executor = this.db) {
    const [row] = await db.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.id, userId));
    return !!row;
  }

  /** Whether Apple took this transaction back after `signedAt`: an older payload of it still looks paid. */
  async revokedSince(transactionId: string, signedAt: Date) {
    const [row] = await this.db.select({ type: appStoreNotifications.notificationType }).from(appStoreNotifications)
      .where(and(
        eq(appStoreNotifications.transactionId, transactionId),
        inArray(appStoreNotifications.notificationType, REVOCATION_NOTIFICATIONS),
        gt(appStoreNotifications.signedAt, signedAt),
      ))
      .orderBy(desc(appStoreNotifications.signedAt)).limit(1);
    return !!row && row.type !== NOTIFICATION.REFUND_REVERSED;
  }

  /**
   * Inserts or moves the subscription to `userId`. The newest paid period wins; within one period (and for Play,
   * which has none) the newest payload does. See docs/DECISIONS.md (App Store ordering).
   * Returns true only when the row is new: a resent or synced-again transaction updates it.
   */
  async upsertSubscription(userId: string, source: StoreSource, update: EntitlementUpdate, now: Date, db: Executor = this.db): Promise<boolean> {
    const values = { ...update, userId, source, updatedAt: now };
    const stored = userEntitlements;
    // A device's transaction carries no renewal info, so it must not end the grace period of its own period.
    const inGrace = sql`(${stored.purchasedAt} = excluded.purchased_at AND ${stored.status} = ${ENTITLEMENT_STATUS.GRACE}
      AND excluded.status = ${ENTITLEMENT_STATUS.ACTIVE} AND excluded.expires_at < ${stored.expiresAt})`;
    const samePeriod = or(isNull(stored.purchasedAt), sql`excluded.purchased_at IS NULL`, sql`${stored.purchasedAt} = excluded.purchased_at`);
    const rows = await db.insert(userEntitlements).values(values).onConflictDoUpdate({
      target: userEntitlements.originalTransactionId,
      set: {
        userId, productId: update.productId, environment: update.environment,
        status: sql`CASE WHEN ${inGrace} THEN ${stored.status} ELSE excluded.status END`,
        expiresAt: sql`CASE WHEN ${inGrace} THEN ${stored.expiresAt} ELSE excluded.expires_at END`,
        purchasedAt: sql`COALESCE(excluded.purchased_at, ${stored.purchasedAt})`,
        autoRenew: sql`COALESCE(excluded.auto_renew, ${userEntitlements.autoRenew})`, signedAt: update.signedAt, updatedAt: now,
      },
      setWhere: or(
        sql`${stored.purchasedAt} < excluded.purchased_at`,
        and(samePeriod, or(isNull(stored.signedAt), lte(stored.signedAt, update.signedAt))),
      ),
    }).returning({ inserted: sql<boolean>`(xmax = 0)` });
    return rows[0]?.inserted === true;
  }

  /** Writes a Play subscription and ends the one it replaced (upgrade, downgrade, resubscribe) in one transaction. */
  async upsertPlayStore(userId: string, update: EntitlementUpdate, replacedToken: string | null, now: Date, db?: Executor): Promise<boolean> {
    if (!db) return this.db.transaction((tx) => this.upsertPlayStore(userId, update, replacedToken, now, tx));
    const inserted = await this.upsertSubscription(userId, ENTITLEMENT_SOURCE.PLAYSTORE, update, now, db);
    if (!replacedToken || replacedToken === update.originalTransactionId) return inserted;
    await db.update(userEntitlements).set({ status: ENTITLEMENT_STATUS.EXPIRED, autoRenew: false, signedAt: update.signedAt, updatedAt: now })
      .where(and(eq(userEntitlements.originalTransactionId, replacedToken), eq(userEntitlements.source, ENTITLEMENT_SOURCE.PLAYSTORE)));
    return inserted;
  }

  /** A refunded or voided one-time Play purchase: its Premium ends now. */
  async revokePlayStore(purchaseToken: string, now: Date, db: Executor = this.db) {
    const [row] = await db.update(userEntitlements).set({ status: ENTITLEMENT_STATUS.REVOKED, signedAt: now, updatedAt: now })
      .where(and(eq(userEntitlements.originalTransactionId, purchaseToken), eq(userEntitlements.source, ENTITLEMENT_SOURCE.PLAYSTORE)))
      .returning({ userId: userEntitlements.userId, productId: userEntitlements.productId });
    return row;
  }

  /** Runs `apply` once per notification UUID: a redelivery finds the row and skips it. */
  async onceForNotification(record: NotificationRecord, apply: (tx: Executor) => Promise<void>) {
    return this.db.transaction(async (tx) => {
      const inserted = await tx.insert(appStoreNotifications).values(record).onConflictDoNothing().returning({ id: appStoreNotifications.notificationUuid });
      if (inserted.length === 0) return false;
      await apply(tx);
      return true;
    });
  }

  /** `onceForNotification` for Play, keyed by the Pub/Sub message id. */
  async onceForPlayNotification(record: PlayNotificationRecord, apply: (tx: Executor) => Promise<void>) {
    return this.db.transaction(async (tx) => {
      const inserted = await tx.insert(playStoreNotifications).values(record).onConflictDoNothing().returning({ id: playStoreNotifications.messageId });
      if (inserted.length === 0) return false;
      await apply(tx);
      return true;
    });
  }

  async redeem(userId: string, code: string, now: Date) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(redeemCodes).where(eq(redeemCodes.code, code)).for('update');
      if (!row || row.disabledAt) throw new ApiError('REDEEM_INVALID');
      if (row.expiresAt && row.expiresAt <= now) throw new ApiError('REDEEM_EXPIRED');
      const [used] = await tx.select({ code: redeemCodeUses.code }).from(redeemCodeUses)
        .where(and(eq(redeemCodeUses.code, code), eq(redeemCodeUses.userId, userId)));
      if (used) throw new ApiError('REDEEM_ALREADY_USED');
      if (row.usedCount >= row.maxUses) throw new ApiError('REDEEM_EXHAUSTED');

      const [{ until }] = await tx.select({ until: max(userEntitlements.expiresAt) }).from(userEntitlements)
        .where(and(eq(userEntitlements.userId, userId), eq(userEntitlements.source, ENTITLEMENT_SOURCE.REDEEM), eq(userEntitlements.status, ENTITLEMENT_STATUS.ACTIVE)));
      const expiresAt = redeemExpiry(until ?? null, row.durationDays, now);
      await tx.insert(redeemCodeUses).values({ code, userId, redeemedAt: now });
      await tx.update(redeemCodes).set({ usedCount: sql`${redeemCodes.usedCount} + 1` }).where(eq(redeemCodes.code, code));
      await tx.insert(userEntitlements).values({
        userId, source: ENTITLEMENT_SOURCE.REDEEM, status: ENTITLEMENT_STATUS.ACTIVE, expiresAt, redeemCode: code, updatedAt: now,
      });
      return expiresAt;
    });
  }

  async createCode(code: NewRedeemCode) {
    const rows = await this.db.insert(redeemCodes).values(code).onConflictDoNothing().returning();
    if (rows.length === 0) throw new ApiError('REDEEM_CODE_EXISTS');
    return rows[0];
  }

  listCodes(limit: number, offset: number) {
    return this.db.select().from(redeemCodes).orderBy(desc(redeemCodes.createdAt)).limit(limit).offset(offset);
  }

  async disableCode(code: string, now: Date) {
    const [row] = await this.db.update(redeemCodes).set({ disabledAt: now }).where(eq(redeemCodes.code, code)).returning();
    if (!row) throw new ApiError('NOT_FOUND', 'Redeem code not found');
    return row;
  }
}

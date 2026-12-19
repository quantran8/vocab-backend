import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { ApiError } from '../../../common/http/api-error';
import { AppConfig } from '../../../config/app-config';
import { currentEntitlement, freeRemaining, limitOfferEligible, normalizeCode, planView, type EntitlementRow, type LimitOffer, type PlanView } from '../domain/entitlement';
import { EntitlementRepository, type NewRedeemCode } from '../repositories/entitlement.repository';
import { ANALYTICS_EVENT } from '../../../common/constants/analytics';
import { AnalyticsService } from '../../analytics/services/analytics.service';

/** The server decides who is Premium; every limit below reads this, never the client. */
@Injectable()
export class EntitlementService {
  constructor(
    private readonly repository: EntitlementRepository,
    private readonly config: AppConfig,
    private readonly clock: Clock,
    private readonly analytics: AnalyticsService,
  ) {}

  async plan(userId: string, now = this.clock.now()): Promise<PlanView> {
    return this.planFrom(userId, await this.repository.entitlements(userId), now);
  }

  /** `plan` plus the limit offer still open to the learner, which the first read out of free words starts. */
  async planAndOffer(userId: string, now = this.clock.now()): Promise<{ plan: PlanView; limitOffer: LimitOffer | null }> {
    const rows = await this.repository.entitlements(userId);
    const plan = await this.planFrom(userId, rows, now);
    const productId = this.config.appStoreLimitOfferProductId;
    if (!productId || this.config.limitOfferHours === 0 || !limitOfferEligible(rows, plan)) return { plan, limitOffer: null };
    const expiresAt = await this.repository.startLimitOffer(userId, now, new Date(now.getTime() + this.config.limitOfferHours * 3_600_000));
    return { plan, limitOffer: expiresAt > now ? { productId, expiresAt } : null };
  }

  private async planFrom(userId: string, rows: EntitlementRow[], now: Date) {
    // The count is only read when the free tier applies.
    const newWordsUsed = !currentEntitlement(rows, now) ? await this.repository.learnedCount(userId) : 0;
    return planView(rows, now, { maxTopics: this.config.freeMaxTopics, maxNewWords: this.config.freeMaxNewWords, newWordsUsed });
  }

  /** New words the free tier still allows this learner, or null when nothing limits them. */
  async freeRemaining(userId: string, now?: Date) {
    return freeRemaining(await this.plan(userId, now));
  }

  /** Server switches the app follows. Ads only ever apply to a learner the free plan limits (`plan.limits`). */
  features() {
    return {
      // Always on; the apps offer Premium only when they see it.
      freemiumEnabled: true,
      redeemEnabled: this.config.redeemEnabled,
      adEverySessions: this.config.adEverySessions,
      appStorePaywall: this.config.appStorePaywallProductIds,
      playStorePaywall: this.config.playStorePaywallProductIds,
    };
  }

  /** The free plan keeps the first Collection chosen and caps its topics. */
  async assertScope(userId: string, collectionId: string, topicCount: number) {
    const [{ limits }, current] = await Promise.all([this.plan(userId), this.repository.scopeCollectionId(userId)]);
    if (!limits) return;
    if (current && current !== collectionId) throw new ApiError('FREE_COLLECTION_LOCKED', 'The free plan keeps the first Collection chosen', { collectionId: current });
    if (topicCount > limits.maxTopics) {
      throw new ApiError('FREE_TOPIC_LIMIT', `The free plan allows ${limits.maxTopics} topics`, { maxTopics: limits.maxTopics });
    }
  }

  async redeem(userId: string, code: string) {
    if (!this.config.redeemEnabled) throw new ApiError('NOT_FOUND');
    const now = this.clock.now();
    await this.repository.redeem(userId, normalizeCode(code), now);
    void this.analytics.captureForUser(userId, ANALYTICS_EVENT.CODE_REDEEMED);
    return this.plan(userId, now);
  }

  createCode(code: NewRedeemCode) {
    return this.repository.createCode({ ...code, code: normalizeCode(code.code) });
  }

  listCodes(page: number, perPage: number) {
    return this.repository.listCodes(perPage, (page - 1) * perPage);
  }

  disableCode(code: string) {
    return this.repository.disableCode(normalizeCode(code), this.clock.now());
  }
}

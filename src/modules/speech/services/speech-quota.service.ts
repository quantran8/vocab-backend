import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { ApiError } from '../../../common/http/api-error';
import { AppConfig } from '../../../config/app-config';
import type { PlanView } from '../../entitlement/domain/entitlement';
import { EntitlementService } from '../../entitlement/services/entitlement.service';
import { speechAllowance, SpeechQuotaPolicy, speechWindow } from '../domain/speech-quota';
import { SpeechRepository } from '../repositories/speech.repository';

@Injectable()
export class SpeechQuotaService {
  constructor(
    private readonly repository: SpeechRepository,
    private readonly entitlements: EntitlementService,
    private readonly config: AppConfig,
    private readonly clock: Clock,
  ) {}

  private get policy(): SpeechQuotaPolicy {
    return { monthlyMinutes: this.config.speechMonthlyMinutes, yearlyMinutes: this.config.speechYearlyMinutes, yearlyProductIds: this.config.speechYearlyProductIds };
  }

  /** Free learners are scored on the device; the others until their window's seconds run out. */
  async assertAvailable(userId: string, now = this.clock.now()) {
    const window = speechWindow(await this.entitlements.plan(userId, now), this.policy, now);
    if (!window) throw new ApiError('PREMIUM_REQUIRED');
    const allowance = speechAllowance(window, await this.repository.usedSeconds(userId, window.since));
    if (allowance.remainingSeconds === 0) throw new ApiError('SPEECH_QUOTA_EXCEEDED', 'Speech quota used up', allowance);
  }

  /** For `GET /me`; null when the learner is scored on the device. */
  async allowance(userId: string, plan: PlanView, now = this.clock.now()) {
    const window = speechWindow(plan, this.policy, now);
    return window && speechAllowance(window, await this.repository.usedSeconds(userId, window.since));
  }
}

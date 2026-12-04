import type { PlanView } from '../../entitlement/domain/entitlement';

const SECONDS_PER_MINUTE = 60;

export interface SpeechQuotaPolicy {
  monthlyMinutes: number;
  yearlyMinutes: number;
  yearlyProductIds: readonly string[];
}

export interface SpeechWindow {
  limitSeconds: number;
  since: Date;
  resetsAt: Date;
}

/** The window server scoring is counted in, or null when the plan scores on the device. Rules: docs/DECISIONS.md (Premium speech). */
export function speechWindow(plan: PlanView, policy: SpeechQuotaPolicy, now: Date): SpeechWindow | null {
  if (plan.limits) return null;
  if (plan.premiumUntil && plan.productId && policy.yearlyProductIds.includes(plan.productId)) {
    const since = new Date(plan.premiumUntil);
    since.setUTCFullYear(since.getUTCFullYear() - 1);
    return { limitSeconds: policy.yearlyMinutes * SECONDS_PER_MINUTE, since, resetsAt: plan.premiumUntil };
  }
  return {
    limitSeconds: policy.monthlyMinutes * SECONDS_PER_MINUTE,
    since: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}

export function speechAllowance(window: SpeechWindow, usedSeconds: number) {
  return {
    usedSeconds,
    limitSeconds: window.limitSeconds,
    remainingSeconds: Math.max(window.limitSeconds - usedSeconds, 0),
    resetsAt: window.resetsAt,
  };
}

export type SpeechAllowance = ReturnType<typeof speechAllowance>;

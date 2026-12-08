import type { PlanView } from '../../entitlement/domain/entitlement';
import { speechAllowance, speechWindow } from './speech-quota';

const POLICY = { monthlyMinutes: 60, yearlyMinutes: 600, yearlyProductIds: ['syll.premium.yearly'] };
const NOW = new Date('2026-11-30T10:00:00Z');
const premium = (productId: string | null, premiumUntil = new Date('2027-03-15T08:00:00Z')): PlanView =>
  ({ tier: 'premium', premiumUntil, lifetime: false, source: 'appstore', productId, autoRenew: true, limits: null });

describe('speechWindow', () => {
  it('has no window for a learner the free plan limits', () => {
    const free: PlanView = { tier: 'free', premiumUntil: null, lifetime: false, source: null, productId: null, autoRenew: null, limits: { maxTopics: 5, maxNewWords: 90, newWordsUsed: 0 } };
    expect(speechWindow(free, POLICY, NOW)).toBeNull();
  });

  it('counts a yearly product over its whole subscription year', () => {
    expect(speechWindow(premium('syll.premium.yearly'), POLICY, NOW)).toEqual({
      limitSeconds: 36_000, since: new Date('2026-03-15T08:00:00Z'), resetsAt: new Date('2027-03-15T08:00:00Z'),
    });
  });

  it.each([
    ['monthly product', premium('syll.premium.monthly')], ['six-month product', premium('syll.premium.halfyear')],
    ['lifetime purchase', premium('syll.premium.lifetime', new Date('9999-12-31T00:00:00Z'))], ['redeem code', premium(null)],
  ])('counts a %s per UTC calendar month', (_, plan) => {
    expect(speechWindow(plan, POLICY, NOW)).toEqual({
      limitSeconds: 3_600, since: new Date('2026-11-01T00:00:00Z'), resetsAt: new Date('2026-12-01T00:00:00Z'),
    });
  });

  it('never reports a negative remainder', () => {
    const window = speechWindow(premium('syll.premium.monthly'), POLICY, NOW)!;
    expect(speechAllowance(window, 3_700)).toMatchObject({ usedSeconds: 3_700, remainingSeconds: 0 });
  });
});

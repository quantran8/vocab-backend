import { describe, expect, it } from 'vitest';
import { LOAD_ASK_REASON } from '../../../common/constants/domain';
import { MS_PER_DAY } from '../../../common/constants/time';
import { loadAskReason, sessionElapsedMs, type LoadAskHistory, type LoadAskInput } from './load-ask';

const now = new Date('2026-12-16T10:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * MS_PER_DAY);
const daily = (over: Partial<LoadAskHistory> = {}): LoadAskHistory => ({
  minutes: 10, committed: true, chains: false, askedAt: null, answered: false, committedAt: daysAgo(10), ...over,
});
const ask = (history: LoadAskHistory[], over: Partial<LoadAskInput> = {}) =>
  loadAskReason({ minutes: 10, loadFactor: 1, elapsedMs: 10 * 60_000, now, history, ...over });

describe('loadAskReason', () => {
  it('asks on the second and fifth Daily at a length', () => {
    expect(ask([])).toBeNull();
    expect(ask([daily()])).toBe(LOAD_ASK_REASON.CALIBRATION);
    expect(ask([daily(), daily(), daily()])).toBeNull();
    expect(ask([daily(), daily(), daily(), daily()])).toBe(LOAD_ASK_REASON.CALIBRATION);
  });

  it('counts afresh after a new length, and a chained review with its new words as one Daily', () => {
    expect(ask([daily(), daily({ minutes: 15 }), daily(), daily()])).toBe(LOAD_ASK_REASON.CALIBRATION);
    expect(ask([daily({ chains: true }), daily()])).toBe(LOAD_ASK_REASON.CALIBRATION);
  });

  it('asks after an overrun or an abandoned Daily', () => {
    const settled = [daily(), daily(), daily(), daily(), daily(), daily()];
    expect(ask(settled)).toBeNull();
    expect(ask(settled, { elapsedMs: 13 * 60_000 + 1 })).toBe(LOAD_ASK_REASON.OVERRUN);
    expect(ask([daily({ committed: false, committedAt: null }), ...settled])).toBe(LOAD_ASK_REASON.ABANDONED);
  });

  it('asks again while shortened, five Dailies after the last ask', () => {
    const asked = daily({ askedAt: daysAgo(30), answered: true, committedAt: daysAgo(30) });
    expect(ask([daily(), daily(), daily(), asked, ...Array(6).fill(daily())], { loadFactor: 0.7 })).toBeNull();
    expect(ask([daily(), daily(), daily(), daily(), asked, ...Array(6).fill(daily())], { loadFactor: 0.7 })).toBe(LOAD_ASK_REASON.SHORTENED);
  });

  it('waits a week after an ask or an answer', () => {
    expect(ask([daily({ askedAt: daysAgo(3) })], { elapsedMs: 20 * 60_000 })).toBeNull();
    expect(ask([daily({ answered: true, committedAt: daysAgo(3) })], { elapsedMs: 20 * 60_000 })).toBeNull();
    expect(ask([daily({ askedAt: daysAgo(8) })], { elapsedMs: 20 * 60_000 })).toBe(LOAD_ASK_REASON.OVERRUN);
  });

  it('stops after three unanswered asks until the length changes', () => {
    const skipped = [daily({ askedAt: daysAgo(10) }), daily({ askedAt: daysAgo(20) }), daily({ askedAt: daysAgo(30) })];
    expect(ask(skipped, { elapsedMs: 20 * 60_000 })).toBeNull();
    expect(ask(skipped.map((h) => ({ ...h, minutes: 15 })), { elapsedMs: 20 * 60_000 })).toBe(LOAD_ASK_REASON.OVERRUN);
    expect(ask([daily({ answered: true, committedAt: daysAgo(9) }), ...skipped], { elapsedMs: 20 * 60_000 })).toBe(LOAD_ASK_REASON.OVERRUN);
  });
});

describe('sessionElapsedMs', () => {
  it('uses wall time unless the plan sat waiting', () => {
    expect(sessionElapsedMs(600_000, 400_000)).toBe(600_000);
    expect(sessionElapsedMs(10 * 3_600_000, 400_000)).toBe(400_000);
  });
});

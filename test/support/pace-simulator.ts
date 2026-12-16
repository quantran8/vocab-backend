import { FSRS_GRADE, PERCEIVED_LOAD, TASK_PHASE, TEMPLATE, type PerceivedLoad } from '../../src/common/constants/domain';
import { MS_PER_DAY, MS_PER_HOUR } from '../../src/common/constants/time';
import { POLICY } from '../../src/config/policy';
import { applyReview, initialState, retrievability, type SrsState } from '../../src/modules/memory-srs/fsrs';
import { addSample, EMPTY_PACE, paceProfile, paceSample, PRIOR_NEW_ITEM_SECONDS, PRIOR_REVIEW_SECONDS, type PaceSums } from '../../src/modules/review-load/domain/pace';
import { sessionBudget } from '../../src/modules/review-load/domain/session-budget';

/** A simulated learner (docs/adaptive-pacing.md): their true pace, how well they remember, when they study and what they find heavy. */
export interface LearnerScenario {
  name: string;
  days: number;
  sessionsOnDay: (day: number) => number;
  minutes: number;
  secondsPerReview: number;
  secondsPerNewItem: number;
  /** Multiplies FSRS retrievability into the chance of recalling a due word. */
  memory: number;
  /** Items per session the learner finds comfortable; above it they answer "heavy", well below it "light". */
  tolerance?: number;
  weeklySessionGoal?: number;
}

export type Planner = 'old' | 'new';

export interface SessionLog { day: number; reviews: number; newItems: number; dueBefore: number; minutes: number; loadFactor: number; feedback: PerceivedLoad | null }

export interface SimulationSummary {
  sessions: number;
  avgReviews: number; maxReviews: number; avgNew: number; avgItems: number; maxItems: number;
  avgMinutes: number; maxMinutes: number;
  learned: number; recallRate: number; finalDue: number; maxDue: number;
  heavyAnswers: number; finalLoadFactor: number;
}

const START = Date.UTC(2026, 0, 5);
const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The split before docs/adaptive-pacing.md: fixed seconds, reviews up to 60%, at least 2 new words, the rest to new words. */
function oldSplit(minutes: number, due: number) {
  const total = minutes * 60;
  const share = Math.min(total * 0.6, total - 2 * PRIOR_NEW_ITEM_SECONDS);
  const reviews = Math.min(due, Math.floor(share / PRIOR_REVIEW_SECONDS));
  const left = total - reviews * PRIOR_REVIEW_SECONDS - 2 * PRIOR_NEW_ITEM_SECONDS;
  return { reviews, newItems: Math.min(POLICY.sessionBudget.maxNewWordsAuto, 2 + Math.max(0, Math.floor(left / PRIOR_NEW_ITEM_SECONDS))) };
}

type Word = { state: SrsState; reviews: number[] };

export function simulate(s: LearnerScenario, planner: Planner, seed = 1) {
  const rng = mulberry32(seed);
  const words: Word[] = [];
  const sessionTimes: number[] = [];
  const logs: SessionLog[] = [];
  let sums: PaceSums = EMPTY_PACE;
  let loadFactor = 1;
  let hits = 0;
  let attempts = 0;

  for (let day = 0; day < s.days; day += 1) {
    const count = s.sessionsOnDay(day);
    for (let k = 0; k < count; k += 1) {
      const nowMs = START + day * MS_PER_DAY + (8 + 3 * k) * MS_PER_HOUR;
      const now = new Date(nowMs);
      const elapsed = (w: Word) => (nowMs - (w.state.lastReviewedAt ?? w.state.learnedAt).getTime()) / MS_PER_DAY;
      const due = words.filter((w) => w.state.nextReviewAt.getTime() <= nowMs)
        .sort((a, b) => retrievability(elapsed(a), a.state.stability) - retrievability(elapsed(b), b.state.stability));
      const upcoming = words.filter((w) => w.state.nextReviewAt.getTime() > nowMs && w.state.nextReviewAt.getTime() <= nowMs + POLICY.pace.upcomingDays * MS_PER_DAY).length;

      let split: { reviews: number; newItems: number };
      if (planner === 'old') {
        split = oldSplit(s.minutes, due.length);
      } else {
        const windowStart = nowMs - POLICY.pace.attendanceDays * MS_PER_DAY;
        const measured = words.filter((w) => {
          const age = (nowMs - w.state.learnedAt.getTime()) / MS_PER_DAY;
          return age >= POLICY.pace.newWordCost.windowDays && age < POLICY.pace.newWordCost.maxAgeDays;
        });
        const cost = measured.length
          ? measured.reduce((sum, w) => sum + w.reviews.filter((t) => t - w.state.learnedAt.getTime() <= POLICY.pace.newWordCost.windowDays * MS_PER_DAY).length, 0) / measured.length
          : null;
        const pace = paceProfile({
          stored: { ...sums, loadFactor, reviewsPerNewWord: cost, newWordsMeasured: measured.length },
          attendance: {
            sessions: sessionTimes.filter((t) => t > windowStart).length,
            historyDays: sessionTimes.length ? Math.min(POLICY.pace.attendanceDays, Math.max(1, Math.ceil((nowMs - sessionTimes[0]) / MS_PER_DAY))) : 0,
          },
          weeklySessionGoal: s.weeklySessionGoal ?? 7,
        });
        const budget = sessionBudget({
          minutes: s.minutes, dueAvailable: due.length, upcomingDue: upcoming, newWordsAvailable: 10_000,
          expansions: { enabled: false, max: 0 }, speaking: false, reviewCap: null, pace,
        });
        split = { reviews: budget.reviews, newItems: budget.newWords };
      }

      let sessionHits = 0;
      for (const w of due.slice(0, split.reviews)) {
        const recalled = rng() < Math.min(1, retrievability(elapsed(w), w.state.stability) * s.memory);
        if (recalled) sessionHits += 1;
        w.state = applyReview(w.state, { grade: recalled ? FSRS_GRADE.GOOD : FSRS_GRADE.AGAIN, weight: 1 }, now);
        w.reviews.push(nowMs);
      }
      hits += sessionHits;
      attempts += split.reviews;
      for (let i = 0; i < split.newItems; i += 1) words.push({ state: initialState({ grade: FSRS_GRADE.GOOD, weight: 1 }, now), reviews: [] });

      const seconds = split.reviews * s.secondsPerReview + split.newItems * s.secondsPerNewItem;
      // Task time is about three quarters of the true pace; the rest is transitions and learn cards.
      const tasks = [
        ...Array.from({ length: split.reviews }, () => ({ phase: TASK_PHASE.DUE_REVIEW, template: TEMPLATE.SELECT, elapsedMs: [s.secondsPerReview * 750] })),
        ...Array.from({ length: split.newItems * 4 }, () => ({ phase: TASK_PHASE.NEW_PRACTICE, template: TEMPLATE.SELECT, elapsedMs: [s.secondsPerNewItem * 150] })),
      ];
      sums = addSample(sums, paceSample({
        tasks, learnSteps: split.newItems, issuedAt: now, committedAt: new Date(nowMs + seconds * 1000),
        reviewed: Array.from({ length: split.reviews }, (_, i) => (i < sessionHits ? 'unaided_recall' : 'failed_recall')),
      }));

      let feedback: PerceivedLoad | null = null;
      if (s.tolerance !== undefined) {
        const items = split.reviews + split.newItems;
        feedback = items > s.tolerance ? PERCEIVED_LOAD.HEAVY : items < s.tolerance * 0.5 ? PERCEIVED_LOAD.LIGHT : PERCEIVED_LOAD.RIGHT;
        const { min, max } = POLICY.pace.loadFactor;
        loadFactor = Math.min(max, Math.max(min, loadFactor * POLICY.pace.loadStep[feedback]));
      }
      sessionTimes.push(nowMs);
      logs.push({ day, reviews: split.reviews, newItems: split.newItems, dueBefore: due.length, minutes: seconds / 60, loadFactor, feedback });
    }
  }

  const endMs = START + s.days * MS_PER_DAY;
  const avg = (f: (l: SessionLog) => number) => (logs.length ? logs.reduce((sum, l) => sum + f(l), 0) / logs.length : 0);
  const max = (f: (l: SessionLog) => number) => Math.max(0, ...logs.map(f));
  const summary: SimulationSummary = {
    sessions: logs.length,
    avgReviews: avg((l) => l.reviews), maxReviews: max((l) => l.reviews),
    avgNew: avg((l) => l.newItems),
    avgItems: avg((l) => l.reviews + l.newItems), maxItems: max((l) => l.reviews + l.newItems),
    avgMinutes: avg((l) => l.minutes), maxMinutes: max((l) => l.minutes),
    learned: words.length, recallRate: attempts ? hits / attempts : 1,
    finalDue: words.filter((w) => w.state.nextReviewAt.getTime() <= endMs).length,
    maxDue: max((l) => l.dueBefore),
    heavyAnswers: logs.filter((l) => l.feedback === PERCEIVED_LOAD.HEAVY).length,
    finalLoadFactor: loadFactor,
  };
  return { logs, summary };
}

const everyDay = () => 1;

/** The learner types the scenario tests and the report run (docs/adaptive-pacing.md). */
export const SCENARIOS: LearnerScenario[] = [
  { name: 'Người mới, 1 buổi/ngày, 5 phút', days: 60, sessionsOnDay: everyDay, minutes: 5, secondsPerReview: 9, secondsPerNewItem: 35, memory: 0.95 },
  { name: 'C1 nhanh, 4 buổi/ngày, 5 phút (kiểu quan)', days: 60, sessionsOnDay: () => 4, minutes: 5, secondsPerReview: 8.5, secondsPerNewItem: 25, memory: 0.97 },
  {
    name: 'Học dồn 5 ngày, nghỉ 8 ngày, rồi 1 buổi/ngày (kiểu alan)', days: 60, minutes: 5, secondsPerReview: 9, secondsPerNewItem: 24, memory: 0.9,
    sessionsOnDay: (d) => (d < 5 ? 3 : d < 13 ? 0 : 1),
  },
  { name: 'Hay quên, 1 buổi/ngày, 10 phút', days: 60, sessionsOnDay: everyDay, minutes: 10, secondsPerReview: 11, secondsPerNewItem: 45, memory: 0.85 },
  { name: 'Bận, 3 buổi/tuần, 5 phút', days: 60, sessionsOnDay: (d) => ([0, 2, 4].includes(d % 7) ? 1 : 0), minutes: 5, secondsPerReview: 9, secondsPerNewItem: 35, memory: 0.95, weeklySessionGoal: 3 },
  { name: 'Chậm (A2), 1 buổi/ngày, 5 phút', days: 60, sessionsOnDay: everyDay, minutes: 5, secondsPerReview: 14, secondsPerNewItem: 60, memory: 0.9 },
  {
    name: 'Kiểu alan + thấy nặng khi > 12 từ/buổi', days: 60, minutes: 5, secondsPerReview: 9, secondsPerNewItem: 24, memory: 0.9, tolerance: 12,
    sessionsOnDay: (d) => (d < 5 ? 3 : d < 13 ? 0 : 1),
  },
  { name: 'Người mới + thấy nặng khi > 10 từ/buổi', days: 60, sessionsOnDay: everyDay, minutes: 5, secondsPerReview: 9, secondsPerNewItem: 35, memory: 0.95, tolerance: 10 },
];

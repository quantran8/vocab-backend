import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { DEFAULT_ACCENT, ORGANIZED_BY, SPEAKING_STATUS } from '../../../common/constants/domain';
import { MS_PER_DAY } from '../../../common/constants/time';
import { activeOverride, effectiveNewWords, reviewsPerSession, scopeStatus, shouldPromptChoice } from '../../review-load/domain/review-load';
import { estimateMinutes, sizeMode, withSessionBudgetRow, type Sized } from '../../review-load/domain/session-budget';
import { ApiError } from '../../../common/http/api-error';
import { AppConfig } from '../../../config/app-config';
import { POLICY } from '../../../config/policy';
import { toDate } from '../../../db/db';
import { resolveAudioUrl } from '../../practice-resolver/asset-url';
import { applyOverride } from '../../practice-resolver/meaning-override';
import { MeaningSnapshot } from '../../practice-resolver/task.types';
import { LearnHomeRow, ProgressRepository, RawMeaningRow, RawWordMeaningRow } from '../repositories/progress.repository';
import { retrievability } from '../../memory-srs/fsrs';
import { freeRemaining, type PlanView } from '../../entitlement/domain/entitlement';
import { EntitlementService } from '../../entitlement/services/entitlement.service';

interface MeaningRow {
  wordId: string;
  meaningId: string;
  snapshot: MeaningSnapshot;
  learnedAt: Date | null;
  nextReviewAt: Date | null;
  lastReviewedAt?: Date | null;
  stability?: number | null;
  edited?: boolean;
}

const parseMeaningRows = <T extends RawMeaningRow>(rows: T[]) =>
  rows.map(({ override, ...r }) => ({
    ...r,
    snapshot: applyOverride(r.snapshot, override ?? undefined),
    edited: override != null,
    learnedAt: r.learnedAt ? toDate(r.learnedAt) : null,
    nextReviewAt: r.nextReviewAt ? toDate(r.nextReviewAt) : null,
    lastReviewedAt: r.lastReviewedAt ? toDate(r.lastReviewedAt) : null,
  }));

/** How well the word holds now, for the word detail; null until learned. */
function memoryView(row: MeaningRow, now: Date) {
  if (!row.learnedAt || row.stability == null) return null;
  const since = (now.getTime() - (row.lastReviewedAt ?? row.learnedAt).getTime()) / MS_PER_DAY;
  return { stabilityDays: row.stability, retrievability: Math.round(retrievability(since, row.stability) * 1000) / 1000, nextReviewAt: row.nextReviewAt };
}

const defaultPronunciation = (snapshot: MeaningSnapshot) => snapshot.pronunciations.find((p) => p.accentLocale === DEFAULT_ACCENT);

function senseView(snapshot: MeaningSnapshot, allowPlaceholderAudio: boolean) {
  const pronunciation = defaultPronunciation(snapshot);
  const audioUrl = resolveAudioUrl(pronunciation?.audioUrl, allowPlaceholderAudio);
  return {
    partOfSpeech: snapshot.partOfSpeech,
    // The Meaning's level, shown in every collection; null when the data has none.
    cefrLevel: snapshot.cefrLevel ?? null,
    text: snapshot.meaningText,
    ipa: pronunciation?.ipa,
    definition: snapshot.definitionText,
    ...(pronunciation && audioUrl && { audio: { url: audioUrl, locale: pronunciation.accentLocale } }),
    examples: snapshot.examples.map(({ text, translation }) => ({ text, translation })),
  };
}

type WordMeaningRow = MeaningRow & Pick<RawWordMeaningRow, 'needsPractice' | 'speaking'>;

/** Null when the Meaning has no pronunciation to record. */
function speakingView(row: WordMeaningRow) {
  if (!defaultPronunciation(row.snapshot)) return null;
  const { speaking } = row;
  if (!speaking) return { status: SPEAKING_STATUS.NOT_TRIED, lastScore: null, bestScore: null, lastAssessedAt: null };
  return { ...speaking, lastAssessedAt: toDate(speaking.lastAssessedAt) };
}

function meaningView(row: WordMeaningRow, allowPlaceholderAudio: boolean, now: Date) {
  return {
    meaningId: row.meaningId,
    meaning: senseView(row.snapshot, allowPlaceholderAudio),
    learnedAt: row.learnedAt,
    nextReviewAt: row.nextReviewAt,
    memory: memoryView(row, now),
    speaking: speakingView(row),
    // Removed for one release: older clients still find the key.
    skills: null,
    needsPractice: row.needsPractice,
    // The learner's own edit is shown; it cannot be reported (docs/content-reports.md).
    edited: row.edited,
  };
}

function wordView(rows: WordMeaningRow[], allowPlaceholderAudio: boolean, now: Date) {
  const meanings = rows.map((row) => meaningView(row, allowPlaceholderAudio, now));
  return {
    wordId: rows[0].wordId,
    lemma: rows[0].snapshot.lemma,
    meanings,
    needsPractice: meanings.some((m) => m.learnedAt && m.needsPractice),
  };
}

/** Over every visible Meaning, learned or not; a Meaning without IPA counts as its own pronunciation. */
const ipaVaries = (senses: Pick<RawMeaningRow, 'snapshot' | 'override'>[]) =>
  new Set(senses.map(({ snapshot, override }) => defaultPronunciation(applyOverride(snapshot, override ?? undefined))?.ipa ?? '')).size > 1;

/** The library row: content and review dates only, so listing never reads progress detail. */
const wordSummary = (rows: MeaningRow[], meaningCount: number, ipaVaries: boolean, allowPlaceholderAudio: boolean) => ({
  wordId: rows[0].wordId,
  lemma: rows[0].snapshot.lemma,
  meaningCount,
  ipaVaries,
  meanings: rows.map((row) => ({
    meaningId: row.meaningId,
    meaning: senseView(row.snapshot, allowPlaceholderAudio),
    learnedAt: row.learnedAt,
    nextReviewAt: row.nextReviewAt,
  })),
});

/** What the next Daily's `newTargets` would pick: expansion slots, filled by ready Words; auto mode spills the rest to new words. */
function dailyNewItems(row: SizedRow, newWords: number, free: number | null) {
  const { sessionBudget, expandKnownWords } = row;
  const slots = sessionBudget && expandKnownWords ? sessionBudget.expansions : POLICY.wordProgress.maxExpansionsPerSession;
  const expansions = Math.min(row.expansionsReady, slots);
  const spill = sessionBudget ? Math.max(0, Math.min(sessionBudget.expansions, (free ?? Infinity) - newWords)) : 0;
  return { newWords: Math.min(newWords + Math.min(spill, slots - expansions), row.remainingNewWords + row.pendingCustomWords), expansions };
}

/**
 * How the scope orders new words, for the "Learning" and "Today" cards. `sequence`: topic collections learnt topic by topic,
 * the chosen topics with new words left in the learner's order. `justCompletedTopicIds`: priority or ordered topics the
 * latest Daily finished, until the next Daily is planned.
 */
function scopeOrderView({ organizedBy, sequential, topics, lastCompletedTopicIds }: Pick<LearnHomeRow, 'organizedBy' | 'sequential' | 'topics' | 'lastCompletedTopicIds'>) {
  const level = organizedBy === ORGANIZED_BY.LEVEL;
  const ordered = !level && sequential;
  const open = topics.filter((t) => t.position !== null && t.remainingNewWords > 0).sort((a, b) => a.position! - b.position!);
  const tracked = new Set(topics.filter((t) => (level ? t.priority : ordered)).map((t) => t.topicId));
  return {
    organizedBy,
    sequential: ordered,
    priorityTopicIds: level ? topics.filter((t) => t.priority).map((t) => t.topicId) : [],
    sequence: ordered ? { currentTopicId: open[0]?.topicId ?? null, nextTopicId: open[1]?.topicId ?? null } : null,
    justCompletedTopicIds: (lastCompletedTopicIds ?? []).filter((id) => tracked.has(id)),
  };
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

type SizedRow = Sized<Omit<LearnHomeRow, 'pace'>>;

function learnHomeView(row: SizedRow, now: Date, plan: PlanView) {
  const order = scopeOrderView(row);
  const { organizedBy: _organizedBy, sequential: _sequential, lastCompletedTopicIds: _completed,
    remaining, pendingCustom, remainingNewWords, pendingCustomWords, remainingExpansions, expansionsReady: _ready, topics, dailyNewWordGoal,
    reviewsPerSession: chosenReviews, autoBalanceNewWords, overrideValue, overrideMode, overrideUntil, lastPromptedBacklog,
    sessionMinutes, dailySpeaking, expandKnownWords: _expand, sessionBudget: _budget, weeklySessionGoal: _weekly, upcomingDue, pace, ...counts } = row;
  const backlog = counts.dueCount;
  const stored = overrideValue === null || overrideMode === null
    ? null
    : { value: overrideValue, mode: overrideMode, until: overrideUntil === null ? null : toDate(overrideUntil) };
  const override = activeOverride(stored, now);
  const free = freeRemaining(plan);
  // The budget counts Words, as the planner does.
  const budget = effectiveNewWords({
    goal: dailyNewWordGoal, override, autoBalance: autoBalanceNewWords, sustainable: pace.verdict?.newItems ?? null, remaining: remainingNewWords, pendingCustom: pendingCustomWords, freeRemaining: free, now,
  });
  const status = scopeStatus(remaining, remainingNewWords, budget.chosen, counts.checkpointSessionsRequired);
  const dueCap = reviewsPerSession(chosenReviews, dailyNewWordGoal);
  const content = { reviews: Math.min(backlog, dueCap), ...dailyNewItems(row, budget.value, free) };
  return {
    ...counts,
    scope: {
      ...status, remainingNewMeanings: remaining, pendingCustomMeanings: pendingCustom,
      remainingNewWords, pendingCustomWords, remainingExpansions,
      topics: topics.map(({ position: _position, priority: _priority, ...topic }) => topic),
      ...order,
    },
    reviewLoad: {
      backlog,
      dueCap,
      effectiveNewPerSession: budget.value,
      newWordReason: budget.reason,
      override,
      autoBalance: autoBalanceNewWords,
      // Review Load Choice is fixed-mode only: auto mode balances by time.
      promptChoice: sessionMinutes === null && shouldPromptChoice(backlog, lastPromptedBacklog),
    },
    sessionSize: { mode: sizeMode(row), sessionMinutes, estimatedMinutes: estimateMinutes(pace.profile, content, dailySpeaking), content },
    pace: {
      reason: pace.verdict?.reason ?? null,
      suggestedNewPerSession: pace.verdict?.newItems ?? null,
      upcomingDue,
      recallRate: round(pace.profile.recallRate, 2),
      sessionsPerWeek: round(pace.profile.sessionsPerWeek, 1),
      loadFactor: round(pace.profile.loadFactor, 2),
    },
    // Free tier only: how many of its new words the learner has used.
    freeAllowance: plan.limits && { used: plan.limits.newWordsUsed, max: plan.limits.maxNewWords, remaining: free },
  };
}

@Injectable()
export class ProgressService {
  constructor(
    private readonly repository: ProgressRepository,
    private readonly entitlements: EntitlementService,
    private readonly clock: Clock,
    private readonly config: AppConfig,
  ) {}

  async learnHome(userId: string) {
    const now = this.clock.now();
    const [row, plan] = await Promise.all([this.repository.learnHomeCounts(userId, now), this.entitlements.plan(userId, now)]);
    if (!row) throw new ApiError('NOT_FOUND', 'Settings not found');
    return learnHomeView(withSessionBudgetRow(row), now, plan);
  }

  async words(userId: string, limit: number, offset: number, query?: string) {
    const rows = await this.repository.learnedWordsPage(userId, limit, offset, query);
    const totals = new Map(rows.map((r) => [r.wordId, r]));
    const groups = Map.groupBy(parseMeaningRows(rows), (r) => r.wordId).values();
    return {
      words: [...groups].map((group) => {
        const { meaningCount, senses } = totals.get(group[0].wordId)!;
        return wordSummary(group, meaningCount, ipaVaries(senses), this.config.allowPlaceholderAudio);
      }),
    };
  }

  wordStats(userId: string) {
    return this.repository.wordStats(userId, this.clock.now());
  }

  async word(userId: string, wordId: string) {
    const now = this.clock.now();
    const rows = await this.repository.wordMeanings(userId, wordId, now);
    if (rows.length === 0) throw new ApiError('NOT_FOUND', 'Word not found');
    return wordView(parseMeaningRows(rows), this.config.allowPlaceholderAudio, now);
  }
}

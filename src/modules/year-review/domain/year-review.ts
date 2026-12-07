import { AppLanguage, DAY_PART, DayPart, TierKey } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';

export type YearWordRow = { wordId: string; lemma: string; meaningText: string | null; learnedOn: string };
export type YearTopicRow = {
  topicId: string | null; title: string | null; iosIcon: string | null; color: string | null; count: number; finishedOn: string | null;
};
/** A week of the year with study, judged by the goal it had. */
export type YearWeekRow = { weekStart: string; activeDays: number; goal: number; reached: boolean };

export type YearReviewRow = {
  timeZone: string; today: string; year: number | null; validUntilMs: number;
  years: { year: number; activeDays: number; newWords: number }[];
  firstStudyDay: string | null; activeDays: number; completedSessions: number; studySessions: number;
  peakDay: { date: string; sessions: number } | null;
  weeks: YearWeekRow[]; goalWeeks: { reached: number; total: number };
  newWords: number; newMeanings: number; monthlyNewWords: number[];
  firstWord: YearWordRow | null; latestWord: YearWordRow | null;
  topics: YearTopicRow[];
  comeback: { wordId: string; lemma: string; meaningText: string | null; forgottenOn: string[]; rememberedOn: string } | null;
  reviewedMeanings: number; reviewedWords: number; masteredWords: number;
  startHours: number[];
  speakingPracticedWords: number; speakingFluentWords: number;
  speakingBest: { wordId: string; lemma: string; score: number } | null;
  earnedLp: number; bestLpWeek: { weekStart: string; lp: number } | null;
  highestTier: { level: number; key: TierKey; unlockedOn: string } | null;
  bestRank: { weekStart: string; rank: number; listedCount: number } | null;
  puzzlePiecesPlaced: number; puzzlePictures: YearPictureRow[];
};
/** A puzzle picture completed in the year, oldest first; names by app language, as the puzzle collection gives them. */
export type YearPictureRow = {
  setId: string; picture: number; imageUrl: string | null; names: Partial<Record<AppLanguage, string>>; completedOn: string;
};

const { seasonOpensMonth, seasonClosesMonth, studyHoursMinSessions, topTopics, dayPartStartHours, editions } = POLICY.yearReview;

const yearOf = (day: string) => Number(day.slice(0, 4));
const monthOf = (day: string) => Number(day.slice(5, 7));

/** The year whose review is in season on local day `today`, or null outside the season. */
export function seasonYear(today: string) {
  if (monthOf(today) >= seasonOpensMonth) return yearOf(today);
  if (monthOf(today) <= seasonClosesMonth) return yearOf(today) - 1;
  return null;
}

/** A year's review exists from the season's opening day on, and stays in the album after the season. */
export const isYearOpen = (year: number, today: string) =>
  year < yearOf(today) || (year === yearOf(today) && monthOf(today) >= seasonOpensMonth);

export const editionOf = (year: number) => editions[year] ?? String(year);

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * What the year counts: 1/12 of the year before to 30/11, both days included, the same for every learner. It closes
 * the day before its season opens, so the numbers never change once they can be seen.
 */
export function periodOf(year: number) {
  const last = new Date(Date.UTC(year, seasonOpensMonth - 1, 0));
  return { start: `${year - 1}-${pad(seasonOpensMonth)}-01`, end: last.toISOString().slice(0, 10) };
}

/** "2026-12", "2027-01" … "2027-11": the period's months in order. */
export function periodMonths(year: number) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = new Date(Date.UTC(year - 1, seasonOpensMonth - 1 + i, 1));
    return `${month.getUTCFullYear()}-${pad(month.getUTCMonth() + 1)}`;
  });
}

const PARTS_BY_START = (Object.entries(dayPartStartHours) as [DayPart, number][]).sort((a, b) => a[1] - b[1]);

/** The part of day an hour (0–23) falls in; hours before the earliest start belong to the latest part. */
export function dayPartOf(hour: number): DayPart {
  const started = PARTS_BY_START.filter(([, start]) => start <= hour);
  return (started.at(-1) ?? PARTS_BY_START.at(-1)!)[0];
}

/** `startHours[h]` = sessions started at local hour h. Null below the minimum, where a share says little. */
export function studyHours(startHours: number[]) {
  const sessions = startHours.reduce((sum, n) => sum + n, 0);
  if (sessions < studyHoursMinSessions) return null;
  const byPart = new Map<DayPart, number>(Object.values(DAY_PART).map((p) => [p, 0]));
  startHours.forEach((n, hour) => byPart.set(dayPartOf(hour), byPart.get(dayPartOf(hour))! + n));
  // Ties keep DAY_PART order.
  const [topPart, topSessions] = [...byPart].reduce((best, part) => (part[1] > best[1] ? part : best));
  const peakStartHour = startHours.reduce((best, n, hour) => (n > startHours[best] ? hour : best), 0);
  return {
    sessions,
    startHours,
    dayParts: Object.fromEntries(byPart) as Record<DayPart, number>,
    topDayPart: { dayPart: topPart, sessions: topSessions, percent: Math.round((topSessions / sessions) * 100) },
    peakStartHour,
  };
}

function vocabulary(row: YearReviewRow, year: number) {
  const labels = periodMonths(year);
  const months = row.monthlyNewWords.map((newWords, i) => ({ month: labels[i], newWords }));
  // Ties go to the later month.
  const peakMonth = months.reduce((best, m) => (m.newWords >= best.newWords ? m : best));
  return {
    newWords: row.newWords,
    newMeanings: row.newMeanings,
    /** Further meanings of words known before: counted in `newMeanings`, not in `newWords`. */
    newMeaningsOfKnownWords: row.newMeanings - row.newWords,
    months,
    peakMonth,
  };
}

function topics(row: YearReviewRow) {
  const named = row.topics.filter((t) => t.topicId !== null);
  if (named.length === 0) return null;
  const rest = named.slice(topTopics);
  const brief = ({ topicId, title, iosIcon, color }: (typeof named)[number]) => ({ topicId: topicId!, title, iosIcon, color });
  return {
    topicCount: named.length,
    top: named.slice(0, topTopics).map((t) => ({ ...brief(t), count: t.count })),
    others: rest.length > 0 ? { topics: rest.length, words: rest.reduce((sum, t) => sum + t.count, 0) } : null,
    wordsWithoutTopic: row.topics.find((t) => t.topicId === null)?.count ?? 0,
    finished: named.filter((t) => t.finishedOn !== null)
      .sort((a, b) => a.finishedOn!.localeCompare(b.finishedOn!))
      .map((t) => ({ ...brief(t), finishedOn: t.finishedOn! })),
  };
}

/** Every page of one year; a page with nothing to say is null and the app skips it. */
export function yearReviewPages(row: YearReviewRow, year: number) {
  const hasNewWords = row.newWords > 0;
  return {
    opening: { firstStudyDay: row.firstStudyDay! },
    vocabulary: hasNewWords ? vocabulary(row, year) : null,
    firstAndLatestWord: hasNewWords && row.firstWord ? {
      first: row.firstWord,
      latest: row.newWords > 1 ? row.latestWord : null,
      wordsBetween: Math.max(0, row.newWords - 2),
    } : null,
    topics: hasNewWords ? topics(row) : null,
    comeback: row.comeback,
    reviews: row.reviewedMeanings > 0
      ? { reviewedWords: row.reviewedWords, reviewedMeanings: row.reviewedMeanings, masteredWordsNow: row.masteredWords }
      : null,
    rhythm: {
      activeDays: row.activeDays,
      studySessions: row.studySessions,
      peakDay: row.peakDay,
      goalWeeks: row.goalWeeks,
      studiedWeeks: row.weeks.length,
      weeks: row.weeks,
    },
    studyHours: studyHours(row.startHours),
    speaking: row.speakingPracticedWords > 0
      ? { practicedWords: row.speakingPracticedWords, fluentWords: row.speakingFluentWords, bestEver: row.speakingBest }
      : null,
    effort: row.earnedLp > 0
      ? { earnedLp: row.earnedLp, bestWeek: row.bestLpWeek, highestTierUnlocked: row.highestTier, bestRank: row.bestRank }
      : null,
    puzzle: row.puzzlePiecesPlaced > 0 ? {
      piecesPlaced: row.puzzlePiecesPlaced,
      completedPictures: row.puzzlePictures.length,
      /** Every picture finished in the year, oldest first: a set is about 12, so the app hangs them all. */
      pictures: row.puzzlePictures,
    } : null,
  };
}

export function yearReviewView(row: YearReviewRow, now: Date) {
  const season = seasonYear(row.today);
  const year = row.year;
  const open = year !== null && isYearOpen(year, row.today) && row.activeDays > 0;
  return {
    asOf: now.toISOString(),
    timezone: row.timeZone,
    today: row.today,
    season: season === null ? null : { year: season },
    years: row.years.filter((y) => isYearOpen(y.year, row.today)).map((y) => ({ ...y, edition: editionOf(y.year) })),
    review: open ? {
      year,
      edition: editionOf(year),
      period: periodOf(year),
      /** Always true: a year opens only once its period has closed. Kept for apps that still read it. */
      complete: true,
      pages: yearReviewPages(row, year),
    } : null,
  };
}

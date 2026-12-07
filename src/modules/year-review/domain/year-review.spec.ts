import { describe, expect, it } from 'vitest';
import { dayPartOf, isYearOpen, periodMonths, periodOf, seasonYear, studyHours, YearReviewRow, yearReviewView } from './year-review';

const hours = (at: Record<number, number>) => Array.from({ length: 24 }, (_, h) => at[h] ?? 0);

const row = (over: Partial<YearReviewRow> = {}): YearReviewRow => ({
  timeZone: 'Asia/Ho_Chi_Minh', today: '2027-12-05', year: 2027, validUntilMs: 0,
  years: [{ year: 2027, activeDays: 1, newWords: 3 }],
  firstStudyDay: '2027-03-01', activeDays: 1, completedSessions: 1, studySessions: 1,
  peakDay: { date: '2027-03-01', sessions: 1 }, weeks: [{ weekStart: '2027-03-01', activeDays: 1, goal: 3, reached: false }],
  goalWeeks: { reached: 0, total: 1 },
  newWords: 3, newMeanings: 4, monthlyNewWords: hours({}).slice(0, 12).map((_, i) => (i === 3 ? 3 : 0)),
  firstWord: { wordId: 'w1', lemma: 'apple', meaningText: 'táo', learnedOn: '2027-03-01' },
  latestWord: { wordId: 'w3', lemma: 'cherry', meaningText: 'anh đào', learnedOn: '2027-03-01' },
  topics: [{ topicId: 't1', title: 'Food', iosIcon: null, color: null, count: 3, finishedOn: null }],
  comeback: null, reviewedMeanings: 0, reviewedWords: 0, masteredWords: 0, startHours: hours({ 8: 1 }),
  speakingPracticedWords: 0, speakingFluentWords: 0, speakingBest: null,
  earnedLp: 0, bestLpWeek: null, highestTier: null, bestRank: null, puzzlePiecesPlaced: 0, puzzlePictures: [],
  ...over,
});

describe('year review season', () => {
  it('opens in December for that year and closes after January', () => {
    expect(seasonYear('2027-11-30')).toBeNull();
    expect(seasonYear('2027-12-01')).toBe(2027);
    expect(seasonYear('2028-01-31')).toBe(2027);
    expect(seasonYear('2028-02-01')).toBeNull();
  });

  it('keeps every past year open, and the current one from December', () => {
    expect(isYearOpen(2027, '2027-11-30')).toBe(false);
    expect(isYearOpen(2027, '2027-12-01')).toBe(true);
    expect(isYearOpen(2026, '2027-06-01')).toBe(true);
    expect(isYearOpen(2028, '2027-12-31')).toBe(false);
  });

  it('counts 1 December of the year before to 30 November, closed the day before its season opens', () => {
    expect(periodOf(2027)).toEqual({ start: '2026-12-01', end: '2027-11-30' });
    expect(periodOf(2028)).toEqual({ start: '2027-12-01', end: '2028-11-30' });
    expect(periodMonths(2027)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06',
      '2027-07', '2027-08', '2027-09', '2027-10', '2027-11']);
  });
});

describe('study hours', () => {
  it('splits the day at 5, 12, 18 and 23, the night wrapping past midnight', () => {
    expect([4, 5, 11, 12, 17, 18, 22, 23, 0].map(dayPartOf))
      .toEqual(['night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night', 'night']);
  });

  it('is null below five sessions', () => {
    expect(studyHours(hours({ 8: 4 }))).toBeNull();
  });

  it('names the top part with its share and the earliest busiest hour', () => {
    expect(studyHours(hours({ 7: 1, 20: 2, 21: 2, 1: 1 }))).toMatchObject({
      sessions: 6, dayParts: { morning: 1, afternoon: 0, evening: 4, night: 1 },
      topDayPart: { dayPart: 'evening', sessions: 4, percent: 67 }, peakStartHour: 20,
    });
  });
});

describe('year review pages', () => {
  it('has no review outside the open years or without a study day', () => {
    expect(yearReviewView(row({ today: '2027-11-30' }), new Date()).review).toBeNull();
    expect(yearReviewView(row({ activeDays: 0 }), new Date()).review).toBeNull();
    expect(yearReviewView(row({ year: null }), new Date()).review).toBeNull();
  });

  it('drops pages with nothing to say: the shortest set is opening, words, topics and rhythm', () => {
    const { review } = yearReviewView(row(), new Date());
    expect(review).toMatchObject({ year: 2027, edition: '2027', complete: true, period: { start: '2026-12-01', end: '2027-11-30' } });
    const pages = review!.pages;
    expect(Object.entries(pages).filter(([, v]) => v !== null).map(([k]) => k))
      .toEqual(['opening', 'vocabulary', 'firstAndLatestWord', 'topics', 'rhythm']);
    expect(pages.vocabulary).toMatchObject({ newWords: 3, newMeaningsOfKnownWords: 1, peakMonth: { month: '2027-03', newWords: 3 } });
    expect(pages.firstAndLatestWord).toMatchObject({ latest: { lemma: 'cherry' }, wordsBetween: 1 });
  });

  it('shows only the first word when there is one, and no topics page without a Topic', () => {
    const pages = yearReviewView(row({ newWords: 1, topics: [{ topicId: null, title: null, iosIcon: null, color: null, count: 1, finishedOn: null }] }), new Date()).review!.pages;
    expect(pages.firstAndLatestWord).toEqual(expect.objectContaining({ latest: null, wordsBetween: 0 }));
    expect(pages.topics).toBeNull();
  });

  it('keeps six topics and folds the rest into one group', () => {
    const topics = Array.from({ length: 9 }, (_, i) => ({
      topicId: `t${i}`, title: `T${i}`, iosIcon: null, color: null, count: 20 - i, finishedOn: i === 7 ? '2027-05-01' : null,
    }));
    const page = yearReviewView(row({ topics }), new Date()).review!.pages.topics!;
    expect(page.top.map((t) => t.topicId)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5']);
    expect(page.others).toEqual({ topics: 3, words: 14 + 13 + 12 });
    expect(page.finished).toEqual([expect.objectContaining({ topicId: 't7', finishedOn: '2027-05-01' })]);
  });

  it('lists only open years, each with its edition', () => {
    const view = yearReviewView(row({ today: '2027-06-01', years: [{ year: 2027, activeDays: 4, newWords: 9 }, { year: 2026, activeDays: 2, newWords: 5 }] }), new Date());
    expect(view.season).toBeNull();
    expect(view.years).toEqual([{ year: 2026, activeDays: 2, newWords: 5, edition: '2026' }]);
  });
});

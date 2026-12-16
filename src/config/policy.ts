import { BOARD_REFILL, DAY_PART, DayPart, EVIDENCE_CLASS, PERCEIVED_LOAD, PRONUNCIATION_BAND, TEMPLATE, TIER_KEY } from '../common/constants/domain';
import { HOURS_PER_DAY } from '../common/constants/time';

// Every [TRIAL] value from the spec; tune here, not at call sites.
export const POLICY = {
  version: 'policy-trial-v0.4',
  session: {
    ttlHours: 72,
    retentionHours: 30 * HOURS_PER_DAY,
    // Reviews per daily session the learner may choose (min–max); unset follows dailyNewWordGoal, never below followMin.
    reviewsPerSession: { min: 1, max: 50, followMin: 5 },
    practiceTaskCap: 10,
    maxEventsPerTask: 200,
    maxTasksPerCommit: 500,
    distractorPoolSize: 200,
    commitTimeoutMs: 15_000,
  },
  // Supabase allows access tokens to live up to a week.
  account: { deletedIdentityRetentionHours: 7 * HOURS_PER_DAY },
  review: {
    semanticWeight: 2, skillWeight: 1, skillBonusChance: 0.3, audioChance: 0.5, matchChance: 0.3, candidateMultiplier: 3,
    // Daily: how often each evidence class is picked as a due word's one task [TRIAL].
    classPickWeight: {
      [EVIDENCE_CLASS.RECOGNIZE]: 2,
      [EVIDENCE_CLASS.RECOGNIZE_CONTEXT]: 2,
      [EVIDENCE_CLASS.RECALL_ASSEMBLED]: 1.5,
      [EVIDENCE_CLASS.RECALL_PRODUCE]: 1,
    },
    // Daily: a due word at or above minStabilityDays picks by these weights instead, mostly recall [TRIAL].
    stableReview: {
      minStabilityDays: 21,
      classPickWeight: {
        [EVIDENCE_CLASS.RECOGNIZE]: 0.5,
        [EVIDENCE_CLASS.RECOGNIZE_CONTEXT]: 0.75,
        [EVIDENCE_CLASS.RECALL_ASSEMBLED]: 1.5,
        [EVIDENCE_CLASS.RECALL_PRODUCE]: 2,
      },
    },
    // Daily with speaking on: at most this many due words also get a recording [TRIAL].
    dailySpeakingCap: 5,
  },
  newLearning: {
    introBatchSize: 3, selectOptionCount: 4, matchPairCount: 4,
    // Chance that the first recall is typing, by word length; lengths flyReorder cannot take are always typing [TRIAL].
    recallTypingByLength: [{ maxLength: 5, weight: 0.7 }, { maxLength: 8, weight: 0.25 }],
    // Share of first recalls that are typing over the whole catalog, for time estimates [TRIAL].
    recallTypingShare: 0.6,
    // Wrong options are drawn at random from candidates within this shape distance of the closest ones.
    distractorShapeSlack: 0.35,
  },
  practice: {
    // Speaking mode: recordings per session [TRIAL].
    speakingTaskCap: 10,
    // Longer words get typing instead: tiles past this count render too small on the phone.
    flyReorderMaxTiles: 8,
    // Shorter words get typing instead: so few tiles give the answer away.
    flyReorderMinTiles: 4,
    // Retries after a wrong answer before the app moves on. match counts per left item; recording counts speech assessments.
    maxRetries: {
      [TEMPLATE.SELECT]: 1,
      [TEMPLATE.CLOZE_SELECT]: 1,
      [TEMPLATE.MATCH]: 1,
      [TEMPLATE.TYPING]: 2,
      [TEMPLATE.FLY_REORDER]: 2,
      [TEMPLATE.SURGERY]: 2,
      [TEMPLATE.RECORDING]: 2,
    },
  },
  priming: { windowTasks: 1 },
  // FSRS-6 (open-spaced-repetition defaults); desiredRetention and the bounds are [TRIAL].
  fsrs: {
    w: [
      0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
      1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
    ] as readonly number[],
    desiredRetention: 0.9,
    minIntervalHours: 12,
    maxIntervalDays: 90,
    minStability: 0.001,
    maxStability: 36_500,
    // First stability of a word passed with "I know this" instead of being taught.
    knownInitialDays: 7,
  },
  // Weight of one clean correct answer as memory evidence, by evidence class [TRIAL].
  memoryEvidence: {
    weights: {
      [EVIDENCE_CLASS.RECALL_PRODUCE]: 1,
      [EVIDENCE_CLASS.RECALL_ASSEMBLED]: 0.7,
      [EVIDENCE_CLASS.RECOGNIZE_CONTEXT]: 0.4,
      [EVIDENCE_CLASS.RECOGNIZE]: 0.3,
    },
    // A target-audio prompt is harder than text; never above the next class up.
    audioFactor: 1.2,
    // Weights assume this many choices; fewer choices are easier to guess.
    baseOptionCount: 4,
    // Fast clean recall earns Easy; thresholds scale with the answer's length.
    easy: {
      [EVIDENCE_CLASS.RECALL_PRODUCE]: { baseMs: 3_000, perUnitMs: 600 },
      [EVIDENCE_CLASS.RECALL_ASSEMBLED]: { baseMs: 2_500, perUnitMs: 500 },
    },
    maxElapsedMs: 30 * 60_000,
  },
  memory: { lightRetryAttempts: 2 },
  speech: {
    passAccuracy: 80,
    receiptTtlHours: 72,
    maxAudioBytes: 2 * 1024 * 1024,
    // Lowest score of each overall band; good starts at passAccuracy so the title never contradicts `passed`.
    bandFloors: { [PRONUNCIATION_BAND.EXCELLENT]: 90, [PRONUNCIATION_BAND.GOOD]: 80, [PRONUNCIATION_BAND.FAIR]: 60 },
    syllableGoodFloor: 80,
    // Azure bills whole seconds; a take is never counted as less than this.
    minBilledSeconds: 1,
    // Longer than the yearly quota window, so a yearly learner's usage is never purged early.
    usageRetentionDays: 400,
    // F0 is skipped this long after it refuses a take, so the next ones go straight to S0.
    freeTier: { timeoutMs: 6_000, throttledCooldownMs: 10_000, deniedCooldownMs: 3_600_000, failedCooldownMs: 30_000 },
  },
  // Speaking progress [TRIAL]: on-device fluent after this many passing sessions in a row;
  // Azure fluent at an EWMA score >= fluentScore over minScoredSessions, back to practicing below slipScore.
  speaking: { deviceFluentStreak: 2, scoreAlpha: 0.4, fluentScore: 85, slipScore: 75, minScoredSessions: 2 },
  weak: { lookbackDays: 30, minAttempts: 3 },
  // Scope completion and review load [TRIAL] until the simulation in docs/DECISIONS.md settles them.
  reviewLoad: {
    version: 'scope-review-trial-v1',
    // Above this many due words Home shows the backlog line, and an until_backlog_clear override ends at or below it.
    backlogStatusThreshold: 10,
    backlogPromptThreshold: 20,
    backlogRepromptMultiplier: 2,
    // Scope is "low" when it has fewer new words than this many weeks of sessions.
    scopeLowWeeks: 1,
    // Goal hint rows from the simulation; empty turns the hint off.
    routineEstimateTable: [] as readonly { newPerSession: number; daysUntilFullReview: number }[],
  },
  // Legacy: no new challenges are generated and nothing gates Daily; the Challenge Map replaces them.
  checkpoint: { defaultSessionsPerChallenge: 7, maxSessionsPerChallenge: 7 },
  // All-time chart: monthly points up to this span, then quarterly, then yearly.
  // New content reports per learner per rolling 24h; replays and duplicates are free.
  contentReport: { perDay: 20, noteMaxChars: 500, excerptMaxChars: 256 },
  // dailyChainMinutes: how soon after an all-review Daily's commit the app's follow-up new-words Daily is planned.
  learningHistory: { monthlyBucketsUpToMonths: 24, quarterlyBucketsUpToMonths: 120, dailyChainMinutes: 10 },
  // Year review, docs/FRONTEND_FLOW.md §20. Open from seasonOpensMonth of the year to seasonClosesMonth of the next (local).
  yearReview: {
    seasonOpensMonth: 12,
    seasonClosesMonth: 1,
    comebackMinForgets: 2,
    studyHoursMinSessions: 5,
    topTopics: 6,
    dayPartStartHours: { [DAY_PART.MORNING]: 5, [DAY_PART.AFTERNOON]: 12, [DAY_PART.EVENING]: 18, [DAY_PART.NIGHT]: 23 } as Record<DayPart, number>,
    // Edition (yearly look) per year; a year not listed uses its own number.
    editions: {} as Record<number, string>,
    cacheMaxEntries: 10_000,
  },
  // Word depth [TRIAL], docs/word-and-meaning.md. A Word is settled when every learned Meaning has stability ≥ senseUnlockStabilityDays,
  // mastered when every counted Meaning has stability ≥ masteryStabilityDays.
  wordProgress: { senseUnlockStabilityDays: 7, masteryStabilityDays: 21, maxExpansionsPerSession: 3 },
  // Auto mode [TRIAL], docs/word-and-meaning.md: a session length split into reviews, new words and expansions.
  // secondsPerStep are the starting pace; each learner's own pace replaces them (docs/adaptive-pacing.md).
  sessionBudget: {
    minuteOptions: [5, 10, 15] as readonly number[],
    reviewShareMax: 0.6,
    // New items a Daily always offers while scope or expansions remain, catching up or not.
    minNewItems: 1,
    maxNewWordsAuto: 20,
    secondsPerStep: {
      learnCard: 20,
      [TEMPLATE.SELECT]: 6,
      [TEMPLATE.CLOZE_SELECT]: 9,
      [TEMPLATE.TYPING]: 14,
      [TEMPLATE.FLY_REORDER]: 11,
      [TEMPLATE.RECORDING]: 12,
    },
  },
  // Per-learner pace [TRIAL], docs/adaptive-pacing.md. Bump `version` when any value changes.
  pace: {
    version: 'pace-trial-v3',
    // Each stored sum is multiplied by this before a session's sample is added.
    decay: 0.9,
    // How many samples the starting value counts as when blended with the learner's own.
    priorWeight: { reviewTasks: 10, newItems: 3, recallAttempts: 20, newWordsMeasured: 20, attendanceWeeks: 1 },
    prior: { reviewsPerNewWord: 4 },
    // A learn card takes about this many task transitions.
    cardTransitionUnits: 2,
    transitionSecondsPrior: 2,
    // Session wall time counts only when at most factor × task time + slack; otherwise the plan was fetched early.
    plausibleWall: { factor: 3, slackSeconds: 120 },
    upcomingDays: 7,
    attendanceDays: 28,
    // reviews_per_new_word: words learned between these many days ago, reviews in their first window.
    newWordCost: { windowDays: 30, maxAgeDays: 120 },
    // Measured recall below this slows new words. Lower than fsrs.desiredRetention: due words are scheduled at about 90%, but measured success runs lower.
    recallTarget: 0.8,
    recallSensitivity: 5,
    minRecallFactor: 0.25,
    // The chosen length is the ceiling: "light" only gives back what "heavy" took.
    loadFactor: { min: 0.5, max: 1 },
    loadStep: { [PERCEIVED_LOAD.LIGHT]: 1.1, [PERCEIVED_LOAD.RIGHT]: 1, [PERCEIVED_LOAD.HEAVY]: 0.7 },
    // When a Daily's results ask how heavy it felt: on a signal, never every session (docs/adaptive-pacing.md §4).
    loadAsk: {
      // The Nth Daily at a length asks.
      calibrationDailies: [2, 5],
      overrunFactor: 1.3,
      // While sessions are shortened, ask again after this many Dailies.
      shortenedRecheckDailies: 5,
      cooldownDays: 7,
      // Asked and left unanswered this many times in a row: only a new length asks again.
      maxSkips: 3,
      // Earlier Dailies read to decide; enough for every rule above.
      historyLimit: 40,
    },
  },
  journey: { defaultHistorySegments: 2, maxHistorySegments: 10, defaultFutureSegments: 1, maxFutureSegments: 3 },
  // Match Madness [TRIAL]: recognition practice only, never SRS or speaking progress. Bump `version` when any value changes.
  challenge: {
    version: 'match-madness-trial-v2',
    // Issued only to clients that list it in `boardRefills`; the rest get `together`. Needs visiblePairs >= 3.
    refill: BOARD_REFILL.STAGGERED,
    chapterNewMeaningCount: 12,
    chapterReviewMeaningCount: 3,
    // Bounds one candidate read; dedup by word and gloss only drops a few rows.
    candidateScanLimit: 500,
    timeLimitMs: 90_000,
    issuedRunTtlMinutes: 15,
    startedRunCommitTtlMinutes: 15,
    maxMatchEvents: 200,
    // Client elapsed time may run ahead of server time since start by at most this (network and clock jitter).
    clockSlackMs: 5_000,
    maxOccurrencesPerMeaning: 2,
    minMatchesBetweenRepeats: 3,
    eventsRetentionDays: 90,
    score: { match: 100, streakStep: 10, maxStreakSteps: 5, mistake: 20, perSecondLeft: 5 },
    // 1 star is any clear; a tier needs both its time and its mistake bound.
    levels: [
      { levelNo: 1, targetMatches: 8, visiblePairs: 3, coreCount: 8, useReview: false,
        stars: { two: { maxElapsedMs: 80_000, maxMistakes: 2 }, three: { maxElapsedMs: 60_000, maxMistakes: 0 } } },
      { levelNo: 2, targetMatches: 12, visiblePairs: 4, coreCount: 12, useReview: false,
        stars: { two: { maxElapsedMs: 80_000, maxMistakes: 3 }, three: { maxElapsedMs: 60_000, maxMistakes: 1 } } },
      { levelNo: 3, targetMatches: 16, visiblePairs: 5, coreCount: 12, useReview: true,
        stars: { two: { maxElapsedMs: 80_000, maxMistakes: 3 }, three: { maxElapsedMs: 65_000, maxMistakes: 1 } } },
    ],
  },
  // Puzzle challenge [TRIAL], docs/daily-challenge.md. hearts and reward are frozen into each plan. Bump `version` when any value changes.
  puzzle: {
    version: 'puzzle-trial-v3',
    minWords: 6,
    questions: { match: 6, stress: 4, spelling: 3, maxVowelSwaps: 2 },
    hearts: 3,
    visiblePairs: 4,
    // Stress questions heard before answering, from the first: all of them. Only the wager shows the word instead.
    heardFirst: 4,
    reward: { pieces: 1, wagerPieces: 2 },
    // errorWeights: how often a wager word carries 1, 2 or 3 wrong letters.
    wager: { minSyllables: 2, minLetters: 6, errorWeights: { 1: 25, 2: 50, 3: 25 } },
    traySize: 3,
    maxEvents: 60,
    // Square pictures, sharp enough to save and share.
    image: { minPixels: 2048, maxBytes: 15 * 1024 * 1024 },
    poolScanLimit: 500,
    unlockScanLimit: 50,
    eventsRetentionDays: 90,
  },
  // A level passes at this ratio; the result is the highest level with every level below it passed too.
  placement: { questionsPerLevel: 4, minCorrectRatio: 0.75 },
  // Level collections in the catalog [TRIAL]. levelRangeMinShare: a level joins "A1–C2" only with this share of the
  // collection's levelled words. Featured topics: the ones most typical of a level, each with at least minWords there.
  catalog: { levelRangeMinShare: 0.02, featuredTopicsPerLevel: 3, featuredTopicMinWords: 5, totalsCacheMinutes: 5 },
  // Per client IP. Generous because carrier NAT puts many learners behind one address.
  rateLimit: {
    public: { max: 60, windowSeconds: 60 },
    auth: { max: 20, windowSeconds: 60 },
  },
  // Ranking & Tier v1.2 [TRIAL]: none of these is approved for launch. Bump a version when its values change.
  lp: {
    version: 'lp_effort_trial_v1',
    newMeaningLP: 5,
    dueReviewLP: 4,
    extraPracticeLP: 1,
    maxNewCustomMeaningsPerUtcDay: 5,
    minDueAwardGapHours: 20,
    maxDueAwardsPerMeaningRolling7d: 3,
    dueAwardWindowDays: 7,
    maxExtraPracticeLPPerUtcDay: 10,
    minQualifiedDayLP: 5,
  },
  tier: {
    // Tier depends on lifetime LP only. Active days are still counted (and sent) but gate nothing:
    // minActiveDays 0 everywhere. The daily `raiseTiers` lifts learners the old day rule held back.
    version: 'tier_lifetime_lp_v2',
    levels: [
      { level: 1, key: TIER_KEY.FIRST_STEPS, minLifetimeLP: 40, minActiveDays: 0 },
      { level: 2, key: TIER_KEY.IN_MOTION, minLifetimeLP: 180, minActiveDays: 0 },
      { level: 3, key: TIER_KEY.BUILDING_UP, minLifetimeLP: 600, minActiveDays: 0 },
      { level: 4, key: TIER_KEY.STEADY_EFFORT, minLifetimeLP: 1_500, minActiveDays: 0 },
      { level: 5, key: TIER_KEY.COMMITTED, minLifetimeLP: 4_000, minActiveDays: 0 },
      { level: 6, key: TIER_KEY.DEDICATED, minLifetimeLP: 9_000, minActiveDays: 0 },
      { level: 7, key: TIER_KEY.LASTING_MARK, minLifetimeLP: 20_000, minActiveDays: 0 },
    ],
  },
  /** Different Words learned that the results screen celebrates: the first few, then every thousand. */
  wordMilestones: { first: [50, 100, 250, 500], every: 1_000 },
  ranking: {
    version: 'ranking_v1',
    topLimit: 100,
    aroundRadius: 5,
    // Exact rank only inside this many; the count that proves it scans at most this many rows.
    exactRankLimit: 1_000,
    historyWeeks: 8,
    histogram: { fineStep: 10, fineUntil: 2_000, coarseStep: 100 },
    weekCloseDelayMinutes: 10,
    usernameChangeDays: 30,
    reportsPerUtcDay: 10,
  },
  // Admin bulk TTS: ElevenLabs allows 2 requests at once on the free plan (more on paid ones).
  audio: { maxBatchSize: 50, defaultBatchSize: 20, ttsConcurrency: 2, maxRefreshBatch: 200, maxUploadBytes: 5 * 1024 * 1024 },
  customWords: { maxRoadmapWords: 500, dailyLookups: 30, maxTextLength: 64, maxContextLength: 200, maxMeaningsPerWord: 8, maxSensesPerDraft: 3, jobRetry: { baseMs: 5 * 60_000, maxMs: 24 * 3_600_000, maxAttempts: 10, maxErrorLength: 500 } },
} as const;

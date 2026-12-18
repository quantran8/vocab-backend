export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

export const TEMPLATE = {
  SELECT: 'select',
  MATCH: 'match',
  CLOZE_SELECT: 'cloze_select',
  TYPING: 'typing',
  FLY_REORDER: 'fly_reorder',
  SURGERY: 'surgery',
  RECORDING: 'recording',
} as const;
export type Template = (typeof TEMPLATE)[keyof typeof TEMPLATE];
export const TEMPLATES = Object.values(TEMPLATE);

export const VARIANT = {
  GLOSS: 'gloss',
  REVERSE_GLOSS: 'reverse_gloss',
  MEANING_CLASH: 'meaning_clash',
  PHONETIC_CHOICE: 'phonetic_choice',
  STRESS_CHOICE: 'stress_choice',
  MEANING_PAIRS: 'meaning_pairs',
  WORD_PAIRS: 'word_pairs',
  SINGLE_BLANK: 'single_blank',
  CONTEXT_MEANING: 'context_meaning',
  MEANING_RECALL: 'meaning_recall',
  TRANSCRIPTION: 'transcription',
  SPELLING_RECALL: 'spelling_recall',
  FIX_SPELLING: 'fix_spelling',
  SCRIPTED_PRONUNCIATION: 'scripted_pronunciation',
} as const;
export type Variant = (typeof VARIANT)[keyof typeof VARIANT];
export const VARIANTS = Object.values(VARIANT);

export const TEMPLATE_VARIANTS: Record<Template, readonly Variant[]> = {
  [TEMPLATE.SELECT]: [VARIANT.GLOSS, VARIANT.REVERSE_GLOSS, VARIANT.MEANING_CLASH, VARIANT.PHONETIC_CHOICE, VARIANT.STRESS_CHOICE],
  [TEMPLATE.MATCH]: [VARIANT.MEANING_PAIRS, VARIANT.WORD_PAIRS],
  [TEMPLATE.CLOZE_SELECT]: [VARIANT.SINGLE_BLANK, VARIANT.CONTEXT_MEANING],
  [TEMPLATE.TYPING]: [VARIANT.MEANING_RECALL, VARIANT.TRANSCRIPTION],
  [TEMPLATE.FLY_REORDER]: [VARIANT.SPELLING_RECALL, VARIANT.TRANSCRIPTION],
  [TEMPLATE.SURGERY]: [VARIANT.FIX_SPELLING],
  [TEMPLATE.RECORDING]: [VARIANT.SCRIPTED_PRONUNCIATION],
};

// How much a correct answer proves the learner remembers a Meaning; same-nature templates share a class (match is a select).
export const EVIDENCE_CLASS = {
  RECALL_PRODUCE: 'recall_produce',
  RECALL_ASSEMBLED: 'recall_assembled',
  RECOGNIZE_CONTEXT: 'recognize_context',
  RECOGNIZE: 'recognize',
} as const;
export type EvidenceClass = (typeof EVIDENCE_CLASS)[keyof typeof EVIDENCE_CLASS];

/** Variants absent here test sound or spelling, not meaning, and give no memory evidence. */
export const CLASS_BY_VARIANT: Partial<Record<Variant, EvidenceClass>> = {
  [VARIANT.MEANING_RECALL]: EVIDENCE_CLASS.RECALL_PRODUCE,
  [VARIANT.SPELLING_RECALL]: EVIDENCE_CLASS.RECALL_ASSEMBLED,
  [VARIANT.SINGLE_BLANK]: EVIDENCE_CLASS.RECOGNIZE_CONTEXT,
  [VARIANT.CONTEXT_MEANING]: EVIDENCE_CLASS.RECOGNIZE_CONTEXT,
  [VARIANT.GLOSS]: EVIDENCE_CLASS.RECOGNIZE,
  [VARIANT.REVERSE_GLOSS]: EVIDENCE_CLASS.RECOGNIZE,
  [VARIANT.MEANING_CLASH]: EVIDENCE_CLASS.RECOGNIZE,
  [VARIANT.MEANING_PAIRS]: EVIDENCE_CLASS.RECOGNIZE,
  [VARIANT.WORD_PAIRS]: EVIDENCE_CLASS.RECOGNIZE,
};

export const PART_OF_SPEECH = {
  NOUN: 'noun',
  VERB: 'verb',
  ADJECTIVE: 'adjective',
  ADVERB: 'adverb',
  PRONOUN: 'pronoun',
  PREPOSITION: 'preposition',
  CONJUNCTION: 'conjunction',
  INTERJECTION: 'interjection',
  PHRASAL_VERB: 'phrasal_verb',
} as const;
export type PartOfSpeech = (typeof PART_OF_SPEECH)[keyof typeof PART_OF_SPEECH];
export const PARTS_OF_SPEECH = Object.values(PART_OF_SPEECH);

export const PROMPT_TYPE = { TEXT: 'text', AUDIO: 'audio' } as const;
export type PromptType = (typeof PROMPT_TYPE)[keyof typeof PROMPT_TYPE];

export const SESSION_MODE = {
  DAILY: 'daily',
  CHECKPOINT_CHALLENGE: 'checkpoint_challenge',
  RANDOM_PRACTICE: 'random_practice',
  WEAK_WORDS_PRACTICE: 'weak_words_practice',
  SPEAKING_PRACTICE: 'speaking_practice',
} as const;
export type SessionMode = (typeof SESSION_MODE)[keyof typeof SESSION_MODE];
export const SESSION_MODES = Object.values(SESSION_MODE);

export const SESSION_STATUS = { ISSUED: 'issued', COMMITTED: 'committed', EXPIRED: 'expired' } as const;
export type SessionStatus = (typeof SESSION_STATUS)[keyof typeof SESSION_STATUS];

export const TASK_PHASE = {
  DUE_REVIEW: 'due_review',
  NEW_PRACTICE: 'new_practice',
  // Optional recall before a Learn card: answered unaided, the word is learned without teaching.
  KNOWN_CHECK: 'known_check',
  CHECKPOINT_CHALLENGE: 'checkpoint_challenge',
  RANDOM_PRACTICE: 'random_practice',
  WEAK_WORDS_PRACTICE: 'weak_words_practice',
  SPEAKING_PRACTICE: 'speaking_practice',
} as const;
export type TaskPhase = (typeof TASK_PHASE)[keyof typeof TASK_PHASE];

export const MEMORY_SIGNAL = {
  UNAIDED_RECALL: 'unaided_recall',
  ASSISTED_RECALL: 'assisted_recall',
  FAILED_RECALL: 'failed_recall',
  RECOGNITION_SUCCESS: 'recognition_success',
  FAILED_RECOGNITION: 'failed_recognition',
} as const;
export type MemorySignal = (typeof MEMORY_SIGNAL)[keyof typeof MEMORY_SIGNAL];

// FSRS ratings; the numeric grade the formulas use is FSRS_GRADE_VALUE.
export const FSRS_GRADE = { AGAIN: 'again', HARD: 'hard', GOOD: 'good', EASY: 'easy' } as const;
export type FsrsGrade = (typeof FSRS_GRADE)[keyof typeof FSRS_GRADE];
export const FSRS_GRADE_VALUE: Record<FsrsGrade, 1 | 2 | 3 | 4> = {
  [FSRS_GRADE.AGAIN]: 1, [FSRS_GRADE.HARD]: 2, [FSRS_GRADE.GOOD]: 3, [FSRS_GRADE.EASY]: 4,
};

// Task-type labels on the results sheet; memory itself is FSRS's job.
export const SKILL = {
  LISTENING: 'listening',
  SPEAKING: 'speaking',
  SPELLING: 'spelling',
} as const;
export type Skill = (typeof SKILL)[keyof typeof SKILL];

// `not_tried` means the learner has no row; it is never stored.
export const SPEAKING_STATUS = { NOT_TRIED: 'not_tried', PRACTICING: 'practicing', FLUENT: 'fluent' } as const;
export type SpeakingStatus = (typeof SPEAKING_STATUS)[keyof typeof SPEAKING_STATUS];
export type StoredSpeakingStatus = Exclude<SpeakingStatus, typeof SPEAKING_STATUS.NOT_TRIED>;

/** How a recording was graded: a transcript on the device (pass/fail) or an Azure score. */
export const SPEAKING_METHOD = { DEVICE: 'device', AZURE: 'azure' } as const;
export type SpeakingMethod = (typeof SPEAKING_METHOD)[keyof typeof SPEAKING_METHOD];

export const SPEAKING_CHANGE = { BECAME_FLUENT: 'became_fluent', SLIPPED: 'slipped' } as const;
export type SpeakingChange = (typeof SPEAKING_CHANGE)[keyof typeof SPEAKING_CHANGE];

/** Why a practice answer is left out of the results groups: it says nothing about the learner. */
export const PRACTICE_EXCLUDED_REASON = { INVALID_RECORDING: 'invalid_recording', UNAVAILABLE: 'unavailable' } as const;
export type PracticeExcludedReason = (typeof PRACTICE_EXCLUDED_REASON)[keyof typeof PRACTICE_EXCLUDED_REASON];

export const VALIDITY = { VALID: 'valid', INVALID: 'invalid' } as const;
export type Validity = (typeof VALIDITY)[keyof typeof VALIDITY];

// Recording score bands the app colours by; thresholds in POLICY.speech.
export const PRONUNCIATION_BAND = { EXCELLENT: 'excellent', GOOD: 'good', FAIR: 'fair', POOR: 'poor' } as const;
export type PronunciationBand = (typeof PRONUNCIATION_BAND)[keyof typeof PRONUNCIATION_BAND];

export const SYLLABLE_BAND = { GOOD: 'good', POOR: 'poor' } as const;
export type SyllableBand = (typeof SYLLABLE_BAND)[keyof typeof SYLLABLE_BAND];

export const DELIVERY_MODE = { AUDIO: 'audio', FALLBACK: 'fallback', NONE: 'none' } as const;
export type DeliveryMode = (typeof DELIVERY_MODE)[keyof typeof DELIVERY_MODE];

export const EVENT_ACTION = {
  SUBMIT: 'submit',
  PAIR: 'pair',
  TAP_TILE: 'tap_tile',
  REMOVE_TILE: 'remove_tile',
  MOVE_TILE: 'move_tile',
  HINT: 'hint',
  REVEAL: 'reveal',
  ASSESSED: 'assessed',
  UNAVAILABLE: 'unavailable',
  TRANSCRIBED: 'transcribed',
} as const;
export type EventAction = (typeof EVENT_ACTION)[keyof typeof EVENT_ACTION];

// What a task proves, independent of template and prompt modality (AR-15).
export const ASSESSMENT_INTENT = {
  MEANING_RECOGNITION: 'meaning_recognition',
  MEANING_RECALL: 'meaning_recall',
  TRANSCRIPTION: 'transcription',
  SOUND_DISCRIMINATION: 'sound_discrimination',
  SPELLING_REPAIR: 'spelling_repair',
  PRONUNCIATION: 'pronunciation',
  PAIRING: 'pairing',
} as const;
export type AssessmentIntent = (typeof ASSESSMENT_INTENT)[keyof typeof ASSESSMENT_INTENT];

export const OUTCOME = {
  CORRECT: 'correct',
  INCORRECT: 'incorrect',
  CORRECTED_AFTER_RETRY: 'corrected_after_retry',
  REVEALED: 'revealed',
  ASSESSED_PASSED: 'assessed_passed',
  ASSESSED_FAILED: 'assessed_failed',
  INVALID: 'invalid',
  UNAVAILABLE: 'unavailable',
} as const;
export type Outcome = (typeof OUTCOME)[keyof typeof OUTCOME];

// Commit summary groups (results screen). Values are the JSON keys of `summary.*.groups`, so they stay camelCase.
export const REVIEW_GROUP = { SOLID: 'solid', SHAKY: 'shaky', RELEARN: 'relearn' } as const;
export type ReviewGroup = (typeof REVIEW_GROUP)[keyof typeof REVIEW_GROUP];
export const REVIEW_GROUPS = Object.values(REVIEW_GROUP);

export const NEW_WORD_GROUP = { SMOOTH: 'smooth', RETRIED: 'retried', REVEALED: 'revealed', KNOWN: 'known' } as const;
export type NewWordGroup = (typeof NEW_WORD_GROUP)[keyof typeof NEW_WORD_GROUP];
export const NEW_WORD_GROUPS = Object.values(NEW_WORD_GROUP);

export const PRACTICE_GROUP = { CLEAN: 'clean', HELPED: 'helped', MISSED: 'missed' } as const;
export type PracticeGroup = (typeof PRACTICE_GROUP)[keyof typeof PRACTICE_GROUP];
export const PRACTICE_GROUPS = Object.values(PRACTICE_GROUP);

/** Why a word landed in a weaker group: the answer that decided it. Shown per word on the results sheet. */
export const RESULT_CAUSE = {
  HINTED: 'hinted',
  RETRIED: 'retried',
  PRIMED: 'primed',
  REVEALED: 'revealed',
  OUT_OF_TRIES: 'out_of_tries',
  WRONG_CHOICE: 'wrong_choice',
  NOT_PASSED: 'not_passed',
} as const;
export type ResultCause = (typeof RESULT_CAUSE)[keyof typeof RESULT_CAUSE];

export const CONTENT_STATUS = { DRAFT: 'draft', PUBLISHED: 'published', ARCHIVED: 'archived' } as const;
export type ContentStatus = (typeof CONTENT_STATUS)[keyof typeof CONTENT_STATUS];
export const EDITORIAL_STATE = { DRAFT: 'draft', APPROVED: 'approved' } as const;
export type EditorialState = (typeof EDITORIAL_STATE)[keyof typeof EDITORIAL_STATE];
export const ITEM_STATUS = { DRAFT: 'draft', APPROVED: 'approved', PUBLISHED: 'published', RETIRED: 'retired' } as const;
export type ItemStatus = (typeof ITEM_STATUS)[keyof typeof ITEM_STATUS];
export const CHECKPOINT_STATE = { AVAILABLE: 'available', COMPLETED: 'completed' } as const;
export type CheckpointState = (typeof CHECKPOINT_STATE)[keyof typeof CHECKPOINT_STATE];

export const JOURNEY_NODE_TYPE = { LEARNING: 'learning', REVIEW: 'review' } as const;
export type JourneyNodeType = (typeof JOURNEY_NODE_TYPE)[keyof typeof JOURNEY_NODE_TYPE];
export const JOURNEY_NODE_STATE = { LOCKED: 'locked', CURRENT: 'current', COMPLETED: 'completed' } as const;
export type JourneyNodeState = (typeof JOURNEY_NODE_STATE)[keyof typeof JOURNEY_NODE_STATE];
export const JOURNEY_SEGMENT_STATUS = { COMPLETED: 'completed', ACTIVE: 'active', PREVIEW: 'preview' } as const;
export type JourneySegmentStatus = (typeof JOURNEY_SEGMENT_STATUS)[keyof typeof JOURNEY_SEGMENT_STATUS];

export const HISTORY_PERIOD = { WEEK: 'week', MONTH: 'month', ALL: 'all' } as const;
export type HistoryPeriod = (typeof HISTORY_PERIOD)[keyof typeof HISTORY_PERIOD];
export const HISTORY_PERIODS = Object.values(HISTORY_PERIOD);
export const HISTORY_BUCKET = { DAY: 'day', MONTH: 'month', QUARTER: 'quarter', YEAR: 'year' } as const;
export type HistoryBucket = (typeof HISTORY_BUCKET)[keyof typeof HISTORY_BUCKET];
/** `topicId` filter of the journey's word list for words learned outside any Topic. */
export const JOURNEY_TOPIC_FILTER = { NONE: 'none' } as const;
/** Year review study-hours buckets; their start hours are POLICY.yearReview.dayPartStartHours. */
export const DAY_PART = { MORNING: 'morning', AFTERNOON: 'afternoon', EVENING: 'evening', NIGHT: 'night' } as const;
export type DayPart = (typeof DAY_PART)[keyof typeof DAY_PART];

export const CONTENT_REPORT_SOURCE = { LEARN_CARD: 'learn_card', PRACTICE_TASK: 'practice_task', WORD_DETAIL: 'word_detail' } as const;
export type ContentReportSource = (typeof CONTENT_REPORT_SOURCE)[keyof typeof CONTENT_REPORT_SOURCE];
export const CONTENT_REPORT_REASON = {
  INCORRECT_MEANING: 'incorrect_meaning',
  INCORRECT_DEFINITION: 'incorrect_definition',
  INCORRECT_EXAMPLE: 'incorrect_example',
  ANSWER_SHOULD_BE_ACCEPTED: 'answer_should_be_accepted',
  INCORRECT_QUESTION: 'incorrect_question',
  AUDIO_ISSUE: 'audio_issue',
  OTHER: 'other',
} as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASON)[keyof typeof CONTENT_REPORT_REASON];
export const CONTENT_REPORT_REASONS = Object.values(CONTENT_REPORT_REASON);
export const CONTENT_REPORT_STATUS = { PENDING: 'pending', UNDER_REVIEW: 'under_review', RESOLVED: 'resolved', DISMISSED: 'dismissed' } as const;
export type ContentReportStatus = (typeof CONTENT_REPORT_STATUS)[keyof typeof CONTENT_REPORT_STATUS];
export const CONTENT_REPORT_STATUSES = Object.values(CONTENT_REPORT_STATUS);
export const CONTENT_REPORT_SORT = { OLDEST: 'oldest', MOST_REPORTED: 'most_reported' } as const;

export const GAME_MODE = { MATCH_MADNESS: 'match_madness' } as const;
export type GameMode = (typeof GAME_MODE)[keyof typeof GAME_MODE];
export const CHALLENGE_ROLE = { CORE: 'core', REVIEW: 'review' } as const;
export type ChallengeRole = (typeof CHALLENGE_ROLE)[keyof typeof CHALLENGE_ROLE];
export const CHALLENGE_RUN_STATUS = {
  ISSUED: 'issued', STARTED: 'started', COMMITTED: 'committed', ABANDONED: 'abandoned', EXPIRED: 'expired',
} as const;
export type ChallengeRunStatus = (typeof CHALLENGE_RUN_STATUS)[keyof typeof CHALLENGE_RUN_STATUS];
export const CHALLENGE_OPEN_STATUSES = [CHALLENGE_RUN_STATUS.ISSUED, CHALLENGE_RUN_STATUS.STARTED] as const;
export const CHALLENGE_ENDED_REASON = { GOAL_REACHED: 'goal_reached', TIME_UP: 'time_up', QUIT: 'quit' } as const;
export type ChallengeEndedReason = (typeof CHALLENGE_ENDED_REASON)[keyof typeof CHALLENGE_ENDED_REASON];
export const CHALLENGE_EVENT_TYPE = { MATCH: 'match' } as const;
export const CHALLENGE_OUTCOME = { CLEARED: 'cleared', FAILED: 'failed', QUIT: 'quit' } as const;
export type ChallengeOutcome = (typeof CHALLENGE_OUTCOME)[keyof typeof CHALLENGE_OUTCOME];
export const CHALLENGE_CHAPTER_STATE = { ACTIVE: 'active', COMPLETED: 'completed', CONTENT_UNAVAILABLE: 'content_unavailable' } as const;
export type ChallengeChapterState = (typeof CHALLENGE_CHAPTER_STATE)[keyof typeof CHALLENGE_CHAPTER_STATE];
export const CHALLENGE_NEXT_CHAPTER_STATE = { LOCKED: 'locked', NEEDS_VOCABULARY: 'needs_vocabulary', READY: 'ready' } as const;
export type ChallengeNextChapterState = (typeof CHALLENGE_NEXT_CHAPTER_STATE)[keyof typeof CHALLENGE_NEXT_CHAPTER_STATE];
export const CHALLENGE_LEVEL_STATE = { LOCKED: 'locked', AVAILABLE: 'available', CLEARED: 'cleared' } as const;
export type ChallengeLevelState = (typeof CHALLENGE_LEVEL_STATE)[keyof typeof CHALLENGE_LEVEL_STATE];
export const CHALLENGE_UNLOCK = { LEVEL: 'level', CHAPTER_READY: 'chapter_ready', NEEDS_VOCABULARY: 'needs_vocabulary', NONE: 'none' } as const;
export type ChallengeUnlock = (typeof CHALLENGE_UNLOCK)[keyof typeof CHALLENGE_UNLOCK];
export const CHALLENGE_NEXT_ACTION = { PLAY_NEXT_LEVEL: 'play_next_level', OPEN_MAP: 'open_map', LEARN_MORE: 'learn_more', RETRY: 'retry' } as const;
export type ChallengeNextAction = (typeof CHALLENGE_NEXT_ACTION)[keyof typeof CHALLENGE_NEXT_ACTION];
export const TILE_SIDE = { WORD: 'word', MEANING: 'meaning' } as const;
export type TileSide = (typeof TILE_SIDE)[keyof typeof TILE_SIDE];
/** How Match Madness refills the board; frozen in each plan (FRONTEND_FLOW 12.3). */
export const BOARD_REFILL = { TOGETHER: 'together', STAGGERED: 'staggered' } as const;
export type BoardRefill = (typeof BOARD_REFILL)[keyof typeof BOARD_REFILL];

export const PUZZLE_STAGE = { MATCH: 'match', STRESS: 'stress', SPELLING: 'spelling' } as const;
export type PuzzleStage = (typeof PUZZLE_STAGE)[keyof typeof PUZZLE_STAGE];
export const PUZZLE_KIND = { ...PUZZLE_STAGE, WAGER: 'wager' } as const;
export type PuzzleKind = (typeof PUZZLE_KIND)[keyof typeof PUZZLE_KIND];
export const PUZZLE_EVENT_TYPE = {
  ...PUZZLE_KIND, WAGER_LETTER: 'wager_letter', WAGER_WORD_DONE: 'wager_word_done', WAGER_STRESS: 'wager_stress',
} as const;
export const PUZZLE_ATTEMPT_KIND = { FIRST: 'first', REPLAY: 'replay' } as const;
export type PuzzleAttemptKind = (typeof PUZZLE_ATTEMPT_KIND)[keyof typeof PUZZLE_ATTEMPT_KIND];
export const PUZZLE_ATTEMPT_STATUS = { ISSUED: 'issued', COMMITTED: 'committed' } as const;
export type PuzzleAttemptStatus = (typeof PUZZLE_ATTEMPT_STATUS)[keyof typeof PUZZLE_ATTEMPT_STATUS];
export const PUZZLE_REPLAY_GRANT = { NOT_REQUIRED: 'not_required', AD: 'ad', AD_UNAVAILABLE: 'ad_unavailable' } as const;
export type PuzzleReplayGrant = (typeof PUZZLE_REPLAY_GRANT)[keyof typeof PUZZLE_REPLAY_GRANT];
export const PUZZLE_OUTCOME = { OUT_OF_HEARTS: 'out_of_hearts', CLEARED: 'cleared', WAGER_WON: 'wager_won', WAGER_LOST: 'wager_lost' } as const;
export type PuzzleOutcome = (typeof PUZZLE_OUTCOME)[keyof typeof PUZZLE_OUTCOME];
export const PUZZLE_STATE = { HIDDEN: 'hidden', PIECE: 'piece', READY: 'ready', REPLAY: 'replay', LOCKED: 'locked', WAITING: 'waiting' } as const;
export type PuzzleState = (typeof PUZZLE_STATE)[keyof typeof PUZZLE_STATE];
/** Languages the apps ship in; every puzzle picture is named in each. */
export const APP_LANGUAGES = ['vi', 'en', 'hi', 'es', 'ja', 'pt', 'ko', 'zh', 'th', 'ar', 'id'] as const;
export type AppLanguage = (typeof APP_LANGUAGES)[number];
/** The apps ship one cut template per size. */
export const PUZZLE_PIECE_COUNTS = [5, 8, 10, 15] as const;

export const ADMIN_ROLE = { EDITOR: 'editor', ADMIN: 'admin' } as const;
export const ADMIN_ROLES = [ADMIN_ROLE.EDITOR, ADMIN_ROLE.ADMIN] as const;
export const ASSIGNABLE_ROLES = [ADMIN_ROLE.EDITOR] as const;

export const MEANING_ORIGIN = { CURATED: 'curated', AI_GENERATED: 'ai_generated' } as const;
/** How central a Meaning is to its Word; NULL in the DB counts as COMMON. */
export const SENSE_TIER = { CORE: 'core', COMMON: 'common', PERIPHERAL: 'peripheral' } as const;
export type SenseTier = (typeof SENSE_TIER)[keyof typeof SENSE_TIER];
export const SENSE_TIERS = Object.values(SENSE_TIER);
/** A new-learning item: the first Meaning of an unknown Word, or a further Meaning of a known one. */
export const NEW_ITEM_KIND = { NEW_WORD: 'new_word', EXPANSION: 'expansion' } as const;
export type NewItemKind = (typeof NEW_ITEM_KIND)[keyof typeof NEW_ITEM_KIND];
export type MeaningOrigin = (typeof MEANING_ORIGIN)[keyof typeof MEANING_ORIGIN];

export const LEXICAL_DRAFT_KIND = { WORD: 'word', MEANING: 'meaning', TRANSLATION: 'translation' } as const;
export type LexicalDraftKind = (typeof LEXICAL_DRAFT_KIND)[keyof typeof LEXICAL_DRAFT_KIND];

export const CUSTOM_WORD_LOOKUP_RESULT = {
  EXISTING: 'existing',
  DRAFT: 'draft',
  NEW_MEANING_DRAFT: 'new_meaning_draft',
  INVALID: 'invalid',
} as const;

export const CUSTOM_MEANING_STATUS = { AVAILABLE: 'available', TRANSLATION_DRAFT: 'translation_draft', UNAVAILABLE: 'unavailable' } as const;
export type CustomMeaningStatus = (typeof CUSTOM_MEANING_STATUS)[keyof typeof CUSTOM_MEANING_STATUS];

export const AI_MEANING_SCOPE = { ALL: 'all', SHARED: 'shared', PRIVATE: 'private' } as const;
export type AiMeaningScope = (typeof AI_MEANING_SCOPE)[keyof typeof AI_MEANING_SCOPE];

export const PERSONAL_COLLECTION_SLUG = 'personal';
/** How a Collection is divided: by the learner's vocabulary level (the whole Collection is the scope) or by chosen topics. */
export const ORGANIZED_BY = { LEVEL: 'level', TOPIC: 'topic' } as const;
export type OrganizedBy = (typeof ORGANIZED_BY)[keyof typeof ORGANIZED_BY];
export const ORGANIZED_BY_VALUES = Object.values(ORGANIZED_BY);

export const SCOPE_STATUS = { OK: 'ok', LOW: 'low', EXHAUSTED: 'exhausted' } as const;
export type ScopeStatus = (typeof SCOPE_STATUS)[keyof typeof SCOPE_STATUS];

/** Why a daily session has fewer new words than the goal. CHECKPOINT_GATE is reserved: nothing gates Daily yet. */
export const NEW_WORD_REASON = {
  GOAL: 'goal',
  USER_OVERRIDE: 'user_override',
  AUTO_BALANCED: 'auto_balanced',
  CHECKPOINT_GATE: 'checkpoint_gate',
  SCOPE_LIMITED: 'scope_limited',
  SCOPE_EXHAUSTED: 'scope_exhausted',
  REVIEW_ONLY: 'review_only',
  // Free tier: the learner has used every new word it allows.
  FREE_LIMIT: 'free_limit',
} as const;
export type NewWordReason = (typeof NEW_WORD_REASON)[keyof typeof NEW_WORD_REASON];
export type WithheldReason = Exclude<NewWordReason, typeof NEW_WORD_REASON.GOAL>;

export const NEW_WORD_OVERRIDE_MODE = { UNTIL_DATE: 'until_date', UNTIL_BACKLOG_CLEAR: 'until_backlog_clear' } as const;
export type NewWordOverrideMode = (typeof NEW_WORD_OVERRIDE_MODE)[keyof typeof NEW_WORD_OVERRIDE_MODE];
export const NEW_WORD_OVERRIDE_MODES = Object.values(NEW_WORD_OVERRIDE_MODE);

/** Daily sizing: AUTO splits a session length (user_settings.session_minutes), FIXED keeps daily_new_word_goal. */
export const SESSION_SIZE_MODE = { AUTO: 'auto', FIXED: 'fixed' } as const;
export type SessionSizeMode = (typeof SESSION_SIZE_MODE)[keyof typeof SESSION_SIZE_MODE];

/** Why the pace allows this many new items (docs/adaptive-pacing.md §3). */
export const PACE_REASON = { STEADY: 'steady', CATCHING_UP: 'catching_up', RECALL_BELOW_TARGET: 'recall_below_target' } as const;
export type PaceReason = (typeof PACE_REASON)[keyof typeof PACE_REASON];

/** The learner's one-tap answer after a Daily (docs/adaptive-pacing.md §4). */
export const PERCEIVED_LOAD = { LIGHT: 'light', RIGHT: 'right', HEAVY: 'heavy' } as const;
export type PerceivedLoad = (typeof PERCEIVED_LOAD)[keyof typeof PERCEIVED_LOAD];
export const PERCEIVED_LOADS = Object.values(PERCEIVED_LOAD);

/** Why a Daily's results ask how heavy it felt (docs/adaptive-pacing.md §4). */
export const LOAD_ASK_REASON = {
  CALIBRATION: 'calibration',
  OVERRUN: 'overrun',
  ABANDONED: 'abandoned',
  SHORTENED: 'shortened',
} as const;
export type LoadAskReason = (typeof LOAD_ASK_REASON)[keyof typeof LOAD_ASK_REASON];

export const NEW_WORDS_BLOCKED_REASON = { SCOPE_EXHAUSTED: 'scope_exhausted', CHECKPOINT_GATE: 'checkpoint_gate' } as const;
export type NewWordsBlockedReason = (typeof NEW_WORDS_BLOCKED_REASON)[keyof typeof NEW_WORDS_BLOCKED_REASON];

export const PLAN_VERSION = 'plan-v0.4';
export const EVALUATOR_VERSION = 'eval-v0.4';
export const SCHEDULER_VERSION = 'fsrs6-weighted-v1';
export const EVENT_SCHEMA_VERSION = 1;

export const DEFAULT_LOCALE = 'vi-VN';
/** Every uiLocale the app ships; learning content must exist in all of them. Markets: iOS LOCALIZATION_MARKETS.md. */
export const APP_LOCALES = ['vi-VN', 'en-US', 'hi-IN', 'es-MX', 'ja-JP', 'pt-BR', 'ko-KR', 'zh-CN', 'zh-TW', 'th-TH', 'ar-SA', 'id-ID'] as const;

/** Requests per client IP share one counter per bucket (POLICY.rateLimit). */
export const RATE_LIMIT_BUCKET = { PUBLIC: 'public', AUTH: 'auth' } as const;
export type RateLimitBucket = (typeof RATE_LIMIT_BUCKET)[keyof typeof RATE_LIMIT_BUCKET];
export const DEFAULT_ACCENT = 'en-US';
// Rows of the `locales` and `languages` tables (drizzle/0042_data_integrity.sql); add both together.
export const ACCENT_LOCALES = [DEFAULT_ACCENT, 'en-GB'] as const;
export const LEARNING_LANGUAGE = 'en';
export const LEARNING_LANGUAGES = [LEARNING_LANGUAGE] as const;

// Ranking & Tier v1.2: LP ledger, lifetime Tier, opt-in weekly ranking. See memory ranking-tier.
export const LP_AWARD_TYPE = {
  NEW_MEANING_COMPLETED: 'new_meaning_completed',
  DUE_REVIEW_COMPLETED: 'due_review_completed',
  EXTRA_PRACTICE_COMPLETED: 'extra_practice_completed',
} as const;
export type LpAwardType = (typeof LP_AWARD_TYPE)[keyof typeof LP_AWARD_TYPE];

export const CONTENT_PROVENANCE = { CATALOG: 'catalog', CUSTOM_OWNED: 'custom_owned' } as const;
export type ContentProvenance = (typeof CONTENT_PROVENANCE)[keyof typeof CONTENT_PROVENANCE];

export const TIER_KEY = {
  FIRST_STEPS: 'first_steps',
  IN_MOTION: 'in_motion',
  BUILDING_UP: 'building_up',
  STEADY_EFFORT: 'steady_effort',
  COMMITTED: 'committed',
  DEDICATED: 'dedicated',
  LASTING_MARK: 'lasting_mark',
} as const;
export type TierKey = (typeof TIER_KEY)[keyof typeof TIER_KEY];

export const TIER_UNLOCK_SOURCE = { LIVE: 'live', BACKFILL: 'backfill', POLICY_MIGRATION: 'policy_migration' } as const;
export type TierUnlockSource = (typeof TIER_UNLOCK_SOURCE)[keyof typeof TIER_UNLOCK_SOURCE];

// Each key is a background pattern behind the name's first letter; the first set kept the names of the art it replaced.
export const AVATAR_KEY = {
  SYLLIE_SUNNY: 'syllie_sunny',
  SYLLIE_SLEEPY: 'syllie_sleepy',
  SYLLIE_CURIOUS: 'syllie_curious',
  SYLLIE_BRAVE: 'syllie_brave',
  SYLLIE_CALM: 'syllie_calm',
  SYLLIE_CHEERFUL: 'syllie_cheerful',
  SYLLIE_THINKER: 'syllie_thinker',
  SYLLIE_EXPLORER: 'syllie_explorer',
  SYLLIE_READER: 'syllie_reader',
  SYLLIE_ARTIST: 'syllie_artist',
  SYLLIE_SPORTY: 'syllie_sporty',
  SYLLIE_STARRY: 'syllie_starry',
  PATTERN_SUNRISE: 'pattern_sunrise',
  PATTERN_HILLS: 'pattern_hills',
  PATTERN_WEAVE: 'pattern_weave',
  PATTERN_DIAMOND: 'pattern_diamond',
  PATTERN_ORBIT: 'pattern_orbit',
  PATTERN_SASH: 'pattern_sash',
  PATTERN_SUNBURST: 'pattern_sunburst',
  PATTERN_TIDE: 'pattern_tide',
  PATTERN_ARCH: 'pattern_arch',
  PATTERN_CORNERS: 'pattern_corners',
  PATTERN_SPARKLES: 'pattern_sparkles',
  PATTERN_DUNES: 'pattern_dunes',
} as const;
export type AvatarKey = (typeof AVATAR_KEY)[keyof typeof AVATAR_KEY];
export const AVATAR_KEYS = Object.values(AVATAR_KEY);

export const REPORT_REASON = {
  OFFENSIVE_NAME: 'offensive_name',
  IMPERSONATION: 'impersonation',
  SUSPICIOUS_ACTIVITY: 'suspicious_activity',
  OTHER: 'other',
} as const;
export type ReportReason = (typeof REPORT_REASON)[keyof typeof REPORT_REASON];
export const REPORT_REASONS = Object.values(REPORT_REASON);

export const REPORT_RESOLUTION = { USERNAME_RESET: 'username_reset', RANKING_INELIGIBLE: 'ranking_ineligible', DISMISSED: 'dismissed' } as const;
export type ReportResolution = (typeof REPORT_RESOLUTION)[keyof typeof REPORT_RESOLUTION];
export const REPORT_RESOLUTIONS = Object.values(REPORT_RESOLUTION);
export const REPORT_STATUS = { OPEN: 'open', RESOLVED: 'resolved' } as const;

export const RANKING_POSITION_KIND = { RANK: 'rank', PERCENTILE: 'percentile', UNRANKED: 'unranked' } as const;
export type RankingPositionKind = (typeof RANKING_POSITION_KIND)[keyof typeof RANKING_POSITION_KIND];
export const LEADERBOARD_VIEW = { TOP: 'top', AROUND: 'around' } as const;

export const ENTITLEMENT_SOURCE = { APPSTORE: 'appstore', PLAYSTORE: 'playstore', REDEEM: 'redeem' } as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCE)[keyof typeof ENTITLEMENT_SOURCE];
/** Stored as a Play subscription's environment; App Store rows keep Apple's own value. */
export const PLAYSTORE_ENVIRONMENT = { SANDBOX: 'sandbox', PRODUCTION: 'production' } as const;

/** active and grace grant Premium until expiresAt; the others never do. */
export const ENTITLEMENT_STATUS = { ACTIVE: 'active', GRACE: 'grace', EXPIRED: 'expired', REVOKED: 'revoked' } as const;
export type EntitlementStatus = (typeof ENTITLEMENT_STATUS)[keyof typeof ENTITLEMENT_STATUS];

/** Which Azure Speech resource scored a take: the F0 one first, S0 when it is busy. */
export const SPEECH_TIER = { FREE: 'free', STANDARD: 'standard' } as const;
export type SpeechTier = (typeof SPEECH_TIER)[keyof typeof SPEECH_TIER];

export const PLAN_TIER = { FREE: 'free', PREMIUM: 'premium' } as const;
export type PlanTier = (typeof PLAN_TIER)[keyof typeof PLAN_TIER];

/** Background jobs whose failures are kept in job_failures. */
export const JOB_KIND = { TRANSLATION: 'translation', AUDIO: 'audio' } as const;
export type JobKind = (typeof JOB_KIND)[keyof typeof JOB_KIND];

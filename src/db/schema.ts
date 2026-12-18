// Mirrors 001_initial_schema_v0.4_FULL_SPEC_PROPOSED.sql, except ids are UUID v7.
// CHECK constraints, partial indexes, triggers and foreign keys live in the SQL migrations.
import { relations } from 'drizzle-orm';
import {
  bigint, boolean, char, date, doublePrecision, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, unique, uuid, varchar,
} from 'drizzle-orm/pg-core';
import {
  CONTENT_STATUS, EDITORIAL_STATE, ITEM_STATUS, MEANING_ORIGIN, SESSION_STATUS, CHECKPOINT_STATE, CHALLENGE_RUN_STATUS,
  type ChallengeRole, type ChallengeRunStatus, type GameMode,
  PUZZLE_ATTEMPT_STATUS, type AppLanguage, type PuzzleAttemptKind, type PuzzleAttemptStatus, type PuzzleKind, type PuzzleOutcome, type PuzzleReplayGrant,
  type LexicalDraftKind, type MeaningOrigin, type SenseTier, type NewWordOverrideMode, type CefrLevel, type ContentStatus, type EditorialState, type ItemStatus, type FsrsGrade, type MemorySignal, type PartOfSpeech, type PerceivedLoad, type SessionMode, type SessionStatus, type StoredSpeakingStatus, type Template, type Validity, type Variant, type CheckpointState,
  type AvatarKey, type ContentProvenance, ORGANIZED_BY, type OrganizedBy, type JobKind,type EntitlementSource, type EntitlementStatus, type LpAwardType, type ReportReason, type ReportResolution, type TierKey, type TierUnlockSource,
  CONTENT_REPORT_STATUS, type ContentReportReason, type ContentReportSource, type ContentReportStatus,
} from '../common/constants/domain';
import { newId } from '../common/ids';
import type { MeaningOverride } from '../modules/practice-resolver/meaning-override';
import type { SessionPlan } from '../modules/session-planner/domain/session-plan';
import type { RunPlan } from '../modules/challenge/domain/match-madness';
import type { PuzzlePlan } from '../modules/puzzle/domain/puzzle-plan';

const id = () => uuid('id').primaryKey().$defaultFn(newId);
const ts = (name: string) => timestamp(name, { withTimezone: true, precision: 6 });
const createdAt = () => ts('created_at').notNull().defaultNow();

// Known codes; every locale and language column references these.
export const locales = pgTable('locales', { code: varchar('code', { length: 32 }).primaryKey() });
export const languages = pgTable('languages', { code: varchar('code', { length: 16 }).primaryKey() });

// A. Identity, preferences and curated scope
export const appUsers = pgTable('app_user', {
  id: id(),
  identitySubject: text('identity_subject').notNull().unique('app_user_identity_subject_key'),
  proficiencyLevel: varchar('proficiency_level', { length: 2 }).$type<CefrLevel>(),
  createdAt: createdAt(),
  username: text('username').notNull().unique('app_user_username_key'),
  usernameGenerated: boolean('username_generated').notNull().default(true),
  usernameChangedAt: ts('username_changed_at'),
  avatarKey: varchar('avatar_key', { length: 32 }).$type<AvatarKey>().notNull(),
  rankingEligible: boolean('ranking_eligible').notNull().default(true),
  rankingIntroSeen: boolean('ranking_intro_seen').notNull().default(false),
});

export const deletedIdentities = pgTable('deleted_identities', {
  identitySubject: text('identity_subject').primaryKey(),
  deletedAt: ts('deleted_at').notNull().defaultNow(),
});

export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id').primaryKey(),
  learningLanguage: varchar('learning_language', { length: 16 }).notNull().default('en'),
  explanationLocale: varchar('explanation_locale', { length: 32 }).notNull().default('vi-VN'),
  uiLocale: varchar('ui_locale', { length: 32 }).notNull().default('vi-VN'),
  timeZone: varchar('time_zone', { length: 64 }).notNull().default('Asia/Ho_Chi_Minh'),
  /** Fixed mode; null in auto mode, where sessionMinutes is set instead. */
  dailyNewWordGoal: smallint('daily_new_word_goal').default(5),
  sessionMinutes: smallint('session_minutes'),
  /** Sessions the learner plans per week; a checkpoint challenge opens after this many. */
  weeklySessionGoal: smallint('weekly_session_goal').notNull().default(7),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  autoBalanceNewWords: boolean('auto_balance_new_words').notNull().default(false),
  newWordOverride: smallint('new_word_override'),
  newWordOverrideMode: varchar('new_word_override_mode', { length: 32 }).$type<NewWordOverrideMode>(),
  newWordOverrideUntil: ts('new_word_override_until'),
  leaderboardVisible: boolean('leaderboard_visible').notNull().default(false),
  /** Reviews per daily session; null follows the new-word goal (see reviewsPerSession). */
  reviewsPerSession: smallint('reviews_per_session'),
  dailySpeaking: boolean('daily_speaking').notNull().default(false),
  /** Daily may teach further meanings of words already known and settled. */
  expandKnownWords: boolean('expand_known_words').notNull().default(true),
  /** "Share usage data": product analytics only when true; null = never answered. */
  shareUsageData: boolean('share_usage_data'),
});

// Written by a trigger on user_settings (drizzle/0037_weekly_goal_changes.sql).
export const weeklyGoalChanges = pgTable('weekly_goal_changes', {
  userId: uuid('user_id').notNull(),
  changedAt: ts('changed_at').notNull(),
  fromGoal: smallint('from_goal').notNull(),
  toGoal: smallint('to_goal').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.changedAt] })]);

export const collections = pgTable('collections', {
  id: id(),
  slug: text('slug').notNull().unique('collections_slug_key'),
  title: text('title').notNull(),
  status: varchar('status', { length: 16 }).$type<ContentStatus>().notNull().default(CONTENT_STATUS.DRAFT),
  color: varchar('color', { length: 7 }),
  organizedBy: varchar('organized_by', { length: 8 }).$type<OrganizedBy>().notNull().default(ORGANIZED_BY.TOPIC),
});

export const topics = pgTable('topics', {
  id: id(),
  collectionId: uuid('collection_id').notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  status: varchar('status', { length: 16 }).$type<ContentStatus>().notNull().default(CONTENT_STATUS.DRAFT),
  ownerUserId: uuid('owner_user_id'),
  /** SF Symbol name; other platforms get their own column. */
  iosIcon: varchar('ios_icon', { length: 100 }),
  /** #RRGGBB, the topic's fixed colour in apps. */
  color: varchar('color', { length: 7 }),
}, (t) => [unique('topics_collection_id_slug_key').on(t.collectionId, t.slug)]);

export const collectionLocalizations = pgTable('collection_localizations', {
  collectionId: uuid('collection_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  title: text('title').notNull(),
  description: text('description'),
}, (t) => [primaryKey({ columns: [t.collectionId, t.locale] })]);

export const topicLocalizations = pgTable('topic_localizations', {
  topicId: uuid('topic_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  title: text('title').notNull(),
  description: text('description'),
}, (t) => [primaryKey({ columns: [t.topicId, t.locale] })]);

export const userLearningScope = pgTable('user_learning_scope', {
  userId: uuid('user_id').primaryKey(),
  collectionId: uuid('collection_id').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  /** Topic collections: new words come topic by topic, in `user_active_topics.position` order. */
  sequential: boolean('sequential').notNull().default(false),
});

// Topic collections: the chosen topics. Level collections keep none but the personal topic: their scope is the whole collection.
export const userActiveTopics = pgTable('user_active_topics', {
  userId: uuid('user_id').notNull(),
  topicId: uuid('topic_id').notNull(),
  /** The learner's order, from 0; null for the personal topic. */
  position: smallint('position'),
}, (t) => [primaryKey({ columns: [t.userId, t.topicId] })]);

/** Level collections: topics whose new words come first. Ordering only, never a filter. */
export const userPriorityTopics = pgTable('user_priority_topics', {
  userId: uuid('user_id').notNull(),
  topicId: uuid('topic_id').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.topicId] })]);

export const userCollectionReviewPauses = pgTable('user_collection_review_pauses', {
  userId: uuid('user_id').notNull(),
  collectionId: uuid('collection_id').notNull(),
  pausedAt: ts('paused_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.collectionId] })]);

export const userReviewLoadPrompts = pgTable('user_review_load_prompts', {
  userId: uuid('user_id').primaryKey(),
  lastPromptedBacklog: integer('last_prompted_backlog'),
  lastPromptedAt: ts('last_prompted_at'),
});

// B. Canonical vocabulary data
export const words = pgTable('words', {
  id: id(),
  language: varchar('language', { length: 16 }).notNull(),
  lemma: text('lemma').notNull(),
  homographKey: text('homograph_key'),
  createdAt: createdAt(),
  /** Cut by spelling; NULL when there is no data yet. */
  syllables: jsonb('syllables').$type<string[]>(),
});

// Daily challenge content: docs/daily-challenge.md §2.
export const wordMisspellings = pgTable('word_misspellings', {
  id: id(),
  wordId: uuid('word_id').notNull(),
  shown: text('shown').notNull(),
  wrongIndex: smallint('wrong_index').notNull(),
  /** '' deletes the wrong letter. */
  correctFix: varchar('correct_fix', { length: 1 }).notNull(),
  decoys: jsonb('decoys').notNull().$type<string[]>(),
}, (t) => [unique('word_misspellings_word_id_shown_key').on(t.wordId, t.shown), unique('word_misspellings_id_word_id_key').on(t.id, t.wordId)]);

export const wordTypes = pgTable('word_types', {
  id: id(),
  wordId: uuid('word_id').notNull(),
  partOfSpeech: varchar('part_of_speech', { length: 32 }).$type<PartOfSpeech>().notNull(),
}, (t) => [
  unique('word_types_id_word_id_key').on(t.id, t.wordId),
  unique('word_types_word_id_part_of_speech_key').on(t.wordId, t.partOfSpeech),
]);

// Per Meaning: senses of one spelling can sound different (read /riːd/, /rɛd/).
export const pronunciations = pgTable('pronunciations', {
  id: id(),
  meaningId: uuid('meaning_id').notNull(),
  accentLocale: varchar('accent_locale', { length: 32 }).notNull(),
  ipa: text('ipa'),
  audioAssetKey: text('audio_asset_key'),
  /** Stressed syllable of words.syllables, from 0, as this IPA says it; null for one syllable. */
  stressedIndex: smallint('stressed_index'),
  createdAt: createdAt(),
}, (t) => [unique('pronunciations_meaning_id_accent_locale_key').on(t.meaningId, t.accentLocale)]);

export const meanings = pgTable('meanings', {
  id: id(),
  typeId: uuid('type_id').notNull(),
  cefrLevel: varchar('cefr_level', { length: 2 }).$type<CefrLevel>(),
  coreDefinition: text('core_definition'),
  origin: varchar('origin', { length: 16 }).$type<MeaningOrigin>().notNull().default(MEANING_ORIGIN.CURATED),
  createdByUserId: uuid('created_by_user_id'),
  ownerUserId: uuid('owner_user_id'),
  reviewedByUserId: uuid('reviewed_by_user_id'),
  reviewedAt: ts('reviewed_at'),
  lexicalDraftId: uuid('lexical_draft_id'),
  draftSenseIndex: smallint('draft_sense_index'),
  /** NULL counts as `common`; see docs/word-and-meaning.md. */
  senseTier: varchar('sense_tier', { length: 16 }).$type<SenseTier>(),
  createdAt: createdAt(),
}, (t) => [unique('meanings_lexical_draft_id_draft_sense_index_key').on(t.lexicalDraftId, t.draftSenseIndex)]);

export const meaningExamples = pgTable('meaning_examples', {
  id: id(),
  meaningId: uuid('meaning_id').notNull(),
  sourceText: text('source_text').notNull(),
  targetLocator: jsonb('target_locator').notNull().$type<Record<string, unknown>>(),
});

export const meaningLocalizations = pgTable('meaning_localizations', {
  meaningId: uuid('meaning_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  meaningText: text('meaning_text').notNull(),
  definitionText: text('definition_text').notNull(),
  editorialState: varchar('editorial_state', { length: 16 }).$type<EditorialState>().notNull().default(EDITORIAL_STATE.DRAFT),
  origin: varchar('origin', { length: 16 }).$type<MeaningOrigin>().notNull().default(MEANING_ORIGIN.CURATED),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.meaningId, t.locale] })]);

export const exampleLocalizations = pgTable('example_localizations', {
  exampleId: uuid('example_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  translationText: text('translation_text').notNull(),
}, (t) => [primaryKey({ columns: [t.exampleId, t.locale] })]);

export const topicMeanings = pgTable('topic_meanings', {
  topicId: uuid('topic_id').notNull(),
  meaningId: uuid('meaning_id').notNull(),
  curatedRank: integer('curated_rank').notNull(),
}, (t) => [
  primaryKey({ columns: [t.topicId, t.meaningId] }),
  unique('topic_meanings_topic_id_curated_rank_key').on(t.topicId, t.curatedRank),
]);

export const meaningPublications = pgTable('meaning_publications', {
  id: id(),
  meaningId: uuid('meaning_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  revision: integer('revision').notNull(),
  snapshot: jsonb('snapshot').notNull(),
  approvedAt: ts('approved_at').notNull(),
  publishedAt: ts('published_at').notNull().defaultNow(),
}, (t) => [
  unique('meaning_publications_meaning_id_locale_revision_key').on(t.meaningId, t.locale, t.revision),
  unique('meaning_publications_id_meaning_id_locale_key').on(t.id, t.meaningId, t.locale),
]);

export const activeMeaningPublications = pgTable('active_meaning_publications', {
  meaningId: uuid('meaning_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  publicationId: uuid('publication_id').notNull(),
  recalledAt: ts('recalled_at'),
}, (t) => [primaryKey({ columns: [t.meaningId, t.locale] })]);

// Custom words: drafts are AI output and the only source of what enters the shared pool.
export const lexicalDrafts = pgTable('lexical_drafts', {
  id: id(),
  kind: varchar('kind', { length: 16 }).$type<LexicalDraftKind>().notNull(),
  language: varchar('language', { length: 16 }).notNull(),
  normalizedText: text('normalized_text').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  contextKey: text('context_key').notNull().default(''),
  meaningId: uuid('meaning_id'),
  ownerUserId: uuid('owner_user_id'),
  payload: jsonb('payload').notNull(),
  model: text('model').notNull(),
  createdAt: createdAt(),
}, (t) => [unique('lexical_drafts_language_normalized_text_locale_context_key_key').on(t.language, t.normalizedText, t.locale, t.contextKey)]);

export const userMeaningOverrides = pgTable('user_meaning_overrides', {
  userId: uuid('user_id').notNull(),
  meaningId: uuid('meaning_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  content: jsonb('content').notNull().$type<MeaningOverride>(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.meaningId, t.locale] })]);

export const customWordUsage = pgTable('custom_word_usage', {
  userId: uuid('user_id').notNull(),
  day: date('day').notNull(),
  lookups: integer('lookups').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.userId, t.day] })]);

// C. Curated practice: each row is one immutable content revision
export const practiceItems = pgTable('practice_items', {
  id: id(),
  template: varchar('template', { length: 24 }).$type<Template>().notNull(),
  variant: varchar('variant', { length: 40 }).$type<Variant>(),
  contextCefrLevel: varchar('context_cefr_level', { length: 2 }).$type<CefrLevel>(),
  sourceContent: jsonb('source_content').notNull(),
  sourceEvaluation: jsonb('source_evaluation').notNull(),
  status: varchar('status', { length: 16 }).$type<ItemStatus>().notNull().default(ITEM_STATUS.DRAFT),
  supersedesItemId: uuid('supersedes_item_id'),
  approvedAt: ts('approved_at'),
  createdAt: createdAt(),
}, (t) => [index('idx_practice_items_lookup').on(t.template, t.status)]);

export const practiceItemLocalizations = pgTable('practice_item_localizations', {
  practiceItemId: uuid('practice_item_id').notNull(),
  locale: varchar('locale', { length: 32 }).notNull(),
  localizedContent: jsonb('localized_content').notNull().default({}).$type<Record<string, unknown>>(),
  contextualExplain: text('contextual_explain'),
  editorialState: varchar('editorial_state', { length: 16 }).$type<EditorialState>().notNull().default(EDITORIAL_STATE.DRAFT),
  approvedAt: ts('approved_at'),
}, (t) => [
  primaryKey({ columns: [t.practiceItemId, t.locale] }),
  index('idx_practice_item_locales').on(t.locale, t.editorialState),
]);

export const practiceItemTargets = pgTable('practice_item_targets', {
  practiceItemId: uuid('practice_item_id').notNull(),
  ordinal: smallint('ordinal').notNull(),
  meaningId: uuid('meaning_id'),
  pronunciationId: uuid('pronunciation_id'),
}, (t) => [primaryKey({ columns: [t.practiceItemId, t.ordinal] })]);

// D. One session is one practice-history row; plan and raw_events are purgeable, result is kept
export const learningSessions = pgTable('learning_sessions', {
  id: id(),
  userId: uuid('user_id').notNull(),
  mode: varchar('mode', { length: 24 }).$type<SessionMode>().notNull(),
  status: varchar('status', { length: 16 }).$type<SessionStatus>().notNull().default(SESSION_STATUS.ISSUED),
  scopeSnapshot: jsonb('scope_snapshot').notNull().default({}).$type<{ challengeId?: string; [key: string]: unknown }>(),
  planVersion: varchar('plan_version', { length: 40 }).notNull(),
  policyVersions: jsonb('policy_versions').notNull().default({}),
  issuedAt: ts('issued_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  committedAt: ts('committed_at'),
  commitRequestSha256: char('commit_request_sha256', { length: 64 }),
  commitResponse: jsonb('commit_response'),
  plan: jsonb('plan').$type<SessionPlan>(),
  rawEvents: jsonb('raw_events'),
  result: jsonb('result'),
  perceivedLoad: varchar('perceived_load', { length: 8 }).$type<PerceivedLoad>(),
  loadAskedAt: ts('load_asked_at'),
}, (t) => [
  unique('learning_sessions_id_user_id_key').on(t.id, t.userId),
  index('idx_sessions_user_issued').on(t.userId, t.issuedAt.desc()),
]);

// docs/adaptive-pacing.md; counts are decayed sums, not integers.
export const userLearningPace = pgTable('user_learning_pace', {
  userId: uuid('user_id').primaryKey(),
  reviewMs: doublePrecision('review_ms').notNull().default(0),
  reviewCount: doublePrecision('review_count').notNull().default(0),
  newMs: doublePrecision('new_ms').notNull().default(0),
  newCount: doublePrecision('new_count').notNull().default(0),
  recallHits: doublePrecision('recall_hits').notNull().default(0),
  recallAttempts: doublePrecision('recall_attempts').notNull().default(0),
  loadFactor: doublePrecision('load_factor').notNull().default(1),
  reviewsPerNewWord: doublePrecision('reviews_per_new_word'),
  newWordsMeasured: integer('new_words_measured').notNull().default(0),
  policyVersion: varchar('policy_version', { length: 40 }).notNull(),
  updatedAt: ts('updated_at').notNull(),
});

export const speechAssessmentReceipts = pgTable('speech_assessment_receipts', {
  id: id(),
  sessionId: uuid('session_id').notNull(),
  taskId: uuid('task_id').notNull(),
  validity: varchar('validity', { length: 12 }).$type<Validity>().notNull(),
  passed: boolean('passed'),
  accuracyScore: numeric('accuracy_score', { precision: 5, scale: 2, mode: 'number' }),
  providerMeta: jsonb('provider_meta').notNull().default({}),
  assessedAt: ts('assessed_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  consumedAt: ts('consumed_at'),
}, (t) => [index('idx_speech_receipts_expiry').on(t.expiresAt), index('idx_speech_receipts_task').on(t.sessionId, t.taskId)]);

/** Seconds of audio scored by Azure, per take; the Premium speech quota sums these. */
export const speechUsage = pgTable('speech_usage', {
  id: id(),
  userId: uuid('user_id').notNull(),
  seconds: integer('seconds').notNull(),
  usedAt: ts('used_at').notNull(),
}, (t) => [index('idx_speech_usage_user').on(t.userId, t.usedAt)]);

export const jobFailures = pgTable('job_failures', {
  kind: varchar('kind', { length: 24 }).$type<JobKind>().notNull(),
  jobKey: text('job_key').notNull(),
  attempts: integer('attempts').notNull(),
  nextAttemptAt: ts('next_attempt_at').notNull(),
  lastError: text('last_error').notNull(),
  failedAt: ts('failed_at').notNull(),
}, (t) => [primaryKey({ columns: [t.kind, t.jobKey] })]);

// E. Cross-session learning state and evidence
export const userMeaningProgress = pgTable('user_meaning_progress', {
  userId: uuid('user_id').notNull(),
  meaningId: uuid('meaning_id').notNull(),
  learnedAt: ts('learned_at').notNull(),
  learnedSessionId: uuid('learned_session_id'),
  lastReviewedAt: ts('last_reviewed_at'),
  nextReviewAt: ts('next_review_at').notNull(),
  // FSRS memory state: stability in days, difficulty 1..10.
  stability: numeric('stability', { precision: 12, scale: 4, mode: 'number' }).notNull(),
  difficulty: numeric('difficulty', { precision: 6, scale: 4, mode: 'number' }).notNull(),
  lapseCount: integer('lapse_count').notNull().default(0),
  schedulerVersion: varchar('scheduler_version', { length: 40 }).notNull(),
  version: integer('version').notNull().default(1),
  learnedViaTopicId: uuid('learned_via_topic_id'),
  /** Metrics only: the level the planner ordered by when it was learned (null outside level collections). */
  learnedLevel: varchar('learned_level', { length: 2 }).$type<CefrLevel>(),
  /** Metrics only: learned with "I know this meaning". */
  declaredKnown: boolean('declared_known').notNull().default(false),
}, (t) => [
  primaryKey({ columns: [t.userId, t.meaningId] }),
  index('idx_progress_due').on(t.userId, t.nextReviewAt),
  index('idx_progress_learned').on(t.userId, t.learnedAt),
]);

export const memoryObservations = pgTable('memory_observations', {
  sessionId: uuid('session_id').notNull(),
  userId: uuid('user_id').notNull(),
  meaningId: uuid('meaning_id').notNull(),
  signal: varchar('signal', { length: 24 }).$type<MemorySignal>().notNull(),
  isPrimed: boolean('is_primed').notNull().default(false),
  sourceTaskIds: jsonb('source_task_ids').notNull().default([]).$type<string[]>(),
  // null: the session's evidence did not move the schedule.
  grade: varchar('grade', { length: 8 }).$type<FsrsGrade>(),
  evidenceWeight: numeric('evidence_weight', { precision: 4, scale: 3, mode: 'number' }),
  observedAt: ts('observed_at').notNull(),
}, (t) => [
  primaryKey({ columns: [t.sessionId, t.meaningId] }),
  index('idx_memory_user_meaning').on(t.userId, t.meaningId, t.observedAt.desc()),
]);

// One row per (learner, pronunciation); absent means not tried.
export const userSpeakingProgress = pgTable('user_speaking_progress', {
  userId: uuid('user_id').notNull(),
  pronunciationId: uuid('pronunciation_id').notNull(),
  status: varchar('status', { length: 12 }).$type<StoredSpeakingStatus>().notNull(),
  deviceSessions: integer('device_sessions').notNull().default(0),
  deviceStreak: smallint('device_streak').notNull().default(0),
  scoredSessions: integer('scored_sessions').notNull().default(0),
  scoreAvg: numeric('score_avg', { precision: 5, scale: 2, mode: 'number' }),
  lastScore: numeric('last_score', { precision: 5, scale: 2, mode: 'number' }),
  bestScore: numeric('best_score', { precision: 5, scale: 2, mode: 'number' }),
  lastPassed: boolean('last_passed').notNull(),
  lastAssessedAt: ts('last_assessed_at').notNull(),
  fluentAt: ts('fluent_at'),
}, (t) => [
  primaryKey({ columns: [t.userId, t.pronunciationId] }),
  index('idx_speaking_user_due').on(t.userId, t.status, t.lastPassed, t.lastAssessedAt),
]);

// F. Checkpoint challenge snapshots, one per N learning sessions
export const checkpointChallenges = pgTable('checkpoint_challenges', {
  id: id(),
  userId: uuid('user_id').notNull(),
  sequence: integer('sequence').notNull(),
  state: varchar('state', { length: 16 }).$type<CheckpointState>().notNull().default(CHECKPOINT_STATE.AVAILABLE),
  completedSessionId: uuid('completed_session_id'),
  createdAt: createdAt(),
}, (t) => [unique('checkpoint_challenges_user_id_sequence_key').on(t.userId, t.sequence)]);

export const checkpointChallengeMeanings = pgTable('checkpoint_challenge_meanings', {
  challengeId: uuid('challenge_id').notNull(),
  meaningId: uuid('meaning_id').notNull(),
}, (t) => [primaryKey({ columns: [t.challengeId, t.meaningId] })]);

// G. Challenge Map: per-learner chapters of frozen word/gloss slots, level bests and Match Madness runs
export const challengeChapters = pgTable('challenge_chapters', {
  id: id(),
  userId: uuid('user_id').notNull(),
  chapterNo: integer('chapter_no').notNull(),
  explanationLocale: varchar('explanation_locale', { length: 32 }).notNull(),
  contentVersion: integer('content_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  unique('challenge_chapters_user_id_chapter_no_key').on(t.userId, t.chapterNo),
  unique('challenge_chapters_id_user_id_key').on(t.id, t.userId),
]);

export const challengeChapterMeanings = pgTable('challenge_chapter_meanings', {
  id: id(),
  chapterId: uuid('chapter_id').notNull(),
  userId: uuid('user_id').notNull(),
  meaningId: uuid('meaning_id'),
  role: varchar('role', { length: 8 }).$type<ChallengeRole>().notNull(),
  sortIndex: smallint('sort_index').notNull(),
  lemma: text('lemma').notNull(),
  gloss: text('gloss').notNull(),
  wordKey: text('word_key').notNull(),
  glossKey: text('gloss_key').notNull(),
  contentVersion: integer('content_version').notNull(),
  retiredInVersion: integer('retired_in_version'),
  createdAt: createdAt(),
});

export const challengeLevelProgress = pgTable('challenge_level_progress', {
  userId: uuid('user_id').notNull(),
  chapterId: uuid('chapter_id').notNull(),
  levelNo: smallint('level_no').notNull(),
  bestStars: smallint('best_stars').notNull().default(0),
  bestScore: integer('best_score').notNull().default(0),
  bestCompletionMs: integer('best_completion_ms'),
  firstClearedAt: ts('first_cleared_at'),
  attemptCount: integer('attempt_count').notNull().default(0),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.chapterId, t.levelNo] })]);

export const challengeRuns = pgTable('challenge_runs', {
  id: id(),
  userId: uuid('user_id').notNull(),
  chapterId: uuid('chapter_id').notNull(),
  levelNo: smallint('level_no').notNull(),
  gameMode: varchar('game_mode', { length: 24 }).$type<GameMode>().notNull(),
  policyVersion: varchar('policy_version', { length: 40 }).notNull(),
  contentVersion: integer('content_version').notNull(),
  status: varchar('status', { length: 16 }).$type<ChallengeRunStatus>().notNull().default(CHALLENGE_RUN_STATUS.ISSUED),
  plan: jsonb('plan').$type<RunPlan>(),
  issuedAt: ts('issued_at').notNull().defaultNow(),
  startedAt: ts('started_at'),
  expiresAt: ts('expires_at').notNull(),
  committedAt: ts('committed_at'),
  events: jsonb('events'),
  commitRequestSha256: char('commit_request_sha256', { length: 64 }),
  commitResponse: jsonb('commit_response'),
  result: jsonb('result'),
});

// Puzzle challenge: docs/daily-challenge.md.
export const puzzleSets = pgTable('puzzle_sets', {
  id: varchar('id', { length: 16 }).primaryKey(),
  /** NULL while a draft. */
  releasedOn: date('released_on'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

export const puzzlePictures = pgTable('puzzle_pictures', {
  setId: varchar('set_id', { length: 16 }).notNull(),
  picture: smallint('picture').notNull(),
  pieces: smallint('pieces').notNull(),
  pieceOrder: jsonb('piece_order').notNull().$type<number[]>(),
  imageUrl: text('image_url'),
  /** By app language. */
  names: jsonb('names').notNull().default({}).$type<Partial<Record<AppLanguage, string>>>(),
}, (t) => [primaryKey({ columns: [t.setId, t.picture] })]);

export const puzzleTurns = pgTable('puzzle_turns', {
  id: id(),
  userId: uuid('user_id').notNull(),
  number: integer('number').notNull(),
  /** NULL when every picture set is complete: the turn is practice only. */
  setId: varchar('set_id', { length: 16 }),
  openedOn: date('opened_on').notNull(),
  createdAt: ts('created_at').notNull(),
  firstEndedOn: date('first_ended_on'),
  nextTurnDays: smallint('next_turn_days'),
}, (t) => [
  unique('puzzle_turns_user_id_number_key').on(t.userId, t.number),
  unique('puzzle_turns_id_user_id_key').on(t.id, t.userId),
]);

export const puzzleAttempts = pgTable('puzzle_attempts', {
  id: id(),
  turnId: uuid('turn_id').notNull(),
  userId: uuid('user_id').notNull(),
  kind: varchar('kind', { length: 8 }).$type<PuzzleAttemptKind>().notNull(),
  replayGrant: varchar('replay_grant', { length: 16 }).$type<PuzzleReplayGrant>(),
  status: varchar('status', { length: 16 }).$type<PuzzleAttemptStatus>().notNull().default(PUZZLE_ATTEMPT_STATUS.ISSUED),
  policyVersion: varchar('policy_version', { length: 40 }).notNull(),
  plan: jsonb('plan').$type<PuzzlePlan>(),
  issuedAt: ts('issued_at').notNull(),
  committedAt: ts('committed_at'),
  events: jsonb('events'),
  commitRequestSha256: char('commit_request_sha256', { length: 64 }),
  commitResponse: jsonb('commit_response'),
  outcome: varchar('outcome', { length: 16 }).$type<PuzzleOutcome>(),
  pieces: smallint('pieces'),
}, (t) => [
  unique('puzzle_attempts_turn_id_kind_key').on(t.turnId, t.kind),
  index('idx_puzzle_attempts_user').on(t.userId),
]);

export const puzzlePlacements = pgTable('puzzle_placements', {
  userId: uuid('user_id').notNull(),
  setId: varchar('set_id', { length: 16 }).notNull(),
  picture: smallint('picture').notNull(),
  piece: smallint('piece').notNull(),
  placedAt: ts('placed_at').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.setId, t.picture, t.piece] })]);

export const puzzleWords = pgTable('puzzle_words', {
  userId: uuid('user_id').notNull(),
  wordId: uuid('word_id').notNull(),
  kind: varchar('kind', { length: 16 }).$type<PuzzleKind>().notNull(),
  lastAskedTurn: integer('last_asked_turn').notNull(),
  lastMisspellingId: uuid('last_misspelling_id'),
  isMissed: boolean('is_missed').notNull().default(false),
}, (t) => [primaryKey({ columns: [t.userId, t.wordId, t.kind] })]);

// I. Content reports: learner feedback for admins; never read by learning code.
export const contentReports = pgTable('content_reports', {
  id: id(),
  reporterId: uuid('reporter_id').notNull(),
  clientReportId: uuid('client_report_id').notNull(),
  requestSha256: char('request_sha256', { length: 64 }).notNull(),
  source: varchar('source', { length: 16 }).$type<ContentReportSource>().notNull(),
  reason: varchar('reason', { length: 32 }).$type<ContentReportReason>().notNull(),
  note: text('note'),
  sessionId: uuid('session_id'),
  taskId: uuid('task_id'),
  learnStepId: uuid('learn_step_id'),
  meaningIds: jsonb('meaning_ids').notNull().$type<string[]>(),
  /** Groups reports of the same content revision; see docs/content-reports.md. */
  targetKey: text('target_key').notNull(),
  contentVersion: text('content_version'),
  explanationLocale: varchar('explanation_locale', { length: 32 }).notNull(),
  snapshot: jsonb('snapshot').notNull(),
  attemptExcerpt: jsonb('attempt_excerpt'),
  status: varchar('status', { length: 16 }).$type<ContentReportStatus>().notNull().default(CONTENT_REPORT_STATUS.PENDING),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: ts('reviewed_at'),
  resolutionNote: text('resolution_note'),
  createdAt: createdAt(),
}, (t) => [
  unique('content_reports_reporter_id_client_report_id_key').on(t.reporterId, t.clientReportId),
  index('idx_content_reports_queue').on(t.status, t.createdAt),
  index('idx_content_reports_target').on(t.targetKey, t.reason, t.explanationLocale),
  index('idx_content_reports_reporter').on(t.reporterId, t.createdAt),
]);

export const contentReportEvents = pgTable('content_report_events', {
  id: id(),
  reportId: uuid('report_id').notNull(),
  actorId: uuid('actor_id').notNull(),
  fromStatus: varchar('from_status', { length: 16 }).$type<ContentReportStatus>().notNull(),
  toStatus: varchar('to_status', { length: 16 }).$type<ContentReportStatus>().notNull(),
  note: text('note'),
  createdAt: createdAt(),
}, (t) => [index('idx_content_report_events_report').on(t.reportId, t.createdAt)]);

// Relations are only declared for the nested reads that use `db.query`.
// G. Ranking & Tier: the LP ledger is the source of truth; totals, days and weekly scores are aggregates of it.
export const learningPointAwards = pgTable('learning_point_awards', {
  id: id(),
  userId: uuid('user_id').notNull(),
  sessionId: uuid('session_id').notNull(),
  meaningId: uuid('meaning_id').notNull(),
  awardType: varchar('award_type', { length: 32 }).$type<LpAwardType>().notNull(),
  awardKey: text('award_key').notNull(),
  points: smallint('points').notNull(),
  awardedAt: ts('awarded_at').notNull(),
  scoringDay: date('scoring_day').notNull(),
  weekStart: date('week_start').notNull(),
  lpPolicyVersion: varchar('lp_policy_version', { length: 40 }).notNull(),
  contentProvenance: varchar('content_provenance', { length: 16 }).$type<ContentProvenance>().notNull(),
}, (t) => [
  unique('learning_point_awards_user_id_award_key_key').on(t.userId, t.awardKey),
  index('idx_learning_point_awards_user_meaning').on(t.userId, t.meaningId, t.awardedAt),
  index('idx_learning_point_awards_user_day').on(t.userId, t.scoringDay),
]);

export const userEffortTotals = pgTable('user_effort_totals', {
  userId: uuid('user_id').primaryKey(),
  lifetimeLp: bigint('lifetime_lp', { mode: 'number' }).notNull().default(0),
  lifetimeActiveDays: integer('lifetime_active_days').notNull().default(0),
  tierLevel: smallint('tier_level').notNull().default(0),
  tierPolicyVersion: varchar('tier_policy_version', { length: 40 }).notNull(),
  lastAwardAt: ts('last_award_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const userEffortDays = pgTable('user_effort_days', {
  userId: uuid('user_id').notNull(),
  scoringDay: date('scoring_day').notNull(),
  earnedLp: integer('earned_lp').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.scoringDay] })]);

export const userTierUnlocks = pgTable('user_tier_unlocks', {
  userId: uuid('user_id').notNull(),
  tierLevel: smallint('tier_level').notNull(),
  tierKey: varchar('tier_key', { length: 32 }).$type<TierKey>().notNull(),
  unlockedAt: ts('unlocked_at').notNull(),
  tierPolicyVersion: varchar('tier_policy_version', { length: 40 }).notNull(),
  source: varchar('source', { length: 20 }).$type<TierUnlockSource>().notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.tierLevel] })]);

export const weeklyLpScores = pgTable('weekly_lp_scores', {
  userId: uuid('user_id').notNull(),
  weekStart: date('week_start').notNull(),
  points: bigint('points', { mode: 'number' }).notNull(),
  lastAwardAt: ts('last_award_at').notNull(),
  listed: boolean('listed').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.weekStart] })]);

export const weeklyRankStats = pgTable('weekly_rank_stats', {
  weekStart: date('week_start').primaryKey(),
  computedAt: ts('computed_at').notNull(),
  totalListed: integer('total_listed').notNull(),
  top1000MinPoints: bigint('top1000_min_points', { mode: 'number' }),
  histogram: jsonb('histogram').$type<Record<string, number>>().notNull(),
});

export const weeklyRankSnapshots = pgTable('weekly_rank_snapshots', {
  weekStart: date('week_start').notNull(),
  userId: uuid('user_id').notNull(),
  points: bigint('points', { mode: 'number' }).notNull(),
  rank: bigint('rank', { mode: 'number' }),
  listedAtClose: boolean('listed_at_close').notNull(),
  rankingPolicyVersion: varchar('ranking_policy_version', { length: 40 }).notNull(),
  closedAt: ts('closed_at').notNull(),
}, (t) => [primaryKey({ columns: [t.weekStart, t.userId] }), index('idx_weekly_rank_snapshots_user').on(t.userId, t.weekStart)]);

export const userReports = pgTable('user_reports', {
  id: id(),
  reporterId: uuid('reporter_id').notNull(),
  targetUserId: uuid('target_user_id').notNull(),
  reason: varchar('reason', { length: 32 }).$type<ReportReason>().notNull(),
  weekStart: date('week_start').notNull(),
  createdAt: ts('created_at').notNull(),
  resolvedAt: ts('resolved_at'),
  resolvedBy: uuid('resolved_by'),
  resolution: varchar('resolution', { length: 32 }).$type<ReportResolution>(),
});

export const rankingEligibilityAudit = pgTable('ranking_eligibility_audit', {
  id: id(),
  userId: uuid('user_id').notNull(),
  actorId: uuid('actor_id'),
  eligible: boolean('eligible').notNull(),
  reason: text('reason').notNull(),
  createdAt: ts('created_at').notNull(),
});

// H. Premium: App Store subscriptions and redeem codes
export const userEntitlements = pgTable('user_entitlements', {
  id: id(),
  userId: uuid('user_id').notNull(),
  source: varchar('source', { length: 16 }).$type<EntitlementSource>().notNull(),
  productId: text('product_id'),
  /** Store subscriptions only (App Store original transaction id, Play purchase token): one row each, whoever it moves to. */
  originalTransactionId: text('original_transaction_id').unique('user_entitlements_original_transaction_id_key'),
  environment: varchar('environment', { length: 16 }),
  status: varchar('status', { length: 16 }).$type<EntitlementStatus>().notNull(),
  expiresAt: ts('expires_at').notNull(),
  autoRenew: boolean('auto_renew'),
  /** signedDate of the newest App Store payload (or when Play was last asked) applied; an older one arriving late is ignored. */
  signedAt: ts('signed_at'),
  /** App Store: start of the paid period the row describes; NULL for Play and redeem codes. */
  purchasedAt: ts('purchased_at'),
  redeemCode: text('redeem_code'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('idx_user_entitlements_user').on(t.userId, t.expiresAt)]);

export const appStoreNotifications = pgTable('appstore_notifications', {
  notificationUuid: uuid('notification_uuid').primaryKey(),
  notificationType: varchar('notification_type', { length: 64 }).notNull(),
  subtype: varchar('subtype', { length: 64 }),
  environment: varchar('environment', { length: 16 }),
  originalTransactionId: text('original_transaction_id'),
  transactionId: text('transaction_id'),
  signedAt: ts('signed_at').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
});

/** Real-time Developer Notifications already applied, by Pub/Sub message id. */
export const playStoreNotifications = pgTable('playstore_notifications', {
  messageId: text('message_id').primaryKey(),
  notificationType: integer('notification_type'),
  purchaseToken: text('purchase_token'),
  eventAt: ts('event_at').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
});

export const redeemCodes = pgTable('redeem_codes', {
  code: text('code').primaryKey(),
  durationDays: integer('duration_days').notNull(),
  maxUses: integer('max_uses').notNull(),
  usedCount: integer('used_count').notNull().default(0),
  expiresAt: ts('expires_at'),
  disabledAt: ts('disabled_at'),
  note: text('note'),
  createdAt: createdAt(),
});

export const redeemCodeUses = pgTable('redeem_code_uses', {
  code: text('code').notNull(),
  userId: uuid('user_id').notNull(),
  redeemedAt: ts('redeemed_at').notNull(),
}, (t) => [primaryKey({ columns: [t.code, t.userId] })]);

/** One limit offer per learner, started the first time `/me` finds them out of free words. */
export const limitOffers = pgTable('limit_offers', {
  userId: uuid('user_id').primaryKey(),
  startedAt: ts('started_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
});


export const appUsersRelations = relations(appUsers, ({ one, many }) => ({
  settings: one(userSettings, { fields: [appUsers.id], references: [userSettings.userId] }),
  learningScope: one(userLearningScope, { fields: [appUsers.id], references: [userLearningScope.userId] }),
  activeTopics: many(userActiveTopics),
  priorityTopics: many(userPriorityTopics),
  reviewPauses: many(userCollectionReviewPauses),
  effortTotals: one(userEffortTotals, { fields: [appUsers.id], references: [userEffortTotals.userId] }),
  tierUnlocks: many(userTierUnlocks),
}));
export const userEffortTotalsRelations = relations(userEffortTotals, ({ one }) => ({
  user: one(appUsers, { fields: [userEffortTotals.userId], references: [appUsers.id] }),
}));
export const userTierUnlocksRelations = relations(userTierUnlocks, ({ one }) => ({
  user: one(appUsers, { fields: [userTierUnlocks.userId], references: [appUsers.id] }),
}));
export const userCollectionReviewPausesRelations = relations(userCollectionReviewPauses, ({ one }) => ({
  user: one(appUsers, { fields: [userCollectionReviewPauses.userId], references: [appUsers.id] }),
}));
export const userSettingsRelations = relations(userSettings, ({ one }) => ({
  user: one(appUsers, { fields: [userSettings.userId], references: [appUsers.id] }),
}));
export const userLearningScopeRelations = relations(userLearningScope, ({ one }) => ({
  user: one(appUsers, { fields: [userLearningScope.userId], references: [appUsers.id] }),
  collection: one(collections, { fields: [userLearningScope.collectionId], references: [collections.id] }),
}));
export const userActiveTopicsRelations = relations(userActiveTopics, ({ one }) => ({
  user: one(appUsers, { fields: [userActiveTopics.userId], references: [appUsers.id] }),
}));
export const userPriorityTopicsRelations = relations(userPriorityTopics, ({ one }) => ({
  user: one(appUsers, { fields: [userPriorityTopics.userId], references: [appUsers.id] }),
}));

export const collectionsRelations = relations(collections, ({ many }) => ({
  topics: many(topics),
  localizations: many(collectionLocalizations),
}));
export const topicsRelations = relations(topics, ({ one, many }) => ({
  collection: one(collections, { fields: [topics.collectionId], references: [collections.id] }),
  localizations: many(topicLocalizations),
}));
export const collectionLocalizationsRelations = relations(collectionLocalizations, ({ one }) => ({
  collection: one(collections, { fields: [collectionLocalizations.collectionId], references: [collections.id] }),
}));
export const topicLocalizationsRelations = relations(topicLocalizations, ({ one }) => ({
  topic: one(topics, { fields: [topicLocalizations.topicId], references: [topics.id] }),
}));

export const wordsRelations = relations(words, ({ many }) => ({ types: many(wordTypes) }));
export const wordTypesRelations = relations(wordTypes, ({ one, many }) => ({
  word: one(words, { fields: [wordTypes.wordId], references: [words.id] }),
  meanings: many(meanings),
}));
export const pronunciationsRelations = relations(pronunciations, ({ one }) => ({
  meaning: one(meanings, { fields: [pronunciations.meaningId], references: [meanings.id] }),
}));
export const meaningsRelations = relations(meanings, ({ one, many }) => ({
  type: one(wordTypes, { fields: [meanings.typeId], references: [wordTypes.id] }),
  examples: many(meaningExamples),
  localizations: many(meaningLocalizations),
  pronunciations: many(pronunciations),
}));
export const meaningExamplesRelations = relations(meaningExamples, ({ one, many }) => ({
  meaning: one(meanings, { fields: [meaningExamples.meaningId], references: [meanings.id] }),
  localizations: many(exampleLocalizations),
}));
export const meaningLocalizationsRelations = relations(meaningLocalizations, ({ one }) => ({
  meaning: one(meanings, { fields: [meaningLocalizations.meaningId], references: [meanings.id] }),
}));
export const exampleLocalizationsRelations = relations(exampleLocalizations, ({ one }) => ({
  example: one(meaningExamples, { fields: [exampleLocalizations.exampleId], references: [meaningExamples.id] }),
}));

export const practiceItemsRelations = relations(practiceItems, ({ many }) => ({
  localizations: many(practiceItemLocalizations),
  targets: many(practiceItemTargets),
}));
export const practiceItemLocalizationsRelations = relations(practiceItemLocalizations, ({ one }) => ({
  item: one(practiceItems, { fields: [practiceItemLocalizations.practiceItemId], references: [practiceItems.id] }),
}));
export const practiceItemTargetsRelations = relations(practiceItemTargets, ({ one }) => ({
  item: one(practiceItems, { fields: [practiceItemTargets.practiceItemId], references: [practiceItems.id] }),
}));

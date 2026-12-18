import { z } from 'zod';
import { CEFR_LEVELS } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { hasLocaleCopy } from '../../practice-resolver/locale-copy';

const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const cefr = z.enum(CEFR_LEVELS);
const locale = z.string().refine(hasLocaleCopy, 'Unsupported locale');

export const levelsSchema = z.strictObject({ proficiencyLevel: cefr });

export const settingsSchema = z
  .strictObject({
    explanationLocale: locale.optional(),
    uiLocale: locale.optional(),
    timeZone: z.string().max(64).refine(isTimeZone, 'Unknown time zone').optional(),
    // Fixed mode: switches away from auto mode.
    dailyNewWordGoal: z.number().int().min(1).max(30).optional(),
    // Auto mode: switches away from fixed mode.
    sessionMinutes: z.number().int().refine((value) => POLICY.sessionBudget.minuteOptions.includes(value), 'Unsupported session length').optional(),
    weeklySessionGoal: z.number().int().min(1).max(POLICY.checkpoint.maxSessionsPerChallenge).optional(),
    autoBalanceNewWords: z.boolean().optional(),
    // null goes back to following dailyNewWordGoal.
    reviewsPerSession: z.number().int().min(POLICY.session.reviewsPerSession.min).max(POLICY.session.reviewsPerSession.max).nullable().optional(),
    leaderboardVisible: z.boolean().optional(),
    dailySpeaking: z.boolean().optional(),
    // Daily may add further Meanings of known, settled Words (docs/word-and-meaning.md).
    expandKnownWords: z.boolean().optional(),
    // "Share usage data": the server sends product analytics only when true.
    shareUsageData: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'No settings provided')
  .refine((value) => value.sessionMinutes === undefined || value.dailyNewWordGoal === undefined, {
    path: ['sessionMinutes'], message: 'Send sessionMinutes or dailyNewWordGoal, not both',
  });

const topicIds = z.array(z.uuid()).max(100).refine((ids) => new Set(ids).size === ids.length, 'Topic ids must be unique');

/**
 * A level collection takes only `priorityTopicIds` (optional, may be empty); a topic collection takes `topicIds`
 * (at least one, in the learner's order) and `sequential`. The service checks which one the collection is.
 */
export const scopeSchema = z.strictObject({
  collectionId: z.uuid(),
  topicIds: topicIds.optional(),
  priorityTopicIds: topicIds.optional(),
  sequential: z.boolean().optional(),
});

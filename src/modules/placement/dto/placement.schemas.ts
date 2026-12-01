import { z } from 'zod';
import { CEFR_LEVELS, DEFAULT_LOCALE } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { hasLocaleCopy } from '../../practice-resolver/locale-copy';

const maxQuestions = POLICY.placement.questionsPerLevel * CEFR_LEVELS.length;

export const placementSubmitSchema = z.strictObject({
  answers: z
    .array(z.strictObject({
      questionId: z.uuid(),
      // null means "I don't know": guessing would inflate the level.
      optionId: z.uuid().nullable(),
    }))
    .min(1)
    .max(maxQuestions)
    .refine((answers) => new Set(answers.map((a) => a.questionId)).size === answers.length, 'Duplicate questionId'),
});
export type PlacementSubmit = z.infer<typeof placementSubmitSchema>;

// Before sign-up there are no settings: the app sends the locale it will save later.
export const publicPlacementQuerySchema = z.strictObject({
  explanationLocale: z.string().refine(hasLocaleCopy, 'Unsupported locale').default(DEFAULT_LOCALE),
});

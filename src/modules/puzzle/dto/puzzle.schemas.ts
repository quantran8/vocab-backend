import { z } from 'zod';
import { PUZZLE_EVENT_TYPE, PUZZLE_KIND, PUZZLE_REPLAY_GRANT } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';

const seq = z.number().int().min(1);
const index = z.number().int().min(0);
const questionId = z.string().min(1).max(8);
const fix = z.string().max(1).optional();

const eventSchema = z.discriminatedUnion('type', [
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.MATCH), wordQuestionId: questionId, meaningQuestionId: questionId }),
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.STRESS), questionId, syllableIndex: index }),
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.SPELLING), questionId, letterIndex: index, fix }),
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.WAGER), accepted: z.boolean() }),
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.WAGER_LETTER), letterIndex: index, fix }),
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.WAGER_WORD_DONE) }),
  z.strictObject({ seq, type: z.literal(PUZZLE_EVENT_TYPE.WAGER_STRESS), syllableIndex: index }),
]);

export const commitAttemptSchema = z.strictObject({
  endedAt: z.iso.datetime({ offset: true }),
  segmentSeconds: z.partialRecord(z.enum(PUZZLE_KIND), z.number().min(0)).optional(),
  events: z.array(eventSchema).min(1).max(POLICY.puzzle.maxEvents),
});
export type CommitAttemptBody = z.infer<typeof commitAttemptSchema>;

export const replaySchema = z.strictObject({ grant: z.enum([PUZZLE_REPLAY_GRANT.AD, PUZZLE_REPLAY_GRANT.AD_UNAVAILABLE]).optional() });
export type ReplayBody = z.infer<typeof replaySchema>;

export const placementSchema = z.strictObject({ setId: z.string().min(1).max(16), picture: z.number().int().min(1), piece: index });
export type PlacementBody = z.infer<typeof placementSchema>;

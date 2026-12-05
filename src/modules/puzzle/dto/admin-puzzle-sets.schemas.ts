import { z } from 'zod';
import { APP_LANGUAGES, PUZZLE_PIECE_COUNTS } from '../../../common/constants/domain';

export const setIdSchema = z.string().regex(/^[a-z0-9-]{1,16}$/, 'lower-case letters, digits and "-", at most 16');
export const createSetSchema = z.strictObject({ id: setIdSchema });
export type CreateSetBody = z.infer<typeof createSetSchema>;

/** A future day schedules the release; null takes it back while no learner has played it. */
export const releaseSchema = z.strictObject({ releasedOn: z.iso.date().nullable() });
export type ReleaseBody = z.infer<typeof releaseSchema>;

export const pictureParamsSchema = z.object({ setId: setIdSchema, picture: z.coerce.number().int().min(1).max(99) });
export type PictureParams = z.infer<typeof pictureParamsSchema>;

export const pictureSchema = z.strictObject({
  pieces: z.literal(PUZZLE_PIECE_COUNTS),
  /** Pieces in the order they enter the tray, the main subject last. */
  order: z.array(z.number().int().min(0)),
  names: z.partialRecord(z.enum(APP_LANGUAGES), z.string().trim().min(1).max(80)),
});
export type PictureBody = z.infer<typeof pictureSchema>;

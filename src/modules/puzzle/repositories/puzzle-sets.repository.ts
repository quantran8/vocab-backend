import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, Db, Tx } from '../../../db/db';
import { puzzlePictures, puzzleSets } from '../../../db/schema';

export type PictureRow = typeof puzzlePictures.$inferSelect;

@Injectable()
export class PuzzleSetsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  transaction<T>(run: (tx: Tx) => Promise<T>) {
    return this.db.transaction(run);
  }

  /** Every set with its pictures, whether a learner already plays it and how many do, newest first. */
  async list(setId?: string) {
    const { rows } = await this.db.execute<{ id: string; releasedOn: string | null; inUse: boolean; learners: number; pictures: PictureRow[] }>(sql`
      SELECT s.id, s.released_on::text AS "releasedOn",
        EXISTS (SELECT 1 FROM puzzle_turns t WHERE t.set_id = s.id) OR EXISTS (SELECT 1 FROM puzzle_placements p WHERE p.set_id = s.id) AS "inUse",
        (SELECT count(*)::int FROM (SELECT t.user_id FROM puzzle_turns t WHERE t.set_id = s.id
          UNION SELECT p.user_id FROM puzzle_placements p WHERE p.set_id = s.id) u) AS learners,
        COALESCE((SELECT json_agg(json_build_object('setId', p.set_id, 'picture', p.picture, 'pieces', p.pieces, 'pieceOrder', p.piece_order,
            'imageUrl', p.image_url, 'names', p.names) ORDER BY p.picture)
          FROM puzzle_pictures p WHERE p.set_id = s.id), '[]'::json) AS pictures
      FROM puzzle_sets s
      WHERE ${setId === undefined ? sql`TRUE` : sql`s.id = ${setId}`}
      ORDER BY s.released_on DESC NULLS FIRST, s.id DESC`);
    return rows;
  }

  /** Locks the set row against a concurrent release or edit. */
  async lockSet(tx: Tx, setId: string) {
    const [row] = await tx.select({ releasedOn: puzzleSets.releasedOn }).from(puzzleSets).where(eq(puzzleSets.id, setId)).for('update');
    return row;
  }

  async createSet(id: string, now: Date) {
    const rows = await this.db.insert(puzzleSets).values({ id, createdAt: now, updatedAt: now }).onConflictDoNothing().returning({ id: puzzleSets.id });
    return rows.length > 0;
  }

  async setRelease(tx: Tx, setId: string, releasedOn: string | null, now: Date) {
    await tx.update(puzzleSets).set({ releasedOn, updatedAt: now }).where(eq(puzzleSets.id, setId));
  }

  async deleteSet(tx: Tx, setId: string) {
    await tx.delete(puzzleSets).where(eq(puzzleSets.id, setId));
  }

  async picture(tx: Tx, setId: string, picture: number) {
    const [row] = await tx.select().from(puzzlePictures).where(and(eq(puzzlePictures.setId, setId), eq(puzzlePictures.picture, picture)));
    return row;
  }

  async upsertPicture(tx: Tx, row: typeof puzzlePictures.$inferInsert, now: Date) {
    const { setId, picture: _picture, ...fields } = row;
    await tx.insert(puzzlePictures).values(row).onConflictDoUpdate({ target: [puzzlePictures.setId, puzzlePictures.picture], set: fields });
    await tx.update(puzzleSets).set({ updatedAt: now }).where(eq(puzzleSets.id, setId));
  }

  async deletePicture(tx: Tx, setId: string, picture: number) {
    await tx.delete(puzzlePictures).where(and(eq(puzzlePictures.setId, setId), eq(puzzlePictures.picture, picture)));
  }
}

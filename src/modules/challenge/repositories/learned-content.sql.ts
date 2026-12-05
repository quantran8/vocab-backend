import { SQL, sql } from 'drizzle-orm';

/** Shared content, or the learner's own private Meaning while it is still in their personal list. */
export const visibleTo = (userId: string, meaning: SQL) => sql`(${meaning}.owner_user_id IS NULL OR (${meaning}.owner_user_id = ${userId}::uuid AND EXISTS (
  SELECT 1 FROM topic_meanings tm JOIN topics t ON t.id = tm.topic_id
  WHERE t.owner_user_id = ${userId}::uuid AND tm.meaning_id = ${meaning}.id)))`;

/** Learned Meanings usable in a game in `locale`; the learner's own edit replaces the gloss. */
export const learnedContent = (userId: string, locale: SQL) => sql`
  SELECT ump.meaning_id AS "meaningId", ump.learned_at, m.type_id, p.snapshot,
    p.snapshot->>'lemma' AS lemma, COALESCE(o.content->>'meaningText', p.snapshot->>'meaningText') AS gloss
  FROM user_meaning_progress ump
  JOIN meanings m ON m.id = ump.meaning_id
  JOIN active_meaning_publications a ON a.meaning_id = ump.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
  JOIN meaning_publications p ON p.id = a.publication_id
  LEFT JOIN user_meaning_overrides o ON o.user_id = ump.user_id AND o.meaning_id = ump.meaning_id AND o.locale = a.locale
  WHERE ump.user_id = ${userId}::uuid AND ${visibleTo(userId, sql`m`)}`;

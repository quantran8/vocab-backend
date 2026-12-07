import { Client } from 'pg';

export interface BenchScale {
  /** Words seeded through the admin services; the rest of the catalog clones them in SQL. */
  templateWords: number;
  /** Clone topics; catalog size is templateWords × (clones + 1). */
  clones: number;
  /** Percent of Words that get a second Meaning, outside every topic: what Daily can expand into. */
  siblingShare: number;
  learned: number;
  sessions: number;
  due: number;
  ledgerUsers: number;
  awardsPerUser: number;
}

const int = (name: string, fallback: number) => Number(process.env[name] ?? fallback);

export const scaleFromEnv = (): BenchScale => ({
  templateWords: int('BENCH_TEMPLATE_WORDS', 200),
  clones: int('BENCH_CLONES', 99),
  siblingShare: int('BENCH_SIBLING_SHARE', 50),
  learned: int('BENCH_LEARNED', 5000),
  sessions: int('BENCH_SESSIONS', 2000),
  due: int('BENCH_DUE', 1500),
  ledgerUsers: int('BENCH_LEDGER_USERS', 2000),
  awardsPerUser: int('BENCH_AWARDS_PER_USER', 200),
});

/** Same width for every clone, so example highlights keep their offsets. */
export const templateLemma = (i: number) => `w${String(i).padStart(9, '0')}`;

/**
 * Clones the template topic `clones` times into the same collection. Every text of a template word contains its
 * lemma, so one replace renames the clone; snapshot ids are swapped the same way.
 */
export async function cloneCatalog(client: Client, collectionId: string, templateTopicId: string, clones: number) {
  await client.query(`
    CREATE TEMP TABLE tpl AS
    SELECT w.id AS word, wt.id AS type, m.id AS meaning, pr.id AS pron, me.id AS ex, w.lemma, tm.curated_rank,
      a.publication_id AS pub, a.locale
    FROM topic_meanings tm
    JOIN meanings m ON m.id = tm.meaning_id
    JOIN word_types wt ON wt.id = m.type_id
    JOIN words w ON w.id = wt.word_id
    JOIN pronunciations pr ON pr.meaning_id = m.id
    JOIN meaning_examples me ON me.meaning_id = m.id
    JOIN active_meaning_publications a ON a.meaning_id = m.id
    WHERE tm.topic_id = $1`, [templateTopicId]);
  await client.query(`CREATE TEMP TABLE ctopic AS SELECT k, gen_random_uuid() AS id FROM generate_series(1, $1::int) k`, [clones]);
  await client.query(`
    INSERT INTO topics (id, collection_id, slug, title, status)
    SELECT id, $1, 'bench-' || k, 'bench-' || k, 'published' FROM ctopic`, [collectionId]);
  await client.query(`
    CREATE TEMP TABLE cmap AS
    SELECT c.k, c.id AS topic_id, t.*, gen_random_uuid() AS n_word, gen_random_uuid() AS n_type, gen_random_uuid() AS n_meaning,
      gen_random_uuid() AS n_pron, gen_random_uuid() AS n_ex, gen_random_uuid() AS n_pub,
      'w' || lpad((c.k * 1000000 + substring(t.lemma FROM 2)::int)::text, 9, '0') AS n_lemma
    FROM ctopic c CROSS JOIN tpl t`);
  const steps = [
    `INSERT INTO words (id, language, lemma, homograph_key, created_at, syllables)
     SELECT n_word, w.language, n_lemma, w.homograph_key, w.created_at, w.syllables FROM cmap JOIN words w ON w.id = cmap.word`,
    `INSERT INTO word_types (id, word_id, part_of_speech)
     SELECT n_type, n_word, wt.part_of_speech FROM cmap JOIN word_types wt ON wt.id = cmap.type`,
    `INSERT INTO meanings (id, type_id, cefr_level, core_definition, origin, created_by_user_id, owner_user_id, reviewed_by_user_id,
       reviewed_at, popularity, sense_tier, created_at)
     SELECT n_meaning, n_type, m.cefr_level, replace(m.core_definition, lemma, n_lemma), m.origin, m.created_by_user_id, m.owner_user_id,
       m.reviewed_by_user_id, m.reviewed_at, m.popularity, m.sense_tier, m.created_at
     FROM cmap JOIN meanings m ON m.id = cmap.meaning`,
    `INSERT INTO pronunciations (id, meaning_id, accent_locale, ipa, audio_asset_key, stressed_index, created_at)
     SELECT n_pron, n_meaning, p.accent_locale, p.ipa, replace(p.audio_asset_key, lemma, n_lemma), p.stressed_index, p.created_at
     FROM cmap JOIN pronunciations p ON p.id = cmap.pron`,
    `INSERT INTO meaning_examples (id, meaning_id, source_text, target_locator)
     SELECT n_ex, n_meaning, replace(e.source_text, lemma, n_lemma), e.target_locator FROM cmap JOIN meaning_examples e ON e.id = cmap.ex`,
    `INSERT INTO meaning_localizations (meaning_id, locale, meaning_text, definition_text, editorial_state, origin, updated_at)
     SELECT n_meaning, l.locale, replace(l.meaning_text, lemma, n_lemma), replace(l.definition_text, lemma, n_lemma), l.editorial_state,
       l.origin, l.updated_at
     FROM cmap JOIN meaning_localizations l ON l.meaning_id = cmap.meaning`,
    `INSERT INTO example_localizations (example_id, locale, translation_text)
     SELECT n_ex, x.locale, replace(x.translation_text, lemma, n_lemma) FROM cmap JOIN example_localizations x ON x.example_id = cmap.ex`,
    `INSERT INTO meaning_publications (id, meaning_id, locale, revision, snapshot, approved_at, published_at)
     SELECT n_pub, n_meaning, p.locale, p.revision,
       replace(replace(replace(replace(replace(p.snapshot::text,
         word::text, n_word::text), type::text, n_type::text), meaning::text, n_meaning::text), pron::text, n_pron::text), lemma, n_lemma)::jsonb,
       p.approved_at, p.published_at
     FROM cmap JOIN meaning_publications p ON p.id = cmap.pub`,
    `INSERT INTO active_meaning_publications (meaning_id, locale, publication_id) SELECT n_meaning, locale, n_pub FROM cmap`,
    `INSERT INTO topic_meanings (topic_id, meaning_id, curated_rank) SELECT topic_id, n_meaning, curated_rank FROM cmap`,
  ];
  for (const step of steps) await client.query(step);
}

/**
 * A second Meaning on the same word type for `share` percent of the catalog's Words, in no topic, alternating common
 * and peripheral: the expansion pool then holds both Meanings Daily may teach and ones it must skip.
 */
export async function addSiblingMeanings(client: Client, share: number) {
  await client.query(`
    CREATE TEMP TABLE sib AS
    SELECT m.id AS meaning, pr.id AS pron, me.id AS ex, a.publication_id AS pub, a.locale, w.lemma,
      gen_random_uuid() AS n_meaning, gen_random_uuid() AS n_pron, gen_random_uuid() AS n_ex, gen_random_uuid() AS n_pub,
      CASE WHEN row_number() OVER (ORDER BY w.lemma) % 2 = 0 THEN 'common' ELSE 'peripheral' END AS tier
    FROM topic_meanings tm
    JOIN meanings m ON m.id = tm.meaning_id
    JOIN word_types wt ON wt.id = m.type_id
    JOIN words w ON w.id = wt.word_id
    JOIN pronunciations pr ON pr.meaning_id = m.id
    JOIN meaning_examples me ON me.meaning_id = m.id
    JOIN active_meaning_publications a ON a.meaning_id = m.id
    WHERE abs(hashtext(w.id::text)) % 100 < $1`, [share]);
  const second = `'nghĩa ' || lemma || ' (2)'`;
  const steps = [
    `INSERT INTO meanings (id, type_id, cefr_level, core_definition, origin, reviewed_at, popularity, sense_tier, created_at)
     SELECT n_meaning, m.type_id, m.cefr_level, m.core_definition || ' (2)', m.origin, m.reviewed_at, m.popularity, tier, m.created_at
     FROM sib JOIN meanings m ON m.id = sib.meaning`,
    `INSERT INTO pronunciations (id, meaning_id, accent_locale, ipa, audio_asset_key, stressed_index, created_at)
     SELECT n_pron, n_meaning, p.accent_locale, p.ipa, replace(p.audio_asset_key, '.mp3', '-2.mp3'), p.stressed_index, p.created_at
     FROM sib JOIN pronunciations p ON p.id = sib.pron`,
    `INSERT INTO meaning_examples (id, meaning_id, source_text, target_locator)
     SELECT n_ex, n_meaning, e.source_text, e.target_locator FROM sib JOIN meaning_examples e ON e.id = sib.ex`,
    `INSERT INTO meaning_localizations (meaning_id, locale, meaning_text, definition_text, editorial_state, origin, updated_at)
     SELECT n_meaning, l.locale, ${second}, l.definition_text || ' (2)', l.editorial_state, l.origin, l.updated_at
     FROM sib JOIN meaning_localizations l ON l.meaning_id = sib.meaning`,
    `INSERT INTO example_localizations (example_id, locale, translation_text)
     SELECT n_ex, x.locale, x.translation_text FROM sib JOIN example_localizations x ON x.example_id = sib.ex`,
    `INSERT INTO meaning_publications (id, meaning_id, locale, revision, snapshot, approved_at, published_at)
     SELECT n_pub, n_meaning, p.locale, p.revision,
       jsonb_set(replace(replace(replace(p.snapshot::text, meaning::text, n_meaning::text), pron::text, n_pron::text), '.mp3', '-2.mp3')::jsonb,
         '{meaningText}', to_jsonb(${second})),
       p.approved_at, p.published_at
     FROM sib JOIN meaning_publications p ON p.id = sib.pub`,
    `INSERT INTO active_meaning_publications (meaning_id, locale, publication_id) SELECT n_meaning, locale, n_pub FROM sib`,
  ];
  for (const step of steps) await client.query(step);
}

/**
 * A learner of three years: `learned` Meanings from clone topics 2.., `due` of them due now, `sessions` committed
 * sessions spread evenly, and eight memory observations per session.
 */
export async function seedHeavyHistory(client: Client, userId: string, now: Date, scale: BenchScale) {
  const { learned, sessions, due } = scale;
  await client.query(`
    CREATE TEMP TABLE learned AS
    SELECT (row_number() OVER (ORDER BY k, curated_rank) - 1)::int AS n, n_meaning AS meaning_id, topic_id
    FROM cmap WHERE k >= 2 ORDER BY k, curated_rank LIMIT $1`, [learned]);
  await client.query(`
    CREATE TEMP TABLE hsess AS
    SELECT j, gen_random_uuid() AS id,
      $1::timestamptz - interval '1 day' - interval '1095 days' * (($2::int - j)::float8 / $2::int) AS issued_at
    FROM generate_series(0, $2::int - 1) j`, [now, sessions]);
  await client.query(`
    INSERT INTO learning_sessions (id, user_id, mode, status, scope_snapshot, plan_version, policy_versions, issued_at, expires_at,
      committed_at, commit_request_sha256, commit_response, result)
    SELECT id, $1, 'daily', 'committed', '{}', 'bench', '{}', issued_at, issued_at + interval '72 hours',
      issued_at + interval '10 minutes', repeat('0', 64), '{}', '{}'
    FROM hsess`, [userId]);
  await client.query(`
    INSERT INTO user_meaning_progress (user_id, meaning_id, learned_at, learned_session_id, last_reviewed_at, next_review_at,
      stability, difficulty, lapse_count, scheduler_version, version, learned_via_topic_id)
    SELECT $1, l.meaning_id, s.issued_at + interval '10 minutes', s.id, s.issued_at + interval '10 minutes',
      CASE WHEN l.n < $4 THEN $2::timestamptz - interval '1 day' * (1 + l.n % 30) ELSE $2::timestamptz + interval '1 day' * (1 + l.n % 90) END,
      1 + l.n % 120, 5, l.n % 3, 'bench', 1, l.topic_id
    FROM learned l JOIN hsess s ON s.j = (l.n::bigint * $3 / (SELECT count(*) FROM learned))::int`,
  [userId, now, sessions, due]);
  await client.query(`
    INSERT INTO memory_observations (session_id, user_id, meaning_id, signal, is_primed, source_task_ids, grade, evidence_weight, observed_at)
    SELECT s.id, $1, l.meaning_id, 'unaided_recall', false, '[]', 'good', 1, s.issued_at + interval '10 minutes'
    FROM hsess s CROSS JOIN generate_series(1, 8) o
    JOIN learned l ON l.n = (s.j::bigint * (SELECT count(*) FROM learned) / $2)::int - o * 7
    ON CONFLICT DO NOTHING`, [userId, sessions]);
}

/** Other learners' LP ledger, so the nightly reconcile scans a ledger of realistic size. */
export async function seedLedger(client: Client, now: Date, avatarKey: string, scale: BenchScale) {
  const { ledgerUsers, awardsPerUser } = scale;
  await client.query(`
    CREATE TEMP TABLE lusers AS
    SELECT n, gen_random_uuid() AS id, gen_random_uuid() AS sid FROM generate_series(1, $1::int) n`, [ledgerUsers]);
  await client.query(`
    INSERT INTO app_user (id, identity_subject, username, avatar_key)
    SELECT id, 'bench-ledger-' || n, 'ledger' || n, $1 FROM lusers`, [avatarKey]);
  await client.query(`
    INSERT INTO learning_sessions (id, user_id, mode, status, plan_version, issued_at, expires_at, committed_at,
      commit_request_sha256, commit_response, result)
    SELECT sid, id, 'daily', 'committed', 'bench', $1::timestamptz - interval '800 days', $1::timestamptz - interval '797 days',
      $1::timestamptz - interval '800 days', repeat('0', 64), '{}', '{}'
    FROM lusers`, [now]);
  await client.query(`
    INSERT INTO learning_point_awards (id, user_id, session_id, meaning_id, award_type, award_key, points, awarded_at, scoring_day,
      week_start, lp_policy_version, content_provenance)
    SELECT gen_random_uuid(), u.id, u.sid, gen_random_uuid(), 'due_review_completed', 'bench-' || a, 5, x.t,
      (x.t AT TIME ZONE 'UTC')::date, date_trunc('week', x.t AT TIME ZONE 'UTC')::date, 'bench', 'catalog'
    FROM lusers u CROSS JOIN generate_series(1, $2::int) a
    CROSS JOIN LATERAL (SELECT $1::timestamptz - interval '1 hour' - interval '1 day' * (a % 700) AS t) x`, [now, awardsPerUser]);
}

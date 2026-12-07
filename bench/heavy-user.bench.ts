import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { POLICY } from '../src/config/policy';
import { QueryStats } from '../src/db/db';
import { MaintenanceService } from '../src/modules/maintenance/services/maintenance.service';
import { EffortRepository } from '../src/modules/learning-points/repositories/effort.repository';
import { PlannerRepository } from '../src/modules/session-planner/repositories/planner.repository';
import { YearReviewService } from '../src/modules/year-review/services/year-review.service';
import { CAPS, createHarness, Harness, seedWord } from '../test/support/app';
import { answers } from '../test/support/driver';
import { addSiblingMeanings, cloneCatalog, scaleFromEnv, seedHeavyHistory, seedLedger, templateLemma } from './seed';
import { assertLocal } from './global-setup';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const RUNS = Number(process.env.BENCH_RUNS ?? 5);
const TOP_QUERIES = 3;
const DEFAULT_LOCALE = 'vi-VN';

interface Captured { query: string; params: unknown[] }
interface Replayed { ms: number; rows: number; sharedRead: number; sharedHit: number; snippet: string; error?: string }
interface Result { name: string; user: string; runs: number[]; queries: number; top: Replayed[] }

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const snippet = (q: string) => q.replace(/\s+/g, ' ').trim().slice(0, 140);

describe('heavy-user benchmark', () => {
  let h: Harness;
  let explain: Client;
  const results: Result[] = [];
  const plans: { name: string; plan: string }[] = [];
  let poolNote = '';
  const scale = scaleFromEnv();

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL!;
    assertLocal(url);
    h = await createHarness();
    explain = new Client({ connectionString: url });
    await explain.connect();
  });
  afterAll(async () => {
    await explain?.end();
    await h?.close();
  });

  const api = (method: 'get' | 'post' | 'put', path: string, token: string) =>
    h.http()[method](path).set('Authorization', `Bearer ${token}`);

  async function replay({ query, params }: Captured): Promise<Replayed> {
    try {
      await explain.query('BEGIN');
      const { rows } = await explain.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query}`, params as unknown[]);
      const [{ Plan: plan, 'Execution Time': ms }] = rows[0]['QUERY PLAN'];
      return { ms, rows: plan['Actual Rows'], sharedRead: plan['Shared Read Blocks'], sharedHit: plan['Shared Hit Blocks'], snippet: snippet(query) };
    } catch (error) {
      return { ms: 0, rows: 0, sharedRead: 0, sharedHit: 0, snippet: snippet(query), error: String(error).slice(0, 120) };
    } finally {
      await explain.query('ROLLBACK');
    }
  }

  async function textPlan({ query, params }: Captured) {
    try {
      await explain.query('BEGIN');
      const { rows } = await explain.query(`EXPLAIN (ANALYZE, BUFFERS) ${query}`, params as unknown[]);
      return rows.map((r) => r['QUERY PLAN']).join('\n');
    } finally {
      await explain.query('ROLLBACK');
    }
  }

  /** One warm-up, RUNS timed runs; the last run's statements are replayed under EXPLAIN ANALYZE. */
  async function measure(name: string, user: string, run: () => Promise<unknown>) {
    const stats = h.app.get(QueryStats);
    await run();
    const runs: number[] = [];
    let captured: Captured[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      captured = [];
      stats.onQuery = (query, params) => captured.push({ query, params });
      const start = performance.now();
      const out = await run();
      // A scenario that needs setup returns { benchMs } for its own step.
      const own = (out as { benchMs?: number } | undefined)?.benchMs;
      runs.push(own ?? performance.now() - start);
      stats.onQuery = undefined;
    }
    const replayable = captured.filter((c) => /^\s*(select|with|insert|update|delete)/i.test(c.query));
    const top: (Replayed & { source: Captured })[] = [];
    for (const c of replayable) top.push({ ...(await replay(c)), source: c });
    top.sort((a, b) => b.ms - a.ms);
    if (top[0] && !top[0].error) plans.push({ name: `${name} (${user})`, plan: await textPlan(top[0].source) });
    results.push({ name, user, runs, queries: captured.length, top: top.slice(0, TOP_QUERIES) });
  }

  async function onboard(token: string, collectionId: string, topicIds: string[]) {
    await api('put', '/v1/me/levels', token).send({ proficiencyLevel: 'B1' }).expect(200);
    await api('put', '/v1/me/scope', token).send({ collectionId, topicIds }).expect(200);
    const { rows: [user] } = await h.db.execute<{ id: string }>(sql`SELECT id FROM app_user ORDER BY created_at DESC, id DESC LIMIT 1`);
    return user.id;
  }

  it('measures', async () => {
    const t0 = performance.now();
    const words = Array.from({ length: scale.templateWords }, (_, i) => {
      const lemma = templateLemma(i);
      return seedWord(i, {
        lemma, example: `Use ${lemma} here.`, meaningText: `nghĩa ${lemma}`, definitionText: `định nghĩa ${lemma}`,
        translation: `Dùng ${lemma} ở đây.`, audioUrl: `https://cdn.example.invalid/audio/${lemma}.mp3`,
      });
    });
    const seeded = await h.seed('bench', words);
    const seeder = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await seeder.connect();
    await cloneCatalog(seeder, seeded.collectionId, seeded.topicId, scale.clones);
    await addSiblingMeanings(seeder, scale.siblingShare);
    const { rows: topicRows } = await seeder.query<{ id: string }>(
      `SELECT id FROM ctopic WHERE k IN (1, 2) ORDER BY k`);
    const activeTopics = [seeded.topicId, ...topicRows.map((r) => r.id)];

    const heavy = await h.token('bench-heavy');
    const heavyId = await onboard(heavy, seeded.collectionId, activeTopics);
    const light = await h.token('bench-light');
    await onboard(light, seeded.collectionId, activeTopics);

    const now = h.clock.now();
    await seedHeavyHistory(seeder, heavyId, now, scale);
    const { rows: [{ avatar_key: avatarKey }] } = await seeder.query(`SELECT avatar_key FROM app_user WHERE id = $1`, [heavyId]);
    await seedLedger(seeder, now, avatarKey, scale);
    await seeder.query('ANALYZE');
    await seeder.end();
    const seedSeconds = (performance.now() - t0) / 1000;

    const home = (await api('get', '/v1/me/learn-home', heavy).expect(200)).body;
    poolNote = `heavy user: remainingExpansions ${home.scope.remainingExpansions}, expansionsReady ${home.scope.expansionsReady ?? '?'}`;
    const yearReview = h.app.get(YearReviewService);
    for (const [user, token] of [['heavy', heavy], ['light', light]] as const) {
      await measure('POST /v1/sessions/plan (daily)', user, () =>
        api('post', '/v1/sessions/plan', token).send({ mode: 'daily', capabilities: CAPS }).expect(200));
      let planned: Json;
      await measure('POST /v1/sessions/:id/commit', user, async () => {
        planned = (await api('post', '/v1/sessions/plan', token).send({ mode: 'daily', capabilities: CAPS }).expect(200)).body;
        const start = performance.now();
        await api('post', `/v1/sessions/${planned.sessionId}/commit`, token).send(answers(planned)).expect(200);
        return { benchMs: performance.now() - start };
      });
      await measure('GET /v1/me/learn-home', user, () => api('get', '/v1/me/learn-home', token).expect(200));
      await measure('GET /v1/me/learning-journey?period=all', user, () => api('get', '/v1/me/learning-journey?period=all', token).expect(200));
      await measure('GET /v1/me/learning-journey?period=month', user, () =>
        api('get', '/v1/me/learning-journey?period=month', token).expect(200));
      await measure('GET /v1/me/journey', user, () => api('get', '/v1/me/journey', token).expect(200));
      await measure('GET /v1/me/year-review (uncached)', user, async () => {
        yearReview.clear();
        await api('get', `/v1/me/year-review?year=${now.getUTCFullYear()}`, token).expect(200);
      });
      await measure('GET /v1/me/words/stats', user, () => api('get', '/v1/me/words/stats', token).expect(200));
    }
    const planner = h.app.get(PlannerRepository);
    await measure('distractorPool', 'catalog', () => planner.distractorPool(DEFAULT_LOCALE, POLICY.session.distractorPoolSize));
    const effort = h.app.get(EffortRepository);
    await measure('reconcile (03:00 cron)', 'ledger', () => effort.reconcile(h.clock.now()));
    const maintenance = h.app.get(MaintenanceService);
    await measure('cleanup (hourly cron)', 'all', () => maintenance.cleanup());

    await writeReport(seedSeconds);
  });

  async function counts() {
    const tables = ['meanings', 'meaning_publications', 'learning_sessions', 'user_meaning_progress', 'memory_observations', 'learning_point_awards'];
    const { rows } = await h.db.execute<{ t: string; n: string }>(sql.raw(
      tables.map((t) => `SELECT '${t}' AS t, count(*)::text AS n FROM ${t}`).join(' UNION ALL ')));
    return rows;
  }

  async function writeReport(seedSeconds: number) {
    const lines: string[] = [];
    lines.push(`# Benchmark heavy user, ${new Date().toISOString()}`, '');
    const { rows: [{ jit }] } = await h.db.execute<{ jit: string }>(sql`SELECT current_setting('jit') AS jit`);
    lines.push(`Scale: \`${JSON.stringify(scale)}\`, runs: ${RUNS}, seed: ${seedSeconds.toFixed(0)}s, jit: ${jit}`, '');
    lines.push(poolNote, '');
    lines.push('| Table | Rows |', '|---|---:|', ...(await counts()).map((c) => `| ${c.t} | ${c.n} |`), '');
    lines.push('| Scenario | User | Median ms | Max ms | Queries |', '|---|---|---:|---:|---:|');
    for (const r of results) {
      lines.push(`| ${r.name} | ${r.user} | ${median(r.runs).toFixed(1)} | ${Math.max(...r.runs).toFixed(1)} | ${r.queries} |`);
    }
    lines.push('', '## Slowest statements per scenario (EXPLAIN ANALYZE replay)', '');
    for (const r of results) {
      lines.push(`### ${r.name} (${r.user})`, '');
      for (const q of r.top) {
        lines.push(q.error
          ? `- replay failed: ${q.error} — \`${q.snippet}\``
          : `- **${q.ms.toFixed(1)} ms**, rows ${q.rows}, buffers hit ${q.sharedHit} / read ${q.sharedRead} — \`${q.snippet}\``);
      }
      lines.push('');
    }
    const report = lines.join('\n');
    mkdirSync('bench/results', { recursive: true });
    const file = `bench/results/heavy-user-${new Date().toISOString().replace(/[:.]/g, '-')}.md`;
    writeFileSync(file, report);
    writeFileSync(file.replace(/\.md$/, '-plans.txt'), plans.map((p) => `===== ${p.name}\n${p.plan}`).join('\n\n'));
    console.log(report);
    console.log(`\nReport: ${file}`);
  }
});

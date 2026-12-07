import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';

export const DEFAULT_BENCH_URL = 'postgresql://postgres:postgres@localhost:54330/vocab_bench';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** The benchmark wipes its database: refuse anything but a local server, whatever the env says. */
export function assertLocal(url: string) {
  const { hostname } = new URL(url);
  if (!LOCAL_HOSTS.has(hostname)) throw new Error(`BENCH_DATABASE_URL must point at a local Postgres, got host ${hostname}`);
}

export default async function setup() {
  const url = process.env.BENCH_DATABASE_URL ?? DEFAULT_BENCH_URL;
  assertLocal(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;`);
  await client.query(`ALTER DATABASE ${client.database} SET timezone = 'UTC'`);
  // BENCH_JIT=off compares against a server with JIT disabled; default keeps Postgres' own setting.
  await client.query(`ALTER DATABASE ${client.database} ${process.env.BENCH_JIT === 'off' ? 'SET jit = off' : 'RESET jit'}`);
  await client.end();
  const pool = new Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder: 'drizzle' });
  await pool.end();
  // The harness reads TEST_DATABASE_URL.
  process.env.TEST_DATABASE_URL = url;
}

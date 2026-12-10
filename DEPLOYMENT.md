# Deployment

vocab-backend runs on the same OCI VM as money-space-backend and is served from
money-space's domain at **`https://<money-space domain>/service/vocab/`**.

```
push to master ──> lint + tests ──> build arm64 image ──> OCIR (vocab-backend repo) ──> ssh to the VM
                                                                          │
   /opt/money-space (money-space)            <APP_DIR> (vocab)            │
   ├─ caddy :80/:443 ── edge network ──────> vocab-backend              ◄┘
   │   └─ routes/vocab.caddy  (written by this deploy)
   └─ backend, redis
```

- Caddy belongs to money-space. This deploy writes `routes/vocab.caddy` into
  money-space's directory and reloads Caddy; `handle_path` strips
  `/service/vocab`, so the app still serves `/v1`, `/health` and `/docs` at its root.
- Migrations (`node dist/db/migrate.js`, same journal as `drizzle-kit migrate`)
  run on every deploy **before** the restart. Tick *skip_migrations* on a manual
  run to skip them.
- The app port is published on `127.0.0.1` only; the public path goes through Caddy.

## One-time setup

1. **money-space first.** Deploy money-space with its shared-edge change
   (Caddyfile `import /etc/caddy/routes/*.caddy`, `routes/` mount, `edge`
   network). Until then this deploy stops at *Publish the Caddy route* with a
   clear error.
2. **OCIR repository.** Create `vocab-backend` in the same compartment as
   `money-space-backend` (Console → Developer Services → Container Registry, or a
   second `oci_artifacts_container_repository` in money-space's `terraform/`).
3. **App directory.** The `deploy` user has no sudo and only owns
   `/opt/money-space`, so pick a directory it owns, e.g. `/home/deploy/vocab-backend`.
   The workflow creates it.

## GitHub settings (this repo)

**Secrets** — the first five are the same values as in money-space:

| Secret | Value |
| --- | --- |
| `OCI_HOST` | same as money-space |
| `OCI_SSH_USER` | `deploy` |
| `OCI_SSH_PRIVATE_KEY` | same key as money-space (`~/.ssh/money_space_deploy`) |
| `OCIR_USERNAME` | same as money-space |
| `OCIR_TOKEN` | same as money-space |
| `APP_DIR` | `/home/deploy/vocab-backend` |
| `DATABASE_URL` | Supabase transaction pooler (6543) |
| `DIRECT_URL` | session/direct connection (5432), used by migrations |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | from `.env` |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_FREE_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY` | optional; unset disables that provider |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 API token for audio uploads; unset disables generated audio |
| `PLAYSTORE_SERVICE_ACCOUNT_JSON` | base64 of the Play service account's JSON key (`base64 -i key.json`); the account needs "View financial data" in Play Console. Unset: Play purchases answer `503 PLAYSTORE_UNAVAILABLE` |

**Variables**:

| Variable | Value |
| --- | --- |
| `OCIR_REGISTRY` | same as money-space, e.g. `ap-singapore-1.ocir.io` |
| `OCIR_NAMESPACE` | same as money-space |
| `OCIR_REPOSITORY` | `vocab-backend` |
| `DOMAIN_NAME` | money-space's `DOMAIN_NAME`; unset skips the Caddy route |
| `BUILD_PLATFORM` | `linux/arm64` (default) or `linux/amd64` |
| `APP_PORT` | loopback port on the VM, default `3001` (money-space uses 3000) |
| `EDGE_DIR` | money-space's `APP_DIR`, default `/opt/money-space` |
| optional | `AZURE_SPEECH_REGION`, `AZURE_SPEECH_FREE_REGION`, `AZURE_SPEECH_FREE_MAX_WAIT_MS`, `SPEECH_MONTHLY_MINUTES`, `SPEECH_YEARLY_MINUTES`, `SPEECH_YEARLY_PRODUCT_IDS`, `APPLE_ANDROID_PACKAGE`, `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL`, `LEXICAL_AI_MODEL`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID`, `ELEVENLABS_VOICE_OPTIONS`, `DB_POOL_SIZE`, `JWT_AUDIENCE`, `ENABLE_CRON`, `RANKING_ENABLED`, `FREE_MAX_TOPICS`, `FREE_MAX_NEW_WORDS`, `REDEEM_ENABLED`, `AD_EVERY_SESSIONS`, `PUZZLE_CHALLENGE_ENABLED`, `PUZZLE_STUDY_DAYS_PER_TURN`, `APPSTORE_BUNDLE_ID`, `APPSTORE_PRODUCT_IDS`, `APPSTORE_PAYWALL_PRODUCT_IDS`, `APPSTORE_LIMIT_OFFER_PRODUCT_ID`, `LIMIT_OFFER_HOURS`, `PLAYSTORE_PACKAGE_NAME`, `PLAYSTORE_PRODUCT_IDS`, `PLAYSTORE_LIFETIME_PRODUCT_IDS`, `PLAYSTORE_PAYWALL_PRODUCT_IDS` |
| `PLAYSTORE_PUSH_AUDIENCE`, `PLAYSTORE_PUSH_SERVICE_ACCOUNT` | audience and service account email of the Pub/Sub push subscription for Play Real-time Developer Notifications (push URL `https://<domain>/service/vocab/v1/playstore/notifications`). Unset audience refuses every push |
| `TRUST_PROXY_HOPS` | proxies in front of the app whose `X-Forwarded-For` is trusted for the client IP the rate limit counts (default `1`: Caddy). Set `2` if Cloudflare's proxy is turned on in front of Caddy |
| `CORS_ORIGINS` | comma-separated browser origins allowed to call the API, e.g. `https://vocab-admin.vercel.app`; add the landing page's origin for the waitlist (`POST /v1/public/waitlist`). Unset keeps CORS off |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_EMAIL` | login name and address of the seeded admin. Without them the admin signs in by email only. The password is not deployed: `pnpm db:seed` reads it from your local `.env` |

An unset optional value is left out of the VM's `.env`, so the defaults in
`src/config/app-config.ts` apply.

**Registry pruning** (`prune-registry.yml`, weekly): needs the same
`OCI_CLI_*`, `OCI_COMPARTMENT_ID` secrets and `OCI_CLI_REGION` variable as
money-space. It only touches the repository named by `OCIR_REPOSITORY`.

## Database at launch: self-hosted Postgres

Decided 2026-12-07: at launch the database moves off Supabase cloud to a Postgres
we host ourselves. Checklist for that server:

- **`jit = off`** for the API's role (`ALTER ROLE <api role> SET jit = off;`) or in
  `postgresql.conf`. With JIT on, Postgres spends up to ~1 s compiling the large
  CTE queries that run in ~30 ms (docs/scalability-review.md, item 17 and §3).
- **`timezone = 'UTC'`** for the database, as the tests and the benchmark use.
- **RLS:** every table has RLS enabled and no policies. The API must connect as
  the tables' owner (or a role with `BYPASSRLS`), otherwise every query returns
  no rows.
- **`pg_stat_statements`** in `shared_preload_libraries`, to rank the costliest
  statements under real load.
- **Connections:** `max_connections` must cover `DB_POOL_SIZE` per API instance
  plus migrations and admin sessions. Without a transaction pooler in front,
  session `SET` is safe again, but keep using `SET LOCAL` inside transactions.
- **Backups:** base backups plus WAL archiving (point-in-time restore), and a
  tested restore; Supabase did this for us.
- **Auth:** the API also uses Supabase Auth (`SUPABASE_URL`, JWKS, admin API).
  Whether Auth stays on Supabase is a separate decision.

Before switching, run `pnpm bench` (local Docker Postgres, see
docs/scalability-review.md §3) with the server's settings to compare.

## Operations

- Logs: Actions → *Fetch backend logs*.
- Rollback: on the VM set `BACKEND_IMAGE` in `$APP_DIR/.env` to an older
  `:<sha>` and run `docker compose up -d`. Migrations are not reversed.
- Local image: `docker build -t vocab-backend .`

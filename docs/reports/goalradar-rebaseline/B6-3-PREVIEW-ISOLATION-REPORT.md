# B6.3 — Preview Isolation Report

Status: Current — **runtime isolation implemented and proven locally; cloud resources not created (owner)**
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when the preview project/database exists, a KV writer is added, or a Preview-scoped variable changes.
Authority: B6.3 evidence. Supersedes the "page paths: configuration-only" conclusion of `B6-PREVIEW-ISOLATION-READINESS.md` §3. Decision: ADR-014.

Prepared by an AI agent (Claude Code). External systems were inspected **read-only** in the owner's signed-in Chrome (GitHub, Vercel); nothing was changed, no value was revealed, no login performed. Upstash and UptimeRobot showed login forms and were not accessed.

## 1. Observed external state (2026-11-27, read-only)

| Fact | Source | Consequence |
|---|---|---|
| **Repository `thachnn87/goalradar` is PUBLIC** | GitHub repo page | E-1…E-4 are publicly readable in history → rotation is urgent; history rewrite now advisable (B6 audit §5 condition met); "push as private backup" is **not** an option |
| Vercel has one project `goalradar-v2`; no separate Preview project | Vercel dashboard | Preview project must be created |
| Upstash store `goalradar-kv` linked to **All Environments**; `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` scoped All Environments | Vercel Storage / Env | every Preview (and Development) deployment receives production KV |
| `FOOTBALL_API_KEY`, `API_FOOTBALL_KEY`, `REVALIDATE_SECRET`, `CRON_SECRET`, `DEBUG_TOKEN`, `NEXT_PUBLIC_GA_MEASUREMENT_ID`, 4 feature flags scoped **Production and Preview** | Vercel Env | Preview shares secrets, provider quota and GA property |
| A Preview deployment exists: branch `epic/wc-frozen-flip`, 2026-09-08, Ready | Vercel Deployments (preview filter) | it runs with production KV/secrets today (built before this guard) |
| GitHub Actions: all 4 scheduled workflows **Disabled**; last runs 2026-11-08 (GMT+7) | GitHub Actions | production ingest is not scheduled by GitHub since 2026-11-08 |
| Actions secret `CRON_SECRET` last updated 2026-06-12 | GitHub Actions secrets (metadata) | predates its exposure (2026-07-02) |

## 2. Implementation

| File | Change |
|---|---|
| `src/lib/preview-isolation.ts` | `applyPreviewIsolation(env)`: on `VERCEL_ENV=preview` remove all shared KV/Redis variables and 12 server secrets/keys; re-populate each only from `PREVIEW_<NAME>`; never re-enable `CRON_ALLOW_QUERY_SECRET`; logs names only |
| `src/instrumentation.ts` (new) | runs the isolation once per server instance before any request |
| `next.config.ts` | runs the isolation when the config loads (build + prerender workers inherit it) |
| `src/lib/consent.ts`, `src/app/layout.tsx` | on Preview: no AdSense, no OneSignal; GA only from `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` |

Why it works: all 26 KV writers (and all readers) use the `@vercel/kv` default client, which reads `KV_REST_API_URL`/`KV_REST_API_TOKEN` lazily on first use; `kv-cache` evaluates its availability when first imported (after instrumentation). Secrets are read per request by `endpoint-auth` and route checks.

## 3. Evidence

| Test | Production-mode control | Preview mode |
|---|---|---|
| Keyless build with a fake "production" KV host (`prod-db.example.test`, unresolvable) | 39 KV `fetch failed` lines (build tried the host) | **0** |
| `next start` (127.0.0.1) with fake KV + fake production `CRON_SECRET`; `/`, `/fixtures`, `/standings`, `/leagues` | 200 ×4; 21 KV `fetch failed` | 200 ×4; **0**; log `[PreviewIsolation] KV: disabled; from PREVIEW_*: none` |
| `GET /api/cron/orchestrator` with the production secret | 503 (authorised, lock unavailable) | **401** |
| Provider calls | 0 | 0 |

Unit/integration tests `b63-preview-isolation.test.ts` (14; real `@vercel/kv`, transport mocked): shared credentials → client cannot be created, `withKVCache` uses the keyless fetcher, production secret rejected (cron/debug/query), provider keys removed, log value-free; with preview variables → client connects to the preview URL only and only the preview secret authenticates; production/local unchanged; `next.config.ts` strips on Preview builds only; commercial services off on Preview. **Mutation check:** disabling the guard fails 8 of 14.

Existing coverage retained: cron gate before lock/write (`b6-env-guard`, `b6-kv-writers`), Preview query opt-in ignored (`b62`), Preview `X-Robots-Tag` (`b6-env-guard`), ads/analytics/push off by default (`b5-consent`, `b5-commercial`), keyless build = 0 provider calls.

## 4. KV write-path isolation matrix

All modules: client `kv` from `@vercel/kv` → env `KV_REST_API_URL` + `KV_REST_API_TOKEN` (via `PREVIEW_KV_REST_API_*` on Preview). Isolation mechanism for **every** row: `applyPreviewIsolation` (build + runtime); cron rows additionally `cronEnvironmentGate`.

| Module | Write ops | Class | Extra gate | Test coverage | Remaining uncertainty |
|---|---|---|---|---|---|
| `app/sitemap.ts` | set | request-path | — | b63 (client), b6-kv-writers | none in code |
| `api/newsletter/subscribe` | hset, sadd, incr, expire | request-path (public POST) | — | b63, inventory | Postgres/Resend also isolated (PREVIEW_* only) |
| `api/push/opt-in` | incr | request-path | — | b63, inventory | — |
| `lib/kv-cache` | set, del | shared-lib | `KV_ENABLED` at import | b63 (`withKVCache` fallback) | — |
| `lib/match-snapshot` | set, del | shared-lib | — | b63, inventory | — |
| `lib/authority-cache` | set | shared-lib | — | b63, inventory | — |
| `lib/authority-telemetry` | hset, hincrby, expire | shared-lib | — | inventory | — |
| `lib/confidence-history` | zadd, zremrangebyscore | shared-lib | — | inventory | — |
| `lib/af-id-map` | set | shared-lib | — | inventory | — |
| `lib/espn-id-map` | set | shared-lib | — | inventory | — |
| `lib/match-identity` | set | shared-lib | — | inventory | — |
| `lib/rate-safe` | set, del | shared-lib | — | inventory | — |
| `lib/refresh` | set | shared-lib | — | inventory | — |
| `lib/cron-recorder` | set | shared-lib | — | inventory | — |
| `lib/revalidation` | set | shared-lib | — | inventory | — |
| `api/cron/repair-enrichment` | del | cron | `cronEnvironmentGate` | b6-env-guard, b6-kv-writers | — |
| `lib/cron-run-lock` | set, eval | cron | gate precedes lock | b6-env-guard | — |
| `lib/health-archive` | zadd, zremrangebyscore | cron | gate | inventory | — |
| `lib/repair-history` | zadd, zremrangebyscore | cron | gate | inventory | — |
| `lib/prewarm/worldcup` | set | cron | gate | inventory | — |
| `api/debug/data18c1-repair-test` | del | protected-ops | Bearer (PREVIEW_* secret) | b63 (auth) | — |
| `api/debug/data18c2-bulk-repair` | del | protected-ops | Bearer | b63 | — |
| `api/debug/data18d2-simulation` | del | protected-ops | Bearer | b62, b63 | — |
| `api/debug/integrity-repair` | del | protected-ops | Bearer | b63 | — |
| `api/debug/kv` | set, del | protected-ops | Bearer | b63 | — |
| `api/debug/purge-match-snapshot` | del | protected-ops | Bearer | b63 | — |

**Remaining uncertainty (platform):** (a) behaviour on Vercel itself is inferred from Next.js semantics (instrumentation before requests; config before build workers) and proven locally with `next build`/`next start`, not yet on a Vercel Preview; (b) the **existing** Preview deployment (2026-09-08) predates the guard and still has production access; (c) the Development scope also receives production KV (local `vercel dev`/`vercel env pull` users).

## 5. Readiness decision

**BLOCKED for deployment** until the owner creates the dedicated database and Preview configuration and steps H1–H4 of `B6-3-OWNER-RUNBOOK.md` succeed. Code-side runtime isolation: **PASS** (fails safe even with today's shared variables).

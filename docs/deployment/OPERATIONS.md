# Operations

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update when deployment flow, Vercel settings, KV, cron, cache, provider dependencies, or operational risks change.
Authority: Authoritative production operations summary.

This document summarizes current operational knowledge without replacing deployment scripts, route code, or environment configuration.

## Deployment Flow

- GoalRadar is a Next.js App Router application intended for Vercel deployment.
- Production build is driven by the existing package scripts.
- Documentation-only changes must not modify deployment configuration or runtime behavior.
- Build and verification output may include provider fallback warnings when external services or credentials are unavailable.

## Vercel

- `vercel.json` declares one daily Vercel Cron for `/api/cron/orchestrator` (branch, 2026-11-30); Vercel Cron runs on Production only.
- Vercel environment variables control providers, analytics, ads, email, push, Postgres, and KV integrations.

## KV

- Vercel KV is the cross-instance cache, stale-while-revalidate layer, telemetry store, rate-limit/fallback support, and newsletter fallback path.
- Page-safe read paths should prefer KV/static/fallback data over live provider pressure where available.
- KV freshness is an operational risk during high-crawl or high-traffic periods.

## Cache

- GoalRadar uses layered caching: in-memory L1, Vercel KV L2 SWR, disaster recovery keys, and static World Cup data fallback.
- Cache behavior should protect provider quota and preserve page availability.
- Public pages should degrade gracefully when cache, KV, or providers are cold or unavailable.

## Cron
- Batch 1 (2026-11-26, ADR-012): the orchestrator is the **only** provider caller. `GET /api/cron/orchestrator` (full: standings, today, live, league upcoming/recent, teams, WC phases) and `GET /api/cron/orchestrator?scope=live` (today + live only). Header `Authorization: Bearer <CRON_SECRET>`.
- **Scheduler (2026-11-30, `DATA-PIPELINE-RECOVERY-AUDIT.md`):** GitHub auto-disabled every scheduled workflow on 2026-11-07/08 (`disabled_inactivity`: public repo, 60 days without a commit on `main`) and delivered `*/15` only every ~6 h before that. Target: an external HTTP scheduler (Bearer header) every 15 min as primary; `vercel.json` daily Vercel Cron (04:15 UTC, Hobby-compatible) as floor; GitHub `orchestrator-cron.yml` as backup. Cut-over order: `PRODUCTION-RECOVERY-CUTOVER.md`.
- Critical tasks (a run is SUCCESS only if each is OK or still fresh): today, live, and per league standings + upcoming + recent.
- Prepared for **Vercel Pro** (owner action — Hobby rejects sub-daily crons, so do not add this before the plan change): add to `vercel.json`
  `{ "crons": [ { "path": "/api/cron/orchestrator?scope=live", "schedule": "*/2 * * * *" }, { "path": "/api/cron/orchestrator", "schedule": "*/15 * * * *" } ] }`.
  Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. The run lock makes overlapping runs return `SKIPPED/lock_held`. Size the Upstash plan first (≈ 260K extra commands/month for the 2-min live run, INFERRED).
- Failure isolation: a 403 blocks only that endpoint for 1 h, an exhausted timeout for 15 min (KV key `goalradar:rate-safe:endpoints`); a 429 opens the global latch for the Retry-After window. Contract: `docs/reports/goalradar-rebaseline/B1-DATA-PIPELINE.md` §2.

- Cron endpoints exist for orchestration, prewarming, repair, drift scanning, and health/archive-style work.
- Cron routes should be protected, idempotent, and safe to retry before schedules are enabled.
- If production depends on cron behavior, verify schedule configuration and endpoint protection together.

## Cache Write Policy (DEP-0, 2026-11-25)

Implemented in `src/lib/match-feed-policy.ts` and `src/lib/refresh.ts`; key strings and readers unchanged.

| Feed | Key | Written by | Fresh / KV TTL | DR copy |
|---|---|---|---|---|
| Standings | `/competitions/{C}/standings` | orchestrator Phase A (min 30 min) | 1 h / 2 h | 7 d |
| Today (all comps) | `/matches?dateFrom=D&dateTo=D` | orchestrator Phase B (every run) | 15 min / **45 min** (was 60 s / 120 s) | **26 h** (new) |
| Recent results | `/competitions/{C}/matches?dateFrom=D−30&dateTo=D` | no cron task yet (DEP-2) | 15 min / 30 min | 26 h |
| Finished (WC) | `/competitions/{C}/matches?status=FINISHED` | orchestrator Phase C | 15 min / 12 h | none |
| Upcoming | `/competitions/{C}/matches?status=SCHEDULED,TIMED` | WC only (leagues: DEP-2) | 15 min / 30 min | none |
| Live | `live:matches` | orchestrator + `/live` page miss | 30 s | 7 d |

Write rules (a rejected write leaves MAIN and DR untouched and returns a stable reason):

- Provider error → nothing written (`provider_*`).
- Malformed payload (non-array `matches`; items without numeric `id`, string `utcDate`, string `status`; empty standings) → `invalid_payload`.
- Date-scoped feeds (today, recent): an **empty** answer while the same window's MAIN or DR already holds matches → `suspicious_empty`. Matches do not vanish from a fixed date window (postponed ones keep status `POSTPONED`), so this contradicts already-verified data. An empty answer for a window that never held matches is a valid empty list and is written. Not applied to `upcoming` (legitimately empty at season end).
- Results feeds keep `FINISHED` only. The recent key is refreshed only when its dates equal the provider query window, and today's key only for today's UTC date (`window_mismatch` otherwise).
- Standings: never overwrite cached data from a newer season (`season_regression`) or season-identified data with a payload lacking a season (`season_unverified`); unreadable cache → fail closed.
- A cache miss is `null` from `readKVOnly`; a valid empty list is `{ matches: [] }`. Page helpers that turn misses into `[]` (e.g. `getTodayMatchesCached`) still must not claim EMPTY_VALID — that needs DEP-1 metadata.
- The GitHub schedule has historically fired far less often than `*/15` (OPS-2 measured ~2 h). The 26 h DR copy of the today feed is the safety net for such gaps.

## api-football Season Restrictions (DEP-0)

- Season-scoped calls (standings, league fixtures, results, all matches) use a season id only from an explicit reviewed window in `API_FOOTBALL_SEASONS` (`src/lib/providers/api-football.ts`); WC is the fixed 2026 edition. No league has a verified window today, so these calls throw `SeasonUnverifiedError` before any HTTP request; the manager rethrows football-data's original error and callers keep cached data.
- The previous hard-coded `2025` (= 2025/26) is kept as `legacySeason` for audit only.
- To re-enable a league: add `verified: { season, validFrom, validTo }` after confirming the id with `/leagues?id=<id>&current=true` on an isolated preview, plus a test for the window. Never derive the season from the calendar year.
- Live, today, match detail and team calls are unaffected.
- api-football records carry `provider: 'api-football'`; their `lastUpdated` is the kick-off time and is never used as an update time.

## Endpoint Authentication (Batch 0, 2026-11-26; ADR-011)

- Central gate: `src/proxy.ts` → `src/lib/endpoint-auth.ts`. Protected: `/admin/*` (Bearer or HTTP Basic, `ADMIN_SECRET`), `/api/debug/*` and `/api/cache-stats`, `/api/newsletter/{admin,migrate}`, `/api/push/stats`, `/api/subscribers` (Bearer `ADMIN_SECRET` | `CRON_SECRET` | `DEBUG_TOKEN`), `/api/analytics/*` (Bearer `ADMIN_SECRET`).
- Cron routes: `Authorization: Bearer <CRON_SECRET>` only. `?secret=` is accepted only while `CRON_ALLOW_QUERY_SECRET=true` (transitional, for header-less monitors). GitHub workflows already send the header.
- Fail closed: an unset secret disables the surface (404) — including in development. Set `ADMIN_SECRET` locally to use admin pages.
- Provider keys: without `FOOTBALL_API_KEY` the provider manager sends no request (`not_configured`); keyless builds and previews make zero provider calls.
- Secrets never go in tracked files or URLs. `.claude/settings.local.json` is local-only (ignored).
- After any exposure: owner rotates (checklist in `docs/reports/goalradar-rebaseline/B0-SECURITY-BASELINE.md` §1).

## Provider Dependencies

- football-data.org is the only provider GoalRadar needs (ADR-016). On the branch, api-football failover/enrichment is opt-in and off; at cut-over its key and flags are deleted and the key revoked (`FOOTBALL-PROVIDER-DECISION.md`). `main` still fails over to it by default.
- Provider calls should go through the existing provider/cache architecture.
- Rate limits, unavailable credentials, and provider drift are expected operational risks.

## Operational Risks

- External provider quota exhaustion during crawl spikes or tournament traffic.
- KV freshness or availability gaps.
- Cron schedules missing or disabled while route handlers exist.
- Admin/debug surfaces exposing operational detail if linked or indexed.
- Static World Cup data becoming stale as official tournament operations evolve.

## Manual Verification Triggers

- Before World Cup traffic spikes.
- After changing sitemap, robots, provider, cache, cron, or data-fallback behavior.
- After adding new admin or debug surfaces.
- After configuring production analytics, ads, email, push, Postgres, or KV credentials.

## Provider plan constraints (verified 2026-11-28)

- football-data.org account is on the **Free** plan: 12 competitions (incl. PL, PD, BL1, SA, FL1, CL, WC), **scores and schedules delayed, no live scores**, 10 calls/minute. Live scores need a paid tier. 403 means "Restricted Resource" (not available to this client). Source: `docs/reports/goalradar-rebaseline/CP1-FOOTBALL-DATA-ACCOUNT-REVIEW.md`.
- The orchestrator limiter (7 s/call) and 300 s run budget allow ≈ 40 provider calls per run.

## Local end-to-end verification

- Preview fixture data: `node scripts/dev/seed-preview-kv.mjs <dir>/kv.json` (dry run) then `--apply --confirm-host <preview-db-host>` with `PREVIEW_KV_REST_API_*` in the environment; refuses the production host.
- `node scripts/dev/e2e-local.mjs <dir> build|ingest|crawl` runs the real app with fixture football data and an in-process Upstash emulator (`scripts/dev/local-harness.mjs`); no external service, no real token; refuses to run on Vercel. `HARNESS_KV_DOWN=1` simulates a KV outage. Fixture teams are fictional ("… (fixture)").

## World Cup 2026 archive and ingest (2026-11-28)

- While the frozen WC-2026 dataset is present (`WC_2026_HISTORICAL_AVAILABLE`), the orchestrator skips all WC provider tasks and WC snapshot seeding (`SKIPPED / wc_archived_frozen`); public WC pages read the frozen dataset only. Removing the dataset re-enables the tasks.
- Recovery package and credential status: `docs/reports/goalradar-rebaseline/PRODUCTION-RECOVERY-PLAN.md`, `CREDENTIAL-ROTATION-STATUS.md`.

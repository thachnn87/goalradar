# B1 — Data Pipeline (Execution Phase 1, Batch 1)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a data category, cadence, TTL or failure rule changes.
Authority: Batch report. The MVP data contract (§2) is the single contract for these categories; durable rule: ADR-012. Operations: `docs/deployment/OPERATIONS.md` §Cron.

Prepared by an AI agent (Claude Code). Labels: CONFIRMED (code/tests), INFERRED, BLOCKED.

## 1. Audit claims re-verified before the change (CONFIRMED in source at `3924d8d`)

| Claim | Evidence |
|---|---|
| Live KV written with 30 s TTL by a 15-min job | `refresh.ts` `kv.set('goalradar:live:matches', …, { ex: 30 })`; workflow `*/15` |
| Page renders call the provider | `live-cache.ts` fetched when KV age ≥ 30 s; `getTeamCached` → `withKVCache` → provider; `buildSnapshot` → `getMatchDetail` → provider; ESPN enrichment in snapshot builds |
| League upcoming/recent never refreshed | no orchestrator task wrote `/competitions/{C}/matches?status=SCHEDULED,TIMED` or the 30-day window key |
| A 403 suspends unrelated refreshes | `football-data.ts` 403 → `enableRateSafeMode('disabled', 1 h)`; `refreshEndpoint` skips everything while active |
| WC jobs request a 403-prone endpoint | `standings-wc` task and `prewarm/worldcup.ts:461` request WC standings; `api.ts` documents FD 403 for WC standings (frequency in production UNKNOWN — needs logs) |
| api-football id mixing | `api-football.ts` `getTeam`: "may return wrong team" (queried with football-data ids) |

## 2. MVP data contract

All categories: provider = football-data.org only; writer = orchestrator only; pages read KV only (`readKVOnly*`, `live-cache`); entries are `{ data, fetchedAt, freshUntil }` (live: `{ matches, fetchedAt }`); payloads are validated before any write; a failed refresh never overwrites MAIN or DR.

| # | Category | Endpoint → KV key (`goalradar:` prefix) | Refresh | Main TTL / last-known-good | Freshness shown | Failure | Empty state |
|---|---|---|---|---|---|---|---|
| 1 | Live | `/matches?status=IN_PLAY,PAUSED` → `live:matches` | every run (full every 15 min today; **scope=live target 2 min**, needs Vercel Pro cron) | 30 min / `dr:live:matches` 7 d | authoritative for "In play" only ≤ 180 s (`LIVE_FEED_FRESH_MAX_MS`); older → today feed rules / "can't confirm" | endpoint blocked 1 h (403) or 15 min (timeout); last value kept | "No matches in play" only when a fresh live list or current today feed vouches; otherwise "We can't confirm…" |
| 2 | Today | `/matches?dateFrom=D&dateTo=D` | every run (skip if < 55 s) | 45 min / 26 h | CURRENT ≤ 45 min, else LAST_KNOWN with real time; miss → UNAVAILABLE | as above; empty answer for a window that held matches is rejected | EMPTY_VALID only from a current feed |
| 3 | Upcoming fixtures (6 leagues) | `/competitions/{C}/matches?status=SCHEDULED,TIMED` | skip if < 6 h | 24 h / **7 d (new)** | "Updated hh:mm UTC"; flagged > 18 h | per-endpoint block | season-end empty list is valid |
| 4 | Recent results (6 leagues) | `/competitions/{C}/matches?dateFrom=D-30&dateTo=D` | skip if < 1 h; new key each UTC day | 26 h / 26 h | "Updated hh:mm UTC"; flagged > 6 h | per-endpoint block; window must equal provider window | shrink to empty rejected |
| 5 | Standings (6 leagues) | `/competitions/{C}/standings` | skip if < 30 min (critical) | 2 h / 7 d | season state; fetch time not yet surfaced (gap) | season-regression and payload guards | UNAVAILABLE |
| 6 | Team match lists | derived from 3 + 4 of all six leagues, filtered by football-data team id (`team-view.ts`, Batch 3) | — | — | oldest known feed time | as 3/4; never-stored league listed as missing | "No upcoming fixtures / recent results in our data" |
| 7 | Match detail | built from KV: `/matches/{id}` (written by `wc-seed` for legacy WC ids) → feeds 1–4 → authority (WC) | — | snapshot `match:{id}` / `dr:match:{id}` | provider `lastUpdated`; in-play stale flag | no provider call; unknown id → 404 (Batch 3) | events / line-ups / statistics shown only when stored, otherwise explained |

Gaps kept open (not faked): ~~category 6 read the writer-less `/teams/{id}/matches` key~~ — fixed in Batch 3 (`B3-MATCH-TEAM.md` §2). Category 7 has no events for league matches (football-data free plan; per-match detail ingestion deferred; INFERRED that the plan omits events). Standings fetch time is not yet displayed.

## 3. What changed

**Ingestion (`src/app/api/cron/orchestrator/route.ts`, `src/lib/refresh.ts`, `src/lib/rate-safe.ts`, `src/lib/providers/football-data.ts`)**
- New non-critical tasks `upcoming-{pl,pd,bl1,sa,fl1,cl}` and `recent-{…}` writing the exact reader keys.
- `?scope=live` runs only today + live (no team, seed, authority, revalidation; separate `orchestrator-live` cron record; prewarm record untouched).
- Endpoint-level isolation: 403 → that endpoint family blocked 1 h; exhausted timeout → blocked 15 min; blocks shared via one KV key read once per run; `refreshEndpoint` / live return `skipped` + `endpoint_blocked` without a request. 429 keeps the global latch (the limit is per API key) and Retry-After handling is unchanged.
- Live written with a 30-min TTL; invalid live payloads rejected; live KV write failure reported (`kv_write_failed`).
- `standings-wc` declared SKIPPED (`wc_archived_frozen`) while archived. Other WC tasks and `wc-seed` unchanged pending the Batch 4 consumer graph.

**Read paths (pages never call providers)**
- `live-cache.ts`: L1 → KV → DR → empty; provider path removed.
- `getTeamCached`: KV only.
- `match-snapshot.ts` `buildSnapshot`: KV detail → KV feeds → authority; no provider.
- `ESPN_ENRICHMENT_ENABLED` and api-football failover are opt-in (`ENABLE_ESPN_ENRICHMENT=true`, `ENABLE_API_FOOTBALL=true`); default football-data only.
- Live freshness windows (`home-live`, `match-freshness`) derive from `LIVE_FEED_FRESH_MAX_MS` (was 60 s, which assumed on-demand fetching).
- Fixtures (non-today) and Results show the last successful update (`FreshnessNote fetchedAt`), flagged stale past 18 h / 6 h.

## 4. Validation (executed)

| Check | Result |
|---|---|
| jest | 32 suites, **499/499** (+22 Batch 1: 15 ingest isolation, 3 render KV-only, 4 freshness note; existing mocks extended with the new rate-safe functions; 3 live-cache tests rewritten for KV-only semantics; one DR assertion updated for the new 7-day upcoming copy) |
| Required ingest cases | success ✔, 403 ✔, 429 ✔ (Retry-After), timeout ✔, malformed payload ✔, KV failure ✔, stale/skip-if-fresh ✔, missing credentials ✔ (B0), concurrent refresh ✔ (existing `cron-run-lock` + orchestrator lock tests) |
| Render proof | `b1-render-kv-only.test.ts`: with a provider key configured, empty and seeded KV, all MVP page data functions + `/api/live-score` make **0 fetch calls and 0 providerManager calls** |
| tsc | 0 errors |
| build (keyless) | PASS, 384 pages, 0 `[PROVIDER_CALL]` |
| WC guard / frozen dataset | PASS / `c9498255…54aab`, 104 matches, files unchanged |
| Lint | not run — toolchain broken until Batch 2 |

## 5. Remaining risks

- **Live freshness depends on the scheduler.** With GitHub Actions (best-effort; historically ~2 h effective) live data will usually be older than 180 s and is labelled accordingly. Real-time-ish live needs the Vercel Pro cron (owner).
- **KV command volume** rises with a 2-min live cadence (≈ 12 commands per live run → ≈ 260K/month, INFERRED) on top of page reads; the store previously hit its 500K limit. Owner: Upstash plan sized before enabling the 2-min cron.
- Authority reads write ~8 telemetry counters per render (`authority-telemetry.ts`) — KV cost; retire in Batch 4.
- `wc-seed` still requests WC standings (now blocked per endpoint after one 403/hour) — Batch 4.
- Legacy `api.ts` provider functions remain for gated debug routes only.

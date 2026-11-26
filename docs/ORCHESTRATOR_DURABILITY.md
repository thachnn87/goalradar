# Orchestrator Durability (ORCH-001)

Status: Current (implemented on `feature/goalradar-platform-rebuild`; **not deployed**)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when the cron run lock, runtime limits, task classification, outcome model or scheduler wiring changes.
Authority: Component design note for `/api/cron/orchestrator` and `/api/cron/repair-enrichment`. Subordinate to `docs/architecture/DECISIONS.md` (ADR-006 provider/cache ownership) and `docs/deployment/OPERATIONS.md`. Does not change provider, cache, SEO or World Cup contracts.

Sprint: Production Remediation Program — **Batch 1 (orchestrator durability)**, sprint ID ORCH-001.

## 1. Architecture

### Entry points and triggers

| Route | Auth | Triggers (repo evidence) |
|---|---|---|
| `GET /api/cron/orchestrator` | `CRON_SECRET` via `Authorization: Bearer` **or** `?secret=` (`isAuthorizedExternalRequest`) | `.github/workflows/orchestrator-cron.yml` (`*/15`, `concurrency: orchestrator`, `curl --max-time 540`, job `timeout-minutes: 10`); optional UptimeRobot `?secret=` monitor (OPS-2); manual `workflow_dispatch`/curl |
| `GET /api/cron/repair-enrichment` | `CRON_SECRET` Bearer or `?secret=`; any request when `NODE_ENV=development` | `.github/workflows/repair-enrichment-cron.yml` (`0 4 * * *`, `concurrency: repair-enrichment`, `curl --max-time 60`, `timeout-minutes: 5`) |

`vercel.json` is `{}` — there are no Vercel-native crons. The GitHub `concurrency` group only serialises **GitHub-triggered** runs; UptimeRobot and manual calls bypass it.

### Orchestrator execution path

1. Auth check → 401 on failure.
2. **Run lock** `goalradar:lock:cron:orchestrator` (see §2). Held → `200 SKIPPED`; unverifiable → `503 SKIPPED`.
3. `readRateSafeFromKV()` syncs the rate-safe latch (1 KV GET).
4. Phases A–C (`buildTasks()`, sequential, order unchanged — P1-STANDINGS-ISO):
   - A: league standings PL, PD, BL1, SA, FL1, CL → `refreshEndpoint` → `providerManager.getStandings` (football-data, failover api-football) → KV MAIN `goalradar:/competitions/{code}/standings` + DR `goalradar:dr:/…` (7 d, standings only).
   - B: `today-matches` (`refreshEndpoint`, MAIN only) and `live-matches` (`refreshLiveMatches` → `goalradar:live:matches` 30 s + DR `goalradar:dr:live:matches` 7 d).
   - C: WC `all / upcoming / finished / recent / standings-wc` (`refreshEndpoint`).
5. Lock ownership check (1 GET).
6. Phase D: team enrichment — `extractTeamIdsFromStandings()` (≤7 KV GETs), then `/teams/{id}` via `refreshEndpoint`, capped at 25 provider calls and by the run budget.
7. Lock ownership check (1 GET).
8. Post phases: `prewarmWorldCup()` (≤6 provider calls, snapshot writes), `writeAuthorityCache()` (KV), `revalidateWCPaths()` (ISR; only if a WC data task was OK).
9. Records: `recordCronRun()` → `goalradar:cron:orchestrator:last-run`; `savePrewarmRecord()` → `goalradar:prewarm:last-run`. Skipped if the lock was lost.
10. Lock release (compare-and-delete), response.

Retry behaviour lives in the provider adapter (`src/lib/providers/football-data.ts`), unchanged: 7 s global limiter per attempt; 403 never retried (rate-safe 1 h); 429 sleeps `Retry-After` then one retry (rate-safe for the window); timeout/5xx one retry after 1 s; 404 never retried. `providerManager` fails over to api-football for every `ApiUnavailableError` except `disabled` (403).

### Repair-enrichment execution path

Auth → KV configured check (503) → run lock `goalradar:lock:cron:repair-enrichment` → read FINISHED feed (1 GET) → read ≤104 snapshots (parallel GETs) → invalidate degraded/missing snapshots (`invalidateMatchSnapshot` + ESPN event key DEL) → record → release. KV-only; no provider calls.

## 2. Run-lock model

Approaches compared:

| Option | Verdict |
|---|---|
| A. Upstash/Vercel KV `SET key runId NX EX ttl` + Lua compare-and-delete | **Chosen.** Same primitive the codebase already uses; atomic; ownership-aware; 2 commands per run. |
| B. Existing shared lock utilities | None suitable. `kv-cache.ts` (SWR coalescing) and `match-snapshot.ts` locks are anonymous (`'1'`), never released explicitly and swallow KV errors (`.catch(() => null)`) — ownership cannot be verified. The new helper reuses their primitive rather than adding a second system. |
| C. Platform-native concurrency | Not available for this route: Vercel functions have no per-route single-flight guarantee (Fluid compute can multiplex concurrent invocations). GitHub `concurrency` covers GitHub triggers only. |
| D. Other abstraction (Postgres advisory lock, etc.) | `@vercel/postgres` is deprecated and not used by cron paths; would add a second lock system. Rejected. |

Implementation: `src/lib/cron-run-lock.ts`.

| Property | Behaviour |
|---|---|
| Key | `goalradar:lock:cron:<job>` (`orchestrator`, `repair-enrichment`) |
| Run id | `<job>.<epochMs>.<uuid>` — unique, returned in every response/record |
| Acquire | `SET key runId NX EX ttl` → `'OK'` = acquired, `null` = held (one best-effort GET reports the holder) |
| TTL | orchestrator **360 s** (maxDuration 300 + 60); repair-enrichment **120 s** (maxDuration 60 + 60). TTL > maxDuration so a live run never loses its lock; a run killed by the platform frees the lock ≤ 60 s later. |
| Ownership checks | `GET key === runId` at the two phase boundaries before shared-state writes. Lost/unknown → remaining non-critical phases `SKIPPED(lock_lost)`, run records not written. |
| Release | `EVAL "if GET==ARGV[1] then DEL" 1 key runId` — atomic; **never an unconditional DEL**. An older run whose TTL expired gets `not_owner` and cannot delete or overwrite a newer owner's lock (NX also prevents overwrite). Release errors are logged; the TTL is the recovery path. |
| Stale lock | Expires via TTL. There is no force/unlock path in code. |

### Failure policy: fail-closed

If lock state cannot be verified (KV not configured, or `SET` throws — e.g. `ERR max requests limit exceeded`), the route **does not run** and returns `503` with `outcome: SKIPPED, reason: lock_unavailable`.

Fail-open was rejected: no separate concurrency guarantee exists (UptimeRobot + GitHub + manual triggers can overlap), and when KV is failing the orchestrator cannot persist results anyway — its skip-if-fresh guard degrades to "always call the provider", so a fail-open run would only burn provider quota and risk tripping 429/403.

### KV quota impact

Normal run: `SET NX` + 2 × `GET` (ownership) + `EVAL` = **4 commands**; +1 `GET` only on contention. At the GitHub `*/15` cadence (≤96 runs/day) that is ≤ ~11.5 k commands/month (~2.3 % of a 500 k/month limit). Repair-enrichment adds 2 commands/day.

## 3. Failure behaviour and task classification

Each task result (`tasks[]` in the response) is `{ label, class, status, reason?, elapsedMs, error? }`.

| Class | Tasks | Rationale |
|---|---|---|
| **critical** | `standings-pl/pd/bl1/sa/fl1/cl`, `today-matches`, `live-matches` | League standings, current fixtures/results, live data |
| **non-critical** | `wc-all-matches`, `wc-upcoming`, `wc-finished`, `wc-recent`, `standings-wc`, `team-*`, `team-enrichment(-deferred)`, `wc-seed`, `authority-cache`, `revalidation` | WC-2026 is ARCHIVED; public WC surfaces are served from the frozen dataset (wc-frozen gate). Team data, seeding, authority cache and ISR are enrichment. |

Status values: `OK`, `SKIPPED`, `FAILED`, `DEGRADED`. Stable reasons:

- Provider: `provider_forbidden` (403), `provider_rate_limited` (429), `provider_timeout`, `provider_http_error` (5xx/other 4xx), `provider_unavailable` (network), `provider_not_found` (404).
- Data/IO: `invalid_payload` (standings rejected, MAIN/DR untouched), `kv_write_failed`, `exception`.
- Skips: `fresh`, `rate_safe`, `time_budget`, `cap_reached`, `lock_lost`, `disabled_by_config`, `no_wc_task_succeeded`, `wc_archived_frozen`.
- Degraded: `partial_errors`.

Isolation: every task runs inside `runIsolatedTask` — a throw becomes `FAILED(exception)` and the run continues. One competition failing never stops the others; non-critical failures never stop critical tasks (critical tasks run first and are not gated by non-critical outcomes).

### Overall outcome

| Outcome | Rule |
|---|---|
| `SKIPPED` | Run did not execute (lock held or lock unavailable) |
| `FAILED` | Any critical task `FAILED` |
| `PARTIAL` | No critical failure, but a critical task was not refreshed (`rate_safe`, `time_budget`, `lock_lost`) **or** a non-critical task `FAILED`/`DEGRADED` |
| `SUCCESS` | All critical tasks `OK` or `SKIPPED(fresh)`; no non-critical `FAILED`/`DEGRADED` |

`criticalNotRefreshed[]` lists critical labels that were not refreshed.

HTTP status is **not** the outcome: completed runs (SUCCESS/PARTIAL/FAILED) and lock-held skips return `200`; lock-unavailable returns `503`; an unexpected handler exception returns `500 FAILED`. The outcome is in the body (`outcome`) and header (`x-goalradar-outcome`).

## 4. Runtime limits

| Route | `maxDuration` | Basis |
|---|---|---|
| orchestrator | **300 s** | Vercel docs (last updated 2026-08-24): with Fluid compute (default for new projects since 2025-04-23) Hobby default/max = 300 s; Pro default 300 s, max 800 s. Routes in this repo already deploy `maxDuration = 300`, so 300 s is accepted by the current plan. Without an explicit value a non-Fluid project falls back to a much lower default. Scheduler `curl --max-time 540` exceeds it. |
| repair-enrichment | **60 s** | KV-only workload, typically 5–15 s; equals scheduler `curl --max-time 60`; within every plan. |

The Vercel plan itself is **not verified** from the repository (docs conflict: `DATA18OPS2A_CRON_INVENTORY.md` says Pro; `DATA18OPS2B1_SCHEDULER_VERIFICATION.md` says unverifiable). 300 s is valid on both Hobby (Fluid) and Pro. Raising above 300 s requires Pro **and** a deliberate change.

`maxDuration` is a ceiling enforced by the platform (`504 FUNCTION_INVOCATION_TIMEOUT`, function terminated). It does **not** make any scheduler call the route.

Internal run budget (`ORCHESTRATOR_LIMITS`, asserted by tests): work may only *start* while time remains before `maxDuration − 20 s` (finalise reserve):

| Gate | Minimum remaining |
|---|---|
| critical provider task | 20 s (7 s limiter slot + 10 s fetch timeout + margin) |
| non-critical provider task (WC, teams) | 80 s (task + room for post phases) |
| WC seeding | 45 s |
| KV/ISR-only phase | 10 s |

Workload estimate: Phases A–C ≤ 13 provider calls (~7 s each through the limiter, most skipped by the 30-min skip-if-fresh guard); team cap 25 × 7 s = 175 s; seeding ≤ 6 calls. A cold run can exceed 300 s without the budget — with it, excess team work is deferred (`team-enrichment-deferred`, `time_budget`/`cap_reached`).

## 5. Rate-safe scope

Unchanged behaviour, now made explicit and visible:

- **Trips on:** football-data 403 (≥1 h), 429 (Retry-After, 60 s–1 h), exhausted timeouts (15–60 min). Stored in-process and in KV `goalradar:rate-safe:active`.
- **Blocks:** every `refreshEndpoint` task (standings, today, WC, teams) — reported `SKIPPED(rate_safe)`; WC seeding provider calls; `fetchRaw` itself.
- **Does not block:** `live-matches` (deliberate exemption), the run lock, KV-only phases (authority cache), recording, the response.
- Critical tasks skipped by rate-safe make the run `PARTIAL` (never `SUCCESS`) and appear in `criticalNotRefreshed`.

## 6. Monitoring

- Response body: `runId`, `outcome`, `criticalNotRefreshed`, `tasks[]`, `budget`, `lock.ownership`, `rateSafeMode`, plus all legacy fields (`ok`, `skipped`, `failed`, `total`, `results`, `seed`, `authorityCache`, `revalidation`).
- Header: `x-goalradar-outcome`.
- `goalradar:cron:<job>:last-run` (`/api/debug/cron-status`): `status` is `ok` only on `SUCCESS` (PARTIAL/FAILED → `error`); optional `outcome` and `runId` added.
- `goalradar:prewarm:last-run` (`/api/debug/prewarm-status`): `results[].status` keeps `ok|skip|fail`; adds `taskStatus`, `critical`, `reason`; record adds `runId`, `outcome`.
- Logs: `[RunLock] ACQUIRED|HELD|UNAVAILABLE|LOST|RELEASED|NOT-OWNER|RELEASE-FAILED`, `[Cron] orchestrator done | outcome=…`.

## 7. Recovery procedure

| Symptom | Action |
|---|---|
| `SKIPPED lock_held` repeatedly | Check `lock.holder` run id in logs. A crashed run's lock expires ≤ 360 s (orchestrator) / 120 s (repair). Do not delete the key while a run may be active. Manual deletion of `goalradar:lock:cron:*` is a production KV write — owner approval only. |
| `503 lock_unavailable` | KV unreachable or over quota (`ERR max requests limit exceeded`). Restore KV capacity (owner action). Runs resume automatically. |
| `FAILED` with `provider_forbidden` | football-data key/account blocked; rate-safe holds 1 h. Owner checks the provider account. |
| `PARTIAL` with `rate_safe` | Wait for rate-safe expiry (`rateSafeMode.expiresAt`). No reset without owner approval. |
| `time_budget` / `cap_reached` | Expected on cold start; deferred work completes on later runs. |
| Regression | Revert the ORCH-001 commits; no data migration is involved. |

## 8. Limitations

- Verified with unit/integration tests against an in-memory KV fake only. The Upstash `EVAL` release path has **not** been exercised against real Upstash; verify on a preview environment before production.
- Completed runs still return HTTP 200 when `outcome` is `FAILED`/`PARTIAL`. **DEP-0:** the workflow now gates on the JSON outcome via `scripts/cron-outcome-gate.cjs` (§9). Changed in the repository only; not run.
- ~~The 429 path sleeps the full `Retry-After` (uncapped).~~ **Fixed in DEP-0 B1** (§9): retry sleeps are capped at 60 s and must fit the run deadline.
- The rate-safe latch is global for `refreshEndpoint`: a non-critical timeout (e.g. a team endpoint) can hold back critical standings on subsequent runs for 15–60 min, and rate-safe pre-empts api-football failover for those tasks. Now visible as `PARTIAL`/`rate_safe`; behaviour not changed in this sprint.
- `cron-status` will show `error` for `PARTIAL` runs (stricter than before, intentional).
- Local development without KV: the orchestrator fails closed (503).
- ~~repair-enrichment still reads up to 104 snapshots per run (KV quota).~~ **DEP-0.1:** skipped while the frozen WC archive is active (§10).

## 9. DEP-0 changes (2026-11-25, local commits — not deployed)

### Retry budget (B1)

- `src/lib/provider-deadline.ts`: the orchestrator publishes `RunBudget.deadline` (start + 300 s − 20 s finalise reserve) via `enterProviderDeadline()` (AsyncLocalStorage, scoped to the run's async context; concurrent page renders in the same instance are unaffected).
- `football-data.ts` calls `retryDecision(waitMs, now, deadline)` before every retry sleep (429 Retry-After, 5xx, timeout/network): retry only if `waitMs ≤ 60 s` **and** `now + waitMs + 20 s ≤ deadline`. Otherwise the call fails at once with the same `ApiUnavailableError` reason as before (log `[FD] RETRY-SKIPPED … reason=wait_exceeds_cap|exceeds_deadline`).
- The rate-safe window still covers the full Retry-After (clamped 60 s–1 h by `rate-safe.ts`); only the in-process sleep is bounded. Rate limiter and rate-safe architecture unchanged.
- Retry-After parsing is strict: delta-seconds (including `0`), HTTP-date (`max(0, date − now)`), otherwise the 60 s default.
- Invariant (tested): a retry started under the deadline ends before `maxDuration` (300 s), which is below the lock TTL (360 s).

### Workflow outcome gate (B2)

| HTTP | outcome | condition | GitHub job |
|---|---|---|---|
| 200 | SUCCESS | — | pass |
| 200 | PARTIAL | `criticalNotRefreshed` empty (only non-critical tasks failed) | pass + `::warning::` listing failed tasks |
| 200 | PARTIAL | `criticalNotRefreshed` non-empty | **fail** |
| 200 | FAILED | — | **fail** |
| 200 | SKIPPED | `reason=lock_held` | pass + `::notice::` |
| 503 | SKIPPED | `reason=lock_unavailable` | **fail** (KV down / quota — nothing refreshed) |
| anything else, non-JSON, no outcome | — | — | **fail** |

Rationale: PARTIAL caused only by non-critical WC/team tasks is expected while WC-2026 is archived and would otherwise alert every 15 min; PARTIAL that left league standings, today or live unrefreshed is a real data-freshness incident. Run id and failed-task reasons are printed in the job log.

### Lock (B3)

Extra fake-KV tests: release script shape (`GET KEYS[1] == ARGV[1]` → `DEL KEYS[1]`, else 0), lost ownership after TTL expiry, an expired run cannot release the new owner's lock, string `"1"` script results. **These do not prove Upstash compatibility.**

### Remaining production gates

1. Upstash `EVAL` compare-and-delete on an **isolated preview KV** (acquire → verify → release; non-owner release returns 0). Never against production KV.
2. Vercel plan / Fluid compute confirms `maxDuration = 300` for the orchestrator (owner).
3. Observe the first workflow runs with the outcome gate after activation (owner).
4. KV quota status (`ERR max requests limit exceeded`) and preview KV isolation (owner).

## 10. DEP-0.1 changes (2026-11-25, local commits — not deployed)

### UTC midnight (F4)

- `buildTasks(clock = Date.now)` no longer computes date-scoped keys up front. The `today-matches` and `wc-recent` tasks read the injected clock **when they run**, derive the key from that single reading, and pass the same instant to `refreshEndpoint` (`options.nowMs`). The dispatcher then asks the provider for the key's own dates (`getTodayMatches(date)`, `getResults(c, window)`; both parameters optional, defaults unchanged).
- Effect: a run that starts before 00:00 UTC and reaches the task after it refreshes the new day's key; the fetched date always equals the cache key's date, so one day's payload is never written under another day's key. The previous behaviour (critical `today-matches` FAILED with `window_mismatch` → run FAILED → job fails) no longer occurs.
- The dispatcher still refuses a key whose date differs from the caller's instant (`window_mismatch`, no provider call, no write).
- No global mutable clock: tests inject the clock as a parameter.

### Retry-After non-finite values (F6)

- `parseRetryAfterMs`: a delta-seconds value too large for a double returns `Infinity` ("longer than any cap"), never `0` or `NaN`.
- `retryDecision`: any non-finite wait → `{ retry: false, reason: 'wait_exceeds_cap' }`. Finite negative waits still clamp to 0. The 60 s cap and the 20 s reserve are unchanged. The rate-safe window for `Infinity` clamps to 1 h as before.

### Archived WC jobs (F1)

- While the frozen WC-2026 archive is active, `repair-enrichment` returns `SUCCESS` with `reason: 'wc_archived_frozen'`, `checked: 0` before taking the lock (no feed or snapshot reads, no invalidations). Before DEP-0 the FINISHED feed was an empty 30-day window, so the job already checked 0 matches; DEP-0's corrected dispatch made it 104.
- The authority-cache cold rebuild (run by the orchestrator) skips the WC `status=FINISHED` feed under the same gate, so it does not batch-read 104 snapshots per run.

## 11. DEP-0.2B changes (2026-11-26, committed locally in `b81fa25` — not pushed, not deployed)

- **WC revalidation skipped while archived.** The `revalidation` task returns `SKIPPED` / `wc_archived_frozen` whenever `WC_2026_HISTORICAL_AVAILABLE` is true, before the "a WC task succeeded" check. Previously every run in which a WC task refreshed (≈ every 30 min) invalidated all 88 `WC_DATA_PATHS` pages, each of which then regenerated (ISR write) on its next request with identical content. Non-critical SKIPPED never changes the run outcome. With the gate off the DATA-9 behaviour is unchanged.
- **WC provider tasks unchanged.** `wc-all-matches`, `wc-upcoming`, `wc-finished`, `wc-recent`, `standings-wc` and `wc-seed` still run. `wc-seed` (`src/lib/prewarm/worldcup.ts`) reads the `wc-all-matches` KV feed and calls the provider itself when that feed is missing or stale, and its snapshots back the legacy football-data-id WC match URLs; gating them needs a separate change (see `docs/reports/DEP-0.2A-PROVIDER-ISR-AUDIT.md` §5 B/C).
- Archived WC page revalidate intervals and live-feed gates: see `docs/reports/DEP-0.2A-PROVIDER-ISR-AUDIT.md` §9.
- *Clarification (2026-11-26, DEP-0.2B.1):* "≈ every 30 min" above understates the old behaviour. The five WC tasks are throttled independently, so a WC task could succeed in every 15-min run; the pre-`b81fa25` upper bound was ≈ 253 440 invalidations/month (not 126 720). The skip covers only the orchestrator: the manual, secret-protected `/api/revalidate` can still invalidate the 88 WC pages. See `docs/reports/DEP-0.2B-ISR-INDEPENDENT-REVIEW.md` F2/F5.

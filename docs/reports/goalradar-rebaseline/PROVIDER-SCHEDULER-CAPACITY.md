# Provider and Scheduler Capacity

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when orchestrator tasks, refresh guards, competitions, the provider plan or the schedule change.
Authority: Request budget for football-data.org. Scheduler design: ADR-016, `DATA-PIPELINE-RECOVERY-AUDIT.md` §3.

Prepared by an AI agent (Claude Code). **[M]** measured (local harness, real orchestrator route, fixture provider, 2026-11-30), **[C]** computed from code, **[E]** estimate, **[?]** unknown. No real provider request was made; no scheduler was enabled.

## 1. Task definitions (branch, `buildTasks`) [C]

| Task | Count | Endpoint | Skip if refreshed within | Class |
|---|---|---|---|---|
| standings | 6 (PL, PD, BL1, SA, FL1, CL) | `/competitions/{C}/standings` | 30 min | critical |
| today | 1 | `/matches?dateFrom=D&dateTo=D` | 55 s | critical |
| live | 1 | `/matches?status=IN_PLAY,PAUSED` | never | critical |
| recent results | 6 | `/competitions/{C}/matches?dateFrom…` | 1 h | critical |
| upcoming fixtures | 6 | `/competitions/{C}/matches?status=SCHEDULED,TIMED` | 6 h | critical |
| team details | ≤ 25 per run | `/teams/{id}` | 6 h per team | non-critical |
| WC tasks (5) + WC seed | 0 | — | skipped while archived | non-critical |

Rate limiter 7 s per request, process-wide; run lock prevents two runs at once; `maxDuration` 300 s; non-critical tasks need ≥ 80 s left to start.

## 2. Measured run [M]

| Measure | Value |
|---|---|
| Provider requests in a cold full run | **30** = 6 standings + 1 today + 1 live + 6 recent + 6 upcoming + **10 team** (team phase stopped by the time budget) |
| Run duration | 203 s |
| Spacing | min 6,999 ms, median 7,006 ms |
| Peak requests in any 60 s | **9** (limit 10) |
| Outcome | SUCCESS, 0 failed, rate-safe inactive |

## 3. Requests per run [C]

| Case | Requests |
|---|---|
| Cold start (empty KV) | 20 critical + team calls until the budget stops them → **30 measured**; theoretical ceiling ≈ 280 s / 7 s = **40** including retries |
| Steady state, run every 15 min | live 1 + today 1 + standings 6 every 2nd run + recent 6 every 4th + upcoming 6 every 24th + teams → **≈ 11 average** |
| Retry overhead | 403/404 never retried; 5xx/timeout one retry after 1 s; 429 one retry after `Retry-After` (≤ run deadline). Every retry passes the same 7 s limiter, so retries lengthen the run but cannot raise the per-minute rate |

## 4. Requests per day [E unless noted]

Team count ≈ 110 distinct clubs across the six competitions [E]; each refreshed every 6 h → ≈ 440/day at any cadence that leaves budget for them.

| Cadence | live | today | standings | recent | upcoming | teams | **Total/day** | Max/min |
|---|---|---|---|---|---|---|---|---|
| 15 min | 96 | 96 | 288 | 144 | 24 | ≈ 440 | **≈ 1,090** | ≤ 8.6 [C], 9 measured |
| 30 min | 48 | 48 | 144–288 ¹ | 144 | 24 | ≈ 440 | **≈ 850–1,000** | ≤ 8.6 |
| 60 min | 24 | 24 | 144 | 144 | 24 | ≈ 440 | **≈ 800** | ≤ 8.6 |
| daily floor only | 1 | 1 | 6 | 6 | 6 | ≤ 25 | **≈ 45** | ≤ 8.6 |

¹ The 30-min guard compares "younger than 30 min"; with runs exactly 30 min apart, scheduler jitter decides whether standings refresh every run or every other run.

Monthly (30 days): 15 min ≈ **33,000**; 60 min ≈ 24,000.

## 5. Plan fit

- football-data.org Free: **10 requests/minute** documented; 12 competitions; delayed scores (CP1, 2026-11-28). No daily or monthly cap is documented for the Free plan [?] — re-check the account page before go-live.
- Peak 8.6–9/min < 10/min at every cadence: the limiter, not the cadence, sets the peak.
- **The Free plan supports the 15-minute schedule** on documented limits. Faster than 15 min adds only live/today calls, and Free-plan scores are delayed, so it buys nothing.
- Upstash `goalradar-kv` is on the Free plan [V Vercel Storage]; KV writes scale with provider responses (≈ 2 keys per refreshed feed incl. DR copies) plus page-read telemetry — check its command quota in the Upstash console before go-live [?].

## 6. Scheduler status

Nothing enabled. Recommended at cut-over: external HTTP scheduler every 15 min (primary), `vercel.json` daily 04:15 UTC (floor, Production only — not a replacement), GitHub `orchestrator-cron` (backup; auto-disables after 60 days without a commit on `main`).

## Pre-run checklist for the first real provider run (2026-12-02)

The run happens only after cut-over approval; no scheduler is enabled before then. The 30 requests per cold run are **[M] on fixture data, local harness**, not real-provider figures.

| Check | Status | Source |
|---|---|---|
| Request budget | Free plan: 10 requests/min [documented]; daily or monthly cap [?]. The owner reads the plan page in the football-data.org account; the agent never uses the token. | §3 |
| Rate-limit behaviour | One process-wide limiter, at least 7 s between calls [C][M: minimum gap 6,999 ms] | `rate-limiter.ts` |
| Retry policy | 403 never retried; 429 waits Retry-After (default 60 s) then 1 retry; 5xx, timeout or network error: 1 retry after 1 s; 404 none. Every retry goes through the limiter and stops at the run deadline. [C] | `providers/football-data.ts`; `b1-ingest-isolation` tests |
| No duplicate requests | Each task targets a distinct endpoint family [C, tested]. The run lock (TTL 360 s) prevents overlapping runs. Skip-if-fresh guards avoid re-fetching young entries. To confirm in the first real run's provider request log [pending]. | `b1-ingest-isolation`, `cron-run-lock.ts` |
| One failure does not stop others | A 403 or exhausted timeout blocks only its endpoint; only a 429 trips the global latch, which is account-wide by design. League standings run first. [C, tested] | `rate-safe.ts`; `b1-ingest-isolation` |
| Measurement at the first real run | Record the request count, minimum gap, peak per minute, outcome and `criticalNotRefreshed` from the run JSON (no values) | pending |

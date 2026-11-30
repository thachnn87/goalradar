# Data Pipeline Recovery Audit

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update when the scheduler, orchestrator task set, provider plan or freshness policy changes.
Authority: Evidence and decisions for the ingest pipeline. Cut-over steps: `PRODUCTION-RECOVERY-CUTOVER.md`.

Prepared by an AI agent (Claude Code). Labels: **[V]** verified (source named), **[L]** locally tested (fixture provider + emulated KV), **[I]** inferred, **[?]** unknown. No provider request was made with any token; nothing in Production was changed.

## 1. Root cause of "no refreshed data"

| Finding | Evidence |
|---|---|
| All four scheduled workflows are **`disabled_inactivity`** — GitHub disabled them automatically, nobody did it by hand | [V] GitHub REST `actions/workflows`, 2026-11-30: orchestrator 2026-11-07 16:27 UTC, health-archive 2026-11-07 18:09, repair-enrichment 2026-11-08 11:03, drift-scan 2026-11-08 11:27 |
| Why: GitHub disables schedules in a **public** repository after 60 days without activity; the last commit on `main` is 2026-09-08 15:39 UTC (+60 d = 2026-11-07 15:39) | [V] `commits?sha=main`; GitHub's documented behaviour |
| Before that, GitHub delivered the `*/15` schedule only every **5.8 h (median), 10.4 h max** | [V] last 100 orchestrator runs |
| Orchestrator last 100 runs: 88 success / 12 failure; last success #1660 2026-11-07 16:27; last failure #1654 2026-11-06 03:32 | [V] |
| health-archive 100/100 success (last #1636); drift-scan 100/100 (last #143); repair-enrichment 85/15 (last #143 failure, 503 data condition) | [V] |
| On `main`, a single football-data 403 sets the global rate-safe latch → every provider task skipped for 1 h, HTTP 200 | [V] runs #1656/#1660 logs (2026-11-28 audit) |
| Pages on `main` show "Standings not available yet" today | [V] `/competition/PL`, 2026-11-30 03:01 UTC |

Conclusion: the outage is a **scheduler** failure (auto-disabled + throttled GitHub cron) on top of `main`'s global 403 latch. The rebuild branch fixes the latch; the scheduler needs a new primary.

Other workflow facts: the only Actions secret is `CRON_SECRET` [V 2026-11-28]; workflows need no extra permissions (curl + sparse checkout) [V]; `concurrency: orchestrator, cancel-in-progress: false` queues rather than overlaps — harmless at 300 s runs [V]; the repository is public, so Actions logs (which print the orchestrator JSON) are public — the JSON holds task labels, reasons and provider error text, no secret [V route code].

## 2. Orchestrator: `main` vs rebuild branch

| Requirement | `main` (`832d0a0`) | Branch |
|---|---|---|
| One provider 403 stops unrelated competitions | **yes** (global latch) [V] | no — 403/timeout block only that endpoint; only 429 is global (per key) [L `b1-ingest-isolation.test.ts`] |
| Task failures isolated | partly | yes — `runIsolatedTask`, exceptions → FAILED, run continues [L] |
| Skips reported accurately | no reasons | every SKIPPED has a reason: `fresh`, `time_budget`, `cap_reached`, `lock_lost`, `wc_archived_frozen`, `out_of_scope` … [L] |
| Expected vs unexpected skips | — | only `SKIPPED(fresh)` satisfies a critical task; any other skip of a critical task → `PARTIAL` + `criticalNotRefreshed` [L] |
| HTTP 200 hides failure | **yes** | outcome in body + `x-goalradar-outcome`; the workflow gate (`scripts/cron-outcome-gate.cjs`) fails on FAILED, critical-PARTIAL and lock_unavailable [L] |
| Run lock / overlap | none | ownership-aware KV lock, fail-closed (`lock_unavailable` → 503), TTL 360 s > 300 s max duration [L] |
| Rate limit | 7 s spacing | 7 s spacing (≈8.6/min < 10/min); 429 waits Retry-After within the run deadline [L] |
| Timeouts bounded | partly | 300 s `maxDuration`, run budget with critical/non-critical reserves [L] |
| Required data defined | — | **changed 2026-11-30:** critical = today, live, and for each of the six leagues standings **+ upcoming + recent** (Fixtures/Results are P0 pages). SUCCESS now means every P0 feed is OK or still fresh [L new test] |

## 3. Scheduler decision

| Option | Cadence | Cost | Verdict |
|---|---|---|---|
| GitHub Actions cron | best-effort; measured 5.8 h median; auto-disabled after 60 idle days | €0 | **backup only** |
| Vercel Cron (Hobby) | at most once per day per job | €0 | **floor — added**: `vercel.json` runs the orchestrator daily 04:15 UTC (Bearer `CRON_SECRET`, Production only) [L test] |
| External HTTP scheduler with a custom `Authorization` header (e.g. cron-job.org, or Upstash QStash in the existing Upstash account) | every 15 min | free tiers exist [?] — confirm current limits at sign-up | **primary** (owner creates the job; the secret is entered in the scheduler's form, never in chat) |
| Vercel Pro cron | per-minute | paid | only if live scores are bought |

## 4. football-data.org Free-plan budget

Application scope: 6 competitions (PL, PD, BL1, SA, FL1, CL); WC-2026 archived (0 calls). The plan's other competitions (ELC, DED, PPL, BSA, EC) are not implemented [V `COMPETITIONS`].

Per-feed refresh guards [V route code]: standings ≥ 30 min, recent results ≥ 1 h, upcoming ≥ 6 h, today ≥ 55 s, live every run, team details ≥ 6 h (≤ 25 calls per run).

| Cadence of full runs | live | today | standings | recent | upcoming | teams (~110 ids [I]) | **calls/day** |
|---|---|---|---|---|---|---|---|
| every 15 min | 96 | 96 | 288 | 144 | 24 | ~440 | **≈ 1,090** |
| every 30 min | 48 | 48 | 288 | 144 | 24 | ~440 | ≈ 990 |
| hourly | 24 | 24 | 144 | 144 | 24 | ~440 | ≈ 800 |
| daily (floor only) | 1 | 1 | 6 | 6 | 6 | 25 | 45 |

Per run: cold start 20 critical calls (140 s) + up to 25 team calls, stopped by the budget; steady state ≈ 11 calls (≈ 80 s). Spacing 7 s keeps every run under 10 calls/min; the run lock prevents two runs sharing the minute. Retry overhead: a 429 waits its Retry-After once within the deadline. The Free plan publishes a per-minute limit only; no daily/monthly cap is documented [?].

**Recommendation: one full run every 15 minutes** (fastest cadence that still lets the 30-min standings guard and 7 s spacing hold with margin). No separate `scope=live` run on the Free plan: scores are delayed, so polling faster adds calls without fresher data.

## 5. Freshness policy (what pages promise)

| Data | Refresh | Page treats as current | Then shows | Label |
|---|---|---|---|---|
| In-play scores | every run | today feed ≤ 15 min | "Last known" rows | always "scores may be delayed" (Free plan) |
| Today's matches | every run | ≤ 15 min (KV 45 min, DR 26 h) | "Last known data from …" | "Updated HH:MM UTC" |
| Upcoming fixtures | 6 h | 6 h (KV 24 h, DR 7 d) | stale note | "Updated …" |
| Results | 1 h | 6 h | "data may be out of date" | "Updated …" |
| Standings | 30 min | 3 h | "data may be out of date" | "Updated … UTC" |
| Team details | 6 h | 24 h | last known | — |

Implemented and locally tested [L]: `TodayFeedNotice` states CURRENT / DELAYED (any match in play) / LAST_KNOWN / EMPTY_VALID / UNAVAILABLE; `MatchStatus` badge says "In play … Score may be delayed"; footer "Scores may be delayed"; league tables show refresh time and flag > 3 h. Nothing labels Free-plan scores as real-time on league/match surfaces; archived WC marketing copy ("live scores") is historical and unchanged.

## 6. Changes made (local, branch)

- League upcoming/recent tasks critical (`route.ts`), test in `b1-ingest-isolation.test.ts`.
- `vercel.json` daily orchestrator cron + `recovery-scheduler.test.ts`.
- `scripts/dev/seed-preview-kv.mjs` (+ tests) for a predictable Preview dataset.

Not changed: team-id extraction still includes WC standings, which has no writer while archived (adds 0 calls) [I].

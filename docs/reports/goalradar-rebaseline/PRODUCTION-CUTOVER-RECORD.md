# Production Cut-over Record — 2026-12-02

Status: Current. **Application cut-over done. Real-provider ingestion VERIFIED on 2026-12-02 at 14:25 UTC (§7–§8). GitHub `orchestrator-cron` re-enabled at 14:29:56 UTC; the first scheduled runs are recorded in §9.**
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update after the controlled ingestion, after the scheduler is enabled, and on any rollback.
Authority: Evidence for the cut-over. Runbook: `PRODUCTION-RECOVERY-CUTOVER.md`. Preview evidence: `GATE-E-PREVIEW-ACCEPTANCE.md`.

## 1. Pre-cut-over (all PASS)

- **Branch:** `feature/goalradar-platform-rebuild` @ `72245dc`, equal to `origin`, clean; `main` `832d0a0` is an ancestor.
- **Checks:** 701/701 tests, tsc 0, ESLint 0 errors, secret and URL-secret scans clean; WC frozen `c9498255…`, 104 matches.
- **Backup:** `C:\dev\goalradar-backups\goalradar-72245dc-2026-12-02-precutover.bundle`, sha256 `b7cf5781cf562ce883243022bc697717eb1b7f89b7eed35bdaa2d7d0a3c31c79`. Verified; a restore-test clone gave HEAD `72245dc`, 472 commits, `main` present.
- **Production audit:**
  - `X-Robots-Tag noindex` and the Preview banner are both tied to `VERCEL_ENV === 'preview'`; root metadata is `index, follow`.
  - API-Football is opt-in (`ENABLE_API_FOOTBALL === 'true'`, unset in Production).
  - Production uses its own `KV_*` variables; it has no `PREVIEW_*` variables.
  - The seeder cannot reach Production (exact host allowlist).

## 2. Merge and deploy

| Item | Value |
|---|---|
| Merge | `bd73aa4` "Merge feature/goalradar-platform-rebuild" (`--no-ff`; tree identical to `72245dc`); `git push origin main` `832d0a0..bd73aa4`, no force |
| Production deployment | **`CoRZF82DKKHdMptPTAFL6uGEfm8z`**: Ready, Environment Production, **Current**, `www.goalradar.org` +2, built in 1 m 10 s |
| A1, cloud proof (Production half) | `goalradar-v2` built `main` (Production); `goalradar-preview` reported "Canceled by Ignored Build Step" for `main` (`2swbTa9N…`) |
| Rollback target | `2zXUdCnFAuCRt6SmkMSdRCVQtHm4` (`832d0a0`), kept. Use Vercel → Deployments → Promote / Instant Rollback. |

## 3. Production smoke test (public, unauthenticated)

- Apex `goalradar.org` → 308 `https://www.goalradar.org/`; `goalradar-v2.vercel.app` 200.
- These pages return 200 with a canonical `https://www.goalradar.org/…`, no `X-Robots-Tag`, meta robots `index, follow` (or none), **no Preview banner and no "(fixture)" text**:
  - `/`, `/live`, `/fixtures`, `/results`, `/standings`, `/leagues`;
  - the six league overviews;
  - PL and CL standings, PL fixtures, PL results;
  - `/world-cup-2026`, `/world-cup-2026/bracket`, `/world-cup-2026/results`.
- `sitemap.xml` and `robots.txt` 200.
- `/schedule` and `/competition/PL` → 308. An unknown path → 404 with meta `noindex`.
- Page sizes are smaller than on Preview, consistent with stale or empty Production data before ingestion. **This is not a data-recovery claim.**

## 4. Cron authentication: PASS

The GitHub workflow `cron-auth-check`, run `46890779800` (workflow_dispatch on `main` @ `bd73aa4`), logged `HTTP 200` and `MATCH: GitHub CRON_SECRET is accepted by Production`. Only the status was printed.

## 5. Scheduler state

| Workflow | State | Note |
|---|---|---|
| `orchestrator-cron` | **disabled_manually** (13:23 UTC) | The merge re-activated it, because its file changed; no run happened. It was disabled so the 15-minute schedule starts only after a verified controlled run. |
| `drift-scan-cron`, `health-archive-cron`, `repair-enrichment-cron` | disabled_inactivity | unchanged |
| `ci`, `cron-auth-check` | active | no schedule |
| Vercel Cron `/api/cron/orchestrator` | Active, daily 04:15 UTC | safety net |

## 6. Controlled ingestion, attempt 1 (Vercel Cron "Run", 13:24:48 UTC): FAILED, provider never called

Runtime log for `/api/cron/orchestrator`:
- `RATE-SAFE mode active | reason=disabled | expiresIn=3352s`;
- tasks `ok=0 skipped=19 failed=1`;
- `outcome=FAILED`, total 120 ms;
- `criticalNotRefreshed` = all six standings, today, live, upcoming and recent.

Cause:
- The global provider pause `goalradar:rate-safe:active` with `reason=disabled` was already present in Production KV, set at about 13:20:40 UTC for one hour.
- Only the **old** code (`832d0a0`, `enableRateSafeMode('disabled', 3_600_000)` on any football-data 403) sets that reason. The new code sets only `rate_limit` (on 429), and a 403 blocks just that endpoint.
- The old deployment was still answering during the alias switch, and its pages called the provider directly; a 403 there tripped the old global pause.

Action:
- No Production KV write. The pause expires at about 14:20:40 UTC; one controlled run is repeated after that.
- Reading Production KV in the Vercel Redis CLI needs the owner's 2FA, so it was not opened.

## 7. Root cause of the 403 (historical, old deployment)

Vercel runtime log, deployment environment `production`, served by the **old** `832d0a0` code during the alias switch:
- `/teams/788-switzerland` at 13:19:18 UTC and `/teams/778-algeria` at 13:20:40 UTC;
- each logged `[PROVIDER_DISABLED] football-data | endpoint=/teams/788` (and `/teams/778`), with the provider body `"The resource you are looking for is restricted and apparently not within your permissions. Please check your subscription." (errorCode 403)`.

Explanation:
- National-team resources (World Cup teams) are **not in the football-data.org Free plan**.
- The old code turned any 403 into a one-hour global pause (`reason=disabled`).

The new code is not affected:
- `/teams/[slug]` reads KV only (`getTeamCached` → `readKVOnly`; a miss returns null) and never calls the provider.
- Team enrichment runs only inside the orchestrator: a non-critical task, capped per run, for **club** IDs taken from the six league tables.
- A 403 there blocks only that endpoint for one hour (`blockEndpoint`); the only global pause the new code can set is `rate_limit`, on a 429.

A restricted team resource therefore cannot stop standings, fixtures or results.

## 8. Controlled ingestion, attempt 2 (Vercel Cron "Run", ≈ 14:22:08 UTC): SUCCESS, real provider data

Before the run:
- Production deployment `CoRZF82D…` still current;
- `orchestrator-cron` `disabled_manually`, with no orchestrator workflow runs since the merge.

The legacy pause was not touched. Reading Production KV in the Vercel CLI or data browser requires the owner's 2FA, so its expiry was verified by the orchestrator's own pre-flight read (the same check that blocked attempt 1); no `RATE_SAFE` line appeared in this run.

| Item | Evidence (Vercel runtime log, `/api/cron/orchestrator`) |
|---|---|
| Outcome | `[Cron] orchestrator done \| outcome=SUCCESS \| total=203418ms` (finished 14:25:35 UTC) |
| Tasks | `ok=30 skipped=0 failed=0 total=36` |
| Tasks run (`[QUEUE]`) | standings-pl/pd/bl1/sa/fl1/cl; today-matches; live-matches; upcoming- and recent- for pl, pd, bl1, sa, fl1, cl; team-57, 65, 397, 64, 1044, 402, 341, 73, 322, 62 (real football-data club ids) |
| Provider | every `[PROVIDER_CALL] provider=football-data`; api-football `disabled (opt-in)` |
| Errors | no `RATE_SAFE`, no `[FD]` (404/429), no `PROVIDER_DISABLED` lines in the run window |
| WC | authority feed empty, as designed (archived, frozen) |

## 9. Production data and public pages after the run (unauthenticated www)

| Page | Result |
|---|---|
| `/league/premier-league/standings` | 20 clubs (Arsenal FC, Liverpool, Chelsea, Tottenham…), "Updated 2 Dec, 14:22 UTC" |
| La Liga / Bundesliga / Serie A / Ligue 1 / UCL standings | 20 / 18 / 20 / 18 / 36 teams, all "Updated 2 Dec, 14:22 UTC" |
| `/` | "Updated 14:22 UTC"; leaders Arsenal (29 pts), Barça (39 pts), Dortmund (24 pts); today's kick-offs 19:30 UTC |
| `/fixtures` | 10 match links, "Updated 14:22 UTC" |
| `/results` | 49 match links, "Updated 2 Dec, 14:23 UTC" |
| `/live` | 0 in play (correct at 14:28 UTC), "Updated 14:22 UTC" |
| Match Centre | `/match/560668-coventry-city-fc-vs-ipswich-town-fc`: "Coventry City FC 2–0 Ipswich Town FC – Match Result \| Premier League", 200 |
| Team Centre | `/teams/57-arsenal-fc`, `/teams/81-fc-barcelona`: 200, www canonical, no "unavailable" |
| Fixture or Preview content | none: no "(fixture)" text and no Preview banner anywhere on www |

Preview independence:
- `goalradar-preview-kv` `DBSIZE` 55 (fixture TTLs expiring naturally from 68);
- `EXISTS goalradar:rate-safe:active` = 0, so Production state is absent from Preview.

## 10. Scheduler

`orchestrator-cron` re-enabled at 14:29:56 UTC:
- `*/15 * * * *`;
- concurrency group `orchestrator`, `cancel-in-progress: false`;
- plus the server-side run lock (`[RunLock]`).

The Vercel Cron (daily 04:15 UTC) is kept as the safety net. drift-scan, health-archive and repair-enrichment stay disabled (`disabled_inactivity`).

## 11. Scheduler soak test (14:29:56 → 15:40:48 UTC): SCHEDULER NOT YET VERIFIED

- Watch window: 70 min.
- GitHub `orchestrator-cron` (`active`, `*/15`) produced **no run of any kind**: no `schedule` run, no `workflow_dispatch` run, no cancelled or skipped entry. The newest run on the Actions page is still `42391415353` (7 Nov).
- No manual run was started.
- GitHub API calls were not rate-limited (38/60 remaining at 15:40 UTC), so this is not a polling artefact.

Interpretation: **scheduler delay, not a workflow failure and not a concurrency skip.** A concurrency skip would show a cancelled or pending run.
- Historical cadence of this workflow before it was auto-disabled was every 4–7 h, not 15 min (for example 7 Nov: 06:27, 10:05, 17:10, 23:27 local time).
- This is the GitHub schedule-gap problem recorded in `DATA-PIPELINE-RECOVERY-AUDIT.md`.

Data state at 15:41 UTC:
- Standings populated (PL 20 clubs), last ingest 14:22 UTC.
- Pages label it honestly: the homepage and `/fixtures` say "Last known data from 14:22 UTC — this may be out of date"; standings and results show "Updated … 14:22/14:23 UTC".
- No Preview banner on www.

Safety net: the Vercel Cron `/api/cron/orchestrator` is still Active, daily at 04:15 UTC. It is unchanged; overlap with GitHub is guarded by the concurrency group and the server-side run lock.

Next diagnostics (no Production change made):
1. Keep `orchestrator-cron` enabled and re-check its run list over the next several hours. GitHub usually fires the first schedule after a delay.
2. When runs appear, verify two consecutive scheduled runs: Vercel log `[Cron] orchestrator done | outcome=…`, `[QUEUE]` task list, no `RATE_SAFE`/`[FD]`/`PROVIDER_DISABLED` lines, and freshness advancing on www.
3. Recommended primary scheduler, as already designed in `PRODUCTION-RECOVERY-CUTOVER.md` §3: an external HTTP scheduler (Upstash QStash in the owner's Upstash account, or cron-job.org) calling `GET https://www.goalradar.org/api/cron/orchestrator` every 15 min with `Authorization: Bearer <CRON_SECRET>`. Owner-only: account plus secret entry. GitHub then becomes the backup.

# Production Cut-over Record — 2026-12-02

Status: Current. **Application cut-over done. Real-provider ingestion NOT yet verified**: the first controlled run was blocked by a provider pause left by the old deployment. A retry is scheduled after the pause expires (≈ 14:21 UTC).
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

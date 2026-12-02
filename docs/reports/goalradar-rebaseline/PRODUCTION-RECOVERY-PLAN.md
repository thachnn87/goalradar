# Production Recovery Plan

Status: Current — **ready; every step below is owner-executed**
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update after each step, or when infrastructure state changes.
Authority: Execution package for CP2–CP9 and the cut-over to the rebuild branch. Detailed per-step cards: `P0-ROTATION-CHECKPOINTS.md`; credential status: `CREDENTIAL-ROTATION-STATUS.md`; strategy: `GOALRADAR-REBUILD-STRATEGY.md`.

**2026-11-30:** cut-over, scheduler and workflow recovery are superseded by `PRODUCTION-RECOVERY-CUTOVER.md`; R2 (CP3) becomes "retire API-Football at cut-over" (`FOOTBALL-PROVIDER-DECISION.md`).

Prepared by an AI agent (Claude Code). Observed state is dated; nothing was changed. Production = `main` @ `832d0a0` today; target = `feature/goalradar-platform-rebuild`.

## 1. Current state (verified)

| Item | State | When |
|---|---|---|
| Scheduled workflows (orchestrator, health-archive, drift-scan, repair-enrichment) | **all Disabled**; last run 2026-11-08 11:27 UTC | GitHub, 2026-11-28 |
| Vercel `goalradar-v2` | one project; secrets "Production and Preview"; Upstash `goalradar-kv` "All Environments" | 2026-11-27 |
| Legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` | Ready, Vercel Authentication on | 2026-11-27 |
| football-data plan | Free: delayed scores, no live, 10 calls/min | 2026-11-28 |
| Rebuild branch locally | end-to-end verified on fixture data (§6) | 2026-11-28 |

## 2. Credential inventory (names and target scopes)

| Variable | Production (`goalradar-v2`) | Preview (new project) | Development |
|---|---|---|---|
| `FOOTBALL_API_KEY` | new token, Production only | `PREVIEW_FOOTBALL_API_KEY` (separate key) or unset | own key or unset |
| `API_FOOTBALL_KEY` | regenerated, Production only (delete after cut-over) | unset | unset |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` | `goalradar-kv`, Production only | `PREVIEW_KV_REST_API_URL`, `PREVIEW_KV_REST_API_TOKEN` → dedicated DB | local harness or a separate dev DB — never `goalradar-kv` |
| `CRON_SECRET` | new, Production only + GitHub Actions secret | `PREVIEW_CRON_SECRET` | local throwaway |
| `REVALIDATE_SECRET` | new, Production only | `PREVIEW_REVALIDATE_SECRET` | local |
| `DEBUG_TOKEN` | **deleted** until cut-over, then new (header-only on the branch) | `PREVIEW_DEBUG_TOKEN` (optional) | local |
| `ADMIN_SECRET` | only if admin pages are wanted | `PREVIEW_ADMIN_SECRET` (optional) | local |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Production only | `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` or unset | unset |
| Feature flags (`AUTHORITY_CACHE_*`, `ENABLE_*_ENRICHMENT`) | Production only | per test | local |

ADR-014 makes a Preview deployment ignore every non-`PREVIEW_` credential in code; scoping is still required (Development is not covered by code).

## 3. Rotation (CP2–CP6) — one at a time, owner

Secure entry rule: copy a new value from the provider page and paste it **directly into the Vercel/GitHub form**. For a local check use a hidden prompt (`$s = Read-Host -AsSecureString`, see `P0-ROTATION-CHECKPOINTS.md` CP8). Never paste into chat, a terminal that echoes, tickets, commits or screenshots.

| Step | Action | Validation | Rollback |
|---|---|---|---|
| R1 (CP2) — **done 2026-11-30** (see `CREDENTIAL-ROTATION-STATUS.md` §0) | football-data.org → sign in → Account → **Generate New Token** → Vercel `FOOTBALL_API_KEY` = new, Production only → Redeploy Production → delete the screenshot | Production pages load; after cut-over: orchestrator JSON tasks `ok` | regenerate again; never the old value |
| R2 (CP3) | api-football dashboard → regenerate → Vercel (Production only) | dashboard shows the new key | regenerate |
| R3 (CP4) | Upstash (via Vercel Storage → `goalradar-kv`): first check whether a second token can coexist; if yes: new → switch → redeploy → revoke old; if no: low-traffic window → reset → update 5 variables (Production only) → redeploy immediately | pages show data; Upstash metrics resume | forward only (re-enter the new values) |
| R4 (CP5) | new `CRON_SECRET` → Vercel (Production only) **and** GitHub Actions secret, same sitting → redeploy | `node scripts/post-rotation-check.mjs --skip-freshness`: new accepted, old rejected | fix callers; never the old value |
| R5–R6 (CP6) | new `REVALIDATE_SECRET`; delete `DEBUG_TOKEN`; one redeploy with R4 | revalidate new → 200, old → 401; `/api/debug/providers` → 503 | — |
| R7 (CP7) | re-scope every `goalradar-v2` variable to Production only; disconnect `goalradar-kv` from Preview/Development | no variable lists Preview/Development | restore previous scopes |
| R8 | delete legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` | no Preview deployment listed | — (redeploy the branch if ever needed) |

## 4. Preview environment (before any cut-over)

1. Vercel → new project `goalradar-preview` from the same repository; Production Branch = a branch never used for production; Deployment Protection = Vercel Authentication; no custom domain.
2. Upstash → **new** database (not `goalradar-kv`); in it `SET goalradar:env preview`; verify `GET goalradar:env` = `preview` there and nil in `goalradar-kv`.
3. Preview variables per §2 (`PREVIEW_*` only).
4. Owner-approved push of `feature/goalradar-platform-rebuild` (the repository is public: the branch tree contains no secret — `npm run check:secrets` passes).
5. Validate: function log `[PreviewIsolation] KV: preview-database`; `X-Robots-Tag: noindex`; cron with the Preview secret → `SKIPPED/preview_cron_disabled`; production secret → 401/404; `node scripts/preview-validate.mjs https://<preview> --expect-noindex`; production Upstash command count unchanged.
6. Optional ingest test on Preview: set `PREVIEW_CRON_ENABLED=true`, run the orchestrator once with the Preview secret, verify keys only in the Preview DB, unset the flag.

## 5. Cut-over and workflow recovery

1. Owner approves merging the branch to `main` (or switching the Production branch) → Production deploy.
2. Run the orchestrator once manually (GitHub → *WC cache orchestrator* → Enable → Run workflow). **Gate:** the branch's workflow judges the run JSON (`scripts/cron-outcome-gate.cjs`): outcome SUCCESS or PARTIAL with only non-critical failures; `rateSafeMode.active` false; WC tasks `SKIPPED/wc_archived_frozen` (expected); league standings/today/live/upcoming/recent `OK`.
3. `node scripts/post-rotation-check.mjs` (without `--skip-freshness`) → all PASS.
4. Enable in order, one manual run each: `health-archive-cron` → `drift-scan-cron`. Keep `repair-enrichment-cron` disabled (WC archived; it returns `wc_archived_frozen`). Concurrency: GitHub `concurrency` groups + the orchestrator run lock (branch); never dispatch while a run is active.
5. Cadence: GitHub cron is best-effort (~4–7 h observed). For fresh data, add Vercel Pro cron (`OPERATIONS.md`) or an external scheduler with `Authorization: Bearer`.

## 6. Recovery acceptance (all must hold in Production)

| Criterion | How verified | Locally (fixture harness) |
|---|---|---|
| Real provider data ingested | orchestrator JSON: tasks `ok`, provider responses (not fixtures) | ✔ pipeline (fixture data only) |
| Required competitions refreshed | standings-pl…cl, upcoming/recent per league `OK` | ✔ 30 tasks ok |
| KV holds current data | Upstash Data Browser: keys with recent `fetchedAt` | ✔ 55 keys |
| Pages render it | home, live, fixtures, results, standings, league tabs, match, team | ✔ 16/16 with data (one intermittent empty build-time prerender seen in 1 of 2 builds — §7) |
| Live vs delayed distinguished | "scores may be delayed" / freshness lines; Free plan = delayed | ✔ labels present |
| Provider errors isolated | a 403 fails only its endpoint | ✔ (WC 403 test, earlier run) |
| No unexpected task skips | only `wc_archived_frozen` / `out_of_scope` skips | ✔ SUCCESS, 0 failed |
| No provider calls while rendering | function logs / harness audit | ✔ 0 |
| No Production KV writes from Preview | Preview marker + ADR-014 + Upstash metrics | code ✔; cloud: not yet verified |
| No secret leakage | page audit, scans | ✔ |
| Meaningful workflow success | outcome gate, not HTTP 200 | branch workflow ✔; `main` checks HTTP 200 only |

## 7. Not yet verified / risks

- **Intermittent empty prerender:** in 1 of 2 local builds one league page (`/league/premier-league/fixtures`) was prerendered "unavailable" although KV held the data; no KV error was logged. Most likely the file-backed harness under parallel build workers (mitigated: read-only KV during builds), but not proven. Production impact would be bounded by the page's revalidate interval (300 s) since misses are no longer pinned. Verify on Preview by building twice and crawling.
- Vercel runtime behaviour of ADR-014 (instrumentation + proxy) — verify on Preview (J1 in `B6-3-OWNER-RUNBOOK.md`).
- football-data 403 cause — watch endpoint blocks after cut-over.

## 8. Live data options (no purchase made)

| Option | Cost (list price, 2026-11-28) | Limits | Coverage | Integration effort | Notes |
|---|---|---|---|---|---|
| A. Stay on football-data Free | €0 | 10 calls/min; **delayed** scores | 12 competitions incl. ours | none | honest "delayed" labels already shown |
| B. football-data "Free w/ Livescores" | €12/month | 20 calls/min; live scores | same 12 | **none** (same API, same token after upgrade) | cheapest real-live path; needs a scheduler with ~1–2 min cadence for live (Vercel Pro cron or external) |
| C. API-Football Pro (second provider for live only) | $16/month | 7,500 requests/day | all competitions | medium: adapter exists but failover is off; live merge rules and id mapping (`af-id-map`) needed | adds a second provider's data model and ids |
| D. API-Football Free | $0 | 100 requests/day; seasons limited | — | medium | too few calls for live polling |

**Recommendation:** decide whether live scores are a product requirement. If yes → **B** (lowest cost and zero code change) together with a minute-level scheduler; if no → **A** with the existing explicit delayed/freshness labels. C only if football-data's live quality proves insufficient. Purchasing is an owner decision.

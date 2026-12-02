# B6.3.1 — Emergency Security Containment & Rotation Readiness

Status: Current — **containment requires owner action now**
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when any credential is revoked, the legacy deployment is removed, a workflow is re-enabled or history is rewritten.
Authority: Supersedes the dates in `B6-3-CREDENTIAL-ROTATION-MATRIX.md` where they differ. History rewrite: `B6-3-1-HISTORY-REWRITE-PROPOSAL.md`.

Prepared by an AI agent (Claude Code). Local inspection plus **read-only** views in the owner's signed-in Chrome (GitHub, Vercel). No value was revealed or printed; nothing was changed, deleted, enabled, rotated or pushed. Labels: **[O]** observed, **[I]** inferred, **[U]** unknown.

## 1. Exposure inventory

Full-history scan (all local + remote-tracking refs, 2,462 changed files) found **no credential family beyond E-1…E-4** [O]. Fingerprints are the B6 values (first 8 hex of sha256); the quick B6.3.1 extractor produced two alternative fingerprints on mixed lines (`a3969ece`, `2eac1e23`), attributed to substring selection, not new values [I].

**The public default branch `main` (`832d0a0`) still contains E-1…E-4 in its current files** (13 scanner findings in `.claude/settings.local.json`, `docs/deployment/DATA9_PRODUCTION_VERIFY.md`, `scripts/data14b_fd_matches.mjs`, `scripts/data14b_revalidate.mjs`, `scripts/data15a_af_fixtures.mjs`) [O]. The removal commit `a581537` exists only on the unpushed branch.

| Credential | Exposure commits (date) | First exposure | Last rotation evidence | Consumers | GitHub Actions | Vercel scope [O] | Legacy deployment can use it | Revocation / replacement |
|---|---|---|---|---|---|---|---|---|
| `FOOTBALL_API_KEY` (E-1 `cc18ffda`) | `b72c46e`, `c39245a` (06-02), `532f490` (06-17), `fa96916` (06-27); public `main` tip | 2026-06-02 | Vercel value **updated Jul 4** [O] — metadata only; token regeneration at football-data.org **[U]** | provider adapters (6 `src`), 2 scripts | none | Production and Preview | yes, the value present on 2026-09-08 [I] | regenerate at football-data.org (invalidates every copy) |
| `API_FOOTBALL_KEY` (E-2 `22dba43c`) | `582451c` (06-16); public `main` tip | 2026-06-16 | Vercel updated Jul 4 — regeneration **[U]** | 6 `src` (failover, off by default), 1 script | none | Production and Preview | yes [I] | regenerate, or delete the variable if failover stays off |
| `REVALIDATE_SECRET` (E-3 `333060a8`) | `688e95b` (06-29), `fa96916` (06-27); public `main` tip | 2026-06-27 | Vercel updated **Jun 16 — before exposure** → not rotated [O] | `/api/revalidate`, 1 script | none | Production and Preview | yes — accepted by any deployment built with it | new value + redeploy; old deployments keep accepting the old value until removed |
| `CRON_SECRET` (E-4 `fc9a153a`) | `c348c72` (06-17), `c696095` (07-02); public `main` tip | **2026-06-17** | Vercel **Jun 12**, GitHub secret **Jun 12** — before exposure → not rotated [O] | 64 `src` (cron, debug, `endpoint-auth`), 4 workflows, helper scripts | all 4 workflows (`secrets.CRON_SECRET`) | Production and Preview | yes | new value in Vercel Production + GitHub secret + redeploy; remove old deployments |
| `DEBUG_TOKEN` | reuse of E-4 **[U]** | — | Vercel added Jun 8 [O] | `endpoint-auth` (debug), 5 debug routes | none | Production and Preview | yes | new value + redeploy |
| `ADMIN_SECRET` | reuse of E-4 **[U]** | — | **not set in Vercel** [O] (admin surfaces fail closed) | `endpoint-auth` (admin), `/admin/*`, analytics | none | — | no | create only if needed, never reuse |
| Upstash `goalradar-kv` (`KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL`) | **not in git history** [O] | — (loaded by the retired checkout 2026-11-26 [O]) | added Jun 6 [O] | 62 `src` via `@vercel/kv` | none | **All Environments** (incl. Development) | **yes — production database** [I] | rotate/reset at Upstash (cuts off every holder, incl. the legacy deployment and local `.env` copies) |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | public by design | — | — | layout/consent | none | Production and Preview | yes | not a secret; scope to Production only |

Not observed in Vercel: `RESEND_API_KEY`, `POSTGRES_URL`, `GOOGLE_SERVICE_ACCOUNT_*`, `INTERNAL_TOKEN` [O]. Whether the repository was public at each exposure date: **[U]**.

## 2. Legacy Preview deployment

| Item | Value |
|---|---|
| Deployment ID | `4UGLFw7H22U5fcSnCnBVgfXQwQSG` [O] |
| URLs / aliases | `goalradar-v2-2rco5ie44-thachnn87s-projects.vercel.app`, `goalradar-v2-git-epic-wc-frozen-flip-thachnn87s-projects.vercel.app` (branch alias) [O] |
| Source | branch `epic/wc-frozen-flip`, commit `832d0a0` (= `main`), 2026-09-08, Ready [O] |
| Protection | Vercel Authentication **on**, Standard Protection; Password Protection off (Pro feature); no Protection Bypass secret; no active Shareable Links; no Protection Exceptions [O] |
| Environment | the Preview/All-Environments values as of 2026-09-08: production KV, `CRON_SECRET`, `REVALIDATE_SECRET`, `DEBUG_TOKEN`, provider keys, GA id [I — Vercel snapshots variables per deployment] |
| Production KV access | **yes, if the KV token is unchanged since 2026-06-06** [I]; the B6.3 guard does not apply (built from `main`) |
| Reachability | only for signed-in members of the Hobby team (the owner) [I from Standard Protection]; retention may delete it later [O: retention enabled] |

**Risk:** low reachability today, but it is a live holder of production credentials and becomes publicly reachable if protection is ever disabled; the branch alias follows new pushes to `epic/wc-frozen-flip`.

**Containment plan (owner approval required):**
1. **Now:** keep Vercel Authentication on; do not create shareable links, bypass secrets or exceptions.
2. Revoke at the source (§3 steps R2–R3): Upstash token reset and provider key regeneration cut this deployment off regardless of its snapshot.
3. Delete deployment `4UGLFw7H22U5fcSnCnBVgfXQwQSG` (Vercel → Deployments → ⋯ → Delete) — removes the last holder of the old `CRON_SECRET`/`REVALIDATE_SECRET`/`DEBUG_TOKEN`.
4. Decide on branch `epic/wc-frozen-flip` (stale; a push would create a new Preview with whatever variables are then scoped to Preview).
5. Re-scope every `goalradar-v2` variable to **Production** only, so no future Preview receives them.

## 3. Rotation runbook (dependency-aware)

Generate values in a password manager (≥ 32 random characters, distinct per secret). Never paste them into chat, Claude, tickets, commits or docs. Production changes need a Production redeploy (owner approval). Workflows stay **disabled** until R7.

| Step | Credential | Generate at | Update consumers | Validate | Revoke old | Rollback | Evidence of completion |
|---|---|---|---|---|---|---|---|
| R0 | — | — | prepare: list locations (Vercel Prod/Preview/Dev, GitHub secret, monitors, local `.env.local` files incl. the retired checkout — names only) | — | — | — | location list |
| R1 | `FOOTBALL_API_KEY` | football-data.org account → regenerate token | Vercel `FOOTBALL_API_KEY` (Production only) → redeploy | homepage/fixtures render; next orchestrator run SUCCESS (after R7) or a manual header call | regeneration invalidates the old token (confirm in provider UI) | none needed (old is compromised) — if the new token fails, regenerate again | provider shows regeneration date > 2026-06-27; Vercel updated date |
| R2 | `API_FOOTBALL_KEY` | api-football dashboard → regenerate (or delete variable) | Vercel (Production only) or remove | dashboard usage | regenerate | — | regeneration date > 2026-06-16, or variable removed |
| R3 | Upstash `goalradar-kv` | Upstash console (via Vercel → Storage → `goalradar-kv` → Open in Upstash) → reset/rotate credentials | Vercel KV variables (check whether the integration updates them automatically; otherwise edit) → Production only → redeploy **immediately** | pages render with fresh data; `/api/debug/cron-status` (Bearer) returns KV data | the reset invalidates the old token for every holder | if the app cannot connect, re-copy the **new** values (never the old) | Upstash shows reset time; production healthy |
| R4 | `CRON_SECRET` | password manager | Vercel Production **and** GitHub Actions secret in one window → redeploy | `curl -H "Authorization: Bearer <new>" https://www.goalradar.org/api/debug/cron-status` → 200 (owner runs locally); old value → 401 | redeploy + delete old deployments (§2.3) | update callers, never restore the old value | Vercel + GitHub "updated" dates; old → 401 |
| R5 | `REVALIDATE_SECRET` | password manager | Vercel Production → redeploy | `POST /api/revalidate` with new Bearer → 200; old → 401 | same | same | dates + 401 |
| R6 | `DEBUG_TOKEN` | password manager | Vercel Production → redeploy | `/api/debug/providers` new → 200; old → 401 | same | same | dates + 401 |
| R6b | `ADMIN_SECRET` | password manager (only if admin pages are wanted) | Vercel Production | `/admin/performance` Basic auth | — | delete variable | owner decision recorded |
| R7 | — | — | GitHub Actions recovery (§4) | — | — | disable again | runs green |

Order rationale: provider keys first (independent; cut quota abuse), Upstash next (largest blast radius, also cuts off the legacy deployment), then app secrets (require redeploy and deletion of old deployments), then scheduled jobs. R4–R6 can be combined into one redeploy.

## 4. GitHub Actions recovery plan

All four are **Disabled** [O]; definitions on `main` [O]:

| Workflow | Trigger | Secret | Auth | Endpoint | Failure handling | Last run [O] |
|---|---|---|---|---|---|---|
| `WC cache orchestrator` (`orchestrator-cron.yml`) | `*/15 * * * *` + dispatch | `CRON_SECRET` | `Authorization: Bearer` | `https://www.goalradar.org/api/cron/orchestrator` | fails if secret empty or HTTP ≠ 200; `--max-time 540`; job timeout 10 min; `concurrency: orchestrator` | #1660 success, 2026-11-08 (GMT+7) |
| `health-archive-cron` | `*/15 * * * *` + dispatch | `CRON_SECRET` | Bearer | `/api/cron/health-archive` | HTTP ≠ 200 → fail; 60 s; 5 min | #1636 success, 2026-11-08 |
| `drift-scan-cron` | `30 4 * * *` + dispatch | `CRON_SECRET` | Bearer | `/api/cron/drift-scan` | same | #143 success, 2026-11-08 18:27 GMT+7 |
| `repair-enrichment-cron` | `0 4 * * *` + dispatch | `CRON_SECRET` | Bearer | `/api/cron/repair-enrichment` | same | #143 **failed** 2026-11-08 18:03 GMT+7 (#142 success) |

No workflow sends a secret in a URL [O]. The branch version of the orchestrator workflow additionally gates on the run outcome (`scripts/cron-outcome-gate.cjs`); it reaches GitHub only when merged to `main` (owner).

**Reactivation order (after R4):** 1) `health-archive-cron` → *Run workflow* once → green; 2) `drift-scan-cron` → run once; 3) `WC cache orchestrator` → run once, check provider usage and outcome; 4) `repair-enrichment-cron` → inspect run #143's failure log first. Enable the schedule of each only after its manual run is green. Why they are disabled is **[U]** (manual or automatic).

## 5. Backup freshness

| Item | Value |
|---|---|
| HEAD at start | `1cf5d5e` (docs-only after `8f3f613`) |
| Previous bundle | `goalradar-8f3f613-2026-11-27.bundle`, sha256 `5f9bb0bc…`, verified + restore-tested |
| New bundle | created at the final B6.3.1 HEAD after commit; path, sha256 and restore result recorded in `C:\dev\goalradar-backups\MANIFEST.txt` (outside the repo, so the bundle equals HEAD) |
| Existing bundles | not overwritten; none distributed; encryption pending owner passphrase |

## 6. B6.3 code review findings

| # | Area | Finding | Status |
|---|---|---|---|
| F-1 | `src/proxy.ts` (central gate) | Compiled as a separate Node.js function (`/_middleware`). Under `next start` it shares the instrumentation process (local test: Preview gate returned 404 for the production secret on 6 surfaces vs 200 in production mode). On Vercel it may run without the instrumentation hook — **untested**. | **Fixed:** proxy applies `applyPreviewIsolation` at module load; 3 tests; removing the call fails 2 |
| F-2 | `src/instrumentation.ts` | Runs before request handling; route modules (and `kv-cache`'s import-time `KV_ENABLED`) load later → lazy KV client sees isolated env. Proven with `next start`. | OK (local) |
| F-3 | `next.config.ts` | Applies on config load; prerender workers inherit the env. Proven: Preview build 0 KV attempts vs 39 (control). | OK (local) |
| F-4 | Edge runtime | No edge routes exist; proxy is Node.js. **Edge not tested** — no protection claimed for future edge code. | Note |
| F-5 | Env mutation | Deletes/re-sets `process.env` keys once, idempotent; no value logged. Code that captured a secret before instrumentation would keep it — none found (secrets read per request; `CRON_SECRET` module constant in `full-audit` is evaluated on route load, after instrumentation). | OK |
| F-6 | Missing `PREVIEW_*` | KV disabled, endpoints 404/401, provider keys absent — tested. | OK |
| F-7 | Development scope | `VERCEL_ENV=development` (`vercel dev` / `vercel env pull`) is **not** isolated and receives production KV (All Environments) — scope fix is owner-side (G). | Owner |
| F-8 | Client components | `AdSlot`, `OneSignalProvider`, `PushNotificationButton` read `NEXT_PUBLIC_*` directly; scripts load only via ConsentManager (null on Preview), and these variables are not set in Vercel [O]. `/admin/performance` displays the GA id (protected surface). | Residual, low |
| F-9 | Vercel platform | Platform behaviour (instrumentation per function, env snapshot) is inferred from Next.js semantics; must be confirmed in the first isolated Preview (runbook J1). | Owner verification |

## 7. Decision

**BLOCKED** on owner containment: credentials are readable on the public default branch and none is proven rotated. Local code isolation: **PASS** (F-1 fixed). No production change made.

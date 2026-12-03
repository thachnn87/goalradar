# P0 — Rotation Execution Checkpoints

Status: Current — **waiting at CP1 (owner)**
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Update the checkpoint log (§10) after every owner confirmation.
Authority: Execution order for P0. Background: `P0-ROTATION-SUPPORT.md`, `P0-ROTATION-READINESS.md`. Where this file differs, this file wins (it reflects what **Production — the `main` code — actually does**, verified 2026-11-28).

Prepared by an AI agent (Claude Code). The agent performs no provider, Vercel, GitHub, Upstash or Production action; it prepares each step, waits for the owner's confirmation, then reviews the evidence. Never paste a secret into chat, Claude, tickets, commits or a terminal that echoes it.

## 0. Production facts that change the plan (verified in `main` @ `832d0a0`)

| Fact | Consequence |
|---|---|
| `DEBUG_TOKEN` routes on `main` (`providers`, `provider-health`, `provider-smoke`, `rate-limiter`, `push/stats`) accept the token **only as `?token=`**; without `DEBUG_TOKEN` they return 503 "disabled in production" | a rotated token can only be tested by putting it in a URL — not allowed. **Recommendation: delete `DEBUG_TOKEN` from Production** (fail-closed); re-create it as a header secret after this branch is deployed |
| api-football on `main` is **enabled by default** (`ENABLE_API_FOOTBALL` unset → on) and the key is set → automatic failover + AF enrichment paths use it | it has live consumers → **regenerate**, don't just delete (deleting removes failover/enrichment on `main`); delete after this branch (opt-in) is deployed |
| `/api/revalidate` on `main` accepts Bearer; POST with `{"paths":["/about"]}` revalidates one static page | header validation possible with a negligible side effect |
| `/api/debug/cron-status` on `main`: Bearer `CRON_SECRET`, returns `jobs[].lastSuccess`, `triggerSource` | used by `post-rotation-check.mjs` |
| `debug/cache` and `debug/cache-health` on `main` need `ADMIN_SECRET`, which is **not set** | KV feed evidence comes from the Upstash Data Browser and the orchestrator run JSON instead |

## 1. Dependency order

```
CP0 prepare ─► CP1 football-data account check ─► CP2 football-data token
           ─► CP3 api-football key ─► CP4 Upstash (maintenance window) + redeploy
           ─► CP5 CRON_SECRET (Vercel + GitHub, one sitting) ─► CP6 REVALIDATE_SECRET, DEBUG_TOKEN (one redeploy with CP5)
           ─► CP7 scopes (Production only; Preview/Development separated) ─► CP8 validation
           ─► CP9 workflows one at a time (health-archive → drift-scan → orchestrator; repair-enrichment stays disabled)
```

Workflows stay **disabled** until CP8 passes. The legacy Preview deployment (`4UGLFw7H22U5fcSnCnBVgfXQwQSG`) loses provider and KV access at CP2–CP4; delete it after CP6 (owner approval, `P0-ROTATION-READINESS.md` §5).

## CP0 — Prepare (no change)

1. Password manager open; create entries "GoalRadar new CRON_SECRET", "… REVALIDATE_SECRET" (empty for now).
2. Vercel → `thachnn87s-projects` → `goalradar-v2` → Settings → Environment Variables: confirm the 15 names from `P0-ROTATION-READINESS.md` §4 and note any difference.
3. GitHub → `thachnn87/goalradar` → Actions: all four workflows still **Disabled**.
4. Note start time (UTC).

**Evidence → CP log:** time; "scopes as documented: yes/no (+ differences)"; "workflows disabled: yes".  **STOP — owner confirms.**

## CP1 — football-data.org account verification (read-only, owner)

Do **not** make API calls with the old token.

| # | Where | Record |
|---|---|---|
| 1 | football-data.org → sign in → Account / Dashboard | account status (active / restricted / blocked) |
| 2 | same → subscription | plan name (e.g. Free / tier) and the competitions it includes — does it include the World Cup (`WC`) and the six leagues the site uses (PL, PD, BL1, SA, FL1, CL)? |
| 3 | same → API token | token status; date last generated (if shown) |
| 4 | same → usage / quota | request counts for 2026-11-06 … 2026-11-08 and today; any limit messages |
| 5 | any notification email from football-data.org since 2026-11-01 | subject + date only |
| 6 | Escalation (only if 1–5 show a block or restriction you cannot explain) | contact football-data.org support with: account e-mail, date range 2026-11-06 → 2026-11-08, "HTTP 403 on competition endpoints, intermittent" — **no token in the message** |

Known evidence to compare with: orchestrator runs on 2026-11-06 18:29 UTC and 2026-11-07 16:27 UTC hit 403 (rate-safe `disabled`); runs at 11:35 (11-06) and 10:15 (11-07) succeeded. The cause is **unknown** — do not assume the public exposure caused it.

**Evidence → CP log:** status, plan, competitions covered, token date, usage summary, 403 explanation (if any).  **STOP — owner confirms; agent reviews before CP2.**

## CP2 — football-data token

1. football-data.org → API token → **regenerate** (or request a new token per the plan's process).
2. Vercel → `goalradar-v2` → Environment Variables → `FOOTBALL_API_KEY` → Edit → paste the new token → Environments: **Production only** → Save. (No redeploy yet — CP5/CP6 share one redeploy; ingest is not running anyway.)
3. Revocation: confirm the provider shows only the new token as active.
4. Rollback: regenerate again; never re-enter the old token.

**Evidence → CP log:** regeneration time; Vercel "Updated" time; "old token inactive: yes/unknown".  **STOP.**

## CP3 — api-football key

1. Consumers on `main`: automatic failover (enabled by default) + AF enrichment paths; on this branch: opt-in only.
2. **Recommended now:** api-football dashboard → regenerate key → Vercel `API_FOOTBALL_KEY` → new value, **Production only** → Save.
   Alternative (accepting loss of failover/enrichment on `main`): delete `API_FOOTBALL_KEY` from Vercel and revoke the key at api-football.
3. Rollback: regenerate again.
4. After this branch is deployed (failover opt-in), delete the variable and revoke the key.

**Evidence → CP log:** option chosen; date; Vercel state.  **STOP.**

> **Superseded 2026-11-30 (ADR-016):** API-Football is not needed by the rebuild branch. Do not rotate; at cut-over delete `API_FOOTBALL_KEY` and `ENABLE_AF_ENRICHMENT` and revoke the key (`PRODUCTION-RECOVERY-CUTOVER.md` step 4). The package below applies only if the cut-over is postponed for a long time.

### CP3 execution package (prepared 2026-11-30, not started)

Lessons from CP2: the token transfer is owner-only (the agent must not see or type keys); Vercel asks for an authenticator code before a Production redeploy; untick Preview **before** saving.

1. **Pre-checks (agent, read-only):** Vercel list shows exactly one `API_FOOTBALL_KEY`, its scope and Updated date; current Production deployment ID and commit.
2. **Owner:** api-football dashboard → regenerate the key → note the UTC time and whether the old key disappeared.
3. **Owner:** Vercel → `goalradar-v2` → Environment Variables → `API_FOOTBALL_KEY` → Edit → paste → **Production only** (Preview and Development unticked) → Save → clear the clipboard.
4. **Agent:** confirm name/scope/no duplicate (no value); redeploy the current Production deployment, same commit, no build cache; owner enters the 2FA code; monitor to Ready.
5. **Agent:** homepage, `/competition/PL`, one match page → 200, no error page; no request to api-football with either key.
6. **Agent:** record in `CREDENTIAL-ROTATION-STATUS.md` and the CP log. Rollback: regenerate again; never the old key.

Risk: on `main`, API-Football is the automatic failover and enrichment source; a missing/invalid key only degrades those paths (football-data remains primary). Can be combined with the CP2 Preview untick in the same Vercel visit.

## CP4 — Upstash Production (`goalradar-kv`) — maintenance window

| Topic | Detail |
|---|---|
| Consumers | every page and API on `main` (KV-first reads, ingest writes), the legacy Preview deployment, any `.env.local` copy (retired checkout, `vercel env pull`) |
| Mechanism | Vercel → `goalradar-v2` → Storage → `goalradar-kv` → open in Upstash → database → credentials **reset/rotate** (exact control name **[U]** — confirm before starting) |
| Coexistence of old and new | **[U]** — check in the Upstash console whether a second REST token / ACL user can be created. If yes: create new → switch Vercel → redeploy → verify → revoke old (no interruption). If no: the reset invalidates the old token immediately. |
| Expected interruption (reset path) | from the reset until the redeploy finishes (a few minutes): uncached pages render empty/"unavailable" states, `cron-status` fails; ISR-cached pages keep serving |
| Vercel variables | `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` — check whether the integration updated them; otherwise edit each (**Production only**) |
| Immediate validation | Deployments → Redeploy Production → open `/`, `/standings`, `/world-cup-2026` (data present); Upstash metrics show commands resuming |
| Rollback limits | the old token cannot be restored after a reset; only forward: re-copy the **new** values and redeploy |
| Legacy Preview | loses KV access at the reset (intended) |

Steps: pick a low-traffic time → (coexistence path or reset) → update variables → Redeploy → validate.

**Evidence → CP log:** path taken; reset time; redeploy time; pages OK; Upstash metrics resumed.  **STOP.**

## CP5 + CP6 — CRON_SECRET, REVALIDATE_SECRET, DEBUG_TOKEN (one sitting, one redeploy)

1. Generate a new `CRON_SECRET` and a new `REVALIDATE_SECRET` in the password manager (≥ 32 random characters, different from each other).
2. Vercel → `CRON_SECRET` → new value → **Production only** → Save.
3. GitHub → `thachnn87/goalradar` → Settings → Secrets and variables → Actions → `CRON_SECRET` → **Update secret** → same new value. (Workflows remain disabled.)
4. Vercel → `REVALIDATE_SECRET` → new value → **Production only** → Save.
5. Vercel → `DEBUG_TOKEN` → **Delete** (recommended, §0). Keeps debug endpoints protected (503 on `main`).
6. Deployments → Redeploy Production (approval).
7. Rollback: fix the caller; never restore an old value.

**2026-12-03 addition — QStash schedule (paused).** The paused QStash schedule that calls the orchestrator carries an `Authorization: Bearer …` header built from `CRON_SECRET`. It was entered in the QStash form during the earlier incident, so the current value is treated as potentially exposed.
- In the same sitting as steps 2–3, update that schedule's header to the new value (owner, Upstash QStash console), and **keep it paused**. QStash stays paused until its separate 401 issue is resolved (owner decision).
- Do not paste the value anywhere else. Do not resume the schedule as part of the rotation.
- After the redeploy, the GitHub orchestrator workflow and the Vercel daily cron (04:15 UTC) pick up the new value automatically. The Vercel cron uses the platform-injected header.
- **Rotation itself remains an owner decision** (not executed by the agent).

**Evidence → CP log:** Vercel times (3 variables), GitHub secret "Last updated" today, redeploy time.  **STOP — then CP8 validation.**

## CP7 — Environment scopes (exact changes)

| Variable / resource | Production (`goalradar-v2`) | Preview (new project) | Development |
|---|---|---|---|
| `goalradar-kv` store + `KV_*`, `REDIS_URL` | **Production only** (disconnect Preview and Development in Storage) | `PREVIEW_KV_REST_API_URL`, `PREVIEW_KV_REST_API_TOKEN` → dedicated preview DB (marker `goalradar:env=preview`) | none (keyless) or a separate dev DB in a local `.env.local` |
| `CRON_SECRET`, `REVALIDATE_SECRET` | Production only | `PREVIEW_CRON_SECRET`, `PREVIEW_REVALIDATE_SECRET` (new values) | local throwaway values |
| `DEBUG_TOKEN`, `ADMIN_SECRET` | not set until the branch is deployed | `PREVIEW_DEBUG_TOKEN` (optional) | local values |
| `FOOTBALL_API_KEY` | Production only | unset, or `PREVIEW_FOOTBALL_API_KEY` (separate key) | unset or own key |
| `API_FOOTBALL_KEY` | Production only (until the branch is deployed) | unset | unset |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Production only | unset or `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` | unset |
| feature flags (`AUTHORITY_CACHE_*`, `ENABLE_*_ENRICHMENT`) | Production only | set per test | local |

After CP7, delete any `.env.local` that was produced by `vercel env pull` from `goalradar-v2` (it holds the old Production KV token — already invalid after CP4).

**Evidence → CP log:** screenshot/notes showing no `goalradar-v2` variable with Preview or Development scope; Storage shows Production only.  **STOP.**

## CP8 — Post-rotation validation (Windows PowerShell 5.1, owner terminal)

Run only after CP5/CP6 and the redeploy. The values are pasted at hidden prompts and never displayed.

```
Set-Location C:\dev\goalradar
$s = Read-Host -AsSecureString
$env:CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
$o = Read-Host -AsSecureString
$env:OLD_CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($o))
node scripts/post-rotation-check.mjs --skip-freshness
Remove-Item Env:CRON_SECRET, Env:OLD_CRON_SECRET
Remove-Variable s, o
```

(first prompt: new `CRON_SECRET`; second: the old one). Expected: every line `PASS`, ending `✓ post-rotation check passed`.

`REVALIDATE_SECRET` (new accepted, old rejected; revalidates only `/about`):

```
$s = Read-Host -AsSecureString
$t = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
try { (Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'https://www.goalradar.org/api/revalidate' -Headers @{ Authorization = "Bearer $t" } -ContentType 'application/json' -Body '{"paths":["/about"]}').StatusCode } catch { $_.Exception.Response.StatusCode.value__ }
Remove-Variable s, t
```

Run once with the new value (expect `200`) and once with the old value (expect `401`).

`DEBUG_TOKEN` deleted (fail-closed, no secret involved):

```
try { (Invoke-WebRequest -UseBasicParsing -Uri 'https://www.goalradar.org/api/debug/providers').StatusCode } catch { $_.Exception.Response.StatusCode.value__ }
```

Expected `503`.

**Evidence → CP log:** script summary lines (no values), the three status codes.  **STOP — agent reviews before CP9.**

## CP9 — Workflow recovery gates (one at a time; repair-enrichment stays disabled)

For each workflow: GitHub → Actions → workflow → **Enable workflow** → **Run workflow** (branch `main`) → wait → open the run → step "Call …" log.

| Order | Workflow | Gate (all must hold before the next) |
|---|---|---|
| 1 | `health-archive-cron` | log `HTTP 200`; `post-rotation-check` (without `--skip-freshness`) shows `freshness health-archive` PASS |
| 2 | `drift-scan-cron` | log `HTTP 200`; JSON summary without errors; freshness drift-scan PASS |
| 3 | `WC cache orchestrator` | log `HTTP 200` **and** the JSON line shows `"ok"` > 0, `"skipped": 0`, `rateSafeMode.active: false`, the `/competitions/WC/matches?status=FINISHED` entry `"status":"ok"`; Upstash → `goalradar-kv` → Data Browser: key `goalradar:/competitions/WC/matches?status=FINISHED` exists with TTL ≈ 12 h; freshness orchestrator PASS |
| — | `repair-enrichment-cron` | **keep disabled on `main`** (WC archived; re-enable only after this branch is deployed) |

If the orchestrator JSON shows `rateSafeMode.reason: "disabled"` again → disable the workflow and return to CP1 (football-data 403). If any call returns 401 → the GitHub secret differs from Vercel: re-enter the **new** value in GitHub.

**Evidence → CP log:** run numbers, HTTP codes, the orchestrator summary fields (ok/skipped/failed/rateSafe), Upstash key TTL.  **STOP after each workflow.**

## 10. Checkpoint log (owner fills in; dates/outcomes only)

| CP | Done (UTC) | Evidence | Agent review |
|---|---|---|---|
| CP0 | | | |
| CP1 | | | |
| CP2 | 2026-11-30 02:55 (regen) / 03:00 (Ready) | old token gone from account page; Vercel Updated 02:55, scope Production + Preview, re-scoped to **Production only** 03:04; redeploy `2zXUdCnFA…` of `832d0a0` Ready; home + `/competition/PL` 200 (PL table empty — ingest stopped) | **complete** (agent verified scope 03:04); screenshot copies off this PC: owner |
| CP3 | | | |
| CP4 | | | |
| CP5/6 | | | |
| CP7 | | | |
| CP8 | | | |
| CP9-1 | | | |
| CP9-2 | | | |
| CP9-3 | | | |

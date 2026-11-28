# P0 — Security Remediation: Rotation Readiness

Status: Current — **ready for owner execution; nothing rotated**
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Update after each checklist item, a scope change, or a workflow re-enable.
Authority: Owner execution document. Supersedes the rotation sections of `B6-3-1-EMERGENCY-CONTAINMENT.md` §3 and `B6-3-OWNER-RUNBOOK.md` §A. History: `B6-3-1-HISTORY-REWRITE-PROPOSAL.md`.

Prepared by an AI agent (Claude Code). Local inspection + read-only browser views (GitHub on 2026-11-28; Vercel on 2026-11-27 — the Vercel session had expired on 2026-11-28 and was not re-entered). Labels: **[O]** observed, **[I]** inferred, **[U]** unknown. No secret value was read or printed. Nothing was changed.

## 1. Exposure status (2026-11-28)

| Check | Result |
|---|---|
| Local HEAD / tree | `6e5cc7b`, clean [O] |
| Public `main` | still `832d0a0` (2026-09-08) on GitHub [O]; its files contain E-1…E-4 — **13 scanner findings** in 7 files: `.claude/settings.local.json` (5), `docs/deployment/DATA9_PRODUCTION_VERIFY.md` (3), `scripts/data14b_fd_matches.mjs`, `scripts/data14b_revalidate.mjs`, `scripts/data15a_af_fixtures.mjs`, `scripts/data15b_resolve_check.mjs`, `scripts/data18c0_audit.mjs` [O] |
| Credential families in history | E-1 football-data token (`b72c46e`, `c39245a`, `532f490`, `fa96916`), E-2 api-football key (`582451c`), E-3 `REVALIDATE_SECRET` (`688e95b`, `fa96916`), E-4 `CRON_SECRET` (`c348c72`, `c696095`) — **no new family** (2,469 changed files scanned) [O] |
| Rotation | none confirmed; three app secrets predate their exposure [O] |

## 2. Dependency map

| Credential | Generated at | Consumers (code) | Vercel scope [O 11-27] | GitHub Actions | Legacy Preview `4UGLFw7H…` | Overlap / zero-downtime | Old-value revocation | Rollback | Success evidence |
|---|---|---|---|---|---|---|---|---|---|
| `FOOTBALL_API_KEY` | football-data.org account | provider adapters (orchestrator ingest only; pages read KV) | Production and Preview | none (ingest runs inside the orchestrator route) | holds the 09-08 value [I] | **gap only for ingest**: pages keep serving KV data; ingest is not scheduled anyway (workflows disabled) | regeneration at provider invalidates every copy [I — confirm in provider UI] | none (old is compromised); regenerate again if the new one fails | provider shows a regeneration date ≥ today; one successful orchestrator run |
| `API_FOOTBALL_KEY` | api-football dashboard | failover adapter (off by default, ADR-012) | Production and Preview | none | holds value [I] | zero impact (not used by default) | regenerate or delete variable | — | regeneration date, or variable removed |
| Upstash `goalradar-kv` (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL`) | Upstash console (store linked through Vercel Storage) | 62 `src` files via `@vercel/kv` — every page and API | **All Environments** | none directly (cron routes use KV server-side) | **production database access** [I] | **no proven overlap**: a credential reset invalidates the old token at once [I]; whether Upstash/Vercel offers a second token or auto-syncs the integration variables is **[U]** — plan a short window | the reset itself | none to the old value; if the app fails, re-enter the **new** values and redeploy | Upstash reset time; Production pages show fresh data; `post-rotation-check` passes |
| `CRON_SECRET` | password manager | `endpoint-auth` (cron + debug scopes), 5 cron routes, debug routes, helper scripts | Production and Preview | **all 4 workflows** (`secrets.CRON_SECRET`) | accepts the old value [I] | yes — workflows are disabled, so no scheduler breaks during the change | new value + Production redeploy; old deployments keep the old value → delete them | update callers; never restore the old value | `post-rotation-check` with `OLD_CRON_SECRET` → old rejected; GitHub secret date = today |
| `REVALIDATE_SECRET` | password manager | `/api/revalidate` | Production and Preview | none | accepts old [I] | yes (no scheduled caller) | redeploy + delete old deployments | same | `POST /api/revalidate` new → 200, old → 401 |
| `DEBUG_TOKEN` | password manager | `endpoint-auth` debug scope, provider debug routes | Production and Preview | none | accepts old [I] | yes | same | same | debug route new → 200, old → 401 |
| `ADMIN_SECRET` | password manager | admin pages, analytics API | **not set** | none | n/a | n/a | n/a | delete variable | owner decides whether admin is needed |

**Upstash continuity:** pages are ISR-cached, so most traffic is served from cache during a short KV outage [I]; uncached requests may render "data unavailable" states. Do R3 in a low-traffic window and redeploy immediately after updating the variables (a Vercel variable change only takes effect after a redeploy).

## 3. Owner checklist — one credential at a time

General rules: generate values in the password manager (≥ 32 random characters, distinct per secret); type them only into the provider/Vercel/GitHub form; never into chat, Claude, a terminal echo, tickets or commits. After each item, tick it and record the evidence (dates and outcomes only).

### R0 — Prepare (no change)
1. Vercel → `thachnn87s-projects` → `goalradar-v2` → Settings → Environment Variables: re-confirm names and scopes (§4).
2. Note the time; open Vercel → `goalradar-v2` → Logs (Production) in a second tab.
3. Leave all four GitHub workflows **disabled**.
Evidence: timestamp, scope list matches §4.

### R1 — `FOOTBALL_API_KEY`
1. **Portal:** football-data.org → sign in → Account / API token. **Operation:** regenerate the token.
2. **Scope:** Production only.
3. **Consumer update:** Vercel → `goalradar-v2` → Settings → Environment Variables → `FOOTBALL_API_KEY` → Edit → value = new token; Environments: tick **Production** only → Save.
4. **Validation:** (after R4) GitHub → Actions → `WC cache orchestrator` → Run workflow once; outcome SUCCESS/PARTIAL; football-data.org usage shows requests.
5. **Revocation:** regeneration replaces the old token — confirm the provider shows only the new one.
6. **Rollback:** regenerate again; never re-enter the old token.
7. **Evidence:** regeneration date; Vercel "Updated" date; orchestrator outcome.

### R2 — `API_FOOTBALL_KEY`
1. api-football dashboard → regenerate key, **or** delete the variable if failover stays off (recommended, ADR-012).
2. Vercel: Production only, or delete.
3. Evidence: date or deletion.

### R3 — Upstash Production (`goalradar-kv`)
1. **Portal:** Vercel → `goalradar-v2` → Storage → `goalradar-kv` → open in Upstash. **Operation:** reset/rotate the database credentials (password/token).
2. **Scope:** the store must be connected to **Production** only — Vercel → Storage → `goalradar-kv` → Projects/Environments: remove Preview and Development.
3. **Consumer update:** check whether `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` updated automatically; if not, edit each (Production only). Then Deployments → current Production → **Redeploy** (approval).
4. **Validation:** open `https://www.goalradar.org/`, `/fixtures`, `/standings` → data present; run `node scripts/post-rotation-check.mjs` (after R4 so `CRON_SECRET` is the new one).
5. **Revocation:** the reset invalidates the old token for every holder (legacy Preview, retired `.env.local`, any `vercel env pull` copy).
6. **Rollback:** if Production cannot connect, re-copy the **new** values from Upstash and redeploy; do not attempt to restore the old token.
7. **Evidence:** Upstash reset time; redeploy time; page check; Upstash metrics show traffic resuming.

### R4 — `CRON_SECRET`
1. Generate a new value.
2. **Consumer update (same sitting):** Vercel → `CRON_SECRET` → Production only → Save; GitHub → `thachnn87/goalradar` → Settings → Secrets and variables → Actions → `CRON_SECRET` → Update secret (same value). Then redeploy Production.
3. **Validation:** in your own PowerShell, load both values into the environment without echoing them — Windows PowerShell 5.1: `$s = Read-Host -AsSecureString; $env:CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))`, likewise `OLD_CRON_SECRET`; paste from the password manager at the hidden prompt, then `node scripts/post-rotation-check.mjs`; expect `new CRON_SECRET accepted` PASS and `old CRON_SECRET rejected` PASS (freshness checks fail until workflows run — expected). Clear them afterwards: `Remove-Item Env:CRON_SECRET, Env:OLD_CRON_SECRET`. (The check works against today's production: `main` has `/api/debug/cron-status` with the same response shape [O].)
4. **Revocation:** redeploy + delete the legacy Preview (§5) — the only other holder.
5. **Rollback:** fix callers; never restore the old value.
6. **Evidence:** Vercel + GitHub updated dates; script output (no values).

### R5 — `REVALIDATE_SECRET`, R6 — `DEBUG_TOKEN` (one redeploy can cover R4–R6)
Same pattern: new value → Vercel Production only → redeploy → new value accepted / old rejected on `/api/revalidate` (POST, header) and a debug route → evidence = dates + outcomes.

### R6b — `ADMIN_SECRET`
Create only if admin pages are needed (Production only, new value, never reused).

### R7 — Re-scope everything else
Vercel → every remaining variable (`AUTHORITY_CACHE_*`, `ENABLE_*_ENRICHMENT`, `NEXT_PUBLIC_GA_MEASUREMENT_ID`) → Production only. Evidence: no variable lists Preview or Development (§4 target).

## 4. Vercel environment scope matrix (observed 2026-11-27)

| Variable | Prod | Preview | Dev | Required target | Credential | Preview isolation code (ADR-014) |
|---|---|---|---|---|---|---|
| `FOOTBALL_API_KEY` | ✔ | ✔ | — | Production only | yes | removed on Preview; `PREVIEW_FOOTBALL_API_KEY` only |
| `API_FOOTBALL_KEY` | ✔ | ✔ | — | Production only (or delete) | yes | removed; `PREVIEW_` only |
| `REVALIDATE_SECRET` | ✔ | ✔ | — | Production only | yes | removed; `PREVIEW_` only |
| `CRON_SECRET` | ✔ | ✔ | — | Production only | yes | removed; `PREVIEW_` only |
| `DEBUG_TOKEN` | ✔ | ✔ | — | Production only | yes | removed; `PREVIEW_` only |
| `KV_REST_API_URL` | ✔ | ✔ | ✔ | Production only | yes (with token) | removed; `PREVIEW_KV_REST_API_URL` only |
| `KV_REST_API_TOKEN` | ✔ | ✔ | ✔ | Production only | yes | removed; `PREVIEW_KV_REST_API_TOKEN` only |
| `KV_REST_API_READ_ONLY_TOKEN` | ✔ | ✔ | ✔ | Production only | yes | removed |
| `KV_URL` | ✔ | ✔ | ✔ | Production only | yes (embeds password) | removed |
| `REDIS_URL` | ✔ | ✔ | ✔ | Production only | yes (embeds password) | removed |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | ✔ | ✔ | — | Production only | no (public id) | ignored on Preview; `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` only |
| `AUTHORITY_CACHE_ENABLED`, `AUTHORITY_CACHE_PILOT`, `ENABLE_ESPN_ENRICHMENT`, `ENABLE_AF_ENRICHMENT` | ✔ | ✔ | — | Production (Preview may set its own) | no (flags) | not isolated (non-secret) |

**Development:** the code does **not** isolate `VERCEL_ENV=development` — scope removal (R3, R7) is the only control; any local `.env.local` produced by `vercel env pull` holds production KV and must be deleted or regenerated after R3. `ADMIN_SECRET` is not set [O].

## 5. Legacy Preview deployment

Observed 2026-11-27 [O]: ID `4UGLFw7H22U5fcSnCnBVgfXQwQSG`; branch `epic/wc-frozen-flip` @ `832d0a0`; 2026-09-08; Ready; aliases `goalradar-v2-2rco5ie44-thachnn87s-projects.vercel.app` and `goalradar-v2-git-epic-wc-frozen-flip-thachnn87s-projects.vercel.app`; Vercel Authentication on (Standard Protection); no Protection Bypass secret; no active Shareable Links; no Deployment Protection Exceptions; Hobby team (members = you) [I]. Not re-verified on 2026-11-28 (Vercel session expired).

**Team access implication:** anyone added to the Vercel team, or holding a future shareable link/bypass secret, could load it and act with production KV/secrets until R3/R4 revoke them.

**Deletion runbook (after R3 and R4; independent of revocation):**
1. Vercel → `goalradar-v2` → Deployments → filter Environment = Preview → `epic/wc-frozen-flip` (Sep 8) → ⋯ → **Delete**. Confirm the ID matches.
2. Verify: the deployment no longer appears; both aliases return Vercel's "not found" when you open them signed in.
3. Optional: delete the stale branch `epic/wc-frozen-flip` on GitHub so no new Preview is built from it (a push to it would create a fresh Preview with whatever is scoped to Preview then).
4. Evidence: deletion date; screenshot of the empty Preview filter.

Revocation does not depend on deletion: R3 cuts its KV access and R1/R2 its provider access regardless.

## 6. GitHub Actions recovery (all four disabled [O])

> **Update 2026-11-28:** run #143 root cause and a revised order are in `P0-ROTATION-SUPPORT.md` §4–§5 — keep `repair-enrichment-cron` disabled on `main`, and judge orchestrator runs by their JSON (rate-safe inactive, tasks ok), not by HTTP 200. The post-rotation check now has `--skip-freshness` and checks pages that exist on `main`.

| Workflow (on `main`) | Auth | Endpoint | Secret | Success | Retry / duplicates | Last runs [O] |
|---|---|---|---|---|---|---|
| `health-archive-cron` (`*/15`) | `Authorization: Bearer ${CRON_SECRET}` | `https://www.goalradar.org/api/cron/health-archive` | `CRON_SECRET` | HTTP 200 | no automatic retry; next schedule; `concurrency` group | #1636 success 2026-11-08 |
| `drift-scan-cron` (`30 4 * * *`) | Bearer | `/api/cron/drift-scan` | `CRON_SECRET` | HTTP 200 | idem | #143 success 2026-11-08 |
| `WC cache orchestrator` (`*/15`) | Bearer | `/api/cron/orchestrator` | `CRON_SECRET` | HTTP 200 (`main`); outcome gate on this branch | GitHub `concurrency: orchestrator` serialises GitHub runs; the server run lock (`cron-run-lock`) exists **only on this branch**, not on `main` [O] — do not trigger manual runs while a scheduled run is in progress | #1660 success 2026-11-08 |
| `repair-enrichment-cron` (`0 4 * * *`) | Bearer | `/api/cron/repair-enrichment` | `CRON_SECRET` | HTTP 200 | idem | **#143 failed 2026-11-08 11:03 UTC: HTTP 503 "FINISHED feed not in KV — cannot determine which matches to repair"** — a data condition in the `main` code, not authentication [O]; this branch returns success `wc_archived_frozen` |

**One at a time, after R4 (each: Actions → workflow → "Enable workflow" → "Run workflow" on `main` → wait for green → only then leave the schedule on):**
1. `health-archive-cron` — expect 200 within ~10 s.
2. `drift-scan-cron` — expect 200.
3. `WC cache orchestrator` — expect 200 within minutes; check football-data usage and that `/api/debug/cron-status` (via `post-rotation-check`) shows a fresh `orchestrator` success.
4. `repair-enrichment-cron` — expect the same 503 until the FINISHED feed exists in KV (the orchestrator run in step 3 should write it); if it still returns 503, leave it disabled and investigate (not a security issue).
If any run returns 401: the GitHub secret and Vercel value differ — re-enter the same new value in GitHub (never the old one).

## 7. Production monitoring plan (first 24 h hourly, then daily for 7 days)

| Signal | Where | Healthy | Action on anomaly |
|---|---|---|---|
| Production health | `node scripts/post-rotation-check.mjs` (owner shell, header auth) | all PASS | read failing check; Vercel Logs |
| Live data freshness | same script (job freshness), public pages' freshness lines | orchestrator ≤ 2 h, health-archive ≤ 2 h, daily jobs ≤ 30 h | check workflow runs |
| Cron outcomes | GitHub → Actions run history | green; orchestrator SUCCESS/PARTIAL | open run log |
| Provider usage | football-data.org dashboard | requests only around orchestrator runs | regenerate key (R1) |
| Upstash usage | Upstash → `goalradar-kv` → metrics | resumes after R3; no spikes outside page/ingest patterns | reset again (R3); check holders |
| Authentication failures | Vercel → `goalradar-v2` → Logs, filter path `/api/cron` or `/api/debug`, status 401 | only your own tests | a burst of 401s = someone trying the old secret (expected, harmless after rotation) |
| Query-secret callers | `post-rotation-check` "trigger" lines (`triggeredBy: queryparam`) | none | migrate the monitor (B6-EXTERNAL-MONITORING-STATUS) |
| Unexpected Preview access | Vercel → Deployments (Preview filter) and Logs (environment Preview) | no Preview deployments until the isolated project exists | delete/protect; check scopes |

No tool or check in this plan puts a token in a URL.

## 8. Agent shell incident (2026-11-28)

While updating this document set, the agent passed Markdown text containing backtick-quoted commands inside a double-quoted bash string, so bash executed them as command substitutions.

| Item | Outcome | Evidence |
|---|---|---|
| `git bundle create … --all` | **ran** — wrote an untracked 4.27 MB bundle named `…` in the repo root (all refs, incl. historical credentials) | file listed; **deleted** after inspection; verified bundles in `C:\dev\goalradar-backups` unaffected |
| `git clone --mirror` (twice) | failed (no repository argument / syntax error) | output |
| `git push --force --mirror` | not completed — the task was stopped; github.com was unreachable from the shell | GitHub (browser): same 8 branches, `main` still `832d0a0`, activity log newest event 2026-09-08 → **no push occurred** |
| `npm ci && npm test …` | not reached | `node_modules` unchanged since 2026-11-26 |
| `scripts/post-rotation-check.mjs` | not reached (would only have sent unauthenticated GETs) | `.ai` files were unmodified at the time |
| other spans (`main`, branch names, paths) | "command not found" / "No such file" | output |

Local refs and reflog unchanged. Control: text is now written via the file tool; no shell string carries Markdown.

## 9. Decision

**BLOCKED** on owner execution of R0–R7 (credentials remain readable on public `main`). Readiness of procedures and tooling: **PASS**.

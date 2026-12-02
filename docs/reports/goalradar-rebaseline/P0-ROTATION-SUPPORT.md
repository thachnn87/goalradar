# P0 — Rotation Support & Production Validation

Status: Current — **owner execution pending; nothing rotated**
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Update after each credential is rotated, a workflow is re-enabled, or the environment design is applied.
Authority: Companion to `P0-ROTATION-READINESS.md` (checklist R0–R7 remains the execution order). This file adds the per-credential quick cards, the validated post-rotation check, the three-environment design and the run #143 root cause.

Prepared by an AI agent (Claude Code). Local inspection, tests, and read-only GitHub views (Actions run logs) on 2026-11-28. Vercel was not re-inspected (session expired). Labels: **[O]** observed, **[I]** inferred, **[U]** unknown. No secret value was read or printed; no workflow, deployment or setting was changed.

## 1. Per-credential cards (one at a time, in this order)

Common rules: generate in the provider or a password manager; type values only into provider / Vercel / GitHub forms; after each Vercel change, redeploy Production (owner approval); record dates and outcomes, never values.

| # | Credential | Generation source | Consumers | Target scopes | Update sequence | Validation | Revocation | Rollback |
|---|---|---|---|---|---|---|---|---|
| 1 | football-data token (`FOOTBALL_API_KEY`) | football-data.org → account → API token | orchestrator ingest only (pages read KV) | Vercel **Production**; Preview: own key or none; Development: own key or none | **first check the account status page** (see §4: intermittent HTTP 403 "disabled" since 2026-11-06) → regenerate → Vercel Production → redeploy | after workflows return: orchestrator outcome SUCCESS/PARTIAL with WC/league tasks `ok`; provider usage visible | regeneration replaces the token (confirm only one active) | regenerate again; never re-enter the old token |
| 2 | api-football key (`API_FOOTBALL_KEY`) | api-football dashboard | failover only (off by default) | **delete** (recommended) or Production only | delete in Vercel, or regenerate → Production → redeploy | variable absent / dashboard shows no unexpected use | regenerate or delete | — |
| 3 | Upstash `goalradar-kv` (5 variables) | Vercel → Storage → `goalradar-kv` → Upstash → reset credentials | every page and API (62 files via `@vercel/kv`) | **Production only** (store disconnected from Preview and Development) | quiet window → reset → confirm/enter the 5 new values (Production) → redeploy at once | pages show data; post-rotation check passes | the reset invalidates every holder (legacy Preview, retired `.env.local`, `vercel env pull` copies) | re-enter the **new** values and redeploy |
| 4 | `CRON_SECRET` | password manager | `endpoint-auth` (cron + debug), cron routes, 4 workflows, helper scripts | Vercel **Production**; GitHub Actions secret; Preview gets `PREVIEW_CRON_SECRET` | Vercel + GitHub in one sitting → redeploy | `node scripts/post-rotation-check.mjs --skip-freshness` → "new accepted" + "old rejected" PASS | redeploy + delete legacy Preview | update callers; never restore |
| 5 | `REVALIDATE_SECRET` | password manager | `/api/revalidate`, one script | Vercel **Production** | Vercel → redeploy (can share the #4 redeploy) | `POST /api/revalidate` with header → 200; old → 401 (owner terminal, header only) | as #4 | as #4 |
| 6 | `DEBUG_TOKEN` | password manager | debug scope (`endpoint-auth`), provider debug routes | Vercel **Production** | Vercel → redeploy (can share) | a debug route with header → 200; old → 401 | as #4 | as #4 |

## 2. Post-rotation check — validation

`scripts/post-rotation-check.mjs` (tests: `src/lib/__tests__/p0-post-rotation-check.test.ts`, 9).

| Requirement | Result |
|---|---|
| Read-only | GET only; asserted for every request in the tests |
| Bearer handling | secret only in `Authorization: Bearer`; exactly one request with the new value |
| No secret output | stdout/stderr never contain either value (tested, incl. PowerShell) |
| No secret query parameters | URLs carrying a secret or `secret=`/`token=` are refused before sending |
| New credential accepted / old rejected | both checked; an accepted old value fails |
| Identical values | new == old fails before any request (added) |
| Missing old value | reported as `NOTE … not verified`, never as a pass (added) |
| Public pages | `/`, `/live`, `/standings`, `/world-cup-2026`, `/about` — **corrected**: the previous list included `/fixtures`, `/results`, `/leagues`, which do not exist on `main` (current Production) and would have failed falsely [O] |
| Job freshness | orchestrator/health-archive ≤ 2 h, daily jobs ≤ 30 h; `--skip-freshness` for use while workflows are still disabled (added) |
| Query-string trigger detection | `triggerSource: "queryparam"` fails, also with `--skip-freshness` |
| Node.js | requires 18+ (global `fetch`, `AbortSignal.timeout`); older runtimes fail with a clear message (added); tested on 24 |
| Windows PowerShell 5.1 | the runbook's hidden-input snippet (`Read-Host -AsSecureString` → BSTR → `$env:`) reaches the script intact; test runs PowerShell 5.1 with a sentinel SecureString and the real script against a fake network |
| Production compatibility | `main` serves `/api/debug/cron-status` with the same `jobs[].lastSuccess`/`triggerSource` shape and the same four job ids [O] |

**Not executed against Production.** Owner usage after rotation:

```
Set-Location C:\dev\goalradar
$s = Read-Host -AsSecureString     # paste the NEW value from the password manager
$env:CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
$o = Read-Host -AsSecureString     # paste the OLD value
$env:OLD_CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($o))
node scripts/post-rotation-check.mjs --skip-freshness
Remove-Item Env:CRON_SECRET, Env:OLD_CRON_SECRET
```

Run again without `--skip-freshness` once the workflows have been re-enabled and have run.

## 3. Environment scope design

| Concern | Production | Preview | Development |
|---|---|---|---|
| Vercel project | `goalradar-v2` | separate project (e.g. `goalradar-preview`) | local machine (`next dev`) or `vercel dev` linked to the **preview** project — never to `goalradar-v2` |
| KV | `goalradar-kv` (Production scope only) | dedicated preview database via `PREVIEW_KV_REST_API_URL` / `PREVIEW_KV_REST_API_TOKEN`, marker `goalradar:env=preview` | keyless (unset — pages use keyless paths) or a dedicated dev database; never `goalradar-kv` |
| Endpoint secrets (`CRON_SECRET`, `REVALIDATE_SECRET`, `DEBUG_TOKEN`, `ADMIN_SECRET`) | rotated values, Production only | `PREVIEW_*` values, unique | local throwaway values in `.env.local` (git-ignored) |
| football-data | production key | `PREVIEW_FOOTBALL_API_KEY` (separate key) or unset (no provider calls) | separate key or unset |
| api-football | unset (failover off) or production key | unset | unset |
| Cron | GitHub Actions → `www` only | off (`PREVIEW_CRON_ENABLED` unset) | manual only |
| Analytics / ads / push | production ids after owner decisions | off; GA only via `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` | off |
| Code enforcement | — | ADR-014 strips shared values on `VERCEL_ENV=preview` (build, runtime, proxy) | **none** (`VERCEL_ENV=development` is not isolated) — scoping is the only control |

Rules: no variable on `goalradar-v2` may list Preview or Development; no production value is ever copied into another environment; after the Upstash reset, delete any `.env.local` created by `vercel env pull` from `goalradar-v2`.

## 4. Repair-enrichment run #143 — root cause

| Question | Answer |
|---|---|
| Failure | 2026-11-08 11:03 UTC, HTTP 503 "FINISHED feed not in KV" [O] |
| What the job needs | KV key `goalradar:/competitions/WC/matches?status=FINISHED`, written only by the orchestrator task `wc-finished` with a 12 h TTL (`main` code) [O] |
| Why it was missing | orchestrator runs (HTTP 200 each): #1655 2026-11-06 11:35 UTC — 37 ok, FINISHED refreshed; **#1656 18:29 — 0 ok / 12 skipped, rate-safe reason `disabled`**; #1659 2026-11-07 10:15 — 37 ok, FINISHED refreshed (valid until ≈ 22:15); **#1660 16:27 — 0 ok / 12 skipped, `disabled`** [O]. On `main`, `disabled` = football-data answered **HTTP 403**, which suspends *all* provider calls for 1 h [O]. With GitHub delivering the `*/15` schedule only every ~4–7 h [O], the feed expired ≈ 22:15 and was absent at 11:03 the next day. |
| Caused by disabled workflows? | **No** — they were still running on 2026-11-07/08 [O]. Since they stopped (last runs 2026-11-08), no scheduled ingest refreshes any feed [I]. |
| Why green runs hid it | `main`'s workflow checks only HTTP 200; the branch's outcome gate (`cron-outcome-gate.cjs`) would have failed #1656/#1660 [O]. |
| Why 403 | **[U]** — intermittent (successful runs in between); possibilities: per-competition/plan restriction, account flag, or key abuse after public exposure. Owner: check football-data.org account status before R1. |
| Source-data repair needed? | No for the World Cup: the tournament is archived and frozen on the branch (WC-2026@v1, 104 matches; repair-enrichment returns `wc_archived_frozen`). On `main`, missing enrichment cannot be repaired while the feed is absent. |
| Is a rerun safe? | On `main`: idempotent deletes of snapshot keys that then rebuild on page traffic (provider calls); it will keep returning 503 until an orchestrator run writes the feed. **Recommendation: keep `repair-enrichment-cron` disabled on `main`**; re-enable only after this branch is deployed (where it short-circuits). |
| Duplicate execution | `main`: GitHub `concurrency` group only — no server lock for repair or orchestrator [O]; branch: `cronEnvironmentGate` + orchestrator run lock. Do not dispatch manually while a scheduled run is active. |

## 5. Workflow recovery readiness

Ready after R4 with one change to the order in `P0-ROTATION-READINESS.md` §6: re-enable `health-archive-cron` → `drift-scan-cron` → `WC cache orchestrator` (inspect the run's JSON: tasks `ok`, rate-safe inactive — a green run is not sufficient on `main`); **leave `repair-enrichment-cron` disabled** until the branch is deployed. If the orchestrator shows rate-safe `disabled` again, stop and resolve the football-data 403 first.

## 6. Decision

**BLOCKED** on owner execution (rotation, scope changes, legacy deletion). Tooling and procedures: **PASS** (script corrected and validated, environment design and run #143 root cause documented).

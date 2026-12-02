# B6.2 — Secret Transport Remediation

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a protected caller, helper script or route authentication changes.
Authority: Remediation report. Previous: `B6-1-SECURITY-REMEDIATION-VERIFICATION.md`. Rule source: ADR-011.

Prepared by an AI agent (Claude Code). Local changes only: nothing pushed, deployed or rotated; no production call, no secret printed; `CRON_ALLOW_QUERY_SECRET` not enabled; retired checkout and preview launcher not used.

**Status: PASS WITH CONDITIONS** (code: PASS; external monitors unverified; not yet committed) — no active caller sends a secret in a URL; every protected caller uses `Authorization: Bearer`; scripts fail closed; the server no longer accepts unconditional query secrets anywhere.

## 1. Starting state

| Item | Value |
|---|---|
| Branch | `feature/goalradar-platform-rebuild` |
| Start HEAD | `0d7d046` (clean; 47 commits ahead of `origin/main` — the brief's 45 predates the two B6.1 docs commits) |
| Secret-in-URL scan on start HEAD | **79 active** findings (new scanner, §5) |

## 2. Initial findings (inventory)

### 2.1 Callers sending secrets in URLs

| File | Caller | Target | Variable | Behaviour before | Correction |
|---|---|---|---|---|---|
| `src/app/api/debug/reliability/route.ts` | `liveVerdict` | `/api/debug/{worldcup-health,authority-drift,feed-integrity}` | `CRON_SECRET` | `?secret=` → rejected by the header-only proxy (verdict always ERROR); secret in URL logs | `fetchInternalProtected` (Bearer) |
| `src/app/api/debug/worldcup-health/route.ts` | `callSubsystem` | 5 debug routes | `CRON_SECRET` | same | same |
| `data10f_trace.sh` | curl | `/api/debug/minute-trace/{id}` (+ public `/api/live-score/{id}`) | `CRON_SECRET` | `?secret=`; **no** missing-secret check | `${CRON_SECRET:?}` + `auth_curl` (header via stdin) |
| `data10f_live1a.sh` | curl | public `/api/live-score[/{id}]` only | `CRON_SECRET` | `?secret=` sent to public endpoints; no check | **secret removed** — public endpoints need none |
| `data11d_rollout.sh` | curl ×6 | `/api/debug/hybrid-enrichment/*`, `/api/revalidate/match/{id}` | `CRON_SECRET` | `?secret=`; check present | `auth_curl` |
| `data12b_sample.sh` | curl ×2 | `/api/debug/minute-trace/{id}`, `/api/debug/minute-health` | `CRON_SECRET` | `?secret=`; check present | `auth_curl` |
| `scripts/data12b_sample.ps1` | `Invoke-WebRequest` ×2 | same | `CRON_SECRET` | `?secret=`; check present | `-Headers @{Authorization = "Bearer …"}` on protected calls only |
| `scripts/data14b_revalidate.mjs:74` | printed example | `/api/revalidate/match/{id}` | `CRON_SECRET` | prints a `?secret=` curl | prints a header curl |

### 2.2 Server code accepting query secrets (found beyond the B6.1 inventory)

| Group | Files | Behaviour before | Correction |
|---|---|---|---|
| Debug routes (behind the proxy gate) | 51 | route-level `?secret=` fallback — unreachable for query-only requests (proxy 401s first), but a second credential path | removed (`return false` / line deleted) |
| `data18d2-simulation` | 1 | **query-only** auth → unusable behind the proxy; would pass if `CRON_SECRET` unset (proxy fails closed first) | Bearer, non-empty secret required |
| `authority-adoption`, `authority-attribution`, `full-audit` | 3 | Bearer-or-query expression | `bearerToken()` only |
| `cron/drift-scan`, `cron/health-archive`, `cron/repair-enrichment` (**not** behind the proxy) | 3 | **accepted `?secret=` unconditionally** | delegate to `isAuthorizedFor(req, 'cron')` — query only under the owner opt-in, as the orchestrator already did |
| `revalidate`, `revalidate/match/[id]` (**not** behind the proxy) | 2 | **accepted `?secret=` unconditionally** | header only |

### 2.3 `?token=` references

`provider-health`, `provider-smoke`, `providers`, `rate-limiter`, `push/stats`: authentication was already Bearer-only (Batch 0); only doc comments and the 401 message still said "?token= param". Classified as **misleading text, not active callers**; corrected. No route removed.

## 3. Changes made

| Area | Files |
|---|---|
| New Bearer helper | `src/lib/internal-fetch.ts` (`fetchInternalProtected`, refuses empty secrets and credential-bearing paths) |
| Debug callers | `debug/reliability`, `debug/worldcup-health` |
| Route auth (58) + doc comments (60 route files total) | `src/app/api/debug/**`, `src/app/api/cron/{drift-scan,health-archive,repair-enrichment,orchestrator}`, `src/app/api/revalidate/**`, `push/stats` |
| Scripts | `data10f_live1a.sh`, `data10f_trace.sh`, `data11d_rollout.sh`, `data12b_sample.sh`, `scripts/data12b_sample.ps1`, `scripts/data14b_revalidate.mjs` |
| Shell pattern | `auth_curl() { printf 'header = "Authorization: Bearer %s"\n' "$SECRET" \| curl -K - "$@"; }` — the secret is neither in the URL nor on curl's command line (`printf` is a builtin). Base URL overridable via `GOALRADAR_BASE_URL` (used by tests). |
| Config comments | `.env.local.example` (opt-in marked not recommended), `.github/workflows/orchestrator-cron.yml` (monitor should send a header) |
| Scanner | `scripts/scan-url-secrets.mjs`, `npm run check:url-secrets`, CI step after the secret scan |
| Tests | `src/lib/__tests__/b62-secret-transport.test.ts` (27 tests) |

## 4. Test evidence

| Gate | Result |
|---|---|
| New B6.2 tests | **27/27** — mocked fetch sends Bearer, no secret in URL; empty secret refused before fetch; both debug callers use the helper; `/api/revalidate` and `/api/revalidate/match/[id]` return **401** for `?secret=` (header passes auth); no `src/app` route reads `searchParams.get('secret'|'token')`; 3 shell scripts exit non-zero with **zero curl invocations** when `CRON_SECRET` is absent and, when present, curl argv contains neither the secret nor `secret=`/`token=` (header arrives via stdin config); `data10f_live1a.sh` sends no credential at all; PowerShell sampler exits before sampling without `CRON_SECRET`; 5 Node scripts exit 1 with no fetch attempt; scanner detects active callers, classifies comments/docs, never prints values |
| Header auth still works | existing `b0-endpoint-auth` tests (Bearer accepted, query rejected, opt-in behaviour) pass unchanged |
| Full suite | jest **619/619** (42 suites) |
| TypeScript | `tsc --noEmit` 0 errors |
| Lint | 0 errors / **85 warnings** (unchanged baseline; new files lint-clean) |
| `npm run check:secrets` | PASS |
| `npm run check:url-secrets` | PASS — active 0 (start HEAD: 79) |
| WC architecture | PASS |
| Frozen dataset | PASS — `c9498255…`, 104 matches |
| Keyless production build | PASS — 385 pages, 0 `[PROVIDER_CALL]` |

Tests use fake `curl`/`sleep` executables and a fetch stub; no request reached any host. On machines without bash/PowerShell those two suites are skipped (CI ubuntu has both).

## 5. Remaining references and classification

`npm run check:url-secrets -- --verbose`:

| Class | Count | Meaning |
|---|---|---|
| active | **0** | — |
| allowed | 4 | `endpoint-auth.ts` opt-in query read (cron scope, `CRON_ALLOW_QUERY_SECRET`); `searchParams.has('secret')` in `cron-recorder.ts`, `orchestrator`, `revalidate` — trigger-source telemetry after authorisation, grants nothing |
| comment | 2 | `refresh.ts` and `cron-recorder.ts` describe the opt-in |
| test-fixture | 9 | tests asserting rejection / analytics redaction |
| documentation | 157 | historical reports and runbooks in `docs/` and `.ai/` describing deprecated usage — not rewritten (historical record) |

## 6. Authentication contract

Not weakened: no new credential path, no fallback, `CRON_ALLOW_QUERY_SECRET` unchanged and off by default. Strengthened: five routes outside the proxy gate no longer accept unconditional query secrets; 55 route-level query fallbacks removed; `data18d2-simulation` now fails closed on an unset secret.

**Owner note:** if any external monitor still calls `drift-scan`, `health-archive`, `repair-enrichment` or `/api/revalidate*` with `?secret=`, it will receive 401 after deployment — switch it to an `Authorization` header (GitHub Actions already do).

## 6a. Follow-up B6.2.1–B6.2.3 (same day)

- **Preview guard:** the cron opt-in `CRON_ALLOW_QUERY_SECRET` is now ignored when `VERCEL_ENV=preview`; still exact-`true`, cron scope only, off by default.
- **`data10f_live1a.sh` deprecated:** the list route `/api/live-score` has never existed in git history (only `/api/live-score/[matchId]`, added `ecc3fc8`); the script was a `/tmp` one-off for the DATA-10F WC match window (`DATA10F_RUNTIME_REPORT.md`), committed later in a docs reorganisation (`c696095`), and nothing consumes its output. It is now a stub that exits 2 with no network call and names the replacements (`data10f_trace.sh`, `/api/debug/live-consistency`, public `/api/live-score/{id}`).
- **External callers:** `B6-2-EXTERNAL-CALLER-INVENTORY.md` — GitHub Actions use headers; the recommended UptimeRobot orchestrator monitor uses a query secret and is unverified.
- Gates after follow-up: jest 623/623, tsc 0, lint 0 errors / 85 warnings, both secret scans PASS, WC checks PASS, build 385 pages / 0 provider calls.
- **Commits:** blocked — no git identity configured in any scope (`user.name`, `user.email` required).

## 7. Commits and remaining owner actions

Source/tests and docs are split into two commits (see `.ai/HANDOFF.md`). Owner actions unchanged from B6.1: rotate E-1…E-4, encrypted off-machine backup, incident checks; plus the monitor note above.

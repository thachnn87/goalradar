# B6.1 — Security Remediation Verification

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the owner confirms a rotation, the backup is stored off-machine, or the incident checks are completed.
Authority: Verification report. Previous: `B6-SECURITY-AND-BRANCH-AUDIT.md`, `B0-SECURITY-BASELINE.md`.

Prepared by an AI agent (Claude Code). Read-only verification: no secret value was printed, read from `.env.local`, sent anywhere or used to authenticate; nothing pushed, deployed, rotated or rewritten; the retired checkout and the app preview launcher were not used. **Owner-confirmed** items are only those the owner stated in chat; everything else is **locally verified evidence** or **pending**.

**Final status: PASS WITH CONDITIONS** — the repository and backup are verified clean for a controlled private backup; credential rotation is **not yet owner-confirmed** (Phase 3 PENDING), two debug routes and five helper scripts still use query-string secrets, and the incident cannot be fully excluded.

## 1. Repository verification (locally verified)

| Check | Result |
|---|---|
| Branch / HEAD | `feature/goalradar-platform-rebuild` / `d392c78` |
| Working tree | clean |
| Commits ahead of `origin/main` | **45** (the brief's 41 predates the four Batch 6 commits) |
| `npm run check:secrets` | PASS — no credential-shaped literal in tracked files |
| CI integration | `package.json` `check:secrets`; `.github/workflows/ci.yml` step "Secret scan (tracked files)" before lint |
| Literal fallbacks on secret env vars (`process.env.*KEY/SECRET/TOKEN ?? '…'`) | none in `src/` or `scripts/` |
| Fail-safe without env (5 Node scripts that read secrets) | all exit 1 with "Set <NAME> in the environment" and made **0** network attempts (run with the variables unset and `fetch` replaced by a throwing stub) |
| Workflows | all four send `Authorization: Bearer ${CRON_SECRET}` from `secrets.CRON_SECRET`; no secret in URLs |

**Query-string secret usage still present (findings, not changed — read-only task):**

| Location | Effect | Recommended fix |
|---|---|---|
| `src/app/api/debug/reliability/route.ts:53`, `src/app/api/debug/worldcup-health/route.ts:67` | server-to-self calls with `?secret=` are now rejected by the header-only gate (routes degraded) and would log the secret in URLs | send `Authorization: Bearer` (as done for health-archive in Batch 0) |
| `data10f_live1a.sh`, `data10f_trace.sh` (root) | query secrets; **no** missing-variable check (send an empty secret → 401) | header auth + `${CRON_SECRET:?}` guard, or delete (one-off scripts) |
| `data11d_rollout.sh`, `data12b_sample.sh`, `scripts/data12b_sample.ps1` | query secrets; missing-variable checks present | header auth |
| 4 debug routes' error text ("missing ?token= param") | misleading message only | update text |

## 2. Historical exposure register (fingerprints only)

All values below were pushed to GitHub (`origin` history). Fingerprint = first 8 hex characters of sha256 of the value.

| # | Credential category | Fingerprint (len) | Historical paths | Commits | Pushed | In tree now | Required owner rotation | Verification status |
|---|---|---|---|---|---|---|---|---|
| E-1 | football-data.org API token | `cc18ffda` (32) | `.claude/settings.local.json`, `.env.local.example`, `scripts/data14b_fd_matches.mjs`, `scripts/data15b_resolve_check.mjs` | `b72c46e`, `c39245a`, `fa96916`, `532f490` | yes | no | **yes** | removed from tree — rotation PENDING |
| E-2 | api-football key | `22dba43c` (32) | `scripts/data15a_af_fixtures.mjs` | `582451c` | yes | no | **yes** | removed — rotation PENDING |
| E-3 | `REVALIDATE_SECRET` | `333060a8` (73) | `docs/deployment/DATA9_PRODUCTION_VERIFY.md`, `scripts/data14b_revalidate.mjs` | `688e95b`, `fa96916` | yes | no | **yes** | removed — rotation PENDING |
| E-4 | cron/debug secret (`CRON_SECRET`; `ADMIN_SECRET`/`DEBUG_TOKEN` if reused) | `fc9a153a` (47) | `.claude/settings.local.json`, `scripts/data18c0_audit.mjs` | `c696095` | yes | no | **yes** | removed — rotation PENDING |
| E-5 | `$env:CRON_SECRET` doc example | `e4468fd2` (19, no digits) | `scripts/data12b_sample.ps1` | `c696095` | yes | yes | no (INFERRED placeholder) | not flagged by scanner |
| E-6 | `RESEND_API_KEY` example | `5b1a3a5f` (22, no digits) | `.env.local.example` | `7d9067d` | yes | yes | no (INFERRED placeholder) | not flagged |

Recommended in the same window (not found in history, but shared with Preview per DEP-0.2 and present in the retired checkout's `.env.local`): `KV_REST_API_TOKEN`, `RESEND_API_KEY`, Google service-account key.

## 3. Rotation verification

No rotation has been confirmed by the owner in this conversation. Configuration wiring was checked locally (names and consumers only; no authentication attempted):

| Credential | Owner confirmation | Consumers (tracked code) | Hard-coded default remaining | Scheduled jobs / monitoring mechanism | Status |
|---|---|---|---|---|---|
| `FOOTBALL_API_KEY` | none | 6 `src` files (provider adapter/manager), 2 scripts (env-only, fail-safe) | none | orchestrator reads env at runtime | **PENDING** (configuration verified) |
| `FOOTBALL_DATA_API_KEY` | — | 0 (consumer retired with the trace route in Batch 0) | none | — | not in use |
| `API_FOOTBALL_KEY` | none | 6 `src` files, 1 script (fail-safe) | none | failover opt-in only (ADR-012) | **PENDING** |
| `CRON_SECRET` | none | 64 `src` files (cron/debug/auth helper), 8 scripts, 4 workflows (`secrets.CRON_SECRET`, Bearer) | none | GitHub Actions secret must be updated together with Vercel | **PENDING** |
| `REVALIDATE_SECRET` | none | 1 `src` route, 1 script (fail-safe) | none | none scheduled | **PENDING** |
| `ADMIN_SECRET`, `DEBUG_TOKEN`, `INTERNAL_TOKEN` | none | 9 / 6 / 1 `src` files via `endpoint-auth` + routes | none | none | **PENDING** |
| `KV_REST_API_TOKEN` | none | 62 `src` files (`@vercel/kv`) | none | orchestrator + pages | **PENDING** (recommended) |

A variable's presence is not evidence of rotation; only the owner can confirm that old values are revoked at the provider.

## 4. Backup verification (locally verified)

| Check | Result |
|---|---|
| File | `C:\dev\goalradar-backups\goalradar-d392c78-2026-11-26.bundle` exists, 4,170,216 bytes, sha256 `1545c5a0452cdbdc…` |
| `git bundle verify` | "is okay"; 12 refs |
| Expected HEAD | `refs/heads/feature/goalradar-platform-rebuild` → `d392c78` |
| Isolated restore | cloned to a temporary folder → HEAD `d392c78`, 424 commits, clean tree; folder deleted afterwards |
| Frozen dataset in restore | `check:wc-frozen` PASS — `c9498255…`, 104 matches |
| Secret scan in restore | PASS (tree) — **history inside the bundle still contains E-1…E-4** |

Not uploaded or copied anywhere.

**Encryption and off-machine storage (owner procedure):**
1. Encrypt: 7-Zip → Archive format 7z, Encryption AES-256, "Encrypt file names" on, a long random passphrase stored in the company password manager (or `gpg --symmetric --cipher-algo AES256 <bundle>`).
2. Record the sha256 of the encrypted file.
3. Store only in company-approved storage (organisation policy: no unapproved tools for confidential data).
4. Quarterly restore test: decrypt to a temporary folder → `git bundle verify` → `git clone -b feature/goalradar-platform-rebuild` → `npm run check:wc-frozen`.
5. Delete the unencrypted local bundles after the encrypted copy is verified (they contain pre-rotation values), or keep them only on an encrypted disk.
Alternative backup: `git push origin feature/goalradar-platform-rebuild` (private repo; tree is clean; history there already contains E-1…E-4) — owner approval required.

## 5. Incident record — retired checkout started by the app preview launcher

| Item | Evidence |
|---|---|
| When | 2026-11-26, started ≈ 08:51:58 UTC, stopped 08:52:11.699 UTC (ran 13 s) — from the tool's process list |
| What | `preview_start` (Batch 6 local QA attempt) launched configuration "dev" (`npm run dev` → `next dev --turbopack`) in the **retired OneDrive checkout**, not `C:\dev\goalradar` |
| Process | serverId `29cdbdcd-b333-40a3-93d4-4c2a6ebd3688`; port **3000**; logged URLs `http://localhost:3000` and **`http://172.30.104.67:3000`** (bound to the local network interface) |
| Environment | log line "Environments: .env.local" — the retired checkout's env file was loaded (contents not read) |
| Log after "Ready in 466ms" | "○ Compiling / ..." and a Browserslist notice only |
| Completed page render | **not evidenced** — no request/response line, no completion line |
| Provider / KV access | **not evidenced** — no `[PROVIDER_CALL]`, `[PROVIDER]`, KV or cache line. The provider manager prints a startup line when its module loads; its absence suggests (INFERRED) the page's server modules were not evaluated before the stop |
| Browser | the tool auto-opened a tab at `http://localhost:3000` (that request triggered the compile); no navigation or interaction by the agent |
| Files | no file in the retired checkout was modified by the agent |
| Prior related event | serverId `71172481-f3b0-4a2d-a32e-20e0c670bf7a`, "dev" on port 3000, stopped 2026-11-25 16:09:51 UTC (earlier session; DEP-0.1 handoff recorded that the preview tool serves the retired checkout) — details unknown |
| Containment | stopped immediately; agent memory records "never use preview_start for GoalRadar"; local browser QA marked BLOCKED |

**Remaining uncertainty:** module loading may have begun during the compile; a 13-second LAN-reachable dev server with production-capable credentials cannot be proven to have had no effect. **No-impact is not claimed.**

**Required owner checks:**
1. Upstash (production database) metrics/logs for 2026-11-26 08:51:50–08:52:20 UTC and around 2026-11-25 16:00–16:10 UTC — any commands from an unexpected source.
2. football-data.org account usage for the same windows.
3. Confirm which credentials the retired checkout's `.env.local` holds (owner only) and include them in rotation (already recommended).
4. Archive the retired folder or delete its `.env.local`.
5. Optional: check the Windows firewall/network profile for inbound access to port 3000 on that interface.

## 6. Owner-confirmed vs locally verified

| Item | Owner-confirmed | Locally verified |
|---|---|---|
| Credentials removed from tracked files, scanner in CI | — | ✔ |
| Scripts fail safely without env | — | ✔ |
| Credential rotation (E-1…E-4) | **no** | configuration wiring only |
| Backup bundle integrity and restore | — | ✔ |
| Off-machine encrypted backup | **no** | — |
| Incident impact checks | **no** | log evidence only |

> **Correction (2026-11-27, B6.3):** the GitHub repository is **public** (observed read-only). The "private repo" backup alternative in §4 does not apply; E-1…E-4 are publicly readable. See `B6-3-PREVIEW-ISOLATION-REPORT.md` §1.

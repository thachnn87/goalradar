# B6.3 — Owner Runbook

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update after any step is executed or a portal changes.
Authority: Owner procedure. Evidence: `B6-3-PREVIEW-ISOLATION-REPORT.md`, `B6-3-CREDENTIAL-ROTATION-MATRIX.md`.

Prepared by an AI agent (Claude Code). Existing resource names are only those observed read-only: GitHub `thachnn87/goalradar` (public), Vercel team `thachnn87s-projects`, project `goalradar-v2`, Upstash store `goalradar-kv`. Everything else is created by you. Never paste a secret into chat, docs, tickets or commit messages.

**Order:** A → B → C (can run with A) → D → E/F/G → H → I → J.

## A. Credential rotation (urgent — repository is public)

| Step | Portal / setting | Expected | Safety | Evidence |
|---|---|---|---|---|
| A1 | football-data.org → account → API token → regenerate | new token | keep old until A3 verified | regenerate date |
| A2 | Vercel → `goalradar-v2` → Settings → Environment Variables → `FOOTBALL_API_KEY` → Edit: value = new token, Environments = **Production only** | saved | do not tick Preview/Development | "Updated" date today |
| A3 | Vercel → Deployments → Production → Redeploy (approval) | orchestrator run succeeds | production change | run log 200 |
| A4 | api-football → regenerate key (or delete `API_FOOTBALL_KEY` if failover stays off) | — | — | date / variable gone |
| A5 | Generate 4 new random values (password manager, ≥ 32 chars): `CRON_SECRET`, `REVALIDATE_SECRET`, `DEBUG_TOKEN`, (`ADMIN_SECRET` if admin wanted) | 4 different values | never reuse | stored in password manager |
| A6 | Vercel → same page → set each, Environments = **Production only** | — | — | dates |
| A7 | GitHub → `thachnn87/goalradar` → Settings → Secrets and variables → Actions → `CRON_SECRET` → Update | same value as A6 | same window as A6 | "Last updated" today |
| A8 | Vercel → Storage → `goalradar-kv` → open in Upstash → database → reset/rotate REST token; update Vercel KV variables (Production only) | new token | create-new-then-revoke-old | Upstash token list |
| A9 | Redeploy Production; open home page; run orchestrator (B2) | 200 / SUCCESS | — | logs |
| A10 | Decide history rewrite (public repo): follow `B0-SECURITY-BASELINE.md` §2 **after** rotation | decision recorded | irreversible for all clones | ADR/decision entry |

## B. External monitor migration

| Step | Portal / setting | Expected | Safety | Evidence |
|---|---|---|---|---|
| B1 | UptimeRobot (login) → Monitors | list of `goalradar.org/api/` monitors | do not copy URLs containing secrets | names, paths, "secret in URL: yes/no" |
| B2 | GitHub → Actions → each of the 4 workflows is **Disabled** (seen 2026-11-27, last run 2026-11-08): decide → "Enable workflow" only after A7 | enabled workflows run 200 | enabling resumes production ingest | run history |
| B3 | Each query-secret monitor: edit URL to remove `?secret=…` and add header `Authorization: Bearer <CRON_SECRET>` (if your plan supports custom headers) — or delete the monitor | no secret in URLs | never set `CRON_ALLOW_QUERY_SECRET` | monitor detail shows no query |
| B4 | EasyCron, cron-job.org (login) → confirm no GoalRadar jobs, or migrate as B3 | — | — | screenshot/notes |

## C. Incident evidence (read-only)

| Step | Portal | Window (UTC) | Look for | Evidence |
|---|---|---|---|---|
| C1 | Upstash → `goalradar-kv` → Usage / Metrics | 2026-11-26 08:45–09:00; 2026-11-25 15:55–16:15 | commands in those minutes (GitHub ingest was disabled then, so baseline is page traffic only) | screenshot of the charts |
| C2 | football-data.org → usage | same | requests (no scheduled ingest ran then) | screenshot |
| C3 | Open the retired checkout's `.env.local` yourself (not via AI) → list variable **names** | — | which credentials were loaded | names added to the matrix |
| C4 | Record results in `B6-INCIDENT-CLOSURE.md`; archive the retired folder only after A completes | — | — | updated record |

## D. Backup encryption and off-machine copy

Latest bundle is created after the B6.3 commit (path and sha256 in `B6-BACKUP-VERIFICATION.md`). Run in **PowerShell**, typing the passphrase only into gpg's prompt:

```
Set-Location C:\dev\goalradar-backups
gpg --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --output <bundle>.gpg <bundle>
gpg --output $env:TEMP\check.bundle --decrypt <bundle>.gpg
(Get-FileHash $env:TEMP\check.bundle -Algorithm SHA256).Hash
git bundle verify $env:TEMP\check.bundle
Remove-Item $env:TEMP\check.bundle
```

Hash must equal the recorded one. Store the passphrase in the company password manager. Copy **only** `<bundle>.gpg` to company-approved storage; record location + `.gpg` sha256. Do **not** push the branch as a backup (repository is public). Keep originals until the off-machine copy is verified, then delete the unencrypted bundles/patch/tar.

## E. Vercel Preview project

| Step | Setting | Value | Safety | Evidence |
|---|---|---|---|---|
| E1 | Vercel → Add New → Project → import `thachnn87/goalradar` | name `goalradar-preview` | do not attach a domain | project exists |
| E2 | Settings → Git → Production Branch | a branch never used for production (e.g. `preview`) | — | setting |
| E3 | Settings → Deployment Protection | Vercel Authentication: Standard (all deployments) | keeps previews private | setting |
| E4 | Settings → Domains | only `*.vercel.app` | no DNS change | — |
| E5 | `goalradar-v2` → Deployments → the 2026-09-08 `epic/wc-frozen-flip` Preview → delete it (or enable protection) | — | it runs with production KV today | deployment gone |

## F. Upstash Preview database

| Step | Setting | Value | Safety | Evidence |
|---|---|---|---|---|
| F1 | Upstash console → Create Database (not via linking `goalradar-kv`) | name `goalradar-preview-kv`, region near Vercel | must be a **new** database | DB listed separately |
| F2 | Data Browser / CLI of the **new** DB: `SET goalradar:env preview` | `OK` | never run on `goalradar-kv` | `GET goalradar:env` → `preview` |
| F3 | Copy REST URL + token to the password manager only | — | not into chat/docs | — |

## G. Environment variable scoping

| Project | Variable | Scope / value |
|---|---|---|
| `goalradar-v2` | every existing secret, provider key, `NEXT_PUBLIC_GA_MEASUREMENT_ID`, KV/Redis variables (incl. disconnecting `goalradar-kv` from Preview/Development in Storage settings) | **Production only** |
| `goalradar-preview` | `PREVIEW_KV_REST_API_URL`, `PREVIEW_KV_REST_API_TOKEN` | F3 values |
| `goalradar-preview` | `PREVIEW_CRON_SECRET`, `PREVIEW_REVALIDATE_SECRET`, `PREVIEW_DEBUG_TOKEN`, `PREVIEW_ADMIN_SECRET` | new random values, different from production |
| `goalradar-preview` | `PREVIEW_FOOTBALL_API_KEY` | unset (keyless first validation) |
| `goalradar-preview` | `PREVIEW_CRON_ENABLED` | unset |
| `goalradar-preview` | `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` | unset or a GA **test** property |
| `goalradar-preview` | anything else (ads, OneSignal, Postgres, Resend, Google) | unset |

The app ignores non-`PREVIEW_` copies of these on Preview (ADR-014), but scoping them correctly is still required (defence in depth; Development scope too).

## H. Isolation verification (before any Preview traffic)

| Step | Action | Expected |
|---|---|---|
| H1 | Upstash: preview DB `GET goalradar:env` / production DB `GET goalradar:env` | `preview` / nil |
| H2 | Vercel: hostnames of `PREVIEW_KV_REST_API_URL` (preview project) vs production `KV_REST_API_URL` | different |
| H3 | Vercel `goalradar-v2` env list | no variable scoped Preview |
| H4 | Note production Upstash command count (baseline) | recorded |

## I. Preview deployment approval

Only after H1–H4: approve deploying `feature/goalradar-platform-rebuild` to `goalradar-preview` (no merge, no push to `main`). Pushing the branch makes it public — confirm the tree is clean (`npm run check:secrets`) and you accept publication.

## J. Browser QA (on the Preview URL)

1. Function log contains `[PreviewIsolation] KV: preview-database; from PREVIEW_*: …` (names only).
2. `curl -I` → `x-robots-tag: noindex, nofollow`.
3. `Authorization: Bearer <preview CRON_SECRET>` on `/api/cron/orchestrator` → `SKIPPED / preview_cron_disabled`; production secret → 401; `?secret=` → 401.
4. Browse 5 pages → keys appear in the **preview** DB; production command count follows its baseline.
5. `node scripts/preview-validate.mjs https://<preview> --expect-noindex`.
6. Checklist `B6-PREVIEW-VALIDATION-CHECKLIST.md` (consent C-1…C-8: no GA/ads/push requests unless a test GA id is set).

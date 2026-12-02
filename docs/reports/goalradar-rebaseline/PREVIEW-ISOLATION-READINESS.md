# Preview Isolation Readiness

Status: Current — **code ready and tested locally; infrastructure NOT isolated; NOT cloud-verified**
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when the Preview project, Preview database or variable scopes change, or after cloud verification.
Authority: Readiness status. Setup steps: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md`; variables: `PREVIEW-ENVIRONMENT-VARIABLE-INVENTORY.md`; design: ADR-014.

Prepared by an AI agent (Claude Code). [V] verified read-only, [L] locally tested, [?] unknown. Names and scopes only — no value read.

## 1. Infrastructure [V Vercel, 2026-12-02]

| Item | State | Required |
|---|---|---|
| Vercel projects | one: `goalradar-v2` (Hobby) | + `goalradar-preview` |
| Git | `goalradar-v2` connected to `thachnn87/goalradar`; Production branch `main`; Preview = **all unassigned branches**; Ignored Build Step **Automatic** | `goalradar-v2`: "Only build production" before any push |
| Deployment Protection (`goalradar-v2`) | Vercel Authentication, Standard | same on `goalradar-preview` |
| Upstash | one database `goalradar-kv` (Free), connected to `goalradar-v2` | + `goalradar-preview-kv` |
| KV variables (5) | **All Environments** | Production only |
| 9 other variables | Production **and Preview** | Production only |
| `FOOTBALL_API_KEY` | Production only | ✔ |
| `PREVIEW_*` variables | none | in `goalradar-preview`, Preview scope |
| Preview deployments | only legacy `4UGLFw7H22U5fcSnCnBVgfXQwQSG` (`main`-era, no code isolation, built with production values) | delete (R8) |
| Domains | `www.goalradar.org` Production; apex 308 → www; `goalradar-v2.vercel.app` | Preview: `*.vercel.app` only |

## 2. Code isolation (branch) [L] — 31 tests across three suites

| Requirement | Proof | Fails if Preview falls back to Production? |
|---|---|---|
| Preview reads/writes only its own DB | `preview-host-isolation.test.ts`: **real** `@vercel/kv` client, every HTTP request checked by host → only the preview host | yes — any request to the production host fails the test |
| Preview never writes production cache keys | same (writes `goalradar:/competitions/PL/standings` → preview host only; production token never sent) | yes |
| Preview DB missing → no fallback | same: KV off, **zero** database requests | yes |
| Preview DB down → no fallback | same: only the preview host is attempted | yes |
| Production DB down → Preview unaffected | same | yes |
| Preview DB down → Production unaffected | same, `VERCEL_ENV=production` with `PREVIEW_*` present → production host only, preview token never sent | yes (reverse direction) |
| No production provider key / webhook | `FOOTBALL_API_KEY`, `API_FOOTBALL_KEY`, **`SLACK_WEBHOOK_URL` (new 2026-12-02)**, `KV_URL`, `REDIS_URL` removed on Preview | yes |
| No production cron | production `CRON_SECRET` → 401; preview secret without `PREVIEW_CRON_ENABLED` + DB marker → `SKIPPED preview_cron_disabled`, no provider/production request; Vercel Cron runs on Production deployments only | yes |
| Not indexed | `X-Robots-Tag: noindex, nofollow` (proxy + `next.config.ts`) | `b6-env-guard.test.ts` |
| Build-time stripping | `next.config.ts` strips before prerendering | `b63-preview-isolation.test.ts` |
| Labelled fixture data | `seed-preview-kv.mjs` (refuses the production host) | `seed-preview-kv.test.ts` |

Fixed today: `SLACK_WEBHOOK_URL` was read by the app but not stripped on Preview — a Preview could have posted alerts into the production channel had the webhook been scoped to Preview (it is not set today).

## 3. Remaining risks

1. Until `goalradar-v2` has "Only build production", a push builds the branch there too, as a Preview that receives production values (stripped by code, but defence in depth is missing).
2. The legacy Preview deployment keeps production values regardless of re-scoping — delete it.
3. Hobby plan: Deployment Protection covers preview URLs; a `goalradar-preview` *Production* deployment (from `main`, keyless) is public on `goalradar-preview.vercel.app` — harmless (no data, no secrets) but indexable [?]; Ignored Build Step "Only build pre-production" prevents further ones.
4. The storage-connection UI for changing `goalradar-kv` environments is unverified [?] (guide step 2b says stop if it only offers disconnect).

## 4. Status

Code: ready. Infrastructure: owner steps 1–6 of the setup guide. **Isolation is not complete until guide §8 passes on the real `goalradar-preview` + `goalradar-preview-kv`.**

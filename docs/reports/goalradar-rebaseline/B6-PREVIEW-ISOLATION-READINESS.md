# B6 — Preview Isolation Readiness (B6.3 preparation)

Status: Superseded in part by `B6-3-PREVIEW-ISOLATION-REPORT.md` (page-path isolation is now enforced in code, ADR-014) — **NOT READY (cloud resources do not exist)**
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when the preview project/database is created or isolation is verified.
Authority: Readiness gate. Design and setup runbook: `B6-PREVIEW-ISOLATION-DESIGN.md`. Validation: `B6-PREVIEW-VALIDATION-CHECKLIST.md`.

Prepared by an AI agent (Claude Code). No Vercel or Upstash access in this session; nothing was created, inspected or deployed.

## 1. Requirement status

| Resource | Required | Code / repo state | Cloud state |
|---|---|---|---|
| Vercel | separate Preview project | — | **BLOCKED — owner creates** |
| Upstash | dedicated Preview database | — | **BLOCKED — owner creates** |
| KV marker | `goalradar:env = "preview"` | cron gate requires it (`env-guard.ts`) | **BLOCKED** |
| Production KV | never shared | page paths: configuration-only (§3) | **unverified** (DEP-0.2: currently shared with Preview scope) |
| Production secrets | Production-only scope | — | **BLOCKED — owner changes scope** |
| Preview secrets | separate values | — | **BLOCKED** |
| Preview cron | off by default | ✔ `preview_cron_disabled` unless `PREVIEW_CRON_ENABLED=true`; tested | — |
| Preview query-secret compatibility | always off | ✔ ignored when `VERCEL_ENV=preview` (B6.2.3); tested | — |
| Preview indexing | `X-Robots-Tag: noindex` | ✔ `next.config.ts`; tested | — |
| AdSense / OneSignal | disabled | ✔ off unless `NEXT_PUBLIC_ADS_ENABLED` / `NEXT_PUBLIC_ONESIGNAL_APP_ID` set; consent-gated (ADR-013) | leave unset |
| Analytics | off or test property | ✔ off unless `NEXT_PUBLIC_GA_MEASUREMENT_ID` set | leave unset / test id |
| Production DNS | unchanged | — | unchanged (no DNS action taken) |

## 2. Environment variable matrix (names only)

| Variable | Production project | Preview project |
|---|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | production DB (Production scope only) | **preview DB** |
| `CRON_SECRET`, `REVALIDATE_SECRET`, `ADMIN_SECRET`, `DEBUG_TOKEN` | rotated values | different random values |
| `FOOTBALL_API_KEY` | production | **unset** (keyless; first validation) |
| `API_FOOTBALL_KEY` | unset/optional | unset |
| `PREVIEW_CRON_ENABLED` | — | unset (set `true` only for a manual ingest test) |
| `CRON_ALLOW_QUERY_SECRET` | unset | unset (ignored anyway) |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | production property | unset or test property |
| `NEXT_PUBLIC_ADS_ENABLED`, `NEXT_PUBLIC_ADS_*` | after owner decisions | unset |
| `NEXT_PUBLIC_ONESIGNAL_APP_ID` | deferred | unset |
| `POSTGRES_URL`, `RESEND_API_KEY`, `GOOGLE_*` | production | unset |

## 3. KV write-path audit

26 modules write to KV (pinned by `src/lib/__tests__/b6-kv-writers.test.ts` — a new writer fails CI until classified here):

| Class | Modules | Preview protection |
|---|---|---|
| request-path | `app/sitemap.ts`, `api/newsletter/subscribe`, `api/push/opt-in` | **database isolation only** |
| shared-lib (reached by pages *and* ops) | `kv-cache`, `match-snapshot`, `authority-cache`, `authority-telemetry`, `confidence-history`, `af-id-map`, `espn-id-map`, `match-identity`, `rate-safe`, `refresh`, `cron-recorder`, `revalidation` | **database isolation only** on page paths; gated when reached from cron |
| cron-gated | `api/cron/repair-enrichment`, `cron-run-lock`, `health-archive`, `repair-history`, `prewarm/worldcup` | `cronEnvironmentGate` before any lock/write (tested for all cron routes) |
| protected-ops | 6 `/api/debug/*` writers | Bearer (preview-only secrets) + database isolation |

**Conclusion:** page traffic on a Preview deployment writes KV (SWR caches, match snapshots and build locks, authority write-back, sitemap caches, newsletter/push records). Code cannot stop this; **a Preview deployment must never receive production KV credentials.** Optional hardening (not implemented — needs an owner decision because it touches every KV import): a single KV client module that refuses writes on Preview until the marker is confirmed.

## 4. Isolation verification procedure (before any Preview traffic)

1. Preview Upstash console: `SET goalradar:env preview`; `GET goalradar:env` → `"preview"`.
2. Production Upstash console: `GET goalradar:env` → nil. Note production command count (baseline).
3. Compare the two REST URL **hostnames** in the two Vercel projects (owner view; tokens hidden) — must differ.
4. Deploy (owner-approved) → `curl -I https://<preview>/` → `x-robots-tag: noindex, nofollow`.
5. `curl -H "Authorization: Bearer <preview CRON_SECRET>" https://<preview>/api/cron/orchestrator` → `SKIPPED / preview_cron_disabled`.
6. `curl "https://<preview>/api/cron/orchestrator?secret=<preview CRON_SECRET>"` → 401 (query ignored on Preview).
7. Browse 5 pages on Preview → preview Upstash shows new keys (`goalradar:*`); production command count unchanged beyond its normal trend.
8. Optional ingest test: set `PREVIEW_CRON_ENABLED=true`, redeploy, run step 5 → `SUCCESS/PARTIAL`, keys only in preview DB; unset the flag.
9. `node scripts/preview-validate.mjs https://<preview> --expect-noindex`.

## 5. Checklists

**Vercel project:** new project `goalradar-preview` from the same repo; production branch = a branch never deployed to production; Deployment Protection = Vercel Authentication; no custom domain; env per §2.
**Upstash:** new database (separate from production), region near Vercel; marker per §4.1; token stored only in Vercel.
**Secrets:** generate new values for the four shared secrets (never copy production); confirm production variables are "Production" scope only.
**Domain:** use the `*.vercel.app` preview URL only; no DNS records; noindex verified.
**Cron:** no GitHub workflow targets Preview; `PREVIEW_CRON_ENABLED` unset by default.
**Rollback:** delete/pause the preview project and database (no production impact); restore previous production scope selections if changed.

## 6. Gate

Preview deployment may be requested **only after** steps 1–3 of §4 succeed. Until then: **BLOCKED (owner-created resources required).**

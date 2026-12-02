# B6 — Preview Isolation Design

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the preview project/database is provisioned or a new environment variable, writer or scheduled job is added.
Authority: Design + runbook. Code guards: `src/lib/env-guard.ts`, `next.config.ts` (preview noindex). Rule source: ADR-011, ADR-012, ADR-013.

Prepared by an AI agent (Claude Code). **No cloud resource was inspected, created or changed in Batch 6** (no Vercel/Upstash access in this session). Facts about the existing Vercel project come from the DEP-0.2 preflight (2026-11-26) and are marked as such.

## 1. Current state (evidence)

| Fact | Source |
|---|---|
| Vercel project `goalradar-v2`, Hobby plan | DEP-0.2 report (dashboard, read-only) |
| KV credentials, `CRON_SECRET`, provider keys and GA are scoped to **Production and Preview** | DEP-0.2 report |
| `vercel.json` is `{}` — no Vercel crons | repo |
| Scheduled jobs = GitHub Actions calling **`https://www.goalradar.org`** with `secrets.CRON_SECRET` | `.github/workflows/*.yml` |
| No dedicated preview project or Upstash database exists (as far as known) | DEP-0.2; not re-verified (BLOCKED) |

## 2. Isolation matrix (target)

| Resource | Production | Preview | Status |
|---|---|---|---|
| Vercel project | `goalradar-v2` | **dedicated project** (e.g. `goalradar-preview`) linked to the same repo; preview branch only; no custom domain | owner to create |
| Upstash database | existing | **dedicated database**; marker `goalradar:env = "preview"` set once | owner to create |
| `FOOTBALL_API_KEY` | production key | unset (keyless: zero provider calls) **or** a separate key | owner |
| `API_FOOTBALL_KEY` | unset/optional | unset | — |
| `CRON_SECRET`, `REVALIDATE_SECRET`, `ADMIN_SECRET`, `DEBUG_TOKEN` | production values (after rotation) | **different random values** | owner |
| Scheduled jobs | GitHub Actions → www | **none**; preview cron routes SKIPPED unless `PREVIEW_CRON_ENABLED=true` (code) | code done |
| Analytics | production GA4 property | unset, or a separate test property | owner |
| AdSense | production (after O-3/O-4) | **unset** (`NEXT_PUBLIC_ADS_ENABLED` absent) | — |
| OneSignal | unset (deferred) | unset | — |
| Postgres / Resend (newsletter) | production | **unset** | owner |
| Indexing | indexable | `X-Robots-Tag: noindex, nofollow` on every path (code, `VERCEL_ENV=preview`) + Vercel Authentication on | code done; owner keeps protection on |

## 3. Cross-environment access paths

| # | Path | Risk | Control |
|---|---|---|---|
| X-1 | Preview scope shares KV env vars | preview **page traffic writes production KV** (match snapshots + build locks, authority write-back, sitemap caches, newsletter/push counters) and cron would write it too | dedicated Upstash (config) — **mandatory**; cron additionally refuses unmarked KV (code) |
| X-2 | Shared `CRON_SECRET`/`ADMIN_SECRET` | anyone with preview access can call production cron/admin | separate values per environment |
| X-3 | Shared football-data key | preview traffic consumes the production quota / rate limit | unset or separate key |
| X-4 | Shared GA measurement id | preview pollutes production analytics | unset in preview |
| X-5 | Shared Postgres/Resend | preview newsletter sign-ups hit production data / send real mail | unset in preview |
| X-6 | GitHub workflows | target production host only; never preview | none needed (do not point workflows at preview) |
| X-7 | Manual scripts (`scripts/data*.mjs`) | hard-coded production base URLs | run only with explicit intent; never with preview secrets |
| X-8 | Search indexing of preview URLs | duplicate content | noindex header (code) + Vercel Authentication |

Code guards implemented (`e84e23d`, `cded718`): `cronEnvironmentGate` on all five cron routes (preview off by default; marker required), preview-wide noindex header. **Page-path KV isolation is configuration-only** — a preview must never receive production KV credentials.

## 4. Setup runbook (owner)

1. **Rotate** exposed credentials first (`B6-SECURITY-AND-BRANCH-AUDIT.md` §3).
2. **Upstash:** create a new Redis database (region near Vercel functions). From the Upstash console run once: `SET goalradar:env preview`. Note its REST URL/token (never paste into chat or tickets).
3. **Vercel:** create project `goalradar-preview` from the same repository; Production Branch = a branch that is never deployed to production (e.g. `preview`); Deployment Protection = Vercel Authentication (Standard); no custom domain.
4. **Environment variables** (Preview project, all environments of that project):

| Name | Value |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | preview Upstash |
| `CRON_SECRET`, `REVALIDATE_SECRET`, `ADMIN_SECRET`, `DEBUG_TOKEN` | new random values (≥ 32 chars), preview-only |
| `FOOTBALL_API_KEY` | unset (recommended for the first validation) or a separate key |
| `PREVIEW_CRON_ENABLED` | unset (set to `true` only for a manual ingest test) |
| everything else (`NEXT_PUBLIC_GA_MEASUREMENT_ID`, `NEXT_PUBLIC_ADS_*`, `NEXT_PUBLIC_ONESIGNAL_APP_ID`, `POSTGRES_URL`, `RESEND_API_KEY`, `GOOGLE_*`) | unset |

5. **Production project:** change every secret from "Production and Preview" to **Production only** (removes X-1…X-5 for the existing project's own previews). Owner change window; production behaviour unchanged.
6. Deploy the branch to the preview project (owner approval) and run `B6-PREVIEW-VALIDATION-CHECKLIST.md`.

## 5. Isolation validation (before any preview traffic)

1. In the **preview** Upstash console: `GET goalradar:env` → `"preview"`. In **production** Upstash: `GET goalradar:env` → nil.
2. Compare the two REST URLs' hostnames (owner, without exposing tokens) — must differ.
3. `curl -H "Authorization: Bearer <preview CRON_SECRET>" https://<preview>/api/cron/orchestrator` → `SKIPPED / preview_cron_disabled`.
4. With `PREVIEW_CRON_ENABLED=true` temporarily: run once → `SUCCESS` or `PARTIAL`, keys appear **only** in the preview database; then unset the flag.
5. Production KV command count (Upstash metrics) unchanged during preview testing.

## 6. Rollback

Delete or pause the preview project and database (no production impact). For the production scope change (step 5): restore the previous scope selections in Vercel. Code guards revert with `git revert e84e23d cded718` (not recommended).

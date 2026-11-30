# Preview Isolation Readiness

Status: Current — **code ready (locally tested); infrastructure NOT isolated (owner)**
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update when the Preview project, Preview database or variable scopes change.
Authority: Readiness status. Setup steps: `B6-3-OWNER-RUNBOOK.md` §E–J; design: ADR-014.

Prepared by an AI agent (Claude Code). [V] verified, [L] locally tested, [?] unknown. Vercel was inspected read-only (names and scopes, never values).

## 1. Infrastructure today [V Vercel, 2026-11-30]

| Item | State | Required |
|---|---|---|
| Vercel projects | one: `goalradar-v2` | + `goalradar-preview` |
| Upstash databases | one: `goalradar-kv`, connected to `goalradar-v2` | + dedicated `goalradar-preview-kv` |
| KV variables (`KV_*`, `REDIS_URL`) | **All Environments** | Production only |
| `CRON_SECRET`, `REVALIDATE_SECRET`, `DEBUG_TOKEN`, `API_FOOTBALL_KEY`, flags, GA id | Production **and Preview** | Production only (CP7) |
| `FOOTBALL_API_KEY` | Production only (CP2) | ✔ |
| `PREVIEW_*` variables | none | Preview project only |
| Legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` (`main`-era code, no isolation) | exists, Vercel Authentication on [V 2026-11-27] | delete (R8) |

## 2. Code isolation on the branch (ADR-014) [L]

| Requirement | Mechanism | Test |
|---|---|---|
| Own database; never production KV | on `VERCEL_ENV=preview` shared KV/Redis variables are removed and rebuilt only from `PREVIEW_KV_REST_API_*`; without them KV is off | `b63-preview-isolation.test.ts` (client cannot be created; connects to preview DB only) |
| Own credentials | secrets/provider keys only from `PREVIEW_<NAME>` | same (production secret rejected for cron + debug) |
| No production provider quota | provider keys removed; pages make 0 provider calls anyway (ADR-012) | same + e2e harness |
| No production cron | Vercel Cron runs only on Production; on Preview the orchestrator returns `SKIPPED` (env gate) and the production `CRON_SECRET` is not accepted; query-secret opt-in never honoured | `b6-env-guard.test.ts`, `b63-…` |
| Not indexed | `X-Robots-Tag: noindex, nofollow` (proxy + `next.config.ts` headers) | `b6-env-guard.test.ts` |
| Build-time stripping | `next.config.ts` strips before prerendering | `b63-…` (Next config on Preview build) |
| Predictable data | **new:** `scripts/dev/seed-preview-kv.mjs` copies the harness's labelled fixture dataset ("… (fixture)" teams) into the Preview DB; refuses any host equal to `KV_REST_API_URL`, needs `--confirm-host`, never prints values | `seed-preview-kv.test.ts` |

Ordinary Preview page requests: read only the Preview DB (or render "unavailable" without one) [L]. Preview cron/operational requests: fail closed without `PREVIEW_CRON_SECRET`; with it they write only the Preview DB and, keyless, make no provider call [L]. Cloud-tested: **no** (no Preview project exists).

## 3. Gap to watch

Pushing the branch makes **both** projects build it if both are connected to the repository: `goalradar-v2` would create a Preview deployment that sees production KV variables (All Environments). The code strips them, but defence in depth requires, before the first push: G (scope every `goalradar-v2` variable to Production only and disconnect `goalradar-kv` from Preview/Development) **or** an Ignored Build Step on `goalradar-v2` for non-`main` branches.

## 4. Owner steps (in order; ~30 min, no cost on free tiers [?])

1. `goalradar-v2`: re-scope variables to Production only; disconnect `goalradar-kv` from Preview/Development (runbook §G, = CP7).
2. Create `goalradar-preview` (runbook §E) and a new Upstash DB `goalradar-preview-kv` (§F); `SET goalradar:env preview` there.
3. Set `PREVIEW_KV_REST_API_URL/TOKEN`, `PREVIEW_CRON_SECRET`, `PREVIEW_REVALIDATE_SECRET` in `goalradar-preview` (no provider key).
4. Agent then runs the §H checks (names/hosts only) and, with the owner's approval of the push, validates the Preview with `node scripts/preview-validate.mjs` after seeding fixture data.

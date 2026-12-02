# Environment Variable Inventory (Production, Preview, Development)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when a variable is added, removed or re-scoped, or when the code starts or stops reading one.
Authority: Variable names, purposes and target scopes. Setup steps: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md`. Isolation design: ADR-014.

Prepared by an AI agent (Claude Code). Names and scopes only — no value was read. Sources: Vercel `goalradar-v2` → Environment Variables (read 2026-12-02); `git grep` of `src/` + `next.config.ts` on `main` (`832d0a0`, deployed) and the branch (`feature/goalradar-platform-rebuild`).

## 1. Set in Vercel today (15 variables)

| Variable | Current scope | Read by `main` (Production) | Read by branch | Class | Target `goalradar-v2` | Target `goalradar-preview` | Redeploy needed for the scope change? |
|---|---|---|---|---|---|---|---|
| `FOOTBALL_API_KEY` | Production | yes — provider | yes — provider (orchestrator only) | Production-only secret | Production ✔ (no change) | — (no provider key on Preview) | — |
| `API_FOOTBALL_KEY` | Production + Preview | **yes — failover on by default** | opt-in only, off | Production-only secret; retire at cut-over | Production only (keep the value until cut-over) | — | no |
| `ENABLE_AF_ENRICHMENT` | Production + Preview | yes | yes (archived WC prewarm only) | config flag; retire at cut-over | Production only | — | no |
| `ENABLE_ESPN_ENRICHMENT` | Production + Preview | yes | yes (repair-enrichment, disabled) | config flag | Production only | — | no |
| `AUTHORITY_CACHE_ENABLED` | Production + Preview | yes | yes | config flag | Production only | — | no |
| `AUTHORITY_CACHE_PILOT` | Production + Preview | yes | yes | config flag | Production only | — | no |
| `CRON_SECRET` | Production + Preview | yes — cron auth (GitHub sends it) | yes | Production-only secret | Production only (rotate later, CP5) | `PREVIEW_CRON_SECRET` (new value) | no |
| `REVALIDATE_SECRET` | Production + Preview | yes | yes | Production-only secret | Production only (rotate later, CP6) | `PREVIEW_REVALIDATE_SECRET` (new value) | no |
| `DEBUG_TOKEN` | Production + Preview | yes — URL `?token=` on debug routes | yes — header only | Production-only secret; delete at CP6 | Production only | optional `PREVIEW_DEBUG_TOKEN` | no |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Production + Preview | yes (client) | yes (Production only, consent-gated) | public config | Production only | optional `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` (test property) | no |
| `KV_REST_API_URL` | All Environments | yes (`@vercel/kv`) | yes (`@vercel/kv`) | Production-only secret (integration-managed) | Production only — via Storage → `goalradar-kv` → project environments | — | no |
| `KV_REST_API_TOKEN` | All Environments | yes | yes | Production-only secret (integration-managed) | Production only (same place) | — | no |
| `KV_REST_API_READ_ONLY_TOKEN` | All Environments | no (not read by code) | no | integration-created; unused | Production only (same place); do not delete — managed by the integration | — | no |
| `KV_URL` | All Environments | no | no | integration-created; unused | Production only (same place) | — | no |
| `REDIS_URL` | All Environments | no | no | integration-created; unused | Production only (same place) | — | no |

Re-verified 2026-12-02 (second pass, read-only):
- The same 15 names have the same scopes.
- The 4 integration-created KV variables other than `KV_REST_API_URL` are flagged "Needs Attention" by Vercel.
- "Enable access to System Environment Variables" is on.

Gate A pre-flight (2026-12-02):
- The 10 manually added variables are type **Secret**. Their Edit form shows an empty Value box, and a scope-only save is undocumented. The re-scope of the 9 is therefore **held** until each value is re-entered: `CRON_SECRET` at CP5, `REVALIDATE_SECRET` and `DEBUG_TOKEN` at CP6, `API_FOOTBALL_KEY` and `ENABLE_AF_ENRICHMENT` at the cut-over, or re-typed by the owner for the flags and the GA id.
- The Upstash "Update Project Connection" dialog shows a blank prefix (placeholder `STORAGE`) against live `KV_*` names, so it is not used.
- Details: `GATE-A-EXECUTION-RECORD.md`.

Managed by the Upstash integration: the five `KV_*` / `REDIS_URL` rows. Re-scope them only through Storage → `goalradar-kv` → Projects (guide A2b). If that offers only disconnect, stop and leave them: the branch code strips all five on Preview anyway, and the production connection is never removed.

Nothing in this table is deleted. `API_FOOTBALL_KEY`, `ENABLE_AF_ENRICHMENT` and `DEBUG_TOKEN` are still read by `main`, so they stay until the cut-over or CP6.

Why no redeploy: Production values do not change; Vercel applies variables when a deployment is built, so the current Production deployment keeps working. Existing **Preview** deployments keep the values they were built with → the legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` still holds production KV/secrets until it is deleted (owner, R8).

## 2. Read by code but not set (behaviour when unset)

| Variable | Consumer | Unset means | Preview counterpart |
|---|---|---|---|
| `ADMIN_SECRET` | admin pages, debug/analytics auth | admin surface disabled (fail closed) | `PREVIEW_ADMIN_SECRET` (optional) |
| `INTERNAL_TOKEN` | one debug route | route denied | — |
| `ENABLE_API_FOOTBALL` | branch failover flag | failover off | — |
| `CRON_ALLOW_QUERY_SECRET` | transitional query-secret opt-in | off (keep unset; never `true`) | ignored on Preview |
| `SLACK_WEBHOOK_URL` | alerts | no alerts | `PREVIEW_SLACK_WEBHOOK_URL` only (stripped on Preview since 2026-12-02) |
| `POSTGRES_URL`, `RESEND_API_KEY`, `NEWSLETTER_FROM_EMAIL` | newsletter | KV/no-op fallback | `PREVIEW_*` only |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `GOOGLE_ANALYTICS_PROPERTY_ID` | GA4 reporting (admin) | reporting off | service-account pair via `PREVIEW_*` only; property id is not a secret |
| `NEXT_PUBLIC_ADSENSE_ID`, `NEXT_PUBLIC_ADS_ENABLED`, `NEXT_PUBLIC_ADS_DEV_PREVIEW` | ads | ads off (always off on Preview) | — |
| `NEXT_PUBLIC_ONESIGNAL_APP_ID` | push | push off (always off on Preview) | — |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_BASE_URL` | e-mail links / admin SEO | `SITE_ORIGIN` = `https://www.goalradar.org` | — |
| `FORCE_PROVIDER`, `IDENTITY_LAYER_ENABLED`, `AUTHORITY_RESULTS_ONLY`, `AUTONOMOUS_RELIABILITY_ENABLED`, `WORLD_CUP_DATA_SOURCE`, `ESPN_WC_LEAGUE`, `CIRCUIT_BREAKER_TIMEOUT_MINS`, `TRACING_ENABLED`, `TRACING_SAMPLE_RATE`, `API_AUDIT`, `DEBUG_API_AUDIT`, `DEBUG_PREWARM`, `MATCH_SNAPSHOT_BENCH` | diagnostics / tuning flags | code defaults | — |
| `FOOTBALL_DATA_API_KEY` | `main` only, one debug trace route | route has no token | — (not read by the branch) |

## 3. Preview project (`goalradar-preview`) — complete list, scope **Preview** only

| Variable | Required | Value source |
|---|---|---|
| `PREVIEW_KV_REST_API_URL` | **yes** | new Upstash database `goalradar-preview-kv` |
| `PREVIEW_KV_REST_API_TOKEN` | **yes** | same database (read-write token) |
| `PREVIEW_CRON_SECRET` | yes (locks cron/ops routes) | new random value from the password manager — never the production value |
| `PREVIEW_REVALIDATE_SECRET` | yes | new random value |
| `PREVIEW_ADMIN_SECRET` | optional | new random value |
| `PREVIEW_CRON_ENABLED` | **unset** (set `true` only for a deliberate Preview ingest test) | — |
| `PREVIEW_FOOTBALL_API_KEY` | **unset** (Preview uses fixture data) | — |
| `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` | optional | GA test property only |

Nothing else. Production-only names (`KV_*`, `CRON_SECRET`, `FOOTBALL_API_KEY` …) must not exist in `goalradar-preview`; even if they did, the code strips them on Preview (ADR-014, tested).

## 4. Development

Nothing in Vercel. Local runs use `.env.local` with throwaway values or the local harness (`scripts/dev/`); never `goalradar-kv`. After §1, `vercel env pull` no longer downloads production KV credentials.

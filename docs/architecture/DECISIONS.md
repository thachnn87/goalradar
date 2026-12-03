# Architecture Decisions

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-06-29
Update Trigger: Update when an architecture, SEO, data, revenue, or agent-operating decision changes.
Authority: Authoritative decision log. Higher authority than sprint files and historical reports.

This file records durable GoalRadar decisions in ADR style. Operational rules for AI agents live in `.ai/AI_RULES.md`.

## ADR-001: Canonical Project Context

ID: ADR-001
Status: Accepted
Date: 2026-06-29
Decision: `docs/PROJECT_CONTEXT.md` is the canonical stable project context.
Rationale: Multiple AI agents need one shared project brain without duplicate context files drifting apart.
Consequences: Other docs may point to the context, but must not duplicate it wholesale.
Supersedes: Earlier duplicated AI context copies.

## ADR-002: AI Workspace Pointer

ID: ADR-002
Status: Accepted
Date: 2026-06-29
Decision: `.ai/PROJECT_CONTEXT.md` is a lightweight pointer only.
Rationale: A second full context file would create split-brain project state.
Consequences: Agents must read `docs/PROJECT_CONTEXT.md` for project context.
Supersedes: Any copied `.ai/PROJECT_CONTEXT.md` content.

## ADR-003: Documentation Refactors Must Not Change Runtime Behavior

ID: ADR-003
Status: Accepted
Date: 2026-06-29
Decision: Documentation-only tasks must not modify application source, runtime configuration, package files, tests, imports, or production behavior.
Rationale: Documentation reorganization should be safe to review, commit, and deploy independently.
Consequences: Runtime changes require an explicit scoped user request.
Supersedes: N/A

## ADR-004: Next.js App Router Foundation

ID: ADR-004
Status: Accepted
Date: 2026-06-29
Decision: GoalRadar uses Next.js App Router conventions.
Rationale: The existing application, route structure, metadata, sitemaps, and server components are built on App Router.
Consequences: New routes and metadata should follow existing App Router patterns.
Supersedes: N/A

## ADR-005: Static-First Public Pages

ID: ADR-005
Status: Accepted
Date: 2026-06-29
Decision: Public SEO pages should prefer static, cached, or page-safe data access where available.
Rationale: Crawl traffic and provider outages must not create rate-limit failures or blank high-value pages.
Consequences: Pages should avoid direct provider calls when page-safe cached variants, KV, or static World Cup data are available.
Supersedes: N/A

## ADR-006: Provider and Cache Ownership

ID: ADR-006
Status: Accepted; amended by ADR-012 (2026-11-26) — pages no longer call providers; ingest is the only provider caller
Date: 2026-06-29
Decision: Provider access remains centralized through the existing provider/cache architecture.
Rationale: `ProviderManager`, L1 cache, Vercel KV SWR, disaster recovery keys, and static fallback data are already the reliability model.
Consequences: Do not create parallel provider, cache, or data-fetching systems without explicit approval.
Supersedes: N/A

## ADR-007: SEO and Crawlability Preservation

ID: ADR-007
Status: Accepted
Date: 2026-06-29
Decision: SEO routes, canonical URLs, robots behavior, sitemap behavior, schema, and internal linking are protected product surfaces.
Rationale: Organic search is the primary growth channel.
Consequences: SEO changes must be deliberate and checked against `docs/seo/CANONICAL_MAP.md`.
Supersedes: N/A

## ADR-008: Admin Dashboards Are MVP and Unauthenticated

ID: ADR-008
Status: Superseded by ADR-011 (2026-11-26)
Date: 2026-06-29
Decision: Admin dashboards are currently MVP tools without authentication unless a future task explicitly changes that decision.
Rationale: Existing admin pages were requested as MVP and no authentication was added.
Consequences: Admin pages must remain `noindex`, robots-blocked where applicable, and absent from public navigation unless explicitly approved.
Supersedes: N/A

## ADR-009: Revenue Surfaces Are Environment Driven

ID: ADR-009
Status: Accepted
Date: 2026-06-29
Decision: AdSense, GA4, server-side GA4 reporting, OneSignal, Resend, and related revenue/retention integrations are environment driven.
Rationale: The app must degrade safely when credentials are absent.
Consequences: Do not hardcode production credentials or publisher IDs. Public pages should remain functional when integrations are disabled.
Supersedes: N/A

## ADR-010: Year-Round Football Platform; Frontend Transformation Reusing the Backend

ID: ADR-010
Status: Accepted (owner product decision, PRODUCT-002); amended by ADR-012 (2026-11-26) — backend is simplified, not reused unchanged
Date: 2026-11-25
Decision: GoalRadar is repositioned as "The Football Companion" — a year-round platform for live scores, fixtures, results, league tables, league, team and match pages. FIFA World Cup 2026 becomes a historical archive. The frontend is transformed (Option C: new design system, navigation and route families) while the provider/cache/cron backend and the frozen WC-2026@v1 archive are reused unchanged.
Rationale: The World Cup is over; the backend reliability stack is the most valuable asset and needs no rewrite; a full rebuild (Option D) would add SEO and reliability risk without user benefit. Evidence and comparison: `docs/product/PRODUCT_STRATEGY.md` §5.
Consequences: New pages use `src/components/ui/*` tokens and the page-safe view layer (`src/lib/football-view.ts`); `/schedule` → `/fixtures` and `/competition/{code}` → `/league/{slug}` are permanent single-hop redirects (`docs/product/INFORMATION_ARCHITECTURE.md`); data-state honesty rules in `docs/product/DATA_DISPLAY_CONTRACT.md` apply to all pages; backend changes needed by the frontend (DEP-1…DEP-4) require separate owner approval. ADR-004…ADR-009 remain in force.
Supersedes: The World Cup-first business focus in `docs/PROJECT_CONTEXT.md` §2 (updated).

## ADR-011: Non-Public Endpoints Require Fail-Closed Header Authentication

ID: ADR-011
Status: Accepted (Execution Phase 1, Batch 0)
Date: 2026-11-26
Decision: Admin pages, debug APIs and operational APIs are gated centrally by `src/proxy.ts` using `src/lib/endpoint-auth.ts`. Machine endpoints authenticate with `Authorization: Bearer <secret>`; admin pages may also use HTTP Basic. A surface with no configured secret is unavailable (404) in every environment. Secrets in query strings are rejected, except on cron routes while the transitional opt-in `CRON_ALLOW_QUERY_SECRET=true` is set. Credentials never live in tracked files.
Rationale: Unauthenticated admin/debug/analytics surfaces exposed KV contents, configuration and GA4 data and could spend provider quota; credentials had been committed and pushed; query-string secrets leak into logs.
Consequences: Scripts and monitors must send headers. Rotation after any exposure is an owner action. Evidence: `docs/reports/goalradar-rebaseline/B0-SECURITY-BASELINE.md`.
Supersedes: ADR-008

## ADR-012: Simplify the Data Backend — Scheduled Ingest Is the Only Provider Caller

ID: ADR-012
Status: Accepted (owner-delegated direction, Execution Phase 1)
Date: 2026-11-26
Decision: Keep Next.js, React, TypeScript, Tailwind, Vercel and Upstash KV; no full rewrite. football-data.org is the only active provider for the MVP (api-football disabled by default; adapter kept). Provider requests are made only by the scheduled orchestrator; pages, sitemaps and public APIs read KV (or the frozen WC-2026@v1 dataset) and show data freshness. Provider failures are isolated per endpoint. Match and Team detail are rebuilt on the new UI; World Cup pages are consolidated by search intent; predictions, newsletter and push are deferred. Production target is Vercel Pro with a separate preview project and Upstash database; preferred canonical host `www.goalradar.org`, subject to verification of current production redirects.
Rationale: Re-baseline (`docs/reports/goalradar-rebaseline/07-EXECUTIVE-RECOMMENDATION.md`): render-time provider calls, missing league writers and a global 403 latch blocked a reliable MVP; about 23K lines of debug/reliability code serve no user.
Consequences: A new data category needs an ingest task and a KV contract before a page may show it. Debug and legacy modules are retired individually after consumer checks.
Supersedes: Amends ADR-006 and ADR-010 (both kept for traceability)

## ADR-013: Canonical Origin is www.goalradar.org; Third-Party Scripts Load Only After Consent

ID: ADR-013
Status: Accepted (Execution Phase 1, Batch 5)
Date: 2026-11-26
Decision: Every absolute GoalRadar URL (canonicals, Open Graph, JSON-LD, robots, sitemaps) is built from `SITE_ORIGIN` in `src/lib/site.ts` = `https://www.goalradar.org`. Third-party scripts (Google Analytics 4, Google AdSense, OneSignal) are loaded only by `src/components/consent/ConsentManager.tsx`, per consent category, after the visitor's choice; server HTML never contains them. Legal facts only the owner can supply are rendered as explicit `OwnerPlaceholder` markers, never invented.
Rationale: Production 308-redirects the apex to www (verified 2026-11-26), so apex canonicals pointed at redirecting URLs. Non-essential scripts previously loaded for every visitor without consent.
Consequences: Changing the host is a one-line change plus owner-verified domain configuration. New third-party integrations must add a consent category and go through `allowedScripts`. Serving AdSense in the EEA/UK/CH additionally requires a Google-certified CMP (owner decision). Evidence and activation checklist: `docs/reports/goalradar-rebaseline/B5-COMMERCIAL-READINESS.md`.
Supersedes: Amends ADR-009 (revenue surfaces remain environment driven, now also consent gated)

## ADR-014: Preview Deployments Use Only PREVIEW_-Prefixed Credentials

ID: ADR-014
Status: Accepted (B6.3)
Date: 2026-11-27
Decision: On `VERCEL_ENV=preview`, `src/lib/preview-isolation.ts` (run from `next.config.ts` and `src/instrumentation.ts`) removes all shared KV/Redis variables and server secrets/provider keys and re-populates each only from its `PREVIEW_<NAME>` counterpart; without one the capability is disabled (KV off, endpoints fail closed, no provider calls). `CRON_ALLOW_QUERY_SECRET` is never honoured on Preview. Ads and push are off on Preview; analytics only from `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID`.
Rationale: The Vercel project scopes production KV to All Environments and secrets/provider keys to Production and Preview (observed 2026-11-27); page traffic writes KV through 26 modules, so cron-only guards could not isolate Preview.
Consequences: A Preview project must define `PREVIEW_KV_REST_API_URL`/`PREVIEW_KV_REST_API_TOKEN` (dedicated database) and `PREVIEW_*` secrets. Production behaviour is unchanged. Evidence: `docs/reports/goalradar-rebaseline/B6-3-PREVIEW-ISOLATION-REPORT.md`.
Supersedes: Extends ADR-011 and the Batch 6 preview guards (`env-guard.ts`)

## ADR-015: Continue the Rebuild Branch; Page Readers Never Cache a KV Miss

ID: ADR-015
Status: Accepted (2026-11-28)
Date: 2026-11-28
Decision: GoalRadar continues on `feature/goalradar-platform-rebuild` (ingest → KV → read-only pages, ADR-012) instead of a fresh application; targeted simplifications follow. Page readers in `src/lib/api.ts` throw `KVMissError` on a KV miss so the in-memory `withCache` layer never stores a miss. Page titles do not include " | GoalRadar"; the root layout template adds it once (`pageTitle()` for variable-built titles). Local end-to-end verification uses `scripts/dev/local-harness.mjs` (fixture provider + in-process KV, never on Vercel).
Rationale: A local end-to-end run (real orchestrator, build and pages on fixture data) showed the architecture working; the observed failures were `main`-only behaviour (global 403 latch), scheduling gaps, Free-plan limits, a cached-miss defect and duplicated titles — none solved by a rewrite.
Consequences: During a KV outage page readers re-read KV per render (no pinned empty state); the stale-on-error fallback still serves the last good value. New metadata titles must not end in " | GoalRadar" (guarded by a test). Evidence: `docs/reports/goalradar-rebaseline/GOALRADAR-EXECUTION-REPORT.md`.
Supersedes: none (extends ADR-012)

## ADR-016: football-data.org Is the Single Provider; Scheduling Does Not Depend on GitHub Cron

ID: ADR-016
Status: Accepted (2026-11-30)
Date: 2026-11-30
Decision: GoalRadar uses football-data.org only. API-Football is retired at the cut-over (Vercel variables deleted, key revoked) instead of being rotated; its inert code is removed later. Delayed Free-plan scores are always labelled as possibly delayed; a paid live tier is an owner business decision. The orchestrator is scheduled by an external HTTP scheduler (Bearer header, every 15 min) with a daily Vercel Cron in `vercel.json` as floor and GitHub Actions as backup. A run is SUCCESS only when every P0 feed (today, live, and per league standings, upcoming and recent) is refreshed or still fresh.
Rationale: GitHub auto-disabled all scheduled workflows on 2026-11-07/08 (60 days without a commit on `main`) and delivered the 15-minute schedule only every ~6 h; no public page or required pipeline on the branch reads API-Football. Evidence: `docs/reports/goalradar-rebaseline/DATA-PIPELINE-RECOVERY-AUDIT.md`, `FOOTBALL-PROVIDER-DECISION.md`.
Consequences: CP3 becomes "retire"; the owner creates the external scheduler job at cut-over; Fixtures/Results feed failures now fail the workflow outcome gate.
Supersedes: the api-football failover role in ADR-006/OPERATIONS "Provider Dependencies"; extends ADR-012

## ADR-017: Per-Request Pages Are Shared at the Edge; Query Strings Are a Closed, Canonical Set

ID: ADR-017
Status: Accepted (2026-12-03)
Date: 2026-12-03
Decision: Pages rendered per request read no cookies or headers and are identical for every visitor. They are cached at the Vercel edge with `Vercel-CDN-Cache-Control` from `next.config.ts` (`/fixtures`, `/results`, `/live`, `/standings`: 120 s; `/match/:id`, `/teams/:slug`: 300 s; sitemaps: 3600 s; each with bounded stale-while-revalidate). The browser `Cache-Control` is left as Next sets it. Match-day query strings are a closed set: unknown keys, repeated, empty or mis-cased values and non-canonical key order are collapsed with a single 308 before any data read. Out-of-range or invalid values, including competition codes outside `MATCH_DAY_COMPETITION_CODES`, return 404. In-app links emit the canonical order.
Rationale: INC-2026-12-03 exhausted the Upstash Free quota. Crawlers generated unbounded on-demand renders, and the KV client fetch is `no-store`, so `revalidate` never made match or team pages static. Next metadata routes overwrite `Cache-Control` on Vercel. `Vercel-CDN-Cache-Control` is the edge-only header that survives both; MISS → HIT was verified in Production on 2026-12-03 (deployment `6WPAzFYU8pPRwuUR2PGkkwQXPnkZ`).
Consequences: Data shown can be up to max-age + stale-while-revalidate old. Freshness labels come from the data's own `fetchedAt`. A new query parameter must be added to the page allow-list and `PARAM_ORDER`. A new competition must be added to `MATCH_DAY_COMPETITION_CODES`. Evidence: `docs/reports/goalradar-rebaseline/WP2-WP3-WP5-RELEASE-VERIFICATION-2026-12-03.md`.
Extends: ADR-012, ADR-015

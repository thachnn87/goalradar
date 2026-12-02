# Frontend Architecture

Status: Current (PRODUCT-002)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when the view-assembly layer, component layering or client/server boundaries change.
Authority: Frontend structure for the year-round platform. Data access rules remain ADR-005/ADR-006.

## Layers

```
src/app/**/page.tsx            routes: metadata, params parsing, layout of sections
        │
src/lib/football-view.ts       server view assembly (today feed, live, match pool, league feeds, standings)
src/lib/league-view.ts         League Center view (React.cache per slug)
        │  uses ONLY existing page-safe reads
src/lib/api.ts (*Cached), src/lib/live-cache.ts (readKVLiveMatches / getCachedLiveMatches)
        │
KV (MAIN → DR) ← orchestrator cron (unchanged, ORCH-001)

Pure, tested helpers:  leagues.ts · nav.ts · data-status.ts · football-day.ts · filters.ts · match-display.ts (existing)
Presentation:          src/components/ui/* (new primitives) · StandingsTable (rebuilt) · legacy components (WC*, MatchCard …)
```

Rules:
- Pages never import providers, `withKVCache`, or refresh functions. Homepage live data uses the KV-only `readKVLiveMatches`; `/live` keeps its previous `getLiveMatchesCached` path (no behaviour change).
- Filters, dates and tabs are URL state (links / GET forms) → crawlable, cacheable, no client data fetching.
- Client components only where interaction requires it: `NavLinks` (active state, More sheet), `StandingsSwitcher`, `LeagueTabs`, plus existing `LiveRefresher`, `LocalTime`, `TimezoneSelector`.
- World Cup surfaces keep the guarded single-source architecture (`scripts/check-wc-architecture.mjs` R1–R4 pass); new code never reads WC data.

## Rendering and caching

| Route | Mode | Revalidate |
|---|---|---|
| `/` | ISR | 60 s |
| `/league/{slug}[/tab]` | SSG (6 slugs) + ISR, `dynamicParams=false` | 300 s |
| `/leagues`, `/standings` | ISR (`/standings` dynamic only for legacy `?competition` redirect) | 600 s |
| `/live`, `/fixtures`, `/results` | dynamic (search params) | L1 cache 30 s–15 min per key |

Known inefficiency (PERF-001): one render can call `getTodayMatchesCached` several times (L1 hits, no KV/provider cost); wrap `getMatchPool` in `React.cache`.

## Legacy coexistence (strangler plan)

| Legacy | Status | Removal condition |
|---|---|---|
| `Navbar.tsx` | **removed** | — |
| `/schedule` page | **removed** (308) | — |
| `/competition/[code]` page | replaced by redirect | keep redirect ≥ 12 months |
| `MatchCard`, `WC*` components, gray-9xx classes | in use by WC archive, match, team, predict pages | migrate in UX-005/006, then enable light theme |
| `WCCountdownBanner` | no longer imported by any page | delete in UX-006 after WC copy review |
| `CompetitionSelector` | no longer imported by `/standings`/`/schedule`; check remaining users in UX-006 | delete when unused |

## Testing

Jest (node env). New suites: `product-foundation.test.ts` (registry, nav, data contract, day helpers), `product-filters.test.ts`, `product-components.test.tsx` (static-markup render of primitives — no new dependency). Visual/a11y checks run in the browser preview (see report); no Playwright/axe dependency added.

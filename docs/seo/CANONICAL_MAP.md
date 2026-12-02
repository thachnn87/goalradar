# SEO Canonical Map

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when routes, canonicals, sitemap generation, robots rules, schema strategy, or internal linking rules change.
Authority: Authoritative SEO route and crawlability guide.

This document summarizes current SEO ownership without duplicating implementation details from route files.

## Canonical Rules

- Public SEO pages should expose one preferred canonical URL per search intent.
- World Cup flat SEO pages and nested utility pages must avoid competing for the same keyword intent.
- Dynamic match, team, competition, and World Cup routes must keep canonical metadata aligned with sitemap inclusion.
- Duplicate or legacy route families should use redirects, canonical metadata, or noindex rules according to existing route behavior.
- Do not introduce new indexable route families without checking existing World Cup, team, match, and competition coverage.

## Sitemap Ownership

- `src/app/sitemap.ts` owns dynamic sitemap generation.
- Split sitemaps currently cover core/static pages, World Cup flat pages, World Cup hub pages, competition pages, match pages, and team pages.
- Sitemap generation must use cached, page-safe, static, or fallback data where available.
- Sitemap generation must not create live provider pressure during crawls.
- Critical fallback URLs should remain available if dynamic sitemap generation fails.
- `<lastmod>` only when backed by data: provider `lastUpdated` (league matches) or the frozen archive date (WC-2026 matches). Never request-time `new Date()` or hand-typed dates (SEO audit 2026-12-02; gate: `src/lib/__tests__/seo-sitemap-integrity.test.ts`).

## Robots Ownership

- `src/app/robots.ts` owns robots rules.
- `/admin/`, `/api/`, and `/newsletter/` should remain blocked from crawling unless a future SEO decision changes this.
- Robots should continue declaring the sitemap and host.

## Indexable Route Principles

Indexable routes should be:

- Public, consumer-facing pages.
- Useful without authentication.
- Internally linked from relevant hubs, navigation, or related-link components.
- Backed by stable metadata, canonical URLs, and schema where appropriate.
- Resilient when provider, KV, analytics, ads, or newsletter services are unavailable.

## Year-Round Route Families (PRODUCT-002, 2026-11-25)

- Indexable: `/`, `/live`, `/fixtures`, `/results`, `/leagues`, `/standings`, `/league/{slug}` and its `/standings`, `/fixtures`, `/results`, `/teams` tabs for the six tracked leagues. Existing `/teams/{id}-{slug}`, `/match/{id}-…` and WC archive families unchanged.
- Parameterised variants (`?date`, `?competition`, `?status`, `?team`) are `noindex,follow` with canonical to the bare path; they are never listed in sitemaps.
- Permanent single-hop redirects: `/schedule` → `/fixtures` (`?competition=WC` → `/world-cup-2026-schedule`); `/competition/{code}` → `/league/{slug}` (WC → `/world-cup-2026`); `/standings?competition={code}` → `/league/{slug}/standings` (WC → `/world-cup-2026-standings`).
- Internal links must target final URLs (use `competitionPath()` from `src/lib/leagues.ts`), never a redirect source.
- Full inventory and rationale: `docs/product/INFORMATION_ARCHITECTURE.md`; strategy: `docs/product/SEO_GROWTH_STRATEGY.md`.
- Resolved (Batch 5, 2026-11-26, ADR-013): production 308-redirects the apex to `https://www.goalradar.org` (verified); all canonicals, OG/JSON-LD URLs, robots host/sitemap and sitemap locs use `SITE_ORIGIN` (`src/lib/site.ts`). Search Console submission for the www property is an owner action after deploy.

## Noindex Rules

Noindex should apply to:

- Admin dashboards.
- Debug and internal operational surfaces.
- API responses.
- Newsletter confirmation or system utility flows where indexing has no search value.
- Temporary, duplicate, or thin pages until they are intentionally promoted.

## Internal Linking Principles

- World Cup hub pages should link to schedule, fixtures, results, standings, groups, bracket, teams, venues, predictions, TV, streaming, and watch-live pages.
- Match pages should link back to relevant competition, team, and World Cup surfaces where applicable.
- Team pages should link to fixtures, results, standings, and related World Cup pages where applicable.
- Related-link components should reinforce canonical page clusters instead of creating duplicate intent loops.
- Revenue pages and affiliate CTAs should be discoverable only where they match user intent and compliance requirements.

## Schema Coverage Principles

- Use schema where it matches page intent: `Organization`, `WebSite`, `BreadcrumbList`, `CollectionPage`, `SportsEvent`, `SportsTeam`, and FAQ-style schema where appropriate.
- Do not add schema that is unsupported by visible page content.
- Keep schema stable during provider outages by using static or cached fallback data where possible.

## WC-2026 Match Aliases and sitemap/4 (DEP-0.1, 2026-11-25)

- WC match URLs in sitemap/4 and the `/{home}-vs-{away}-live-score|-prediction` aliases are derived from the frozen `WC-2026@v1` dataset (`src/lib/wc-seo-matches.ts`), never from the dynamic WC recent/upcoming cache keys. Output is stable and KV-free; all 104 match URLs are present even when every KV read fails.
- Match URLs use the frozen (FIFA) ids — the same `/match/{id}-…` URLs the WC archive pages link to, rendered by `FrozenMatchDetail`.
- Aliases resolve by FIFA name, frozen team slug, or the football-data.org name used when the alias was first published (e.g. `united-states`, `bosnia-herzegovina`, `cape-verde-islands`). Unknown pairs and unknown suffixes return 404.
- Every WC-2026 match is finished, so a `-prediction` alias 308s to the match page (no `/predict/{id}` renderer exists for frozen ids); no prediction aliases are listed in sitemaps.

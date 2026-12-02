# SEO, Retention & Monetization Strategy

Status: Current (PRODUCT-002)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when indexable route families, sitemap structure, retention features or ad placements change.
Authority: Strategy. Canonical/sitemap/robots rules are owned by `docs/seo/CANONICAL_MAP.md` (updated alongside).

## 1. Search intents served (one canonical URL each)

| Intent | URL |
|---|---|
| football scores today / live football scores | `/live`, `/` |
| football fixtures today / tomorrow | `/fixtures` |
| football results | `/results` |
| football league tables | `/standings` |
| {league} table / standings | `/league/{slug}/standings` |
| {league} fixtures | `/league/{slug}/fixtures` |
| {league} results | `/league/{slug}/results` |
| {league} teams / clubs | `/league/{slug}/teams` |
| {club} fixtures / results | `/teams/{id}-{slug}` (existing) |
| {home} vs {away} | `/match/{id}-…` (existing) |
| world cup 2026 results / bracket / groups | WC archive (existing) |

Implemented in this branch: titles/descriptions per page, canonical per route, `noindex,follow` on every parameterised variant (`?date`, `?competition`, `?status`, `?team`), BreadcrumbList JSON-LD on all new pages, `WebSite` JSON-LD on the homepage, `SportsOrganization` on league overviews, sitemap/0 and sitemap/3 updated, legacy URLs 308 in one hop, internal links updated to final URLs.

## 2. Indexation policy

Index: the 6 core pages + 30 League Center pages + existing team/match/WC families. Do not create per-date fixture pages (thin, infinite). League tabs stay indexable even during a temporary data outage (they show an honest unavailable state; toggling noindex on outages would risk de-indexing evergreen pages). Review WC pre-tournament intents (watch-live, tv-schedule, matches-today/tomorrow, prediction pages) with Search Console data in UX-006 before redirecting or noindexing.

## 3. Migration risks

| Risk | Mitigation |
|---|---|
| `/schedule` and `/competition/{code}` lose equity | single-hop 308s; sitemap swapped to targets; internal links updated |
| Homepage title/description change (WC → year-round) | intentional repositioning; canonical unchanged |
| League pages empty in production until DEP-2 | standings populated by existing cron; fixtures/results show honest unavailable copy; prioritise DEP-2 before deploy |
| Host mismatch: canonicals use `https://goalradar.org`, production serves `https://www.goalradar.org` | pre-existing; confirm Vercel apex→www (or reverse) redirect and align `metadataBase`/canonicals in SEO-001b — **owner decision**, not changed here |
| 308 vs 301 | Next.js `permanent` emits 308; Google treats both as permanent |

## 4. Core Web Vitals

New pages are server components; client JS limited to nav (active state + More sheet), standings tabs, league tab active state, existing LiveRefresher/LocalTime. Ad slots keep reserved min-heights (CLS 0); none placed above match content on new pages. Images lazy with fixed dimensions.

## 5. Retention roadmap (GROWTH-001)

1. Daily dashboard (done). 2. Favourite competitions — `localStorage`, reorders homepage leagues/tables (no account). 3. Favourite teams — pin team rows; "My teams" strip. 4. Recent browsing — last 5 leagues/teams. 5. Match reminders — `.ics` download (existing `AddToCalendar`/`ics.ts`). 6. Push notifications — reuse existing OneSignal only after DEP-1/2 make data trustworthy; no new infra.

## 6. Monetization (secondary to trust)

AdSense via existing env-gated `AdSlot` (reserved heights). Placements: between sections on `/fixtures`, `/results`, league tabs (below the first content block), never above the first match list, never inside tables. No placeholder slots presented as ads in production (`ADS_DEV_PREVIEW` is dev-only). Affiliate links only real programmes with disclosure. Confirm football-data.org commercial-use terms before scaling ads (DATA_DISPLAY_CONTRACT §4).

# Product Strategy — GoalRadar, The Football Companion

Status: Current (PRODUCT-002)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when positioning, audience, tracked competitions or the build-vs-refactor decision changes.
Authority: Product strategy for the year-round platform. Subordinate to `docs/PROJECT_CONTEXT.md` and `docs/architecture/DECISIONS.md` (ADR-010).

## 1. Positioning

**GoalRadar — "The Football Companion". Your daily destination for football.**

GoalRadar moves from a FIFA World Cup 2026 site to a year-round football platform: live scores, today's matches, fixtures, results, league tables, competition hubs, team pages and match pages for the competitions we can serve reliably on our data budget. World Cup 2026 (completed; Spain champion) becomes a historical archive.

## 2. Audience and jobs

| Visitor | Job on arrival | What brings them back |
|---|---|---|
| Matchday checker | "What's on today / what's the score?" | Daily fixtures + in-play board |
| League follower | "Where is my club in the table?" | League Center (table, fixtures, results) |
| Searcher | "premier league table", "la liga fixtures", "champions league results" | Evergreen, indexable league tabs |
| Club fan | "When do we play next / how did we do?" | Team page (existing `/teams/{id}-{slug}`) |
| Archive reader | "Who won the 2026 World Cup?" | WC 2026 archive (frozen, verified) |

## 3. Page test (applied to every major page)

1. Why does a fan visit? 2. What do they need immediately? 3. What next? 4. Why return tomorrow? 5. Why would a search engine index it? — answered per page in `PAGE_SPECIFICATIONS.md`.

## 4. Scope that fits the data we actually have

Tracked competitions (the six the orchestrator already refreshes standings for): Premier League, La Liga, Bundesliga, Serie A, Ligue 1, UEFA Champions League. Today's cross-competition feed also surfaces the other football-data.org free-tier competitions (e.g. Championship, Eredivisie, Primeira Liga, Brasileirão) when they have matches.

Not offered, because no reliable free data exists in our stack: player profiles, lineups, match statistics, odds, live minute-by-minute commentary. Pages never fabricate them.

**Live honesty.** football-data.org's free plan states "Scores delayed" (pricing page, read 2026-11-25). In-progress matches are therefore labelled **"In play"** with a "scores may be delayed" notice, never "Live".

## 5. Rebuild vs refactor (decision)

| | A. Incremental refactor | B. New FE arch, reuse backend | **C. Full FE transformation, keep backend + archive** | D. Full rebuild |
|---|---|---|---|---|
| Engineering cost | Low per step, high total (fights WC-centric structure) | Medium | **Medium** | Very high (re-create provider/KV/cron/frozen-WC reliability work) |
| SEO migration risk | Low | Medium | **Medium, controlled by route map + 308s** | High (every URL family) |
| Data reliability | Unchanged | Unchanged | **Unchanged (reuses page-safe reads, ADR-005/006)** | Reset to zero |
| Performance | Limited | Good | **Good (server components, link-based filters)** | Unknown |
| Maintainability | Poor (two design languages forever) | Good | **Good** | Good eventually |
| Deployment risk | Low | Medium | **Medium, staged per sprint** | High |
| Operating cost | Same | Same | **Same (no new providers/infra)** | Likely higher |
| Time to value | Slow | Medium | **Fast — homepage, live, fixtures, results, leagues shipped in this branch** | Slow |

**Chosen: C**, executed strangler-style — new design system and route families first, legacy pages restyled or retired sprint by sprint. D was rejected: the backend (provider manager, KV SWR + DR, orchestrator, frozen WC dataset) is the most valuable and most battle-tested part of the codebase; rebuilding it would discard months of reliability work for no user-visible gain. Next.js App Router is kept (ADR-004).

## 6. Success measures

Returning visitors (7-day), organic clicks on league-tab pages, homepage → fixtures/league CTR, CLS < 0.1 / LCP < 2.5 s on mobile, zero "off-season" or fabricated-data incidents.

## 7. Related

`INFORMATION_ARCHITECTURE.md` · `DESIGN_SYSTEM.md` · `PAGE_SPECIFICATIONS.md` · `DATA_DISPLAY_CONTRACT.md` · `FRONTEND_ARCHITECTURE.md` · `SEO_GROWTH_STRATEGY.md` · `UX_AUDIT.md` · `IMPLEMENTATION_ROADMAP.md`

# Information Architecture & Route Migration

Status: Current (PRODUCT-002)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update with every route, redirect, canonical or navigation change. Keep `docs/seo/CANONICAL_MAP.md` consistent.
Authority: Route inventory and migration map for the year-round platform. SEO rules remain owned by `docs/seo/CANONICAL_MAP.md`.

## Primary navigation

Desktop (≥ 768 px): Home · Live · Fixtures · Leagues · Standings · Results │ World Cup 2026 (archive, visually separated).
Mobile (< 768 px): fixed bottom tab bar — Home · Live · Fixtures · Leagues · Standings · **More** (Results, World Cup 2026 archive, About). Source: `src/lib/nav.ts`.

## Target route map (implemented)

| Route | Purpose | Index | Notes |
|---|---|---|---|
| `/` | Daily dashboard | yes | canonical `https://goalradar.org` (unchanged) |
| `/live` | In-play board | yes | `?competition=` variants noindex,follow |
| `/fixtures` | Fixtures by date | yes | `?date/competition/status/team` noindex,follow |
| `/results` | Recent results | yes | as above |
| `/leagues` | League hub | yes | new |
| `/standings` | All league tables | yes | no longer WC by default |
| `/league/{slug}` | League overview | yes | slugs: premier-league, la-liga, bundesliga, serie-a, ligue-1, champions-league |
| `/league/{slug}/standings` · `/fixtures` · `/results` · `/teams` | League tabs | yes | one shared template |
| `/teams/{id}-{slug}` | Team page | yes | **kept** (existing indexed family) |
| `/match/{id}-{home}-vs-{away}` | Match page | yes | **kept** |
| `/world-cup-2026…` | WC 2026 archive | yes | **kept**, frozen data |

**Deliberate deviations from the brief's target list** (to avoid an SEO regression):
- `/team/[slug]` and `/match/[slug]` were **not** introduced: `/teams/{id}-{slug}` and `/match/{id}-…` already are the canonical, indexed, slugged families, and `/team/{id}` already 308s to `/teams/…`. Renaming would create redirect churn for no user value.
- `/fixtures/today` was **not** created: `/fixtures` defaults to today; a second URL would duplicate it.
- League "Statistics" tab omitted: no reliable free statistics feed (football-data free plan excludes statistics/scorers).

## Redirect map (all single-hop; Next.js `permanent` = HTTP 308)

| From | To | Mechanism |
|---|---|---|
| `/schedule` | `/fixtures` | `next.config.ts` |
| `/schedule?competition=WC` | `/world-cup-2026-schedule` | `next.config.ts` (`has` query, matched first) |
| `/schedule?competition={CODE}` | `/fixtures?competition={CODE}` (noindex variant) | `next.config.ts` (query forwarded) |
| `/competition/{PL,PD,BL1,SA,FL1,CL}` (any case) | `/league/{slug}` | `src/app/competition/[code]/page.tsx` |
| `/competition/WC` | `/world-cup-2026` | same (unchanged target) |
| `/competition/{unknown}` | 404 | same (unchanged) |
| `/standings?competition={CODE}` | `/league/{slug}/standings` | `src/app/standings/page.tsx` |
| `/standings?competition=WC` | `/world-cup-2026-standings` | same (unchanged target) |
| `/live|/fixtures|/results?competition=WC` | WC archive results/schedule | page `permanentRedirect` |

Internal links were repointed (`competitionPath()`, `/fixtures`, `/world-cup-2026-schedule`) so no page links through a redirect. Verified locally with curl (see report).

## Route inventory (all public routes at audit, classification and destination)

| Route | Purpose / data | SEO value | Class | Destination / action | Risk |
|---|---|---|---|---|---|
| `/` | WC hero + today + WC sections (authority, knockout VM, today KV) | Highest | **REBUILD** | League-first dashboard (UX-002) | M — title/description changed, canonical same |
| `/live` | Live grid (live-cache) | High | **REDESIGN** | UX-003, same data path | L |
| `/schedule` | WC-first schedule + league feeds | Medium | **REDIRECT** | → `/fixtures` | M — 308, sitemap updated |
| `/standings` | One table via `?competition`, default → WC | High | **REBUILD** | Six-league hub; params 308 to league tabs | M |
| `/competition/[code]` | Table + recent + upcoming | High | **MERGE→REDIRECT** | → `/league/{slug}` | M — 308 one hop |
| `/teams/[slug]` | Club page (KV team detail, standings, matches) | High | **KEEP → REDESIGN (UX-005)** | Restyle on tokens; links already updated | L |
| `/team/[id]` | Redirect to `/teams/…` | — | **KEEP** | unchanged | — |
| `/match/[id]` | Match center (snapshot, timeline, H2H) | High | **KEEP → REDESIGN (UX-005)** | Restyle; links updated | L |
| `/predict/[id]` | Prediction pages (WC) | Low-Med | **KEEP (review UX-006)** | Consider noindex for finished WC matches | L |
| `/[alias]` | `*-live-score` / `*-prediction` WC aliases → 308 | Low | **KEEP** | unchanged | — |
| `/world-cup-2026` + ~45 nested WC routes | Frozen WC-2026@v1 archive | High (historical) | **KEEP → REDESIGN copy (UX-006)** | Historical language; frozen data untouched | L |
| `/world-cup-2026-{schedule,results,standings,bracket,groups,predictions,live-stream,tv-guide}` | WC flat SEO pages | High | **KEEP** | UX-006 copy review | L |
| `/world-cup-2026/{watch-live,tv-schedule,streaming-guide,matches-today,matches-tomorrow,golden-boot/winner/group-*-predictions}` | Pre/during-tournament intents | Low now | **REVIEW (UX-006)** | Candidates for noindex/redirect to archive hub — needs GSC data | M |
| `/about`, `/contact`, `/privacy-policy`, `/terms`, `/affiliate-disclosure` | Legal/info | Low | **KEEP** | linked from footer | — |
| `/newsletter/*`, `/admin/*`, `/api/*` | Ops | none | **KEEP** (robots-blocked) | unchanged | — |
| `/fixtures`, `/results`, `/leagues`, `/league/{slug}[/tab]` | New | High | **NEW** | in sitemap | — |

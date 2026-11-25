# Data Display Contract & Provider Matrix

Status: Current (PRODUCT-002) — frontend side implemented; backend metadata pending owner approval (DEP-1, DEP-2)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when page-safe read contracts, freshness rules, providers or competitions change.
Authority: How data state is shown to users. Provider/cache ownership remains ADR-006; operations in `docs/deployment/OPERATIONS.md`.

## 1. Rules (non-negotiable)

1. Never show "Off Season"/"season concluded" unless the payload's own `season.endDate` is in the past (`ARCHIVED`) — missing data is `UNAVAILABLE`.
2. Never fabricate a timestamp. Only the provider's `lastUpdated` (matches) is shown; otherwise "Update time not available".
3. Never call delayed data "Live". In-progress = "In play" + "scores may be delayed" (football-data.org free plan: "Scores delayed").
4. Never replace a valid last-known-good dataset with an empty one (already enforced backend-side: `832d0a0` standings DR; `refresh.ts` guards).
5. Never present provider errors as an off-season or an empty day.
6. Never mix seasons or providers in one table without an authority/normalisation rule.

## 2. Display states (`src/lib/data-status.ts`)

| State | Meaning | Today's source |
|---|---|---|
| `FRESH` | present, age known and within window | *needs DEP-1* |
| `AVAILABLE` | present, age unknown (interim) | any non-empty page-safe read |
| `DELAYED` | in-progress match from a delayed feed | every IN_PLAY/PAUSED match |
| `STALE` | provider `lastUpdated` > 10 min on an in-progress match | `resolveLiveMatchState` |
| `UNAVAILABLE` | nothing to show; reason `no_data` or `outside_window` | empty read |
| `EMPTY_VALID` | confirmed empty (e.g. genuinely no matches) | *needs DEP-1* (can't distinguish from a miss today) |
| `UPCOMING` | season not started (`season.startDate` > today) | raw FD standings payload |
| `ARCHIVED` | season completed (`season.endDate` < today); WC 2026 archive | raw FD payload / frozen dataset |

Target envelope (to agree with backend): `{ source, competition, season, fetchedAt, lastUpdated, freshness, dataStatus, stale, errorReason }`.

## 3. Backend dependencies (require owner approval — not implemented in PRODUCT-002)

- **DEP-1 — Read metadata.** Add an additive `readKVOnlyWithMeta(key)` (or optional `meta` out-param) in `src/lib/kv-cache.ts` returning `{ data, fetchedAt, freshUntil, tier: 'main' | 'dr' | 'miss' | 'error' }`, and `*CachedWithMeta` variants in `api.ts`. Unlocks FRESH/STALE for standings and fixtures, a real "Updated hh:mm" line, and EMPTY_VALID vs UNAVAILABLE. No provider or write-path change. KV cost: zero extra commands (same GET).
- **DEP-2 — League fixture/result refresh.** The orchestrator refreshes standings (Phase A), today + live (B) and WC (C) only; per-league `/competitions/{code}/matches?status=SCHEDULED,TIMED` and `?dateFrom…dateTo` keys are never refreshed by cron, so `/league/*/fixtures|results`, `/results` and non-today `/fixtures` are empty or DR-stale in production. Proposal: add 12 low-frequency tasks (upcoming every 6 h, recent every 2 h, skip-if-fresh) within the 10 req/min limit and the ORCH-001 run budget. **Touches ORCH-001 files → separate, owner-approved change after ORCH-001 review.**
- **DEP-3 — Season history.** Season selector needs `/competitions/{code}/standings?season=YYYY` cached per season (free plan season coverage unverified).
- **DEP-4 — Today feed timezone.** `today` keys are UTC days; a viewer in UTC-8 sees "today" end at 16:00 local. Acceptable now; document in UI ("Match days follow UTC").

### DEP-0 status (2026-11-25, local commits)

- Today feed is retained 45 min (+26 h DR) instead of 120 s, so the homepage, `/fixtures` and `/live` no longer go blank between cron runs. Write-side guards: `docs/deployment/OPERATIONS.md` §Cache Write Policy.
- Recent and finished results keys now hold FINISHED matches for the correct window (previously whole season / all statuses).
- `lastUpdated` semantics: football-data = provider update time; api-football = kick-off time, tagged `provider: 'api-football'` and ignored by `providerUpdateMs()` for freshness, staleness and merge precedence.
- Homepage "In play now" uses real KV `fetchedAt` ages (`src/lib/home-live.ts`, one MGET): DELAYED (live ≤ 60 s or today ≤ 20 min), STALE (today ≤ 45 min or live DR ≤ 20 min), EMPTY_VALID (a recent source shows nothing in play), UNAVAILABLE otherwise (section hidden). First frontend use of `fetchedAt`; the general envelope is still DEP-1.
- api-football standings/fixtures/results fallback is disabled until a season is verified (OPERATIONS §api-football Season Restrictions).
- Still open (DEP-1): `source`, `fetchedAt`, `tier`, `dataStatus` on every page-safe read; EMPTY_VALID vs miss for non-today fixtures, results and standings pages (DEP-0.1 covers today's feed only).

### DEP-0.1 status (2026-11-25, local commits)

**Today's match lists (F2).** `getTodayMatchesCachedWithMeta()` (via the additive `readKVOnlyWithMeta`) returns the served entry's tier (`main` / `dr` / `miss`) and real KV `fetchedAt`. `src/lib/match-freshness.ts` decides how it may be shown:

| Today feed | In-progress rows | Finished / upcoming rows | List notice (`TodayFeedNotice`) |
|---|---|---|---|
| ≤ 45 min old (MAIN or DR), nothing in play | — | shown | CURRENT: "Updated HH:MM UTC." |
| ≤ 45 min old, matches in play | "In play" | shown | DELAYED: "Updated HH:MM UTC · in-play scores may be delayed." |
| > 45 min old, or fetch time unknown | **"Last known"** (never "In play"; excluded from in-play counts and the In play filter) | shown | LAST_KNOWN (amber, `role=status`): "Last known data from HH:MM UTC — this may be out of date…" or "(update time not available)" |
| ≤ 45 min old and empty | — | — | EMPTY_VALID: "No matches today in the competitions we track." |
| Miss / KV error | other feeds' in-progress rows "Last known" | shown | UNAVAILABLE ("isn't available right now"), or LAST_KNOWN if other feeds contributed rows. A miss is never EMPTY_VALID. |

Times shown are only real KV fetch times or provider `lastUpdated`; nothing is invented. Applied on the homepage "Today's matches", `/fixtures` (today) and `/live`.

**Fresh-live authority (F3).** A live feed fetched ≤ 60 s ago with a valid match list is authoritative for **which** matches are in play (homepage "In play now", homepage today list, `/live`). An in-progress record from today's feed or the live DR copy whose id is absent from it is not shown as in play (it is "Last known"); a fresh, valid, empty live feed means nothing is in play. A stale, missing, unknown-age or malformed live feed is never read as "not in play" — the fallback rules above apply. Within the authoritative set, a newer provider record (e.g. FINISHED) still wins. `/live` shows "We can't confirm which matches are in play right now" instead of "No matches in play" when neither a fresh live feed nor a current today feed can vouch. `live-cache` reports the real data age (DR copies keep their old `fetchedAt`); L1 expiry is unchanged.

**WC-2026 SEO (F1).** WC aliases and sitemap/4 WC match URLs come from the frozen `WC-2026@v1` dataset (`docs/seo/CANONICAL_MAP.md`). They no longer depend on the dynamic recent-results key.

## 4. Provider capability matrix

Facts marked † were read from the provider's own pages on 2026-11-25; "unverified" items need an owner check before any commercial reliance.

| | football-data.org (primary, integrated) | API-Football (optional failover/enrichment, integrated) | ESPN public endpoints (integrated, enrichment) | TheSportsDB (not integrated) | OpenLigaDB (not integrated) |
|---|---|---|---|---|---|
| Request limits | **10 calls/min**† free | 100 req/day free (repo analysis DATA11A; pricing page refused automated access — unverified) | undocumented | 30 req/min free† | unverified (site refused fetch) |
| Competitions | 12 free†: CL, PL, Championship, PD, BL1, SA, FL1, DED, PPL, BSA, WC, EC | broad | broad | partial | German leagues |
| Live scores | **"Scores delayed"** free†; live from €12/mo† | yes, quota-bound (25 min of play on free per DATA11A) | yes, unofficial | paid only (2-min)† | yes (community) |
| Fixtures / results / standings | yes | yes | yes | limited free | yes (DE only) |
| Lineups / scorers / stats / odds | no on free† (paid tiers/add-ons) | yes (quota) | partial | not stated | partial |
| Logos | crest URLs in payload | yes | yes | artwork licence restrictions† | some |
| Attribution | not stated on pricing/coverage pages† — check terms | unverified | n/a (no public terms) | required for paid use† | unverified |
| Commercial / ad-supported use | **not stated**† — owner must confirm terms | unverified | **no licence — risk** | free key: dev projects only; paid for apps/services† | unverified |
| Integration cost | done | done | done | new adapter + licence | new adapter, DE-only value |

**Recommendation:** keep football-data.org as the single authority for tables/fixtures/results; keep API-Football as failover/enrichment only (season must match the FD season — never let it silently fill a different season). Do not add TheSportsDB/OpenLigaDB: no meaningful coverage gain for the six tracked competitions. The €12/mo "Free w/ Livescores" FD tier is the cheapest path to honestly label matches "Live" — owner decision. Owner/legal should confirm FD and ESPN commercial-use terms before monetisation scales.

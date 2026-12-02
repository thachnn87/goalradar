# DEP-0.2A — Provider Call & ISR Resource Audit

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when any proposal below is approved or implemented, or when Vercel usage breakdown becomes available.
Authority: Point-in-time read-only audit. Lower authority than `.ai/CURRENT_SPRINT.md` and `docs/architecture/DECISIONS.md`.

Prepared by an AI agent (Claude Code) from repository source and the local build log only; the owner must verify the findings before acting on them. Nothing was implemented.

## 1. Baseline and Git state

| Item | Value |
|---|---|
| Repository | `C:\dev\goalradar` (not the retired OneDrive checkout) |
| Branch / HEAD | `feature/goalradar-platform-rebuild` @ `4378835` |
| Working tree | clean except the untracked `docs/reports/` (DEP-0.2 report + this file) |
| Code changes | none |
| Production access | none — no KV, provider, cron, workflow, revalidation, prewarm, deploy, push, env change |
| Evidence sources | source files (cited `file:line`); local build log of `npm run build` at `4378835` (run during DEP-0.2, no env/KV/provider keys); Vercel dashboard figures already recorded in DEP-0.2 (Hobby plan, ISR Writes 364K / 200K) |

## 2. N1 — Provider call audit

### 2.1 The documented contract

`src/lib/api.ts:340-350` — "Page-safe API functions — PERF-4.5 … These variants NEVER call providerManager … Provider calls are the exclusive responsibility of the cron orchestrator. All page renders must use these functions."

### 2.2 Which "page-safe" functions are actually provider-free?

| Function | `src/lib/api.ts` | Provider-free? | Evidence |
|---|---|---|---|
| `getUpcomingMatchesCached` | 356 | **Yes** | `readKVOnly` + static WC fallback |
| `getRecentMatchesCached` | 379 | **Yes** | `readKVOnly` |
| `getWCResultsCached` | 402 | **Yes** | `readKVOnly` |
| `getStandingsCached` | 604 (impl ≈420-600) | **Yes** | `readKVOnly` (≈527) + static WC skeleton |
| `getTodayMatchesCached[WithMeta]` | 645 / 656 | **Yes** | `readKVOnlyWithMeta` |
| `getMatchDetailCached`, `getHeadToHeadCached`, `getTeamMatchesCached` | 762 / 779 / 796 | **Yes** | `readKVOnly`, null/empty on miss |
| `getHomeLive` (`src/lib/home-live.ts:18`) | — | **Yes** | one KV MGET, no provider import |
| **`getLiveMatchesCached`** | 634 | **No** | returns `getLiveMatches()` (183) → `getCachedLiveMatches(() => providerManager.getLiveMatches())` |
| **`getWCLiveMatchesCached`** | 620 | **No** | `getWCLiveMatches()` (197) → same live-cache fetcher → provider |
| **`getTeamCached`** | 817 | **No** | on KV miss → `withKVCache(key, SWR.STANDINGS, () => providerManager.getTeam(id))` (829) |
| `getLiveMatchesWithMeta` (DEP-0.1) | 191 | **No** | same live-cache fetcher → provider |
| `getWCAuthorityMatchesCached` / `V2` | 708 / 749 | **No (indirect)** | `readAuthorityCache` → cold rebuild calls `getWCLiveMatches()` (`src/lib/authority-cache.ts:323`); hot path `overlayFreshState` calls `getWCLiveMatches()` (`authority-cache.ts:508`) |
| `getOrBuildMatchSnapshot` (`src/lib/match-snapshot.ts`) | — | **No** | KV detail miss → `getMatchDetail()` (`match-snapshot.ts:495`) → `withKVCache` → provider; WC enrichment → `ApiFootballProvider.getMatch` (`src/lib/af-id-map.ts:242`), ESPN `getEspnMatchEvents` (`src/lib/espn-id-map.ts:251`) |
| `getCurrentLiveMatches` / `getLiveMatchIdSet` (`src/lib/wc-live-ssot.ts:29/44`) | — | **No** | wrap `getWCLiveMatchesCached` |

Live-cache provider condition (`src/lib/live-cache.ts:152-215`): **L1 (per process, 30 s) miss AND KV `goalradar:live:matches` older than 30 s**. The orchestrator writes that key once per run (every 15 min, `.github/workflows/orchestrator-cron.yml:26`), so the KV entry is expired for ≈14.5 of every 15 minutes. **A page read of live data is therefore effectively a provider call at most once per 30 s per server instance**, and it writes the 30 s KV key itself.

### 2.3 Call-chain matrix (affected routes)

Rendering mode is taken from the build route table (`○` static/ISR, `●` SSG/ISR, `ƒ` dynamic per request).

| # | Route | Mode | Entry point | Call chain | Cache behaviour | Provider call condition | Expected provider requests / render | Severity |
|---|---|---|---|---|---|---|---|---|
| R1 | `/live` | ƒ (per request; `revalidate = 30` at `src/app/live/page.tsx:31` is moot because the page reads `searchParams`, :50-51) | `live/page.tsx:59` | `getLiveBoardFeed` (`src/lib/football-view.ts:55-62`) → `getLiveMatchesWithMeta` (api.ts:191) → `fetchLiveCachedWithMeta` (live-cache.ts:152) → `providerManager.getLiveMatches` | L1 30 s/instance → KV 30 s → provider; DR on failure | L1 miss and KV ≥ 30 s old (≈97 % of wall-clock time) | 0 on L1 hit; **1 per instance per 30 s** otherwise; **+1 per concurrent request** (no in-flight dedupe, see §2.5) | **High** |
| R2 | `/world-cup-2026/{argentina,brazil,canada,england,mexico,usa}` | ○ ISR **60 s** | `WCTeamPageContent.tsx:670-672` | `getWCAuthorityMatchesCached` + `getWCLiveMatchesCached` → live-cache → provider | as R1, plus authority read | every ISR regeneration where L1+KV live expired; **not gated by `WC_2026_HISTORICAL_AVAILABLE`** | ≤1-2 per regeneration (live + authority overlay share L1 within a process) | **High** (archived pages, ungated, 1-min ISR) |
| R3 | `/world-cup-2026/watch-live` | ○ ISR 60 s | `watch-live/page.tsx:243-244` | `getCurrentLiveMatches` → `getWCLiveMatchesCached`; `getWCAuthorityMatchesCached` | as R2 | ungated; every regeneration with expired live key | ≤1-2 | **High** |
| R4 | `/world-cup-2026/matches-today` | ○ ISR 60 s | `matches-today/page.tsx:315-316` | `getWCAuthorityMatchesV2` + `getLiveMatchIdSet` | as R2 | ungated | ≤1-2 | **High** |
| R5 | `/world-cup-2026/results`, `/world-cup-2026-results` | ○ ISR 300 s | `results/page.tsx:67-71`; `world-cup-2026-results/page.tsx:96-104` | frozen branch when `WC_2026_HISTORICAL_AVAILABLE` | frozen dataset | **none while archive gate is on** (live path only in the non-frozen branch) | 0 | Low |
| R6 | `/world-cup-2026` | ○ ISR 30 s | `world-cup-2026/page.tsx:337` | `frozen ? [] : getCurrentLiveMatches()` | frozen | none while gated | 0 | Low (ISR cost only, see §3) |
| R7 | other WC authority consumers (bracket, knockout rounds, groups, fixtures, teams …) | ○/● ISR 15 min-1 h | `getWCAuthorityMatches*` | authority read → `overlayFreshState` → `getWCLiveMatches()` only when a candidate match is scheduled/live with kickoff ≤ now (`authority-cache.ts:497-505`); cold rebuild on authority KV miss (`:300-330`) | KV authority:v1 → DR → cold rebuild (coalesced in-process, `_rebuildInflight`) | authority KV miss, or overlay candidates present | 0-1 | Medium (rare once archived; any miss is a provider call) |
| R8 | `/team/[id]` | ƒ | `team/[id]/page.tsx:55` | `getTeamCached` → `providerManager.getTeam` | L1 (`withCache`, in-flight dedupe `src/lib/cache.ts:61`) → KV → provider, writes KV | KV miss for that team | 1 per (team, instance) on miss; 0 after KV is written | Medium |
| R9 | `/teams/[slug]` | ƒ | `teams/[slug]/page.tsx:104` (metadata), `:527` (page) | `getTeamCached` (aliased `getTeamFromKV`, :29) | as R8; React render + metadata share L1 in-flight | KV miss | as R8 | Medium |
| R10 | `/match/[id]` (football-data ids; frozen WC ids render `FrozenMatchDetail`) | ƒ | `match/[id]/page.tsx` → `getOrBuildMatchSnapshot` | `buildSnapshot` → `readMatchDetailFromKV` → miss → `getMatchDetail` (`match-snapshot.ts:495`) → `withKVCache` → provider; WC goal-less match → AF/ESPN enrichment (`:539`, `:544`) | snapshot KV → per-match in-process `_buildInflight` (`match-snapshot.ts:722-733`) → provider | snapshot miss AND match-detail KV miss | 1 FD (+1 AF, +1-2 ESPN for WC enrichment) per (match, instance) | Medium |
| R11 | `/predict/[id]` | ƒ | `predict/[id]/page.tsx:26,909` | `getOrBuildMatchSnapshot` (as R10); team history via `getTeamMatchesCached` (aliased, :25) — provider-free | as R10 | as R10 | as R10 | Medium |
| R12 | **Build / static generation** of R2-R4, R7 | build | static prerender in 11 workers | as above | per-worker process: L1, rate limiter and rate-safe latch are not shared | always at build (no KV) | **observed 8 × `[PROVIDER_CALL] provider=football-data | endpoint=getLiveMatches()`**, queue depth up to 5 (`[QUEUE] football-data | depth=5`) in the local build log | **High** (unauthenticated locally; production quota on Vercel) |

**Confirmed provider-free routes** (no provider-capable function in their chain): `/` (`src/app/page.tsx:55-58` — `getMatchPool`, `getAllLeagueStandings`, `getHomeLive`), `/fixtures`, `/results` (`getMatchPool`, `football-view.ts:110-130`), `/standings`, `/leagues`, `/league/[slug]/*` (`src/lib/league-view.ts:9` → `football-view` cached feeds), all six sitemaps (`src/app/sitemap.ts:33-37` alias the `*Cached` variants; WC from the frozen dataset), `/[alias]` (frozen).

### 2.4 Answers to Part A questions

1. **Routes that can call providers:** R1-R4, R7-R11 (table above).
2. **Build / static generation:** R2, R3, R4 and R7 (all prerendered at build). Evidence: build log (§2.3 R12). With no KV at build time, every worker misses and calls.
3. **ISR regeneration:** R2, R3, R4 (60 s), R7 (15 min-1 h). Each regeneration re-runs the render, so the provider condition is re-evaluated.
4. **SSR / per request:** R1, R8, R9, R10, R11 (`ƒ`).
5. **Cache miss only:** R7-R11 call only on KV miss. R1-R4 call whenever the 30 s live key is expired, which for a 15-min orchestrator cadence is almost always — a "miss" by design, not by exception.
6. **Truly provider-free page-safe reads:** the `readKVOnly*` family in §2.2 and `getHomeLive`. Not provider-free despite the name: `getLiveMatchesCached`, `getWCLiveMatchesCached`, `getTeamCached`, `getLiveMatchesWithMeta`, the authority read path, and `getOrBuildMatchSnapshot`.
7. **Bypass via shared components:** **Yes.** `src/components/WCTeamPageContent.tsx:670-672` calls `getWCLiveMatchesCached()` and is shared by six ISR pages. `src/lib/wc-live-ssot.ts` and `src/lib/authority-cache.ts:323/508` reach `getWCLiveMatches()` from any WC page that reads authority. The page files themselves look page-safe while the shared modules are not.
8. **Concurrent duplicate calls:** **Yes for live data.** `fetchLiveCachedWithMeta` (`live-cache.ts:152-215`) has no in-flight map; concurrent misses each call `providerManager.getLiveMatches()`, serialised but not deduplicated by the 7 s limiter (build log: queue depth 2 → 5). `withCache` (`cache.ts:61`) and `_buildInflight` (`match-snapshot.ts:733`) dedupe within one process only; there is no cross-instance coalescing on the miss path (the KV lock in `kv-cache.ts:220-231` applies to background SWR refresh only).
9. **Unauthenticated requests retried?** `FD_KEY_CONFIGURED` (`src/lib/providers/manager.ts:49`) is used for the startup log only; `withFailover` (:196-199) always calls the primary, which sends `X-Auth-Token: ''` (`src/lib/providers/football-data.ts:91,104`). Retries by status: 403 → never retried, opens a 1 h rate-safe latch (`football-data.ts:142-150`); 400/401 → never retried (`:180-181`); 429 → one retry only if `retryDecision` allows ≤ 60 s (`:153-166`); network/timeout/5xx → one retry after 1 s. **The actual status football-data returns to a token-less call was not observed** (the build log has no `[FD]` status line — output is interleaved across workers). The latch is per process plus a KV copy (`src/lib/rate-safe.ts:191`); at build (no KV) each worker trips it independently.
10. **Contract violation:** **Yes.** R1-R4 and R7-R11 violate `api.ts:340-350` ("never call providerManager", "provider calls are the exclusive responsibility of the cron orchestrator"). The violation predates DEP-0/DEP-0.1; DEP-0.1 reused the existing `/live` path (`getLiveMatchesWithMeta`) without widening it.

### 2.5 Remediation per affected route (summary; details in §5)

| Route(s) | Remediation |
|---|---|
| R1 `/live` | Read live data KV-only (`readKVLiveMatches` / `home-live` pattern) and show the existing "can't confirm" state on miss; orchestrator owns the provider call (proposal A + C). |
| R2-R4 | Gate on `WC_2026_HISTORICAL_AVAILABLE` (archived tournament has no live matches) and drop to `revalidate = 86400`/static (proposals A + B). |
| R7 | Make the authority read KV-only when archived; never call `getWCLiveMatches` from `overlayFreshState`/cold rebuild in a page context (proposal A). |
| R8-R9 | `getTeamCached` → KV-only, return `null` on miss; orchestrator team-enrichment seeds `/teams/{id}` (proposal A + C). |
| R10-R11 | Snapshot build from KV only in page context; provider detail/enrichment moved to the repair/enrichment cron (proposal A + C). |
| R12 build | All of the above remove build-time calls; additionally short-circuit providers when the key is not configured (proposal D). |

## 3. N2 — ISR resource audit

### 3.1 Configuration facts

- `vercel.json` is `{}` — no Vercel crons, no function overrides. All schedules are GitHub Actions: orchestrator `*/15 * * * *`, health-archive `*/15 * * * *`, drift-scan `30 4 * * *`, repair-enrichment `0 4 * * *` (`.github/workflows/*.yml`), all targeting `https://www.goalradar.org`.
- `next.config.ts`: redirects, a rewrite `/sitemap.xml → /api/sitemap-index`, and CDN `Cache-Control: public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400` for sitemaps. No `cacheHandler`, no `expireTime` override (build shows Expire `1y`).
- No middleware/proxy file in the repository.
- `revalidateTag`, `unstable_cache`, `'use cache'`: **not used**. `fetch(..., { next: { revalidate } })` appears only in `fetchFromAPI` (`api.ts:43-60`), documented as dead code — Data Cache is **not** a material ISR-write source.
- On-demand revalidation: `revalidatePath` in `src/lib/revalidation.ts` (WC set), `src/app/api/revalidate/route.ts` (secret-protected manual), `src/app/api/revalidate/match/[id]/route.ts:44` (one match).
- Sitemaps are `force-dynamic` (`src/app/sitemap.ts:51`) with a 24 h KV cache (`:67`) and CDN headers → **no ISR writes** from sitemaps (function invocations + KV only).

### 3.2 ISR route matrix (from the build route table)

Max regenerations per 30-day month assume the page is requested at least once in every window: `max = 2 592 000 s / revalidate`. Actual regenerations = number of windows in which the page was requested (traffic- and crawler-dependent).

| Revalidate | Routes (count) | Pages | Max regen / page / month | Max regen / month |
|---|---|---|---|---|
| 30 s | `/world-cup-2026` | 1 | 86 400 | 86 400 |
| 60 s | `/`; `/world-cup-2026/{argentina,brazil,canada,england,mexico,usa}`; `/world-cup-2026/{matches-today,matches-tomorrow,watch-live}` | 10 | 43 200 | **432 000** |
| 5 min | `/league/[slug]` × 5 tabs × 6 leagues (`layout.tsx:5`); `/world-cup-2026-results`, `/world-cup-2026-schedule`, `/world-cup-2026/matches`, `/world-cup-2026/results` | 34 | 8 640 | **293 760** |
| 10 min | `/leagues` | 1 | 4 320 | 4 320 |
| 15 min | `/world-cup-2026-bracket`, `/world-cup-2026/{bracket,final,fixtures,quarter-finals,round-of-16,round-of-32,semi-finals,third-place}` | 9 | 2 880 | 25 920 |
| 1 h | `/world-cup-2026-groups`, `-standings`, `/world-cup-2026/{groups,teams}`, `/world-cup-2026/[group]` × 12, `/world-cup-2026/teams/[slug]` × 60, `/world-cup-2026/venues/[venue]` × 16 | 92 | 720 | 66 240 |
| 1 d | `/[alias]` × 104, `/world-cup-2026/tv-schedule/[country]` × 32, `/world-cup-2026/watch-live/[country]` × 7, ≈ 13 editorial WC pages | ≈ 156 | 30 | ≈ 4 680 |
| none (static) | `/world-cup-2026/team/[slug]` × 48, legal/about pages | — | 0 | 0 |
| **Total upper bound** | | | | **≈ 913 000** |

Dynamic (`ƒ`, no ISR writes, function invocations instead): `/live`, `/fixtures`, `/results`, `/standings`, `/match/[id]`, `/predict/[id]`, `/team/[id]`, `/teams/[slug]`, `/competition/[code]`, sitemaps, all `/api/*`. Their `revalidate` exports (`fixtures/page.tsx:29`, `results/page.tsx:21`, `match/[id]/page.tsx:45`, `teams/[slug]/page.tsx:48`, …) have no ISR effect.

### 3.3 On-demand revalidation by the orchestrator

- `revalidateWCPaths` (`src/lib/revalidation.ts:105-124`) calls `revalidatePath(p, 'page')` for `WC_DATA_PATHS` (`:31-52`): 16 static paths + `/world-cup-2026/[group]` (12 pages) + `/world-cup-2026/teams/[slug]` (60 pages) = **88 pages per call**.
- Trigger (`src/app/api/cron/orchestrator/route.ts:516-531`): any of `wc-all-matches`, `wc-upcoming`, `wc-finished`, `wc-recent`, `standings-wc` (`:97-99`) returns **OK**. These tasks still run while the tournament is archived (`:244-285`), with `WC_MIN_INTERVAL_SEC = 1800` (`:121`); a `fresh` skip returns `skipped` (`src/lib/refresh.ts:300-303`) → not OK. So revalidation fires on roughly every second 15-min run.
- Formula: `invalidations/month ≈ 88 × (runs per day with ≥1 WC task OK) × 30`; with the 30-min interval, `≤ 88 × 48 × 30 = 126 720`. *(Clarified 2026-11-26, DEP-0.2B.1: this bound was understated; the corrected upper bound is ≈ 253 440/month, see §10.)* Each invalidation becomes an ISR write only if the page is requested before the next invalidation (crawlers make that likely for sitemap-listed WC pages).
- These pages are **archived** (frozen `WC-2026@v1`); their content cannot change, so every one of these regenerations is unnecessary. The WC provider tasks also spend provider quota every 30 min for data no public page uses (DEP-0.1 F1 already made authority-cache and repair-enrichment skip it; the orchestrator WC tasks were not in scope).

### 3.4 Answers to Part B questions

1. **Statically generated:** all `○`/`●` routes in §3.2 (385 static pages at build).
2. **ISR:** every `○`/`●` route with a revalidate value (≈ 300 pages).
3. **Effective interval:** per §3.2 (taken from the build table, which reflects layout-inherited values, e.g. league tabs 5 min from `league/[slug]/layout.tsx:5`).
4. **Triggers:** (a) time-based — any request after the window; (b) on-demand — orchestrator `revalidateWCPaths` (88 pages), `/api/revalidate` (manual, secret), `/api/revalidate/match/[id]` (dynamic route — no ISR page to purge, effectively a no-op for ISR); (c) every deployment re-prerenders all 385 pages at build (build output, not counted as runtime regeneration, but each new deployment starts with a cold ISR cache, so the first request per window per page regenerates).
5. **Sitemap:** **no** ISR contribution (force-dynamic + CDN + KV).
6. **Broad revalidation:** **yes** — 88 archived WC pages every ~30 min (§3.3).
7. **Aliases / SEO routes:** 104 aliases at 1 d revalidate ≤ 3 120/month — minor. Programmatic WC pages (60 team, 16 venue, 12 group) at 1 h contribute ≤ 63 360/month plus the on-demand invalidations above.
8. **Amplification:** two 15-min workflows (orchestrator, health-archive) — only the orchestrator revalidates. Multiple deployments (each push to a Git-connected branch creates a preview deployment with its own ISR cache) add prerender writes per deployment; preview traffic is normally negligible.
9. **Likely largest consumers (ranked by upper bound × plausible crawl/traffic):** (1) the ten 60 s pages, especially the 9 archived WC pages (≤ 388 800/month); (2) `/world-cup-2026` at 30 s (≤ 86 400); (3) the 30 league-tab pages at 5 min (≤ 259 200; legitimate freshness need); (4) orchestrator WC invalidations (≤ 126 720; corrected to ≈ 253 440 in §10). Items (1), (2) and (4) serve **frozen, archived** content.
10. **Missing evidence to attribute 364K:** Vercel Usage → ISR breakdown by route/path and by project/deployment (the 364K is a **team-level** figure; the dashboard listed `goalradar-v2` as the only project); whether Vercel counts ISR writes in size units (per Vercel pricing docs ISR writes are metered in 8 KB units — a 40 KB page + RSC payload could count as several units per regeneration; not verified here); billing period dates; request logs per route (crawler share); orchestrator run logs showing how often `revalidation` was OK. **No exact attribution is claimed.**

## 4. Evidence and unknowns

| Claim | Evidence | Confidence |
|---|---|---|
| Page paths reach `providerManager` | source citations in §2 | High (static analysis) |
| Build calls the provider | build log lines (`[PROVIDER_CALL] … getLiveMatches()` ×8, `[QUEUE] … depth=5`) | High |
| HTTP status of token-less build calls | not logged | **Unknown** |
| Live key expired ≈ 97 % of time | 30 s TTL (`live-cache.ts:51`) vs 15-min cadence | High (arithmetic) |
| Per-route ISR writes | not available | **Unknown** — needs Vercel usage breakdown |
| ISR write unit size | Vercel docs, not verified against this account | Medium |
| Production provider call volume from pages | needs production logs (`[PROVIDER_CALL]` with caller attribution) | **Unknown** |

## 5. Remediation options (not implemented)

### A. Prevent unintended provider calls during page rendering

- **Files:** `src/lib/api.ts` (`getLiveMatchesCached`, `getWCLiveMatchesCached`, `getTeamCached`, new KV-only live reader), `src/lib/live-cache.ts` (export a KV/DR-only read with `fetchedAt`), `src/lib/football-view.ts:55-62`, `src/lib/wc-live-ssot.ts`, `src/lib/authority-cache.ts:323,508` (KV-only live read; skip when archived), `src/lib/match-snapshot.ts:490-545` (no provider/enrichment in page context), `src/components/WCTeamPageContent.tsx:670-672` (frozen gate). Optionally an ESLint `no-restricted-imports` rule forbidding `providers/manager` and the non-cached `api.ts` functions under `src/app/**` and `src/components/**`.
- **Behaviour:** pages render only cached/DR/frozen data; a miss shows the existing "can't confirm / unavailable" states (DEP-0.1 contract). `/live` freshness becomes bounded by orchestrator cadence (see C).
- **SEO:** none for archived WC pages; `/live` is not an SEO landing page. Team/match pages may render less detail on a cold KV — mitigated by C seeding.
- **Provider quota:** removes all page-driven calls (R1-R12).
- **KV:** removes page writes to `goalradar:live:matches` and `/teams/*`; reads unchanged.
- **ISR:** none directly.
- **Tests:** unit tests asserting `providerManager` mocks are never called when rendering `/`, `/live`, WC country pages, `/team/[id]`, `/teams/[slug]`, `/match/[id]`, `/predict/[id]` with empty KV; build-log check that `[PROVIDER_CALL]` count is 0; DEP-0.1 F2/F3 freshness tests still pass.
- **Rollback:** revert the commit(s); no data migration.
- **Risk:** **Medium** — `/live` and match pages lose their on-demand fallback; must ship together with C.

### B. Reduce ISR writes without harming SEO freshness

- **Files:** archived WC pages' `revalidate` exports (`world-cup-2026/page.tsx:36`, the six country pages `:5`, `matches-today:20`, `matches-tomorrow:26`, `watch-live:19`, results/schedule/matches pages, knockout pages, groups/teams/venues), `src/lib/revalidation.ts` + `orchestrator/route.ts:516-531` (skip `revalidateWCPaths` when `WC_2026_HISTORICAL_AVAILABLE`), optionally gate the WC provider tasks (`:244-285`) in the same way.
- **Behaviour:** archived WC pages become effectively static (`revalidate = 86400` or `false`); content is identical because it is frozen.
- **SEO:** neutral — frozen content; `lastModified` in sitemap 4 is already fixed (`2026-08-26`). Keep `/` at 60 s and league tabs at 5 min (live data value). Optionally raise league tabs to 10-15 min if Search Console shows no freshness benefit.
- **Provider quota:** gating WC orchestrator tasks saves ≈ 5 provider calls per 30 min.
- **KV:** fewer WC refresh writes and revalidation-record writes.
- **ISR:** removes up to ≈ 388 800 (60 s WC pages) + 86 400 (`/world-cup-2026`) + ≈ 126 720 (on-demand; corrected to ≈ 253 440 in §10) potential regenerations/month (upper bounds).
- **Tests:** route-config test asserting archived WC routes export `revalidate ≥ 86400`; orchestrator test that `revalidation` is SKIPPED with reason `wc_archived_frozen` when the gate is on; WC guard (`check:wc-arch`) and frozen checksum unchanged.
- **Rollback:** revert; ISR resumes old intervals on next deploy.
- **Risk:** **Low** (archived data). Must not touch frozen dataset or SEO route inventory.

### C. Preserve live-data freshness through the orchestrator

- **Files:** `.github/workflows/orchestrator-cron.yml` (no change to the production schedule without approval), `src/app/api/cron/orchestrator/route.ts` (live task), possibly a dedicated lightweight `/api/cron/live` endpoint and workflow; `src/lib/live-cache.ts` (separate "published" TTL for page reads, e.g. 120 s, vs 30 s provider throttle).
- **Behaviour:** live data refreshed on a fixed cadence independent of page traffic; pages read KV only with the real `fetchedAt` (DEP-0.1 already labels stale data). GitHub Actions' minimum schedule is 5 min and not punctual; sub-minute live freshness would need Vercel Cron (Hobby: daily only) or an external scheduler — **an owner decision**.
- **SEO:** none.
- **Provider quota:** predictable — `runs/day × 1` live call instead of traffic-driven calls (e.g. every 5 min = 288/day).
- **KV:** one live write per run (+DR).
- **ISR:** none.
- **Tests:** orchestrator live task writes MAIN+DR with `fetchedAt`; page renders with KV ages 0 s / 59 s / 61 s / 46 min produce CURRENT / CURRENT / last-known / last-known per DEP-0.1 rules.
- **Rollback:** revert; restores page-driven fetching.
- **Risk:** **Medium** — perceived live latency rises to the cron interval unless a faster scheduler is approved.

### D. Protect provider quotas during cache misses and outages

- **Files:** `src/lib/providers/manager.ts:49,196-199` (short-circuit primary when `FD_KEY_CONFIGURED` is false — throw `ApiUnavailableError('disabled')` without HTTP), `src/lib/live-cache.ts` (in-flight promise map, as `cache.ts:61`; optional KV `nx` lock like `kv-cache.ts:226` on the miss path), `src/lib/kv-cache.ts` (cross-instance lock on the blocking-miss path), `src/lib/rate-safe.ts` (unchanged semantics).
- **Behaviour:** no unauthenticated requests; concurrent misses share one provider call per process and, with the KV lock, per fleet; outages fall back to DR/last-known as today.
- **SEO:** none.
- **Provider quota:** eliminates token-less calls (build, keyless previews) and duplicate concurrent calls.
- **KV:** +1 `SET NX` per miss when the lock is used.
- **ISR:** none.
- **Tests:** keyless manager never calls `fetch`; 10 concurrent `getLiveMatches` misses → 1 provider call; lock-held instance serves DR/last-known; existing 403/429 retry tests (DEP-0 B1, DEP-0.1 F6) unchanged.
- **Rollback:** revert.
- **Risk:** **Low**.

## 6. Preview isolation architecture (proposal — nothing created)

**Shape:** a second Vercel project, e.g. `goalradar-preview`, linked to the same GitHub repo, deploying only non-`main` branches (Ignored Build Step / branch filter); production project `goalradar-v2` unchanged.

| Variable | Production project | Preview project | Notes |
|---|---|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` | existing | **new Upstash database** (separate DB, ideally separate Upstash account/team; free tier is sufficient) | never the production DB |
| `CRON_SECRET`, `REVALIDATE_SECRET`, `DEBUG_TOKEN` | existing | **new random values**, preview project only | |
| `FOOTBALL_API_KEY` | existing | **unset** by default; a separate free-tier key only for an explicitly approved seed test | after proposal D, unset = zero provider HTTP |
| `API_FOOTBALL_KEY` | existing | **unset** | |
| `ENABLE_API_FOOTBALL` | — | `false` | belt and braces |
| `ENABLE_AF_ENRICHMENT`, `ENABLE_ESPN_ENRICHMENT` | existing | **unset/false** | ESPN is unauthenticated — must be disabled explicitly |
| `AUTHORITY_CACHE_ENABLED`, `AUTHORITY_CACHE_PILOT` | existing | as production (config only) | |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`, AdSense, OneSignal | existing | **unset** | |
| Postgres, Resend, Slack, Google service account | absent today | **unset** | |

- **Upstash:** dedicated database, region close to the function region; seed only via the preview orchestrator; quota alerts on; delete after QA.
- **Deployment Protection:** Vercel Authentication on (Standard). For the GitHub Action or local curl tests use *Protection Bypass for Automation* (secret stored only as a GitHub **environment** secret scoped to a `preview` environment) — never a Deployment Protection Exception.
- **noindex:** do not rely on the platform header alone — verify `x-robots-tag: noindex` on responses; optionally (code change, separate approval) set `robots: { index: false }` and return a disallow-all `robots.txt` when `VERCEL_ENV !== 'production'`.
- **Cron:** no Vercel crons (`vercel.json` `{}` stays); no scheduled workflow targets the preview; orchestrator invoked manually with the preview `CRON_SECRET` + bypass header.
- **Domains:** `*.vercel.app` only; no custom domain; canonical/sitemap still point at production (`robots.ts`), which is acceptable behind protection + noindex.
- **Must remain unset:** every production secret and every provider/enrichment key except an approved separate `FOOTBALL_API_KEY`.
- **Proving no production resource is reachable:**
  1. Owner screenshot/export of preview project env names + scopes (values hidden) showing no shared variables (Vercel "Shared Variables" tab empty for this project).
  2. Compare KV hostnames by name only (owner confirms the preview `KV_REST_API_URL` host differs from production; host string not recorded).
  3. On the preview, a debug endpoint (existing `/api/debug/kv`, protected) shows the KV DB id differs; production KV `INFO keyspace`/command count unchanged across the test window (owner checks Upstash console).
  4. With `FOOTBALL_API_KEY` unset (and proposal D), build/runtime logs show zero `[PROVIDER_CALL]`.
  5. GA real-time shows no preview hits.

## 7. Findings — PASS / FAIL / BLOCKED

| # | Finding | Result |
|---|---|---|
| F-A1 | Page-safe contract (`api.ts:340-350`) honoured by all page routes | **FAIL** — R1-R4, R7-R11 |
| F-A2 | Provider calls absent from build/static generation | **FAIL** — 8 `getLiveMatches` calls observed |
| F-A3 | Homepage, `/fixtures`, `/results`, `/standings`, league tabs, sitemaps provider-free | **PASS** — §2.3 citations |
| F-A4 | Concurrent misses deduplicated for live data | **FAIL** — no in-flight map in `live-cache.ts` |
| F-A5 | Token-less requests suppressed | **FAIL** — `FD_KEY_CONFIGURED` used only for logging |
| F-A6 | Token-less / 403 requests not retried | **PASS** (code) — 403/400/401 never retried; actual status unobserved |
| F-B1 | Sitemaps free of ISR writes | **PASS** — force-dynamic + CDN + KV |
| F-B2 | Archived WC pages avoid needless regeneration | **FAIL** — 30 s/60 s intervals and 88-page orchestrator invalidation on frozen content |
| F-B3 | Exact attribution of 364K ISR writes | **BLOCKED** — needs Vercel per-route usage breakdown |
| F-B4 | Data Cache / `revalidateTag` contribution | **PASS** (none material) |
| F-D1 | Isolated preview environment exists | **BLOCKED** — proposal only (§6), owner action |

## 8. Recommended implementation order (each step needs owner approval)

1. **B (archived WC ISR + skip orchestrator WC revalidation/tasks)** — lowest risk, largest likely ISR reduction, also removes R2-R4 provider calls once gated. Measure Vercel ISR usage for 7 days after deploy.
2. **D (keyless short-circuit + live in-flight dedupe)** — low risk, quota protection, removes token-less build calls.
3. **Preview project per §6** — owner creates it; then rerun DEP-0.2 Phases B-E.
4. **C then A together** — move live/team/match provider work to the orchestrator and make page reads KV-only; validate on the isolated preview before production.
5. Re-measure: Vercel ISR by route, `[PROVIDER_CALL]` counts by caller, Upstash command volume.

DEP-1, DEP-2, UX-005 and UX-006 remain not started. Stop here pending owner approval.

## 9. Implementation status

**Step 1 (proposal B) — implemented 2026-11-26 as DEP-0.2B, owner-approved.** Recorded here at the time as uncommitted; it was then committed locally as `b81fa25` on top of `4378835` (not pushed, not merged, not deployed). *(Status clarified 2026-11-26, DEP-0.2B.1.)*

- 30 WC route files: `revalidate` → 86 400 s; `/world-cup-2026/{matches-today,matches-tomorrow,watch-live}` → 3 600 s because they print the current date. Build route table confirms no WC route below 1 h; `/` (1 min) and league tabs (5 min) unchanged.
- `src/app/api/cron/orchestrator/route.ts`: `revalidation` SKIPPED (`wc_archived_frozen`) while `WC_2026_HISTORICAL_AVAILABLE`; new reason in `src/lib/orchestrator-tasks.ts`.
- Live-feed gates: `src/components/WCTeamPageContent.tsx`, `src/app/world-cup-2026/watch-live/page.tsx`, `src/app/world-cup-2026/matches-today/page.tsx` (R2-R4).
- **Deviation from §5 B:** the WC orchestrator provider tasks were **not** gated. `wc-seed` reads the `wc-all-matches` KV feed and calls `providerManager.getAllMatches('WC')` itself when it is stale (`src/lib/prewarm/worldcup.ts:443-462`), and its snapshots back the legacy football-data-id WC match URLs (`/match/[id]` falls back to `buildSnapshot` → provider). Gating only the refresh tasks would have moved, not removed, the provider calls. Needs its own change together with C.
- Evidence: jest 459/459 (26 suites); tsc only the 2 baseline errors; WC guard PASS; build PASS; build-time `[PROVIDER_CALL]` 8 → 3 (remaining 3: authority cold rebuild `authority-cache.ts:323`, R7/proposal A).
- Expected effect (upper bounds, §3.2/§3.3 formulas): the ten 30 s/60 s WC pages drop from ≤ 475 200 regenerations/month to ≤ 2 370 (3 hourly pages × 720 + 7 daily pages × 30); the other WC routes move to daily; on-demand WC invalidations ≤ 126 720 → 0 (corrected bound ≈ 253 440 → 0; see §10). Real effect must be measured in Vercel Usage after deploy.

## 10. Clarification (2026-11-26, DEP-0.2B.1)

Appended after the review `docs/reports/DEP-0.2B-ISR-INDEPENDENT-REVIEW.md`. The sections above are kept as originally recorded; this section corrects them.

- **Commit status.** Step 1 is the local commit `b81fa25` on top of `4378835`. The working tree was clean at review time. No push, merge or deployment has occurred. The change passed local review.
- **Orchestrator invalidation bound (§3.3, §3.4 item 9, §5 B, §9).** 126 720/month assumed every WC task refreshes in the same run. The five WC tasks are throttled independently at 30 min, so at least one can be `OK` in every 15-min run: the upper bound is `88 × 96 × 30 ≈ 253 440` invalidations/month (review F2). `b81fa25` skips this task while the archive gate is on.
- **Remaining regeneration estimate.** After `b81fa25` the time-based upper bound is ≈ 317 070 regenerations/month (from ≈ 913 470), still above the 200K Hobby allowance. About 82 % of it is `/` and the 30 league-tab pages. These are **formula estimates, not Vercel measured usage.**
- **The observed 364K ISR writes are not explained or resolved.** Attribution needs Vercel Usage → ISR writes by route (owner action, outstanding).
- **Still open:** the manual `/api/revalidate` endpoint can still invalidate the 88 WC pages; provider calls remain possible from page rendering and from the legacy match-detail fallback (snapshot miss / self-heal); the WC background-task dependencies (`wc-all-matches` → `wc-seed`, `wc-finished`, `wc-recent`, `standings-wc`, authority rebuild) are unresolved.
- DEP-0.2 isolated preview remains **BLOCKED**. Production readiness is not claimed.

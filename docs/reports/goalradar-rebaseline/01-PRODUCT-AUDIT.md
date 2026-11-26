# 01 — Product Audit

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the re-baseline is approved, superseded, or the route map changes materially.
Authority: Point-in-time re-baseline report (proposal). Lower authority than `docs/PROJECT_CONTEXT.md`, `docs/architecture/DECISIONS.md` and `.ai/CURRENT_SPRINT.md`.

Prepared by an AI agent (Claude Code) from repository source at `a5d2a8c` (branch `feature/goalradar-platform-rebuild`), read-only. The owner must verify findings before acting. Labels: **CONFIRMED** (seen in source/config/tests), **INFERRED**, **UNKNOWN**, **BLOCKED**.

## 1. Summary

The new year-round frontend (UX-001…UX-004) is real and good: homepage, Live, Fixtures, Results, Standings hub, Leagues and the six League Centers use one design system and honest data-state rules. Everything else is legacy: match, team and prediction pages, most of the 51 World Cup pages, legal pages, 404. The product is about **60 % of an MVP in UI terms**, but **less in data terms**: league fixtures/results have no writer in production (see 02), so several finished pages would render empty.

## 2. Route surface (CONFIRMED)

| Surface | Count | Notes |
|---|---|---|
| `page.tsx` | 77 | 51 are World Cup 2026 (`/world-cup-2026-*` flat + `/world-cup-2026/*` nested) |
| `route.ts` | 95 | 70 under `/api/debug/*` (13 121 lines) |
| `layout.tsx` | 2 | root, `league/[slug]` (6 static slugs) |
| loading / error / not-found | 3 / 1 / 1 | no root `error.tsx`; root `not-found.tsx` is an unstyled `<h1>404</h1>` |

## 3. Page types

| Page type | Route | State | Real user value | Launch need |
|---|---|---|---|---|
| Home | `/` (rev 60) | **Done** (UX-002): in-play, today, leagues, top-5 standings, latest results, coming up, WC archive card | High | Must |
| Live | `/live` (rev 30) | Done; labelled "In play", delayed-score notice | High | Must — but render can call the provider (02 §5) |
| Fixtures | `/fixtures` (rev 300) | Done UI; non-today data depends on unwritten league keys | High | Must (data fix needed) |
| Results | `/results` (rev 300) | Done UI; same data gap | High | Must (data fix needed) |
| Standings hub | `/standings` (rev 600) | Done | Medium (overlaps league tabs) | Keep (cheap) |
| Leagues | `/leagues` + `/league/{slug}` ×5 tabs ×6 leagues (rev 300) | Done (UX-004); fixtures/results tabs depend on unwritten keys | High (SEO core) | Must |
| Match detail | `/match/[id]` (2 628 lines, rev 60) | **Legacy styling** (184 grey classes, 0 tokens); shows "LIVE … in real time" contrary to `DATA_DISPLAY_CONTRACT` rule 3; H2H/form keys never written → always empty | High | Must — rebuild slim (UX-005) |
| Team detail | `/teams/[slug]` (834 lines) | Legacy styling; form/matches keys never written | Medium-high | Must — rebuild slim (UX-005) |
| Prediction | `/predict/[id]` (1 047 lines, rev 3600) | Legacy; always indexable; slug fix is a 307; not linked from new pages | Low (no data behind predictions beyond heuristics) | **Defer** — noindex + drop from sitemap |
| WC archive | 51 pages | Frozen data correct (checksum verified); much copy still pre-tournament ("How to watch free", "real-time updates"); many duplicates | Medium (historical search) | Keep a consolidated subset (§5) |
| Legal / trust | about, contact, privacy, terms, affiliate-disclosure | Exist, legacy styling; terms promise newsletter unsubscribe that does not exist | Required | Must (restyle + fix) |
| Admin | `/admin/performance`, `/admin/seo` | **No authentication**, noindex only | Internal | Remove or protect before launch |
| Search | — | **Does not exist** | Medium | Defer (nav covers 6 leagues) |

## 4. Navigation, mobile, states

- Primary nav (`src/lib/nav.ts`): Home, Live, Fixtures, Leagues, Standings, Results, World Cup 2026 (archive). Mobile bottom bar shows the first five. CONFIRMED. Sensible; "Standings" and "Leagues" overlap — acceptable.
- Footer links "WC 2026 groups" to `-standings` (mislabelled). CONFIRMED.
- New pages implement EMPTY_VALID / UNAVAILABLE / LAST_KNOWN states for the today feed; standings/fixtures/results cannot distinguish "no matches" from "no data" because `readKVOnly` drops `fetchedAt` (02 §6). CONFIRMED.
- Mobile: new pages were built mobile-first (UX-001); legacy pages not re-verified. **Visual QA is BLOCKED** — no isolated preview with populated KV exists (DEP-0.2).
- Missing basics: no Open Graph image (yet `summary_large_image` declared), no favicon/icon file, unstyled 404, no root error boundary. CONFIRMED.

## 5. World Cup 2026 archive — duplication (CONFIRMED)

| Search intent | Current pages | Proposal |
|---|---|---|
| Results | `/world-cup-2026-results`, `/world-cup-2026/results` (both self-canonical, both linked) | keep `-results`; 308 the nested one |
| Schedule | `-schedule`, `/fixtures`, `/matches`, `/matches-today`, `/matches-tomorrow` | keep `-schedule`; 308 the rest |
| Groups/standings | `-groups`, `-standings`, `/groups`, `/[group]` ×12 | keep one table page + `/[group]` |
| Bracket | `-bracket`, `/bracket`, 6 round pages | keep `-bracket` (+ `/final` optional) |
| Teams | 6 featured-nation pages + `/teams/[slug]` (sitemap lists legacy synthetic team list incl. non-participants; omits 12 real participants) | keep `/teams/[slug]` for the 48 frozen nations; 308 featured nations |
| Predictions | 12 pages (winner, golden boot, 8 group pages A–H for a 12-group tournament) | retire (308 to hub) |
| Watch / TV / streaming | 5 families incl. per-country | retire (308 to hub) or noindex |
| Venues, host cities | venues + `[venue]` ("Map Placeholder" at `venues/[venue]/page.tsx:374`) | keep venues (fix placeholder); retire host-cities |

Result: ~51 pages → ~12 page families, every retired URL 308-redirected (no 404s). Detail in 03 and 04.

## 6. Launch gaps (ranked)

1. League fixtures/results/team-form data have no writer → empty pages (02). **Blocker.**
2. Match and team pages still legacy, contradict the data contract ("LIVE"). **Blocker** for a coherent product.
3. Canonical host undecided (apex in code, `www` per `CANONICAL_MAP.md`, workflows target `www`). **Blocker** (owner decision).
4. Unauthenticated admin pages and several unauthenticated debug endpoints (02 §7). **Blocker.**
5. WC archive: duplicates, pre-tournament copy, wrong team sitemap. P1.
6. No OG image, favicon, styled 404/error. P1.
7. `/predict/*` indexable but orphaned. P1 (noindex).
8. Newsletter unsubscribe missing although promised. P1 (or hide signup).
9. No consent management while AdSense is wired (04/06). Blocker **if** ads run in EEA/UK.
10. No site search. P2.

## 7. What is not known

- Real traffic per page and Search Console coverage — **BLOCKED** (owner access).
- How populated pages look with production data — **BLOCKED** (no isolated preview).
- Core Web Vitals — **UNKNOWN** (no measurement taken).

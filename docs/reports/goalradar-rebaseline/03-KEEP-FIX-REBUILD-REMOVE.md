# 03 — Keep / Fix / Simplify / Rebuild / Remove

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the owner approves or changes any decision below.
Authority: Point-in-time re-baseline proposal. Decisions here are recommendations until promoted to `docs/architecture/DECISIONS.md`.

Prepared by an AI agent (Claude Code). Effort is in engineering days (d) for one engineer familiar with the repo; estimates are INFERRED.

## 1. Decision matrix

| # | Module | Current | Value | Condition | Op. cost | SEO impact | Decision | Reason | Depends on | Risk | Effort | Launch |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Frontend / UI system (`components/ui`, tokens, nav, footer) | UX-001…004 | High | Good | Low | + | **KEEP** | Coherent, tested, mobile-first | — | Low | 0 | P0 |
| 1b | Legacy components (`MatchCard`, `WCGroupTable`, `WC*`, `AdSlot` shim, 5 unused) | 44 files, grey classes | Low | Duplicative | Low | 0 | **REMOVE** progressively | Replaced by `ui/*` | UX-005/006 | Low | 1 d | P1 |
| 2 | Homepage | UX-002 | High | Good; ISR 60 s | Medium (ISR) | + | **KEEP**, tune revalidate to ingest cadence | Data only changes when ingest runs | ingest | Low | 0.25 d | P0 |
| 3 | Live system (live-cache, `/live`, `/api/live-score`, home-live) | provider on render, 30 s KV vs 15-min writer | High | **Defective** | High (quota) | 0 | **REBUILD** small: ingest writes live with TTL ≥ 3× cadence; pages + live-score read KV only | Current design calls provider on nearly every render | ingest | Medium (freshness bounded by cron) | 1.5 d | P0 |
| 4 | Fixtures / results (pages + league tabs) | UI done; keys unwritten | High | UI good, data missing | Low | + | **FIX** (add writer) | DEP-2 | ingest | Low | in #10 | P0 |
| 5 | League + standings | UX-004; standings written */15 | High | Good | Medium (ISR 300 s × 30 pages) | + | **KEEP**; revalidate 900 s to match ingest | ISR ceiling dominated by these | ingest | Low | 0.25 d | P0 |
| 6 | Match center `/match/[id]` | 2 628 lines legacy; snapshot self-heal, ESPN, overlay; "LIVE" copy | High | Over-built, contract violation | High | + (match URLs indexed) | **REBUILD** (slim, tokens, KV only, keep URL + canonical) | Rebuilding 400–600 lines is faster than restyling 2 628 | ingest detail keys | Medium (URL parity) | 3 d | P0 |
| 7 | Team pages `/teams/[slug]` | 834 lines legacy; form/matches empty | Medium-high | Legacy | Medium | + | **REBUILD** (slim, tokens, KV only) | Same reasoning | ingest team keys | Low | 2 d | P0 |
| 7b | `/predict/[id]` | 1 047 lines, indexable, orphaned | Low | Weak | Medium | − (thin) | **DEFER** (noindex, drop from sitemap; keep URL alive) | No real prediction data | — | Low | 0.25 d | P1 |
| 8 | WC 2026 archive data (frozen `WC-2026@v1`) | checksum ✔, 104 matches | High (historical) | Good | ~0 | + | **KEEP** unchanged | Immutable asset | — | Low | 0 | P0 |
| 8b | WC archive pages (51) | duplicates, pre-tournament copy | Medium | Mixed | Low after `b81fa25` | ± | **SIMPLIFY** to ~12 families, 308 the rest | One URL per intent; no 404s | redirect map | Medium (SEO) | 2 d | P1 |
| 8c | WC live/background pipeline (authority-cache, wc-seed, WC tasks, revalidation, ESPN/AF enrichment, drift-scan, repair-enrichment) | runs */15 for frozen data | ~0 | Working but pointless | Medium (quota, KV, latch risk) | 0 | **REMOVE** | Archive is frozen; frozen path already overrides | gate 2 ungated pages; legacy fd-id match URLs → frozen mapping | Medium | 2 d | P0 (quota/latch) |
| 9 | Provider integrations | FD primary, AF failover, ESPN enrichment | High (FD) | FD good; AF unsafe for id-keyed calls; ESPN WC-only | Medium | 0 | **SIMPLIFY**: FD only for launch; AF disabled except league standings/today if season-verified; ESPN removed; skip FD when key unset | AF id mismatch can show wrong team; ESPN only served WC | — | Low | 1 d | P0 |
| 10 | Cache architecture (L1, KV SWR, DR, snapshots, overlay, authority) | 4 overlapping match-state mechanisms, ~10 recovery layers | High (KV) | Over-complex | High (KV commands) | 0 | **SIMPLIFY**: one KV envelope `{data, fetchedAt}` main + last-known-good; pages read via `readKVOnlyWithMeta`; L1 kept | Same reliability with far fewer moving parts | ingest | Medium | 2 d | P0 |
| 11 | Cron / orchestrator | orchestrator + 3 other workflows, run lock, task model | High (core) | Lock/task model good; scope wrong | Medium | 0 | **SIMPLIFY**: keep orchestrator route, lock, task outcomes; tasks = standings, today, live, league upcoming/recent, team, match detail; drop WC/health/drift/repair; per-endpoint rate-safe | Reuse proven ORCH-001 core | — | Medium | 2 d | P0 |
| 12 | Admin pages + 70 debug routes + reliability framework (7 851 LOC) | unauth admin, mixed auth debug | Low | Risky | Low-medium | 0 | **REMOVE** all but 3 debug routes (`kv`, `cron-status`, `providers`) behind Bearer-only auth; remove admin pages (or protect) | ~23K lines with no user value, several unauth leaks | grep each import | Low | 1.5 d | P0 (security) |
| 13 | SEO infrastructure (metadata, canonicals, sitemaps, robots, JSON-LD, breadcrumbs, redirects) | broad, mostly good | High | Host inconsistent; WC sitemap wrong; 122 host literals | Low | ++ | **FIX**: one `SITE_URL` constant; fix sitemap/2 + archive signals; OG image + favicon | Protect organic channel | host decision | Medium | 1.5 d | P0 |
| 14 | AdSense + affiliate | wired, placeholders, no CMP | Medium (revenue) | Not monetizable | Low | − if misused | **FIX** AdSense (real IDs + CMP) at launch or **DEFER**; affiliate **DEFER** (inert) | Revenue needs CMP + IDs + plan compliance | owner IDs, Vercel plan | Medium (compliance) | 1 d | P1 |
| 15 | Newsletter + push | Postgres/Resend double opt-in, no unsubscribe, no sender; OneSignal wired | Low now | Incomplete | Low | 0 | **DEFER** (hide signup & push button until complete) | Promises an unsubscribe that does not exist | — | Low | 0.25 d | P1 |
| 16 | Analytics | GA4 client env-driven; server GA4 reporting unauth | Medium | Client fine | Low | 0 | **KEEP** client GA4 (behind consent); **REMOVE** `/api/analytics/summary` + admin GA4 | Leak + quota | CMP | Low | 0.25 d | P1 |
| 17 | Tests + CI/CD | jest 459 green; no page-render, provider, sitemap tests; lint broken; no CI test workflow | Medium | Partial | Low | 0 | **FIX**: ESLint flat config, CI running test+tsc+lint+build on PR; add KV-only render tests | Prevent regressions during simplification | — | Low | 1.5 d | P0 |
| 18 | Documentation + AI workspace | 576 docs; `.ai/` workspace | Medium | Bloated | Low | 0 | **SIMPLIFY**: archive `docs/analysis` + `docs/worldcup` under `docs/archive/` (no deletion); keep authority chain | Faster onboarding | — | Low | 0.5 d | P2 |
| 19 | Repo hygiene (committed secrets file, build.log, tsbuildinfo, deploy*.txt, data*.sh, fs-extra) | committed | — | Risky | — | 0 | **REMOVE** (untrack + gitignore; rotation by owner) | Leaked credentials | owner rotation | Low | 0.5 d | P0 |
| 20 | Vercel / hosting | Hobby, ISR over limit, shared Preview/Prod secrets | — | — | — | — | **INVESTIGATE → owner decision** (Pro plan + separate preview project recommended) | Commercial use + limits + isolation | owner | — | owner | P0 |
| 21 | Search | none | Medium | — | — | — | **DEFER** | Nav covers scope | — | — | — | P2 |

## 2. "Would we build it again?"

| Subsystem | Answer | Safe path |
|---|---|---|
| Orchestrator run lock + task outcome model | **Yes** | Keep; change the task list only |
| `refreshEndpoint` with validation guards | **Yes** | Keep as the single writer |
| KV SWR with background revalidation on page reads | **No** | Pages read KV only; ingest is the sole writer. Remove `withKVCache` from render paths |
| Per-match snapshots with three self-heal paths + ESPN/AF enrichment | **No** | Match page = list feeds + optional `/matches/{id}` written by ingest for today/recent matches; frozen dataset for WC |
| Authority cache + telemetry + overlay | **No** | Frozen dataset replaces it for WC; feeds suffice for leagues |
| ProviderManager failover to api-football | **Not for launch** | AF ids differ and seasons are gated; FD-only with honest LAST_KNOWN is safer. Revisit when a paid plan is chosen |
| Reliability framework (trust/evidence/incident/SLO/approval) | **No** | Replace with cron outcome check + one health endpoint + Vercel logs |
| 51-page WC archive | **No** — ~12 families | Consolidate with 308s |
| Frozen WC dataset + gate | **Yes** | Keep byte-for-byte |
| New design system + league pages | **Yes** | Keep |
| Next.js / Vercel / Upstash | **Yes** | Keep; change plan, not technology |

## 3. Removal plan (Phase E)

Nothing is deleted during the re-baseline. Each item is removed in its own small commit after approval, with a grep for importers and a build.

| # | Remove | Why unnecessary | Depends on it today | Replacement | SEO | Data migration | Rollback | Defer past launch? |
|---|---|---|---|---|---|---|---|---|
| R1 | `.claude/settings.local.json` from git (+ `.gitignore`), `build.log`, `tsconfig.tsbuildinfo`, `deploy*.txt` | leaked secrets / artifacts | nothing at runtime | local-only file | none | none | `git revert` | **No** (security) |
| R2 | `data10f_*.sh`, `data11d_rollout.sh`, `data12b_sample.sh`, one-off `scripts/data1*.mjs` | one-off production scripts | none in CI | — | none | none | revert | Yes |
| R3 | `/api/debug/match-537425-trace`, `/api/analytics/summary`, `authority-compare`, `live-minute`, `live-telemetry` | unauthenticated leak/quota | nothing | — | none (`/api/` disallowed) | none | revert | **No** |
| R4 | Remaining debug routes except `kv`, `cron-status`, `providers` | operational sprawl | `health-archive` cron calls 4 of them; scripts | Vercel logs + 3 routes | none | none | revert | Yes, but cheap with R6 |
| R5 | `/admin/performance`, `/admin/seo` | unauth, low value | none | Vercel/GA/Search Console dashboards | noindex already | none | revert | **No** (or protect) |
| R6 | Workflows `health-archive`, `drift-scan`, `repair-enrichment` + routes | archive frozen / debug-only | GitHub schedules (Category C to disable) | none | none | KV keys expire by TTL | re-enable workflow | Yes |
| R7 | Orchestrator WC tasks, `wc-seed`, authority write, revalidation task | frozen archive | legacy fd-id WC match URLs read `wc-seed` snapshots | map legacy fd-id → frozen FIFA id (308) | must keep URLs | none (frozen data) | revert | **No** (latch/quota) |
| R8 | `authority-cache`, `authority-telemetry`, `match-state-overlay`, `wc-live-ssot`, `revalidation` | superseded by frozen data + feeds | 2 ungated WC pages, overlay on list reads | frozen view, feeds | none | none | revert | Partly (after R7) |
| R9 | `providers/espn`, `espn-id-map`, `af-id-map`, `match-identity` | WC-only enrichment | snapshot build | none | none | none | revert | Yes |
| R10 | Reliability framework (7 851 LOC) + unreachable modules (2 174 LOC) | debug-only / unreachable | debug routes (R4) | — | none | none | revert | Yes |
| R11 | Dead exports in `api.ts` (~17 functions) | no importers | none | — | none | none | revert | Yes |
| R12 | Unused components (5) + legacy after UX-005/006 | duplicates | listed importers | `ui/*` | none | none | revert | Yes |
| R13 | `fs-extra`, `@types/fs-extra` | unused | none | — | none | none | revert package files | Yes (package change needs approval) |
| R14 | WC duplicate/obsolete pages (~39) | duplicate intents | internal links, sitemap | 308 to kept family | **308 every URL**; update sitemap + internal links | none | remove redirects | Partly (P1) |
| R15 | `/api/refresh/*`, `/api/cron/prewarm-worldcup` tombstones | no caller | none found (UptimeRobot? UNKNOWN) | — | none | none | revert | Yes |
| R16 | `docs/analysis`, `docs/worldcup` → `docs/archive/` (move, not delete) | historical | links in INDEX files | archive index | none | none | move back | Yes |

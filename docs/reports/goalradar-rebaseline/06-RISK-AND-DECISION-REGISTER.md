# 06 — Risk and Decision Register

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a risk changes, an unknown is resolved, or an owner decision is made.
Authority: Point-in-time register (proposal). Durable decisions go to `docs/architecture/DECISIONS.md`.

Prepared by an AI agent (Claude Code).

## 1. Confirmed risks

| ID | Risk | Evidence | Severity | Mitigation | Task |
|---|---|---|---|---|---|
| R-01 | Credentials committed and pushed (football-data token, cron secret; possible Bearer token in a doc) | `.claude/settings.local.json` tracked (5 token-bearing lines); same file with token lines in `origin/main` commits `b72c46e`, `b1a4ef0`, `c696095`; `docs/deployment/DATA9_PRODUCTION_VERIFY.md:294` | **Critical** | rotate (owner), untrack; decide on history rewrite | O-01, G-01 |
| R-02 | Unauthenticated admin pages and debug/analytics endpoints expose KV, config, GA4 data, spend provider quota | `admin/performance/page.tsx:9`; `debug/match-537425-trace`; `analytics/summary`; `authority-compare:23-25` | High | remove / Bearer-only | G-05 |
| R-03 | League fixtures/results, team matches, H2H have no writer → empty pages | `IMPLEMENTATION_ROADMAP.md` DEP-2; cache matrix 02 §4 | High (product) | ingest tasks | D-01 |
| R-04 | Page renders call providers (live almost always; match/team on miss) | 02 §5; live written `ex: 30` by */15 writer (`refresh.ts:434`) | High (quota/cost) | KV-only render | D-02 |
| R-05 | One 403 suspends all background refresh for 1 h (global rate-safe latch); WC standings request is documented to 403 | `football-data.ts:148`, `refresh.ts:271`, `prewarm/worldcup.ts:461`, `api.ts:569` | High (if it fires) | per-endpoint latch; drop WC standings | D-01, D-04 |
| R-06 | api-football failover queries with football-data ids → wrong team/match possible | `api-football.ts:512-515` | Medium | FD-only for launch | D-02 |
| R-07 | Preview shares production KV/secrets | DEP-0.2 report | High (blocks validation) | separate preview project | O-04 |
| R-08 | Canonical host conflict (apex in code, www per docs + workflows) | `layout.tsx:19`; 122 literals; `CANONICAL_MAP.md` | High (SEO) | one host constant + redirect | O-02, G-06 |
| R-09 | Critical advisory in `next` 16.2.7; high in sharp/postcss/nanoid/source-map-js | `npm audit` | High | patch | G-03 |
| R-10 | Lint toolchain broken | `npm run lint` failure | Medium | flat config | G-02 |
| R-11 | Rebuild branch only on one machine | 23 commits ahead, no remote branch | High (loss) | push branch (approval) | O-05 |
| R-12 | No consent management with AdSense wired | no CMP code | High if ads run in EEA/UK | CMP before ads | S-03 |
| R-13 | Newsletter unsubscribe promised but absent | `terms/page.tsx:100`; no route | Medium (legal/trust) | hide signup or implement | S-04 |
| R-14 | WC duplicate URLs + pre-tournament copy + wrong team sitemap | 01 §5 | Medium (SEO) | consolidation | M-04 |
| R-15 | Match page says "LIVE … real time" contrary to the data contract | `match/[id]/page.tsx:101-128,288` | Medium | rebuild | M-01 |
| R-16 | Large dead/debug code surface (~23K lines) slows change and hides risk | 02 §3 | Medium | staged removal | M-07, R4–R10 |
| R-17 | `tsc` rewrites tracked `tsconfig.tsbuildinfo` | observed during this audit (restored) | Low | untrack | G-01 |

## 2. Unknowns

| ID | Unknown | Why it matters | How to resolve | Status |
|---|---|---|---|---|
| U-01 | Per-route ISR writes behind 364K | sizing D-07, plan choice | Vercel Usage | **BLOCKED** (owner) |
| U-02 | Upstash command volume and plan | KV quota exhaustion was seen at 500K | Upstash console | **BLOCKED** |
| U-03 | How often the 1-hour latch actually fires in production | R-05 severity | Vercel logs `[PROVIDER_DISABLED]`, `rate-safe` | **BLOCKED** |
| U-04 | Whether leaked credentials are still valid | R-01 urgency | owner checks / rotates | **BLOCKED** |
| U-05 | Real traffic, Search Console coverage, which WC URLs earn clicks | which WC families to keep | GSC + GA4 | **BLOCKED** |
| U-06 | Core Web Vitals of current production | targets baseline | PSI/CrUX | UNKNOWN |
| U-07 | football-data.org terms for ad-supported use; free-plan delay | legality + "In play" labelling | provider terms / paid plan | UNKNOWN |
| U-08 | Vercel Hobby commercial-use restriction applies (INFERRED from plan description) | ads on Hobby | owner confirms with Vercel terms | UNKNOWN |
| U-09 | Whether any external monitor (e.g. UptimeRobot) calls tombstone/debug routes | safe removal | owner | UNKNOWN |
| U-10 | Populated-state rendering of new pages | visual QA | preview | **BLOCKED** (O-04) |

## 3. Owner decisions required

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| OD-1 | Approve the architecture direction: **simplify, not rebuild** (ingest-only provider access, KV-only pages, retire WC pipeline + debug framework, rebuild match/team pages) | Approve | D-01…, M-01… |
| OD-2 | Canonical host | `www.goalradar.org` | G-06, S-01 |
| OD-3 | Hosting plan | Vercel Pro (~US$20/month per seat, INFERRED) | launch with ads |
| OD-4 | Preview isolation | separate Vercel project + Upstash DB | L-01 |
| OD-5 | Rotate secrets; rewrite git history or accept rotation only | rotate now; history rewrite optional (repo visibility decides) | — |
| OD-6 | Push the rebuild branch to `origin` for backup | yes (no merge) | — |
| OD-7 | MVP excludes predictions/H2H/lineups/newsletter/push; ads at launch only with CMP | approve | M-06, S-03, S-04 |
| OD-8 | Data plan: stay on football-data free plan for launch | yes, with "In play / delayed" honesty; revisit after traffic | — |
| OD-9 | Amend ADR-006 / ADR-010 ("backend reused unchanged") and ADR-008 (unauthenticated admin) | supersede with new ADRs once OD-1 approved | doc authority |

## 4. Documentation conflicts found (not changed by this audit)

| Document | Stale statement | Recommended correction |
|---|---|---|
| `docs/PROJECT_CONTEXT.md` §1/§3 | admin "unauthenticated MVP tools"; data-flow diagram shows pages → provider | update after OD-1 |
| `docs/architecture/DECISIONS.md` ADR-006, ADR-008, ADR-010 | backend reused unchanged; admin unauthenticated | new superseding ADRs after OD-1 |
| `docs/business/REVENUE_READINESS.md` | "World Cup 2026 route surface is the primary organic growth engine" | year-round leagues per ADR-010 |
| `docs/deployment/OPERATIONS.md` §Vercel/§Cron | implies Vercel cron; actual schedules are GitHub Actions | correct |
| `docs/product/DESIGN_SYSTEM.md` | lists `PageHeader`, `Skeleton` that do not exist | correct |
| `docs/product/PAGE_SPECIFICATIONS.md` | homepage uses `getLiveSnapshotPageSafe` (code: `getHomeLive`) | correct |
| `src/app/sitemap.ts:294` comment | nested WC results "301-redirects" (no such redirect) | fix in M-04 |

## 5. Production risks of the plan itself

- Removing render-time provider fallback makes freshness depend on the ingest schedule (GitHub Actions minimum 5 min, not punctual). Accepted: labelled honestly; faster scheduling is a later paid option.
- WC consolidation can lose long-tail rankings for retired pages; mitigated by 308 to the closest intent and by checking GSC clicks first (U-05).
- Disabling workflows and rotating secrets are production actions (Category C) — owner executes.

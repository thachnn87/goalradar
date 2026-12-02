# 05 — Launch Roadmap

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the owner approves the plan or a milestone completes.
Authority: Proposal. Task detail lives in `08-IMPLEMENTATION-BACKLOG.md`; live state in `.ai/CURRENT_SPRINT.md`.

Prepared by an AI agent (Claude Code). Effort is INFERRED.

## 1. Order of work

The brief's stages are kept, but **Stage 3 data reliability runs before Stage 2 validation**: rebuilt match/team pages cannot be verified while their data has no writer.

| Milestone | Tasks | Effort | Gate to next |
|---|---|---|---|
| M0 Owner unblock | O-01 rotate secrets, O-02 host, O-03 plan/terms, O-04 preview project, O-05 push backup | owner, ~1 d | secrets rotated; preview isolated |
| M1 Foundation | G-01 hygiene, G-02 lint, G-03 `next` patch, G-04 CI, G-05 security cut, G-06 `SITE_URL` | ~3.75 d | CI green; no unauth data routes |
| M2 Data | D-01 ingest, D-02 KV-only render, D-03 freshness, D-04 retire WC pipeline, D-07 ISR alignment | ~7.75 d | 0 render-path provider calls; every read key has a writer |
| M3 MVP pages | M-01 match, M-02 team, M-03 basics, M-04 WC consolidation, M-05 legal, M-06 predict noindex | ~8.25 d | contract tests + visual QA on preview |
| M4 SEO + revenue | S-01 sitemaps, S-02 schema, S-03 CMP/ads, S-04 hide incomplete CTAs | ~2.25 d | validators clean |
| M5 Release | L-01 preview validation, L-02 perf, L-03 security, L-04 deploy | ~2.5 d + monitoring | 72 h post-launch review |

**Launch blockers (P0):** O-01…O-05, G-01…G-06, D-01…D-04, D-07, M-01…M-03, S-01, L-01…L-04.
**After launch:** D-05, D-06 (if not done), M-04 (can ship P1 within 2 weeks), M-07 cleanup, S-02…S-05, GROWTH-001, search, docs archive, paid data plan evaluation.

## 2. Acceptance criteria (Phase F)

**Build and code**
- `next build` PASS on CI; `tsc` errors only the 2 baseline errors at `knockout-graph.test.ts:144` (or fixed separately); lint 0 errors; jest all green, count ≥ current 459 minus deliberately removed tests (each removal justified).
- No broken imports; no unused runtime dependency.

**Data**
- No fabricated fixtures or scores (frozen WC + provider data only).
- Status mapping: SCHEDULED/TIMED → "Upcoming", IN_PLAY/PAUSED → "In play" (never "Live"), FINISHED → final score.
- Competition and team ids consistent across feeds (FD ids only).
- Kickoff times rendered in the user's time zone with an explicit zone label.
- Every list shows freshness; LKG labelled "Last known"; outage never renders an empty "no matches" state.

**SEO**
- No noindex on intended public pages; noindex on filtered/param pages, predict, admin.
- Single host; canonical = self for kept URLs; sitemap lists only 200-status canonical URLs.
- All retired URLs 308 single-hop (crawl of old sitemap: 0 × 404).
- Rich Results Test passes for SportsEvent and BreadcrumbList on match pages.

**Performance targets** (to be measured on preview; none are claimed met)
- Mobile LCP < 2.5 s, CLS < 0.1, INP < 200 ms (p75 field data after launch; lab Lighthouse ≥ 85 performance on 10 key URLs).
- TTFB for ISR hits < 200 ms.
- Client JS per route < 150 KB gzipped for core pages.
- Images via `next/image`, crests sized.
- Provider calls/day = schedule-bound (≈ 10 × runs/day), 0 from renders.
- ISR writes estimate < 150K/month after D-07, verified against Vercel Usage 7 days post-launch.
- KV commands within plan with ≥ 30 % headroom (measured in Upstash).

**Security**
- No secret in repo working tree; leaked values rotated (history rewrite is an owner decision).
- Cron and remaining debug routes: Bearer header only, fail closed.
- Admin removed or authenticated.
- Preview has no production KV or keys.

## 3. Preview validation checklist (L-01)

1. Preview env scan: no production KV URL/token, no production FD key, GA/Ads unset.
2. Manual ingest run with preview `CRON_SECRET` → task outcomes SUCCESS; KV keys populated with `fetchedAt`.
3. Upstash `EVAL` lock release works; concurrent run rejected.
4. Visual QA of 10 URLs on mobile + desktop: `/`, `/live`, `/fixtures`, `/results`, `/league/premier-league`, its fixtures/results tabs, one match, one team, `/world-cup-2026`.
5. `X-Robots-Tag: noindex` on preview responses.
6. Lighthouse + Rich Results on the same URLs.

## 4. Post-launch (first 72 h)

- Orchestrator outcome per run (GitHub Actions) — 0 critical failures.
- Search Console: sitemap fetched, no spike in 404/redirect errors.
- Vercel Usage: ISR writes/day, function invocations; Upstash commands/day.
- Rollback: Vercel instant rollback to the previous production deployment. Before launch, confirm that rollback target was deployed after the O-01 secret rotation; otherwise it may carry rotated (invalid) credentials (INFERRED — Vercel env values are bound per deployment).

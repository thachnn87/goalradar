# UX Audit — pre-PRODUCT-002 frontend

Status: Historical baseline (audit of `f8d1672`, 2026-11-25)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Do not update; superseded findings are tracked in `IMPLEMENTATION_ROADMAP.md`.
Authority: Evidence for PRODUCT-002 decisions.

## Repository state at audit

- Repo `C:\dev\goalradar`, branch `feature/goalradar-platform-rebuild`, HEAD `f8d1672`, tree clean.
- ORCH-001 commits present: `2cf1de8`, `54d7f4b`, `d8e8ab0`, `f8d1672` on top of baseline `832d0a0`. Not pushed, not deployed.
- Baseline gates: jest **207/207**; `tsc --noEmit` **2 pre-existing errors** in `src/lib/__tests__/knockout-graph.test.ts:144`; `next build` PASS.
- Stack: Next.js 16 App Router, React 19, Tailwind 3, Vercel KV, Jest (node env, ts-jest). No component-testing library.
- Note: the OneDrive working copy (`…/OneDrive…/projects/goalradar`, branch `fix/wc-knockout-schedule-dates`) has **no commits** and a 958-file staged tree; it is the retired copy referenced in `CURRENT_SPRINT.md` and was not modified.

## Findings (severity: H/M/L)

| # | Area | Finding | Sev |
|---|---|---|---|
| 1 | Identity | Homepage hero, nav ("🏆 World Cup 2026" pinned first), metadata and copy were World Cup-centric four months after the final. | H |
| 2 | Data honesty | `/standings` showed **"<League> — Off Season … The current season has concluded"** whenever the table was missing (cache miss, provider 403, KV quota exhaustion) — mid-season. | H |
| 3 | Data honesty | `/standings` with no parameter redirected to the World Cup standings. | H |
| 4 | Data honesty | Pulsing red "LIVE" badges on free-tier data that the provider documents as delayed. | M |
| 5 | Navigation | Desktop nav squeezed into mobile (labels shortened to "WC26"); no mobile-specific pattern, no skip link. | M |
| 6 | IA | No fixtures-by-date, no results page, no leagues hub; `/schedule` mixed WC countdown with league fixtures; competition pages at `/competition/PL` (code, not name). | M |
| 7 | Design | Hard-coded `gray-9xx`/yellow classes across ~70 files; no tokens; heavy emoji iconography; qualification-zone colours applied to every table regardless of competition rules. | M |
| 8 | A11y | Status conveyed by colour/animation only; tables without captions/abbr; no reduced-motion handling. | M |
| 9 | Data path | `readKVOnly` drops `fetchedAt` and MAIN-vs-DR provenance; empty reads can't be told apart from failures (see `DATA_DISPLAY_CONTRACT.md` DEP-1). | M |
| 10 | Data coverage | The orchestrator refreshes league **standings**, **today** and **live** feeds only; per-league upcoming/recent feeds (`/competitions/{code}/matches?...`) are never refreshed by cron, so league fixtures/results depend on stale DR copies or are empty (DEP-2). | H |
| 11 | Perf | Homepage did ~10 WC data reads + knockout VM per render; many client islands on WC pages. | L |

## Route inventory

See `INFORMATION_ARCHITECTURE.md` §Route inventory for every route with KEEP / REDESIGN / REBUILD / MERGE / REDIRECT / REMOVE classification.

# Implementation Roadmap — PRODUCT-002

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when a sprint starts, lands, or changes scope.
Authority: Sprint plan for the transformation. Live sprint state is mirrored in `.ai/CURRENT_SPRINT.md`.

Branch: `feature/goalradar-platform-rebuild` (local only; nothing pushed or deployed). ORCH-001 commits untouched.

| Sprint | Scope | Status | Commit(s) |
|---|---|---|---|
| UX-001 | Tokens, header, mobile tab bar, footer, primitives, data contract helpers | **DONE** | `3ba1bae` |
| UX-002 | League-first homepage | **DONE** | `24dc291` |
| UX-003 | Live, Fixtures, Results; `/schedule` → `/fixtures` | **DONE** | `33c9314`, `bd7c43a` |
| UX-004 | League Center (5 tabs × 6 leagues), `/leagues`, `/standings` hub, `/competition` → `/league` | **DONE** | `e6596d8` |
| SEO-001 | Sitemap for new families (metadata/canonical/JSON-LD shipped with each page) | **PARTIAL** | `50da43f` — host (www vs apex) alignment open |
| DOCS | Product docs + governance | **DONE** | this commit |
| UX-005 | Team Center + Match Center redesign on tokens | TODO | — |
| UX-006 | WC archive copy (historical tense), retire pre-tournament CTAs, legacy component removal, enable light theme toggle | TODO | — |
| PERF-001 | `React.cache` match pool, bundle audit, Lighthouse on preview deploy | TODO | — |
| GROWTH-001 | Favourite leagues/teams (localStorage), recent browsing, reminders | TODO | — |

## Blocking dependencies before production

1. **DEP-2** (orchestrator refresh of league upcoming/recent feeds) — otherwise league fixtures/results pages are empty in production. Touches ORCH-001 files → owner approval after ORCH-001 review.
2. **ORCH-001 gates** (unchanged): Upstash `EVAL` release verification, semantic outcome check in GitHub Actions, Vercel plan, fail-closed lock behaviour under KV exhaustion.
3. **KV quota** (`ERR max requests limit exceeded`) — page-safe reads degrade to "unavailable" honestly, but the site is empty while it lasts.
4. Owner decision on canonical host and football-data.org commercial terms.
5. Preview deployment with real KV data + visual QA of populated states (not possible locally: no KV credentials in this checkout).

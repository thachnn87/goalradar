# 08 — Implementation Backlog

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a task is approved, started, completed or re-scoped.
Authority: Proposed backlog. Live task state stays in `.ai/CURRENT_SPRINT.md`.

Prepared by an AI agent (Claude Code). Effort in engineering days (INFERRED). Approval: **A** = safe/reversible (may proceed inside an approved batch), **B** = architectural (owner approves scope first), **C** = production-impacting (owner executes or explicitly approves each action).

Every code task ends with: jest, `tsc` (only the 2 baseline errors allowed), lint (once G-02 lands), build, frozen checksum `c9498255…54aab`, `git diff` review, docs update. Rollback for code tasks = `git revert` of the task commit unless stated.

## Stage 0 — Owner actions (no code)

| ID | P | Description | Effort | Acceptance | Approval |
|---|---|---|---|---|---|
| O-01 | P0 | Rotate football-data key(s) and `CRON_SECRET` (and any Bearer token in `DATA9_PRODUCTION_VERIFY.md`); update Vercel + GitHub secrets | 0.5 d | old values rejected by provider/routes | C (owner) |
| O-02 | P0 | Choose canonical host (recommend `www`) | — | decision recorded as ADR | owner |
| O-03 | P0 | Choose hosting plan (recommend Vercel Pro) and confirm football-data.org terms for an ad-supported site | — | decision recorded | owner |
| O-04 | P0 | Create preview project + separate Upstash DB (DEP-0.2 Option 1) | 0.5 d | preview env shares no secret/KV with prod | C (owner) |
| O-05 | P0 | Approve pushing `feature/goalradar-platform-rebuild` to `origin` (backup) | — | remote branch exists | C |
| O-06 | P1 | Pull Vercel Usage ISR writes by route + Upstash command volume | 0.25 d | numbers in 06 register | owner |
| O-07 | P1 | AdSense publisher + slot IDs; choose CMP (e.g. Google Funding Choices) | — | IDs available | owner |

## Stage 1 — Foundation

| ID | P | Description | Scope | Deps | Effort | Acceptance | Tests | Rollback | Approval |
|---|---|---|---|---|---|---|---|---|---|
| G-01 | P0 | Repo hygiene: untrack `.claude/settings.local.json`, `build.log`, `tsconfig.tsbuildinfo`, `deploy*.txt`; add to `.gitignore` | git index + `.gitignore` | O-01 in parallel | 0.25 d | files untracked; local copies preserved | `git ls-files` | revert | A (history rewrite is **not** included; owner decides) |
| G-02 | P0 | Restore lint: ESLint 9 flat config, `eslint-config-next` 16, `lint` script → `eslint .` | config + package files | — | 0.5 d | `npm run lint` exits 0 or lists real findings | CI | revert | B (package files) |
| G-03 | P0 | Patch `next` (critical advisory) + `npm audit fix` non-major | package files | G-02 | 0.5 d | `npm audit --omit=dev` no critical/high fixable | full suite + build | revert lockfile | B (package files) |
| G-04 | P0 | CI workflow on PR: test, tsc, lint, build, frozen checksum | `.github/workflows/ci.yml` | G-02 | 0.5 d | PR shows green checks | — | delete workflow | B |
| G-05 | P0 | Security cut: remove R3 unauth routes; admin pages removed or Bearer-protected via `proxy.ts`; secrets only in `Authorization` header | `src/app/api/debug/*`, `src/app/admin/*`, auth helper | — | 1 d | no unauthenticated route returns KV/provider/GA data; tests for auth helper | auth unit tests | revert | B |
| G-06 | P0 | One `SITE_URL` constant (host per O-02) replacing 57 constants / 122 literals | `src/lib/site.ts` + call sites | O-02 | 1 d | grep finds no hard-coded host; sitemap/robots/canonicals agree | snapshot test of canonical builder | revert | A after O-02 |

## Stage 3 — Data reliability (critical path; precedes Stage 2 validation)

| ID | P | Description | Scope | Deps | Effort | Acceptance | Tests | Rollback | Approval |
|---|---|---|---|---|---|---|---|---|---|
| D-01 | P0 | **Ingest task list** (DEP-2 + latch fix): add league upcoming/recent tasks; live TTL ≥ 3× cadence and only in in-play window; per-endpoint rate-safe (403 on one endpoint never suspends others); remove `standings-wc` and WC feed tasks while archived | `refresh.ts`, `orchestrator/route.ts`, `orchestrator-tasks.ts`, `rate-safe.ts` | — | 2.5 d | every page-read key has a writer; run makes ≤ 10 FD calls; 403 isolation test passes | orchestrator route tests, new rate-safe tests | revert | **B** |
| D-02 | P0 | **KV-only rendering** (DEP-0.2C): `readKVOnlyWithMeta` for standings/fixtures/results/team; remove provider fallback from live-cache, `getTeamCached`, `buildSnapshot`, `/api/live-score`; FD skipped when key unset | `api.ts`, `live-cache.ts`, `kv-cache.ts`, `manager.ts`, `match-snapshot.ts`, `live-score` | D-01 | 2 d | render-path test: provider mocks never called for `/`, `/live`, `/fixtures`, `/results`, league tabs, match, team with empty KV; build shows 0 `[PROVIDER_CALL]` | new render tests | revert | **B** |
| D-03 | P0 | Freshness labels everywhere (Current / Updated / Last known / Unavailable; "no matches" only when fresh) | `data-status`, `match-freshness`, league/fixtures/results pages | D-02 | 1 d | each list surface shows age; EMPTY_VALID vs UNAVAILABLE distinct | unit tests | revert | A |
| D-04 | P0 | Retire WC background pipeline: `wc-seed`, authority write, revalidation task; gate matches-tomorrow + predictions on frozen data; legacy fd-id WC match URLs → 308 to frozen FIFA-id URL | orchestrator, `authority-cache` callers, `next.config.ts`/match route | D-01 | 2 d | no WC provider call in a run; all 104 WC matches reachable; legacy URLs 308 single hop | WC guard, dep01 SEO tests, new redirect test | revert | **B** |
| D-05 | P1 | Remove jobs + workflows: health-archive, drift-scan, repair-enrichment (workflow disable = C) | workflows, routes | D-04 | 0.5 d | only orchestrator workflow scheduled | — | re-enable | B + C |
| D-06 | P1 | Monitoring: `/api/health` (Bearer) with per-key age; uptime ping; cron outcome gate already in workflow | new route | D-02 | 0.5 d | health shows ages; alert on FAILED critical task | unit | revert | A |
| D-07 | P1 | ISR alignment: league pages `revalidate` 900, `/` and `/live` 300 (or 120 if owner prefers), predict 86400 | page exports | D-01 | 0.25 d | route table matches; ceiling estimate recalculated | route-interval test (like dep02b) | revert | A |

## Stage 2 — Core MVP

| ID | P | Description | Deps | Effort | Acceptance | Tests | Approval |
|---|---|---|---|---|---|---|---|
| M-01 | P0 | **Match Center rebuild** on `ui/*` (400–600 lines), KV-only, same URL/canonical/JSON-LD; "In play" wording; no empty H2H/form sections | D-02 | 3 d | data-contract rules pass; same metadata keys; Lighthouse mobile ≥ 85 on preview | render tests (scheduled, in play, finished, missing) | B (UX-005) |
| M-02 | P0 | **Team page rebuild** (crest, table row, next/last from league feeds, squad if present) | D-02 | 2 d | same URL/canonical; no empty sections | render tests | B (UX-005) |
| M-03 | P0 | 404, root `error.tsx`, favicon/icons, default OG image | — | 0.5 d | Lighthouse SEO ≥ 95; OG preview valid | — | A |
| M-04 | P1 | WC archive consolidation (~12 families, 308s, historical tense, venues placeholder fixed, sitemap/2 from frozen 48 nations) | D-04 | 2 d | no 404 for any old WC URL (crawl list); one canonical per intent | redirect + sitemap tests | B (UX-006, SEO) |
| M-05 | P1 | Legal pages restyle; remove unsubscribe promise or implement it | — | 0.5 d | copy matches behaviour | — | A |
| M-06 | P1 | `/predict/*` noindex + out of sitemap; slug redirect 308 | — | 0.25 d | robots meta present | test | A |
| M-07 | P1 | Remove legacy components and unused modules (R9–R12) | M-01, M-02, M-04 | 1.5 d | build green; LOC reduced; no dead imports | full suite | A (pure deletion of unreachable code) / B for modules |

## Stage 4 — SEO and commercial

| ID | P | Description | Deps | Effort | Acceptance | Approval |
|---|---|---|---|---|---|---|
| S-01 | P0 | Sitemaps: kept URLs only, archive `yearly` + fixed lastmod, host from `SITE_URL` | G-06, M-04 | 0.5 d | sitemap validator clean; no redirected URL listed | A |
| S-02 | P1 | Structured data check (SportsEvent, SportsTeam, BreadcrumbList) on rebuilt pages | M-01, M-02 | 0.5 d | Rich Results Test passes on preview | A |
| S-03 | P1 | CMP + Consent Mode v2; AdSense real IDs; `ads.txt`; ads only on content pages | O-07 | 1 d | no ad/GA request before consent in EEA; ads render on preview test IDs | B |
| S-04 | P1 | Hide newsletter + push CTAs until complete (or finish unsubscribe + sender) | — | 0.25 d | no broken promise | A |
| S-05 | P2 | Affiliate: keep inert; disclosure stays | — | 0 | — | — |

## Stage 5 — Release

| ID | P | Description | Deps | Effort | Acceptance | Approval |
|---|---|---|---|---|---|---|
| L-01 | P0 | Preview validation: real ingest run against preview KV, Upstash `EVAL` lock release, visual QA mobile/desktop, noindex header | O-04, Stage 1–3 | 1 d | checklist in 05 §3 all PASS with evidence | C (preview only) |
| L-02 | P0 | Performance: Lighthouse/PSI on 10 key URLs; JS bundle per route | L-01 | 0.5 d | targets in 05 §2 | A |
| L-03 | P0 | Security review of the diff (auth, secrets, headers) | L-01 | 0.5 d | no open P0 | A |
| L-04 | P0 | Production deploy (merge to `main`) + post-launch checks (cron outcome, 10 URLs, sitemap fetch, Vercel usage after 72 h) | all P0 | 0.5 d + monitoring | 05 §4 | **C** |

**P0 critical-path total ≈ 20–23 engineering days** (+ owner actions), i.e. roughly 4–5 calendar weeks for one engineer with review gaps.

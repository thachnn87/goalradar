# DEP-0.2B — Independent Review of the ISR Remediation (`b81fa25`)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the findings below are actioned or Vercel per-route usage data becomes available.
Authority: Point-in-time review. Lower authority than `.ai/CURRENT_SPRINT.md`.

Prepared by an AI agent (Claude Code). The same agent authored `b81fa25`, so this is a self-review run against an adversarial checklist rather than a truly independent one; the owner should weigh it accordingly. Read-only: no code, documentation (other than this report), commits, KV, provider, cron, workflow, revalidation, prewarm or Vercel action.

## 1. Baseline

| Check | Result | Evidence |
|---|---|---|
| Repository | `C:\dev\goalradar` | `git rev-parse --show-toplevel` → `C:/dev/goalradar` |
| Branch | `feature/goalradar-platform-rebuild` | `git branch --show-current` |
| HEAD | `b81fa25` | `git rev-parse --short HEAD` |
| Parent / ancestry | `b81fa25^ = 4378835`; 1 commit since baseline | `git rev-list --count 4378835..HEAD` → 1 |
| Working tree | clean (before and after validation) | `git status --porcelain` → 0 lines |
| Frozen dataset + package files | unchanged | `git diff --quiet 4378835 HEAD -- src/data/wc-2026-frozen package.json package-lock.json` |

## 2. Scope

41 files, +632/−35 (`git diff --stat 4378835 HEAD`):

- 30 WC route files: one line each (`export const revalidate`), except `matches-today` (+gate, 6 lines) and `watch-live` (+gate, 7 lines).
- `src/components/WCTeamPageContent.tsx` (live-feed gate), `src/app/api/cron/orchestrator/route.ts` (revalidation skip), `src/lib/orchestrator-tasks.ts` (new reason).
- Tests: `src/lib/__tests__/dep02b-wc-archive-isr.test.ts` (new), `src/lib/__tests__/orchestrator-route.test.ts` (+gate mock, +3 tests).
- Docs: `.ai/CHANGELOG.md`, `.ai/CURRENT_SPRINT.md`, `.ai/HANDOFF.md`, `docs/ORCHESTRATOR_DURABILITY.md`, plus the DEP-0.2 and DEP-0.2A reports (first committed here).

Code diff outside the revalidate lines (reviewed line by line): 3 gate expressions, 3 imports of `WC_2026_HISTORICAL_AVAILABLE`, 1 orchestrator ternary branch, 1 union member. No metadata, canonical, sitemap, alias, provider, cache, KV or DR code changed. **No unrelated modifications.**

## 3. Findings ranked by severity

No High findings. Nothing in `b81fa25` is incorrect.

| # | Severity | Finding | Evidence | Introduced by `b81fa25`? |
|---|---|---|---|---|
| F1 | **Medium** | **The commit only reduces the WC share. The largest remaining ISR upper bound is non-WC and unchanged.** League tabs (30 pages × 5 min) ≤ 259 200/month and `/` (1 min) ≤ 43 200/month. If the reported 364K was driven by league pages, this commit does not fix it. | §8; build route table | No (scope) |
| F2 | **Medium** | **The DEP-0.2A on-demand estimate was understated.** It assumed all WC tasks refresh in phase (≤ 48 runs/day → 126 720/month). Five independent WC tasks each throttled at 30 min (`orchestrator/route.ts:121`) can leave at least one WC task `OK` in every 15-min run. The true upper bound is 88 × 96 × 30 = **253 440** invalidations/month. Corrects `DEP-0.2A-PROVIDER-ISR-AUDIT.md` §3.3 and §9. | `orchestrator/route.ts:519`, `refresh.ts:300-303` | Doc error in DEP-0.2A |
| F3 | **Medium** | **Unnecessary provider work for the archived tournament remains in background jobs.** (a) The `authority-cache` task runs `coldRebuild` every orchestrator run (`authority-cache.ts:422`). The rebuild calls `getWCLiveMatches()` (`:323`), which reaches the provider whenever the 30 s live key written earlier in the same run has expired. Likely in runs longer than 30 s, but **not verified without production logs**. (b) The `wc-finished` and `wc-recent` feeds have no page consumer while archived (§6). (c) 3 build-time `[PROVIDER_CALL] getLiveMatches()` remain (authority cold rebuild at build). | build log (3 calls); grep §6 | No (pre-existing; deliberately out of scope) |
| F4 | **Medium** | **Legacy football-data-id WC match pages can still trigger FD / API-Football / ESPN calls from a page render.** Two triggers: a snapshot miss → `buildSnapshot` → `getMatchDetail` (`match-snapshot.ts:495`) plus enrichment (`:539`, `:544`); and the SELF-HEAL rebuild of a FINISHED snapshot with goals = 0, under a 30-min lock per match (`:752-775`). Whether bulk-seeded snapshots (no goals) keep re-triggering SELF-HEAL depends on the downgrade guard (`:308-320`) and was **not verified**. | source | No (pre-existing, R10 in DEP-0.2A) |
| F5 | Low | **The 88-path invalidation still has one other path while archived:** `POST /api/revalidate` with an empty body calls `revalidateWCPaths` (`src/app/api/revalidate/route.ts:62-63`). It needs `REVALIDATE_SECRET`. No workflow or scheduled caller was found; only the manual script `scripts/data14b_revalidate.mjs`. | grep of `.github`, `scripts`, `src` | No |
| F6 | Low | **Docs record the change as uncommitted although it is committed in `b81fa25`:** `.ai/CURRENT_SPRINT.md:24` ("IMPLEMENTED, NOT COMMITTED"), `.ai/HANDOFF.md:9`, `.ai/CHANGELOG.md:16`, `docs/ORCHESTRATOR_DURABILITY.md:222`, `docs/reports/DEP-0.2A-PROVIDER-ISR-AUDIT.md:262`. | grep | **Yes** (docs only) |
| F7 | Low | **Test weaknesses.** (a) The three live-gate tests are source-regex scans, not behavioural renders; a refactor could keep the text and break the gate, or the reverse. (b) `revalidateOf` returns `null` and silently passes for a non-literal `revalidate` (e.g. `60 * 60`). All current WC files use literals; `world-cup-2026/team/[slug]` has none and is fully static. (c) The orchestrator tests now mock the gate, so they no longer exercise the real `WC_2026_HISTORICAL_AVAILABLE` value. That value is covered separately by the dep02b test and `wc-frozen-gate.test.ts`. | test sources | **Yes** |
| F8 | Low | **Pre-existing freshness claims no longer match behaviour:** metadata/copy "updated every minute" (`world-cup-2026/matches-today/page.tsx:26`); "real-time score updates" (`world-cup-2026/results/page.tsx:27`); FAQ "updates standings every 5 minutes" (`world-cup-2026-standings/page.tsx:86`, outside the frozen ternary); sitemap `changeFrequency: 'always'/'hourly'` with `lastModified: new Date()` for WC pages (`src/app/sitemap.ts:91,232-290`). The sitemap signal invites crawling of pages that now change at most daily; crawls cannot cause more than 1 regeneration/page/day. | source | No (UX-006 / SEO copy) |
| F9 | Info | Daily pages still compute `today` (e.g. `world-cup-2026/page.tsx:127-135` "Today"/"Tomorrow" headings, `world-cup-2026-results/page.tsx:95`). All 104 matches are FINISHED, so no heading or bucket depends on the date. JSON-LD `dateModified` on daily pages may lag ≤ 1 day; on the three hourly pages ≤ 1 h. | source | Accepted trade-off |
| F10 | Info | `/api/debug/revalidation` will show a growing `secondsSinceLastRun`. No alerting consumer was found (only the debug route reads `loadRevalidationRecord`). | `src/app/api/debug/revalidation/route.ts:60-70` | Yes (expected) |

## 4. Route-by-route ISR review

**Method.** Source values were compared against the **build route table** of two local builds: `4378835` (DEP-0.2 run) and `b81fa25` (this review). Both had no env, KV or provider keys. The tables were normalised to `mode route revalidate expire` (80 non-API rows each) and diffed.

**Build output (verified):**

- **Exactly 30 rows changed. Only the Revalidate column differs.** The mode symbol (`○` static/ISR, `●` SSG) is identical on every changed row. No route became dynamic (`ƒ`) or lost ISR.
- All 50 unchanged rows, including `/` (1m), `/league/[slug]/*` (5m), `/leagues` (10m), `/[alias]` (1d) and all `ƒ` routes, are byte-identical.
- 385/385 static pages in both builds; `[Alias] … 104 WC fixture aliases generated (frozen dataset)` in both. Route set and alias set are deterministic. Page HTML still embeds build time (pre-existing `new Date()`), so rendered content is not byte-deterministic between builds. Unchanged by this commit.
- No `layout.tsx` exists under any WC route, and there is no fetch-level `revalidate` in WC pages (`fetchFromAPI` is dead code). The page literal is therefore the effective value, and the route table confirms it.

| Route | Before | After | Mode | Date-sensitive | Verdict |
|---|---|---|---|---|---|
| `/world-cup-2026` | 30s | 1d | ○ | Today/Tomorrow headings — no WC fixtures remain | PASS |
| `/world-cup-2026-bracket`, `/world-cup-2026/bracket` | 15m | 1d | ○ | no | PASS |
| `/world-cup-2026-groups`, `/world-cup-2026/groups`, `-standings` | 1h | 1d | ○ | no | PASS (F8 copy) |
| `/world-cup-2026-results`, `-schedule`, `/world-cup-2026/matches`, `/world-cup-2026/results` | 5m | 1d | ○ | classification only | PASS |
| `/world-cup-2026/[group]` (12) | 1h | 1d | ● | classification only | PASS |
| 6 country pages | 1m | 1d | ○ | no | PASS |
| `/final`, `/fixtures`, `/quarter-finals`, `/round-of-16`, `/round-of-32`, `/semi-finals`, `/third-place` | 15m | 1d | ○ | classification only | PASS |
| `/world-cup-2026/teams`, `/teams/[slug]` (60), `/venues/[venue]` (16) | 1h | 1d | ○ / ● | no | PASS |
| `/world-cup-2026/matches-today`, `/matches-tomorrow`, `/watch-live` | 1m | **1h** | ○ | yes (display date, `dateModified`) | PASS |

**Runtime behaviour (not verifiable locally).** On Vercel a page regenerates only when it is requested after its window, or after a `revalidatePath`. Each deployment starts with the build-time prerender. Whether Vercel counts build-time prerenders as ISR writes is **unknown**.

**Metadata, canonical, sitemap.** No `generateMetadata`, `alternates`, `robots` or sitemap code changed. Sitemap 4 (frozen WC URLs) and the alias route are untouched. Metadata is regenerated with the page, so metadata freshness follows the new interval; it is static for archived content.

## 5. Orchestrator review

- **Archive-active condition.** `WC_2026_HISTORICAL_AVAILABLE` (`src/lib/wc-frozen.ts:82`) is a module-load constant: `getFrozenWCTournament() !== null`, true only when the full freeze contract passes, including a checksum recompute. It reads repository data only; no env variable can toggle it. If the contract ever failed, the flag would be false and DATA-9 revalidation would resume. That is a safe default.
- **No accidental skip when inactive.** The new branch is the first arm of the ternary (`orchestrator/route.ts:523-527`). With the gate false, evaluation falls through to the unchanged `no_wc_task_succeeded` / `lock_lost` / run arms. Covered by the test "gate off (pre-archive behaviour) still revalidates" plus all pre-existing ORCH-001 tests, which now run with the gate mocked off.
- **Live refresh unaffected.** `live-matches` and `today-matches` are separate critical tasks in `buildTasks`. The change sits after all refresh phases and touches only the `revalidation` task.
- **Outcome semantics.** The task is `non-critical` / `SKIPPED`. `deriveRunOutcome` (`orchestrator-tasks.ts:103-111`) ignores non-critical SKIPPED, so the run stays `SUCCESS` and the header is `x-goalradar-outcome: SUCCESS`. The response body shows `revalidation: { skipped: true, reason: 'wc_archived_frozen' }` (`route.ts:635`). The workflow outcome gate keys on outcome / HTTP code, not task reasons (`scripts/cron-outcome-gate.cjs`). Semantically correct: nothing failed.
- **Other invalidation paths while archived.** `revalidateWCPaths` call sites: the orchestrator (gated) and `/api/revalidate` (F5, manual only). `revalidateTeamPage` / `revalidateGroupPage` have no callers. `revalidatePaths` is only reachable via `/api/revalidate` with an explicit list. `/api/revalidate/match/[id]` targets a dynamic route. **Result: no scheduled path remains; one manual path remains.**

## 6. WC provider dependency review

| Orchestrator task / job | KV key it keeps fresh | Readers while archived (non-debug) | Needed? |
|---|---|---|---|
| `wc-all-matches` | `/competitions/WC/matches` | `wc-seed` bulk read (`prewarm/worldcup.ts:184,244`); authority cold-rebuild fallback (`authority-cache.ts:333`) | **Yes, while `wc-seed` and legacy fd-id pages exist** — without it `wc-seed` calls `getAllMatches('WC')` itself (`prewarm/worldcup.ts:458-462`) |
| `wc-upcoming` | `…?status=SCHEDULED,TIMED` | authority cold rebuild | Marginal (empty after the final) |
| `wc-finished` | `…?status=FINISHED` | none (repair-enrichment and authority skip it since DEP-0.1; only `/api/debug/*` read it) | **No** |
| `wc-recent` | `…?dateFrom=<−30d>&dateTo=<today>` | `match-snapshot.ts:615` (`getRecentMatchesCached('WC')` for WC group context) | **No in practice** — the window has had no WC match since mid-August 2026 |
| `standings-wc` | `/competitions/WC/standings` | `WCTeamPageContent` (`getStandingsCached('WC')`, ungated); `/world-cup-2026` and `/groups` use frozen standings when archived | Partly — the country pages still read it |
| `wc-seed` | match-detail and snapshot keys | legacy fd-id `/match/[id]` pages (FIFA ids render `FrozenMatchDetail`, `match/[id]/page.tsx:2224`) | Yes, until legacy fd-id WC URLs are redirected or served from frozen data |
| `authority-cache` | `wc:authority:v1` | WC listing pages that are not frozen-gated | Probably reducible — calls `getWCLiveMatches` every run (F3) |
| `repair-enrichment` | — | — | Already a no-op while archived (DEP-0.1) |

**Snapshot lifetimes:** FINISHED > 50 h → 7 days (`match-snapshot.ts:128-133`); DR 30 days (`:85`). If `wc-seed` stopped, legacy fd-id snapshots would expire within 7 days. Requests would then fall to `buildSnapshot` → provider + enrichment (F4).

**Frozen surfaces confirmed provider-free:** `/[alias]` and sitemap 4 (frozen dataset, `dep01-wc-seo.test.ts`); FIFA-id `/match/[id]`; `/world-cup-2026` hub and `/groups` (frozen branches); results pages (frozen branches); now also the 6 country pages, `watch-live` and `matches-today` live reads.

**Conclusion.** Retaining `wc-all-matches` and `wc-seed` is necessary under the current architecture; DEP-0.2B was right not to gate them alone. `wc-finished` and `wc-recent` could be gated with no page impact. `standings-wc` could be gated once `WCTeamPageContent` uses frozen standings. A durable fix is to map legacy fd-id WC URLs to frozen FIFA ids (permanent redirect or a frozen renderer), which removes the need for `wc-seed` and the WC feeds. That needs an approved design: SEO-relevant URL change, mapping data and tests.

## 7. Regression test results (local, `b81fa25`, no env / KV / provider keys)

| Gate | Result |
|---|---|
| Jest (`npx jest --ci`) | **PASS** — 26 suites, 459/459, exit 0 |
| TypeScript (`npx tsc --noEmit`) | exit 2 — **only the 2 known baseline errors**, `src/lib/__tests__/knockout-graph.test.ts(144,58)` / `(144,81)` TS2345; no new errors |
| WC guard (`npm run check:wc-arch`) | **PASS** |
| Build (`npm run build`) | **PASS** — exit 0; 385/385 pages; 104 aliases; build-time `[PROVIDER_CALL]` = 3 (was 8 at `4378835`) |
| Working tree after validation | clean (`next-env.d.ts`, `tsconfig.tsbuildinfo` restored) |

**Regression surface:**

| Surface | How covered | Result |
|---|---|---|
| Homepage, `/live`, `/fixtures`, `/results` | source unchanged; route rows identical; DEP-0.1 freshness tests | PASS |
| League tabs | source unchanged; route rows identical (5m) | PASS |
| WC archive pages | route diff §4; frozen gates unchanged | PASS |
| WC country pages | live read gated; standings still read (F3/§6) | PASS |
| Aliases, sitemap 4 | unchanged code; `dep01-wc-seo.test.ts` | PASS |
| Cache / DR | no `kv-cache`, `live-cache` or `api` change | PASS |
| UTC date handling | F9; DEP-0.1 F4 tests | PASS |
| SEO metadata / internal links | no metadata or link changes; F8 copy pre-existing | PASS (with F8) |

**Not covered:** browser rendering (the preview tool serves the retired OneDrive checkout; no screenshots taken), and real Vercel runtime ISR behaviour.

## 8. Resource estimate and uncertainty

**Source-derived formula.** For each ISR route, the maximum time-based regenerations in a 30-day month is `pages × 2 592 000 / revalidate_s`. This assumes at least one request in every window. Computed from both build route tables, with dynamic-param counts taken from the build (`[alias]` 104, league tabs 6 each, `[group]` 12, `teams/[slug]` 60, `tv-schedule/[country]` 32, `venues/[venue]` 16, `watch-live/[country]` 7).

| Component | `4378835` | `b81fa25` |
|---|---|---|
| WC routes (time-based) | 603 630 | **7 230** (3 hourly × 720 + 169 daily × 30) |
| Non-WC routes (time-based): `/` 43 200, league tabs 259 200, `/leagues` 4 320, `/[alias]` 3 120 | 309 840 | 309 840 (unchanged) |
| **Time-based total** | **913 470** | **317 070** |
| Orchestrator WC invalidations (88 pages) | ≤ 253 440 (corrected, F2) | 0 |

**Assumptions:**

- Every window is requested. Real traffic and crawling are lower, so these are ceilings, not predictions.
- One regeneration = one ISR write. Vercel meters ISR writes in size units (8 KB per Vercel pricing docs; not verified for this account), so one regeneration of a large page plus its RSC payload may count several times.
- 30-day month.

**Overlap:** on-demand invalidations and time-based windows hit the same pages. The combined bound is not their sum, because one request regenerates once whatever the trigger. Per page: regenerations ≤ min(requests, windows + invalidations).

**Not included:**
- build-time prerenders per deployment (each push to a Git-connected branch creates a deployment);
- preview deployments;
- other projects in the team (the 364K is a **team-level** figure).

**Unavailable:**
- Vercel Usage ISR writes by route / project / deployment;
- the billing-period dates;
- request logs per route (crawler share);
- production orchestrator logs showing how often `revalidation` was `OK`.

**Conclusion.** The commit removes **≈ 596 000 of ≈ 913 000** time-based ceiling regenerations (−65 %) and **all** scheduled WC invalidations (≤ 253 440). **It is not established that the observed 364K writes came from these routes, nor that they are resolved.** The remaining ceiling, 317 070, is still above the 200K Hobby allowance and is dominated by league tabs (82 %). Confirmation requires per-route Usage data after deployment.

## 9. Verdict

| Gate | Result |
|---|---|
| A — Git and scope | **PASS** |
| B — ISR correctness (build output) | **PASS** — 30 interval-only changes, no mode change, intervals match source |
| B — ISR runtime behaviour | **BLOCKED** — no isolated preview, no Vercel usage data |
| C — Orchestrator skip | **PASS** — one manual path remains (F5, Low) |
| D — WC dependency handling | **PASS** for the commit (correct to retain `wc-all-matches` / `wc-seed`); unnecessary background provider work remains (F3, F4 — pre-existing) |
| E — Regression (local) | **PASS** — 459/459, build, guard; tsc baseline only |
| F — Resource claims | **PASS with correction** (F2); attribution of the 364K **BLOCKED** |
| Documentation accuracy | **FAIL (Low)** — F6 "uncommitted" wording |
| **Overall for `b81fa25`** | **PASS — correct and safe to keep; not proof of production ISR resolution** |

Production readiness is **not** claimed. The isolated preview remains BLOCKED (DEP-0.2).

## 10. Recommended next action (owner approval required for each)

1. **Docs-only fix** for F6 (5 "uncommitted" strings) and the F2 correction in `DEP-0.2A-PROVIDER-ISR-AUDIT.md` §3.3 / §9.
2. **Obtain Vercel Usage → ISR writes by route** for the current period, owner-executed. This decides whether league-tab intervals (F1) need attention before anything else.
3. **Proposal D** from DEP-0.2A (keyless short-circuit + live in-flight dedupe). Low risk; it also removes the 3 remaining build-time calls' network effect.
4. **A follow-up WC background cleanup, designed separately:**
   - gate `wc-finished` and `wc-recent` while archived;
   - switch `WCTeamPageContent` to frozen standings, then gate `standings-wc`;
   - make the archived authority rebuild KV-only (F3a);
   - design the legacy fd-id → FIFA-id mapping that would retire `wc-seed` (F4).
5. Optionally, after data from step 2: league tabs 5 min → 15 min (≈ −173K ceiling), and an SEO copy/sitemap-signal cleanup for F8 under UX-006.

Stop here pending owner approval.

# AI Changelog

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-06-29
Update Trigger: Append only for material AI-assisted repository changes.
Authority: Append-only AI change log. Does not replace git history.

Append-only log for AI-assisted repository changes.

## 2026-12-03 — Match page unavailable state during KV outage + cross-spawn 7.1.2 (757e353, deployment EJTGZYN2QYQQyDofeVw6dJ3hfy53)

- `KvUnavailableError`: while the breaker is open, a missing record means "temporarily unavailable", not 404. Production now shows the unavailable state with `noindex, follow` (verified). With KV healthy, an unknown id still 404s.
- Tests: D1 states, 8 concurrent cold renders bounded, breaker recovery after 60 s, and the orchestrator run lock stays fail-closed while a page breaker is open. 761/761.
- `cross-spawn` 7.0.6 → 7.1.2 (dev-only, GHSA-ghv9-86vm-4v8m); full audit critical 1 → 0.
- Branch CI runs 47158898706 and 47159052457 succeeded.

## 2026-12-03 — KV breaker for snapshot/live/authority readers (8827e2f, deployment 9wix4Ekn3XkP4x8V967oXFzhbKAp)

- The cold `/match/[id]` render while KV is suspended went from 14.5 s to 2.2 s (first request), then 0.4–0.7 s (Production, verified).
- Root cause, from Vercel logs:
  - the snapshot build lock's `.catch(() => null)` made a KV error look like contention, which triggered a 3 s sleep;
  - the snapshot, DR, live and authority readers bypassed the breaker (≈ 1 s per failed command).
- The orchestrator run lock is unchanged (fail-closed). No `AbortSignal` timeout was added: `@upstash/redis` returns `"Aborted"` as a successful result.
- Tests 756/756 (+4). Branch CI run 47157075626 succeeded.
- Runbook §4/§7: team profiles ≈ 12 per run (budget-bound), ≈ 10 hourly runs for 111 teams.

## 2026-12-03 — Production release a6f143c (deployment 6WPAzFYU8pPRwuUR2PGkkwQXPnkZ)

- Merged `fix/bounded-cache-keys` (`a02b4b6`) and `chore/ws-ghsa-37g9` (`8b010a3`: `ws` 8.21.0 → 8.23.1, GHSA-37g9-w4hg-h9qr, lockfile only).
- Gates: lint 0, tsc 0, jest 752/752, build, `npm audit --omit=dev` 0, WC hash unchanged.
- Production: edge MISS → HIT verified for `/match`, `/teams` and the sitemap children; the 90-case URL matrix is identical to local.
- ADR-017.
- GitHub `orchestrator-cron` disabled and re-enabled at 14:27 UTC to re-register the schedule.

## 2026-12-03 — Bounded cache keys + edge cache for detail pages and sitemaps (branch fix/bounded-cache-keys)

- Match-day pages 308 non-canonical queries: unknown or repeated keys, empty values, case and key order.
- Closed competition set: unknown codes return 404 before any data read.
- `/standings` redirects in a single hop.
- DateNav bounded at ±30 days.
- `Vercel-CDN-Cache-Control` for `/match/:id`, `/teams/:slug` (300 s) and the sitemaps (3600 s). In Production these were MISS on every request.
- Tests 752/752.
- Report: `WP2-WP3-WP5-RELEASE-VERIFICATION-2026-12-03.md`.

## 2026-12-03 — INC KV quota exhaustion fix (e0e659b)

- The overlay reads snapshots only for in-play candidates, with a 30 s cache.
- KV breaker (60 s).
- Pool and home/live memo (60 s).
- Bounded match-day params (404).
- noindex,nofollow + rel=nofollow + robots.txt `?` disallows.
- revalidate tuned.
- Harness KV meter.
- Tests 736/736.
- Report: `INC-2026-12-03-KV-QUOTA-EXHAUSTION.md`.

## 2026-12-02 — Sitemap & technical SEO integrity audit (deployed)

- Verified Production sitemap index + 6 children: 3,032 www URLs, 0 duplicates/redirects/noindex/internal; 800 URLs fetched, all 200 + self-canonical.
- Root cause of GSC "0 discovered pages": pre-cut-over sitemaps/robots used the apex host, which 308s to www (fixed by ADR-013, deployed at cut-over; GSC has not re-read since).
- Fixed: fabricated sitemap lastmod, doubled title suffix on 104 WC match pages, invalid EventCompleted + duplicate BreadcrumbList on /world-cup-2026. New gate suite seo-sitemap-integrity.test.ts.
- Commits 2a1f08f / merge 38f1850; Vercel BNQXX3dZZXfyHgwdMiEp8VHnpUtk. Report: docs/reports/SEO-SITEMAP-INTEGRITY-AUDIT-2026-12-02.md.

## 2026-12-02 — D3 seeder refusal investigated (docs only)

- Owner `--apply` run refused with `PREVIEW_KV_REST_API_URL and PREVIEW_KV_REST_API_TOKEN must be set`. `checkTarget()` runs before the first `fetch`, so there were no requests, reads, marker checks or writes.
- 51 → 43: the seeder skips keys whose TTL has lapsed. The 2026-12-02 fixture held 51 live data keys at ingest (10:32 UTC), and 8 short-TTL keys had lapsed by the time of the owner's run (`live:matches`, today's `/matches`, 6 primary `/standings`). The fixture is unchanged. The 29 "(fixture)" provider-format keys are all `goalradar:/` keys in the file, and 22 of them are still live.
- Guide D3: replaced the per-step commands with one tested PowerShell 5.1 sequence (hidden URL and token prompts, local URL and pinned-hash check, dry run, typed `SEED` confirmation, guaranteed cleanup of the variables and the clipboard). Added a key-count-by-time table and corrected the expected success line. No code or test changes; seeder tests 15/15.

## 2026-12-02 — Gate B complete

- With owner authorisation, the agent created `goalradar-preview-kv` in a separate Upstash account (Free, AWS us-east-1) and set `goalradar:env = preview`.
- Verified: GET returns `preview`, TTL -1, DBSIZE 1.
- No Vercel connection; Production and `goalradar-kv` are unchanged.
- Evidence: `GATE-B-EXECUTION-RECORD.md` §0.

## 2026-12-02 — Gate B pre-flight (stopped)

- `GATE-B-EXECUTION-RECORD.md`: the second Free Upstash database is not available in the Vercel-managed account. Options are a separate Upstash account (Free) or Pay As You Go. Nothing created.
- `seed-preview-kv.mjs`: an explicit refusal when the target cannot be verified (HTTP error, unreachable, 5 s timeout); 3 new tests (wrong marker, HTTP 401, unreachable); 688 → 691.
- Guide and readiness updated.

## 2026-12-02 — Gate A: A1 executed

- Vercel `goalradar-v2` Ignored Build Step set to Custom with the approved command. The owner authorised it and the agent saved it.
- Verified after a reload: exact command; no deployment triggered; Production `2zXUdCnFA…` unchanged; variables, the Upstash connection and workflows unchanged.
- Evidence: `GATE-A-EXECUTION-RECORD.md`.

## 2026-12-02 — Gate A pre-flight

- New `GATE-A-EXECUTION-RECORD.md`:
  - before-state;
  - A1 command evidence (POSIX; bash, `bash --posix`, sh and dash);
  - per-variable table for the 9;
  - A2a and A2b stopped (Secret blank-value edit and Upstash prefix field undocumented).
- Setup guide, readiness, inventory, handoff and sprint updated. Docs only; nothing changed in Vercel.

## 2026-12-02 — Preview execution readiness (second pass)

- `preview-isolation.ts`: `verifyPreviewMarker()` — on Preview, KV is switched off unless the database answers `goalradar:env = preview`; called from `instrumentation.ts` and `next.config.ts` (default export now an async config function; `nextConfig` also exported).
- `seed-preview-kv.mjs`: refuses a database without the marker.
- Tests: 7 marker tests (`preview-host-isolation`), 2 seeding tests against a local stand-in; 679 → 688.
- Docs: setup guide rewritten as gates A–E (tested Ignored Build Step commands, safe Preview project creation, legacy deployment finding); readiness with 16 cloud acceptance tests; inventory and execution report updated.

## 2026-12-02 — Preview infrastructure readiness

- `preview-isolation.ts`: `SLACK_WEBHOOK_URL` is stripped on Preview (only `PREVIEW_SLACK_WEBHOOK_URL`).
- New `preview-host-isolation.test.ts` (7): real Upstash client, every request checked by host in both directions; fails on any fallback.
- Reports: setup guide, variable inventory, scheduler capacity (measured vs estimated), canonical verification (www); readiness and cut-over updated.

## 2026-11-30 — Recovery phase: scheduler, critical feeds, provider decision

- Orchestrator: league upcoming/recent tasks are critical (Fixtures/Results are P0); test added.
- `vercel.json`: daily Vercel Cron for the orchestrator (floor; Hobby-compatible); test added.
- `scripts/dev/seed-preview-kv.mjs`: guarded fixture seeding for a dedicated Preview DB; 4 tests.
- ADR-016 (single provider, scheduler not on GitHub cron). Reports: data pipeline audit, provider decision, Preview readiness, cut-over, execution report. OPERATIONS updated.

## 2026-11-30 — CP2: football-data token rotation recorded

- Recorded CP2 (metadata only): owner regenerated and saved the token; Production redeployed (`2zXUdCnFA…`, `832d0a0`, Ready); home and PL page 200; scope re-set to Production only (verified); no local screenshot copies found. CP2 complete.
- `P0-ROTATION-CHECKPOINTS.md`: CP log filled; CP3 execution package added (not started).

## 2026-11-28 — Continuation: cleanups and recovery package

- Orchestrator skips WC provider tasks and WC seeding while WC-2026 is archived (harness ingest SUCCESS, 0 WC calls).
- Removed the unused direct-HTTP layer from `src/lib/api.ts` (provider adapter is the single football-data egress; lint 85 → 83).
- League tables show last refresh time / staleness (standings carry `fetchedAt`).
- Harness: read-only KV during builds. Reports: credential rotation status (token compromised; owner-only regeneration), production recovery plan (CP2–CP9, Preview, cut-over, acceptance, live-data options).
- Validation: jest 664/664, tsc 0, lint 0 errors / 83 warnings, scans PASS, WC checks PASS, frozen 104, build 385 / 0 provider calls.

## 2026-11-28 — Autonomous execution: strategy, fixes, local e2e

- CP1 football-data account review (read-only; token never used): Free plan, delayed scores, 10 calls/min.
- Strategy: continue the rebuild branch (ADR-015).
- Fix: page readers throw `KVMissError` instead of caching misses (standings/teams were pinned "unavailable" up to 1 h).
- Fix: single " | GoalRadar" title suffix (175 → 0 of 366 prerendered pages duplicated); `pageTitle()` helper; guard test.
- New: `scripts/dev/local-harness.mjs` + `e2e-local.mjs` (fixture provider + in-process KV) — verified all P0 pages with data, 0 provider calls while rendering, KV-outage safe.
- Validation: jest 659/659, tsc 0, lint 0 errors / 85 warnings, scans PASS, WC checks PASS, frozen 104, build 385 / 0 provider calls.

## 2026-11-28 — P0: rotation checkpoints

- `P0-ROTATION-CHECKPOINTS.md`: CP0–CP9 with owner stops, evidence log, Production-specific decisions (delete `DEBUG_TOKEN` because `main` accepts it only in URLs; regenerate api-football because failover is on in `main`), Upstash maintenance-window procedure, PowerShell 5.1 validation commands (parsed with the 5.1 parser), workflow gates on run JSON and Upstash key TTL.

## 2026-11-28 — P0: rotation support

- `post-rotation-check.mjs`: public pages limited to routes present on `main` (previous list would have failed falsely), `--skip-freshness`, identical-value and Node 18 guards, notes for unverified old value; tests 4 → 9 incl. a Windows PowerShell 5.1 run of the runbook snippet.
- `P0-ROTATION-SUPPORT.md`: per-credential cards, script validation, Production/Preview/Development design, run #143 root cause from read-only Actions logs (intermittent football-data 403 → global rate-safe on `main`; 12 h feed TTL vs ~6 h schedule gaps), workflow recovery revision.

## 2026-11-28 — P0: rotation readiness

- `scripts/post-rotation-check.mjs` (owner-run, read-only, Bearer header only; checks pages, new/old secret, job freshness, query-string triggers) with 4 tests on a recorded fake network.
- `P0-ROTATION-READINESS.md`: dependency map incl. Upstash continuity, one-at-a-time checklist R0–R7, Vercel scope matrix, legacy Preview deletion runbook, workflow recovery (repair-enrichment #143 = 503 data condition), monitoring plan, agent shell incident record. History-rewrite proposal extended (public tip, branches, PR #1 refs, clones/caches, backup/restore, Support).

## 2026-11-27 — B6.3.1: emergency containment

- `src/proxy.ts` applies the Preview isolation at module load (gate isolated even without the instrumentation hook); 3 tests (mutation-checked). Local contrast: Preview gate 404 for the production secret on 6 surfaces vs 200 in production mode.
- Findings (read-only): public `main` tip still contains E-1…E-4; E-4 first exposed 2026-06-17 (`c348c72`); legacy Preview deployment protected by Vercel Authentication; no forks; PR #1 open.
- Reports: emergency containment (inventory, legacy deployment, rotation R0–R7, workflow recovery, code review) and history-rewrite proposal. Validation: jest 642/642, tsc 0, lint 0 errors / 85 warnings, scans PASS, frozen 104, build 385 / 0 provider calls, Preview build 0 KV attempts.

## 2026-11-27 — B6.3: Preview isolation

- `applyPreviewIsolation` (next.config + instrumentation): Preview uses only `PREVIEW_*` KV, secrets and provider keys; ads/push off and GA only from a preview property on Preview (ADR-014).
- Evidence: simulated Preview build 0 KV attempts vs 39 in control; runtime Preview 0 KV attempts and production secret 401 vs 21 / accepted in control; 14 new tests (mutation-checked).
- Read-only external findings (public repository, shared Vercel scopes, disabled workflows, stale Preview deployment) and reports: isolation report, rotation matrix, owner runbook; corrections appended to earlier B6 reports.
- Validation: jest 639/639, tsc 0, lint 0 errors / 85 warnings, secret scans PASS, WC architecture PASS, frozen 104, build 385 pages / 0 provider calls.

## 2026-11-27 — B6 finalization and B6.3 preparation

- KV-writer inventory test (26 modules classified; cron routes gate before first write). No other source change.
- Reports: finalization, external monitoring status, credential rotation register, backup verification (bundle `0d7d046`, AES-256 procedure proven), incident closure (open), preview isolation readiness (blocked on owner resources).
- Validation: jest 625/625, tsc 0, lint 0 errors / 85 warnings, both secret scans PASS, WC architecture + 7/7 journeys PASS, frozen 104 matches, build 385 pages / 0 provider calls. Commits pending a git identity.

## 2026-11-26 — B6.2: secret transport remediation

- Debug-to-debug calls (`debug/reliability`, `debug/worldcup-health`) use a Bearer-only helper (`src/lib/internal-fetch.ts`); helper shell/PowerShell scripts send the secret only as a header and fail before any network call without it; `data10f_live1a.sh` sends no credential (public endpoints).
- Server: 58 routes drop route-level query-secret acceptance; cron routes outside the proxy defer to the shared opt-in gate; `/api/revalidate*` header-only; `?token=` texts corrected.
- Follow-up B6.2.1–3: Preview ignores `CRON_ALLOW_QUERY_SECRET`; `data10f_live1a.sh` deprecated (its list endpoint never existed); external caller inventory report.
- New `npm run check:url-secrets` (CI). Validation: jest 619/619, tsc 0, lint 0 errors / 85 warnings, secret scans PASS, WC checks PASS, build 385 pages / 0 provider calls.

## 2026-11-26 — Batch 6: release infrastructure & preview readiness (Execution Phase 1)

- Full-history secret scan found credentials still in tracked files that the Batch 0 rescan missed (football-data token in 2 scripts, api-football key, a CRON_SECRET fallback, 2 more revalidate-token copies); removed (`a581537`). New `scripts/scan-secrets.mjs` (`npm run check:secrets`, CI step, tests).
- Preview isolation guards: cron routes SKIPPED on Preview unless `PREVIEW_CRON_ENABLED=true` and only against KV marked `goalradar:env=preview` (`e84e23d`); every route noindex on Preview (`cded718`). `scripts/preview-validate.mjs` release validator.
- Verified local backup bundle (`C:devgoalradar-backups`, restore-tested).
- Incident: the app preview tool started the retired OneDrive checkout for 13 s (compile only, stopped); local browser QA BLOCKED.
- Reports: B6 security/branch audit, preview isolation design, validation checklist, owner decisions. Validation: jest 592/592, tsc 0, lint 0 errors / 85 warnings, secret scan PASS, build 385 / 0 provider calls, frozen checksum unchanged.

## 2026-11-26 — Batch 5: commercial readiness (Execution Phase 1)

- Canonical origin `https://www.goalradar.org` from one constant (production apex → www 308 verified); robots, sitemaps, canonicals, OG and JSON-LD aligned (`769a9cf`).
- First-party consent manager: GA4, AdSense and OneSignal load only after per-category consent; Cookie settings in the footer; analytics payload sanitiser and consent/affiliate/outbound events (`5611f9e`, `551efba`).
- Legal: new `/cookie-policy`; privacy, terms and affiliate pages corrected; owner-only facts as explicit placeholders (`f923b59`).
- Reports: `B5-COMMERCIAL-AUDIT.md`, `B5-COMMERCIAL-READINESS.md`; ADR-013. Validation: jest 583/583, tsc 0, lint 0 errors / 85 warnings, build 385 pages / 0 provider calls / no third-party script in server HTML, frozen checksum unchanged.

## 2026-11-26 — Batch 4: World Cup consolidation (Execution Phase 1)

- 11 archived WC consumers (6 nation pages, -groups, -predictions, matches-today, matches-tomorrow, watch-live) read the frozen WC-2026@v1 record only — no authority/KV/telemetry; sitemap/2 adds 12 missing real participants; no render-time AF/ESPN enrichment (`12f1514`).
- Frozen match/team pages reuse the Match/Team Centre components (adapter + optional props, WC team links in the FIFA namespace); JSON-LD fixes (`9a603b0`). Three zero-consumer WC readers retired (`afedc55`).
- Reports: `B4-CONSUMER-AUDIT.md`, `B4-WORLD-CUP-CONSOLIDATION.md`. Validation: jest 547/547, tsc 0, lint 0 errors / 85 warnings, build 0 provider calls, frozen checksum unchanged.

## 2026-11-26 — Batch 3: Match Centre & Team Centre (Execution Phase 1)

- Team match lists derived from the stored league feeds of all six leagues (`team-view.ts`); `getTeamMatchesCached` no longer reads the writer-less `/teams/{id}/matches` key; football-data id namespace enforced (`a5fdf36`).
- `/match/[id]` rebuilt on the UI system with a pure view model (`match-centre.ts`): header, stored-only events timeline, match facts with honest unavailable notes, related table rows and fixtures; "In play" never "LIVE"; unknown ids 404 (`79d283c`).
- `/teams/[slug]` rebuilt: identity (league-table fallback), position with neighbours and form, fixtures/results with H/A and W/D/L across competitions, freshness and missing-feed notices (`c6ae9b7`).
- Report and route preservation: `docs/reports/goalradar-rebaseline/B3-MATCH-TEAM.md`. Validation: jest 536/536, tsc 0, lint 0 errors / 85 warnings, build 0 provider calls, frozen checksum unchanged.

## 2026-11-26 — Batch 2: toolchain (Execution Phase 1)

- Lint restored: ESLint 9 flat config (`eslint.config.mjs`, `eslint-config-next` 16.4.6), `npm run lint` = `eslint .` → 0 errors; 47 pre-existing errors fixed or (React Compiler rules) tracked as a documented warning baseline.
- CI workflow (`.github/workflows/ci.yml`): lint, typecheck, jest, frozen-dataset + WC architecture checks, keyless build. Pinned checksum guard `scripts/verify-frozen-checksum.mjs`.
- Removed unused `fs-extra`/`@types/fs-extra`; non-breaking `npm audit fix` (prod audit 0).
- Report: `docs/reports/goalradar-rebaseline/B2-TOOLCHAIN.md`. Validation: lint 0 errors, tsc 0, jest 499/499, build PASS.

## 2026-11-26 — Batch 1: data pipeline (Execution Phase 1)

- Orchestrator writes league upcoming/recent feeds for the six leagues (DEP-2); `?scope=live` runs today + live only; archived WC standings never requested.
- Endpoint-level failure isolation: 403 / exhausted timeout block only that endpoint (shared via KV); 429 keeps the global latch.
- Pages read KV only: live-cache, team detail and match snapshots no longer call providers; ESPN enrichment and api-football failover are opt-in.
- Live list TTL 30 min (was 30 s) with a 180 s "current" window; Fixtures/Results show the last successful update.
- Data contract: `docs/reports/goalradar-rebaseline/B1-DATA-PIPELINE.md`. Validation: jest 499/499, tsc 0, keyless build 0 provider calls, WC guard PASS, frozen checksum unchanged. Lint not run (Batch 2).

## 2026-11-26 — Batch 0: security baseline (Execution Phase 1)

- Credentials removed from the working tree (football-data token rules and a query secret in `.claude/settings.local.json`, a revalidate Bearer token in a doc and a script); `.claude/settings.local.json`, `tsconfig.tsbuildinfo`, `build.log`, `deploy*.txt` untracked and ignored. Owner rotation required (values were pushed to `origin/main` history).
- `src/lib/endpoint-auth.ts` + `src/proxy.ts`: fail-closed Bearer gate for admin/debug/analytics/operational endpoints; cron helpers header-only (query opt-in `CRON_ALLOW_QUERY_SECRET`); DEBUG_TOKEN routes read the header; `authority-compare` fails closed; health-archive sends the header; `/api/debug/match-537425-trace` retired.
- Provider manager fails closed without `FOOTBALL_API_KEY` (no request, no failover); keyless build 0 provider calls.
- `next` 16.2.7 → 16.4.6 (25 advisories incl. critical RCE and a Proxy bypass); `npm audit --omit=dev` 0. Baseline TS errors at `knockout-graph.test.ts:144` fixed (Next 16.4 type-checks tests during build).
- ADR-011 (supersedes ADR-008), ADR-012 (amends ADR-006/ADR-010). Report: `docs/reports/goalradar-rebaseline/B0-SECURITY-BASELINE.md`.
- Validation: jest 477/477, tsc 0, build PASS, WC guard PASS, frozen checksum unchanged. Lint not run (toolchain broken; Batch 2).

## 2026-11-26 — Product & architecture re-baseline (docs only)

- Added `docs/reports/goalradar-rebaseline/01…08`: product, architecture, keep/fix/rebuild/remove matrix, blueprint, launch roadmap, risk register, executive recommendation, backlog. Proposal only; awaiting owner decisions OD-1…OD-9.
- Read-only audit: jest 459/459, tsc 2 baseline errors, lint script broken (`next lint` removed in Next 16), npm audit 6 (1 critical in `next`), frozen checksum verified. No source, test, package, data or settings change; no production access.

## 2026-11-26 — DEP-0.2B.1: review findings reconciliation (docs only)

- Added `docs/reports/DEP-0.2B-ISR-INDEPENDENT-REVIEW.md` (review of `b81fa25`: PASS locally; attribution of the 364K BLOCKED).
- Recorded `b81fa25` as a local commit (not pushed, not deployed) in `.ai/CURRENT_SPRINT.md`, `.ai/HANDOFF.md`, `docs/ORCHESTRATOR_DURABILITY.md` §11 and DEP-0.2A §9.
- Dated clarifications: orchestrator WC invalidation bound ≈ 253 440/month (was 126 720) in DEP-0.2A §10; remaining ISR upper bound ≈ 317K/month (estimate, not measured); 364K unattributed; preview still BLOCKED (DEP-0.2 §13).
- No source, test, package, frozen-data or settings change.

## 2026-11-26 — DEP-0.2B: archived WC ISR reduction (step 1 of DEP-0.2A)

- 30 archived WC route files: `revalidate` 30 s–1 h → 86 400 s; `matches-today`, `matches-tomorrow`, `watch-live` (print the current date) 60 s → 3 600 s. `/` and league tabs unchanged.
- Orchestrator `revalidation` task SKIPPED (`wc_archived_frozen`) while the WC-2026 archive gate is on — no more 88-page invalidation per WC refresh.
- `WCTeamPageContent` (6 country pages), `/world-cup-2026/watch-live`, `/world-cup-2026/matches-today` no longer read the provider-backed live feed while archived.
- Tests: `dep02b-wc-archive-isr.test.ts` (+route-interval and gate guards), orchestrator-route archive block (+3); jest 459/459. Build: WC routes ≥ 1 h, build-time `[PROVIDER_CALL]` 8 → 3 (remaining: authority cold rebuild, proposal A). Uncommitted at time of writing; later committed locally as `b81fa25` (clarified 2026-11-26, DEP-0.2B.1). No push, deploy, KV, workflow or env change.

## 2026-11-25 — DEP-0.1: DEP-0 review regression fixes

- F1: WC aliases and sitemap/4 WC match URLs from the frozen `WC-2026@v1` dataset (`src/lib/wc-seo-matches.ts`; KV-free, stable, legacy provider-name aliases kept); repair-enrichment and the authority cold rebuild skip the 104-match FINISHED feed while the archive is active; recent-results dispatcher unchanged (`de1a0e3`).
- F2/F3: `readKVOnlyWithMeta` + `getTodayMatchesCachedWithMeta` (tier + real `fetchedAt`); `src/lib/match-freshness.ts` — today feed > 45 min or of unknown age → in-progress rows "Last known", list notice CURRENT/DELAYED/LAST_KNOWN/EMPTY_VALID/UNAVAILABLE; fresh (≤ 60 s) valid live feed authoritative for the in-play set (homepage, `/live`) (`a24cf99`).
- F4/F6: `buildTasks(clock)` derives date keys at task run time and pins provider queries to the key dates; non-finite Retry-After treated as exceeding the 60 s cap (`3302db8`).
- Tests +71 (jest 400/400). Local commits only; no push, deploy, KV write, workflow run or env change. Docs: DATA_DISPLAY_CONTRACT, ORCHESTRATOR_DURABILITY §10, CANONICAL_MAP.

## 2026-11-25 — DEP-0: data correctness and orchestrator safety

- Today feed: KV TTL 120 s → 45 min (cadence × 3) + 26 h DR; match-list payload validation; date-window shrink guard (`suspicious_empty`) (`4ef64eb`).
- Results dispatch is key-exact: recent window → `getResults` (FINISHED only, window must match), `status=FINISHED` → `getAllMatches` (FINISHED only) (`4ef64eb`).
- api-football: `provider` tag; kick-off `lastUpdated` never used as update time (`4ef64eb`). Season-scoped calls require an explicitly verified season window (none today → fail closed, primary error kept); standings never regress to an older season (`da38a36`).
- football-data retry sleeps capped (60 s) and bound to the cron run deadline; GitHub workflow gates on the JSON run outcome (`scripts/cron-outcome-gate.cjs`); extra lock tests (`93226b8`).
- Homepage "In play now": one-MGET cached fallback with real ages and DELAYED/STALE/EMPTY_VALID/UNAVAILABLE states (`06ea1e3`).
- Tests +89 (jest 329/329). Local commits only; no push, deploy, KV write, workflow run or env change. Docs: OPERATIONS, ORCHESTRATOR_DURABILITY §9, DATA_DISPLAY_CONTRACT.

## 2026-11-25 — PRODUCT-002: year-round football platform (UX-001…UX-004, SEO-001)

- Repositioned GoalRadar as "The Football Companion" (ADR-010); World Cup 2026 moved to an archive role.
- UX-001: design tokens (`globals.css`, Tailwind `gr-*`), new header / mobile bottom tab bar / footer, `src/components/ui/*` primitives, rebuilt `StandingsTable`, removed `Navbar.tsx`; pure helpers `leagues.ts`, `nav.ts`, `data-status.ts`, `football-day.ts`, `filters.ts`, view assembly `football-view.ts`, `league-view.ts` (page-safe reads only).
- UX-002: league-first homepage. UX-003: `/live` redesign, new `/fixtures` and `/results`; `/schedule` → `/fixtures` (308). UX-004: `/league/{slug}` + 4 tabs × 6 leagues, `/leagues`, `/standings` hub (no WC default, no false "Off Season"), `/competition/{code}` → `/league/{slug}` (308). SEO-001: sitemap/0 and sitemap/3 updated.
- Tests +33 (jest 240/240); build PASS; no backend, provider, cache, cron, KV, workflow, Vercel or frozen WC data change. Local commits only — not pushed, not deployed.
- Docs: `docs/product/*` (9 files), ADR-010, `PROJECT_CONTEXT.md` §2, `CANONICAL_MAP.md`, `docs/INDEX.md`.

## 2026-11-25 — Orchestrator durability (ORCH-001, Production Remediation Batch 1)

- Added `src/lib/cron-run-lock.ts`: ownership-aware KV run lock (`SET NX EX` + Lua compare-and-delete, unique run id, TTL, fail-closed when lock state cannot be verified).
- Added `src/lib/orchestrator-tasks.ts`: task status model (OK / SKIPPED / FAILED / DEGRADED + stable reasons), overall run outcome (SUCCESS / PARTIAL / FAILED / SKIPPED), run budget, per-task exception isolation.
- `refresh.ts`: additive `RefreshResult.reason` (403 / 429 / timeout / http / network / 404 / invalid payload / KV write distinguished). `cron-recorder.ts`: optional `outcome` + `runId`.
- `/api/cron/orchestrator`: `maxDuration = 300`, run lock, budget-gated tasks, critical/non-critical classification, lock re-verification before shared-state writes; task order unchanged. `/api/cron/repair-enrichment`: `maxDuration = 60`, run lock, outcome, fixed misreported failed match ids.
- Tests: 57 new (lock, task model, provider reasons + rate-safe scope, both routes); suite 207/207. Docs: `docs/ORCHESTRATOR_DURABILITY.md`.
- Local commits on `feature/goalradar-platform-rebuild` only — not pushed, not deployed; no production KV, workflow, Vercel, secret or frozen-data change.

## 2026-08-26 — FIFA World Cup 2026 frozen-data recovery + archival (EPIC-WC-FROZEN-DATA-001)

- Captured the completed FIFA World Cup 2026 record from the authoritative FIFA source (`api.fifa.com/api/v3`; IdCompetition=17, IdSeason=285023), normalized + reconciled against `WC_ALL_TEAMS`, validated (48 teams / 12 groups ×4 / 104 matches = 72 group + 32 knockout / 16 venues / champion), and froze it as the immutable `WC-2026@v1` dataset + checksummed manifest under `src/data/wc-2026-frozen/`. Dataset checksum `c9498255…54aab` (byte-identical through activation).
- Added a hardened freeze-contract gate (`src/lib/wc-frozen-gate.ts`) and a presentation adapter (`src/lib/wc-frozen-view.ts`) plus `FrozenTeamProfile` / `FrozenMatchDetail`, serving every historical WC-2026 surface (hub, results, fixtures, standings, groups, group-a…l, bracket, round pages, schedule, teams, per-team, match detail) from the frozen dataset only — no provider/KV/synthetic dependency. `api.ts` untouched.
- Phased delivery on `main`: `48993c2` (capture) → `380c5f1` (wire surfaces, gated OFF) → `ce06825` (harden gate + match/schedule/standings + audit tests) → `da5ab61` (governed ARCHIVED activation) → `f32d3cc` (closure doc) → `178b0b5` (FUP-1/FUP-2 cleanup).
- Governed activation (DGP-001 G8): lifecycle **ARCHIVED**, signedOff=true, frozen=true, SIGNED_OFF — approved by **Thach Nguyen, Project Owner** (dual-role Business + Historical Authority), **2026-08-26T13:52:00Z**.
- Verified: jest **135/135**, build PASS, lint PASS, WC architecture guard PASS, **7/7** WC journeys (gate ON), Vercel SUCCESS, production verified (real teams, real results, **Spain** champion, Final **Spain 1–0 Argentina**; zero synthetic; zero provider/KV calls on archived surfaces).
- Follow-ups resolved (`178b0b5`): FUP-1 (results-page "Upcoming Fixtures" related link → "Fixtures & Results"), FUP-2 (manifest `provenance.chain` PENDING/GATED-OFF → SIGNED_OFF/ARCHIVED).
- Closeout: `docs/analysis/production-recovery-2026-07-28/EPIC-WC-FROZEN-DATA-001-CLOSURE.md`. **INC-WC-DATA-001 = CLOSED / RECOVERY COMPLETE.** Future corrections require a governed new frozen version (e.g. `WC-2026@v2`) under DGP-001 — never in-place edits of `WC-2026@v1`.

## 2026-06-29

- Created AI workspace under `.ai/`.
- Reorganized root Markdown documentation into logical folders under `docs/`.
- Preserved `docs/PROJECT_CONTEXT.md` as the canonical project context.
- Added `docs/MIGRATION_SUMMARY.md` for documentation migration traceability.
- Added root-level `CLAUDE.md` and `AGENTS.md` as lightweight AI entry points that reference the shared canonical docs.
- Enhanced World Cup 2026 venue pages with image cards, fixture-derived match counts, venue fixture lists, travel/visitor sections, and SportsEvent schema.
- Fixed the venue hub country grouping so United States venues render under the USA section and total matches come from the static 104-fixture dataset.
- Implemented AI documentation authority architecture: added docs indexes, ADR-style decisions, SEO canonical map, operations summary, revenue readiness tracker, split handoff template from live handoff, and reduced duplicated sprint/status content.

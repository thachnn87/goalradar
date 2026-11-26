# Current Sprint

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the active sprint objective, tasks, blockers, next action, or review date changes.
Authority: Live sprint state only. Lower authority than `docs/architecture/DECISIONS.md`.

## Objective

Execute the Production Remediation Program (P0 → P1) from the audit, resolving release-blocking issues without altering GoalRadar's architecture, SEO, cache, provider, or World Cup contracts. Each batch is one isolated, independently-verified commit set.

## Active Tasks

- DONE — **Batch 0 (WC date correctness).** Nested bracket (`/world-cup-2026/bracket`) and fixtures (`/world-cup-2026/fixtures`) pages now derive all knockout dates from the schedule SSOT (`WC_KNOCKOUT_SLOTS` via `getRoundDateRange`/`getRoundIsoRange`); third-place venue corrected (Miami, not MetLife); Final's MetLife venue retained (correct). Commits `937a56d`, `c23762d`. Verified: lint 0, tests 72/72, build 0 (incl. `check:wc-arch`).
- IMPLEMENTED, NOT DEPLOYED — **Batch 1 (orchestrator durability, ORCH-001):** `maxDuration` (300 s / 60 s), ownership-aware fail-closed KV run lock, run budget, per-task OK/SKIPPED/FAILED/DEGRADED with stable reasons, overall outcome (`cron/orchestrator`, `cron/repair-enrichment`). Local commits on `feature/goalradar-platform-rebuild` (not pushed). Verified locally: jest 207/207, build PASS, tsc only the 2 pre-existing `knockout-graph.test.ts` errors. Design: `docs/ORCHESTRATOR_DURABILITY.md`. Remaining gate: owner review + preview-environment check of the Upstash `EVAL` release before merge/deploy.
- PENDING — **Batches 2–9** per the Engineering Design Pack: cron redundancy, secret de-hardcode (+owner rotation/purge), ads.txt pub-id, wire alerting, provider/cache hardening, SEO/social correctness, land P1-3 WIP, endpoint auth + log hygiene.

- IMPLEMENTED, NOT DEPLOYED — **PRODUCT-002 (year-round platform transformation, ADR-010).** UX-001 design system + nav (`3ba1bae`), UX-002 homepage (`24dc291`), UX-003 live/fixtures/results + `/schedule` 308 (`33c9314`, `bd7c43a`), UX-004 League Center + `/standings` hub + `/competition` 308 (`e6596d8`), SEO-001 sitemap (`50da43f`), docs (`docs/product/`). Local commits on `feature/goalradar-platform-rebuild`; ORCH-001 commits untouched. Verified: jest 240/240, build PASS, tsc only the 2 pre-existing errors, local redirect + mobile layout checks. Remaining: UX-005, UX-006, PERF-001, GROWTH-001 (`docs/product/IMPLEMENTATION_ROADMAP.md`).

- IMPLEMENTED, NOT DEPLOYED — **DEP-0 (data correctness + orchestrator safety).** `4ef64eb` today feed TTL/DR + results dispatch + payload guards + api-football `lastUpdated`; `da38a36` api-football season guard + standings season-regression guard; `93226b8` bounded Retry-After + workflow outcome gate + lock tests; `06ea1e3` homepage cached live fallback. Verified locally: jest 329/329, build PASS, tsc only the 2 baseline errors, WC guard PASS, frozen checksum unchanged. Status: READY FOR ISOLATED PREVIEW VALIDATION. (2026-11-26: the isolated preview is BLOCKED; see DEP-0.2 below.) DEP-2 not started.

- IMPLEMENTED, NOT DEPLOYED — **DEP-0.1 (regression fixes from the DEP-0 review).** `de1a0e3` F1 WC aliases + sitemap/4 from the frozen `WC-2026@v1` dataset, archived-WC skip in repair-enrichment and the authority rebuild; `a24cf99` F2 today-feed age (MAIN/DR, real `fetchedAt`) → "Last known" in-play rows + list notice, F3 fresh live feed authoritative for the in-play set; `3302db8` F4 date keys derived at task run time (injected clock, provider pinned to key dates), F6 non-finite Retry-After never retries immediately. Verified locally: jest 400/400, build PASS, tsc only the 2 baseline errors, WC guard PASS, frozen checksum unchanged. Status: READY FOR ISOLATED PREVIEW PREFLIGHT. (2026-11-26: the isolated preview is BLOCKED; see DEP-0.2 below.) DEP-2 not started.
- BLOCKED — **DEP-0.2 (isolated preview preflight).** Vercel `goalradar-v2` shares KV, secrets and provider keys between Production and Preview; no preview was deployed. Unblocking needs an owner environment change (separate preview project preferred). Report: `docs/reports/DEP-0.2-ISOLATED-PREVIEW-PREFLIGHT.md`.
- COMMITTED LOCALLY (`b81fa25` on `4378835`), NOT PUSHED, NOT DEPLOYED — **DEP-0.2B (archived WC ISR reduction, step 1 of the DEP-0.2A audit).** Archived WC routes revalidate daily (3 date-printing pages hourly); orchestrator skips the 88-page WC revalidation while archived; WC country pages, watch-live and matches-today stop reading the provider-backed live feed. Verified locally: jest 459/459, build PASS, tsc only the 2 baseline errors, WC guard PASS. Reports: `docs/reports/DEP-0.2-ISOLATED-PREVIEW-PREFLIGHT.md` (BLOCKED: preview shares production KV/secrets), `docs/reports/DEP-0.2A-PROVIDER-ISR-AUDIT.md`. Review (`docs/reports/DEP-0.2B-ISR-INDEPENDENT-REVIEW.md`): PASS locally; route table shows 30 interval-only changes, no rendering-mode changes, 385 pages / 104 aliases in both builds. Estimates (not Vercel measurements): orchestrator WC invalidation bound before the change ≈ 253K/month (corrects 127K); remaining regeneration upper bound ≈ 317K/month, 82 % from `/` and the 30 league tabs. The observed 364K ISR writes are **not** attributed or resolved. Still open: manual `/api/revalidate` can invalidate the 88 WC pages; provider calls possible from page rendering and the legacy match-detail fallback; WC background-task dependencies unresolved.
- COMMITTED LOCALLY, NOT PUSHED/DEPLOYED — **Execution Phase 1, Batch 0 (security baseline).** Credentials removed from the tree (owner rotation pending), fail-closed proxy gate for admin/debug/analytics, `next` 16.4.6. Report: `docs/reports/goalradar-rebaseline/B0-SECURITY-BASELINE.md`.
- COMMITTED LOCALLY, NOT PUSHED/DEPLOYED — **Execution Phase 1, Batch 1 (data pipeline; supersedes DEP-2 and DEP-0.2C).** League feeds ingested, endpoint-level 403/timeout isolation, pages KV-only, freshness on Fixtures/Results. Report: `docs/reports/goalradar-rebaseline/B1-DATA-PIPELINE.md`.
- COMMITTED LOCALLY, NOT PUSHED — **Execution Phase 1, Batch 2 (toolchain).** ESLint 9 flat config (0 errors, warning baseline tracked), CI workflow, pinned frozen-checksum guard, `fs-extra` removed. Report: `docs/reports/goalradar-rebaseline/B2-TOOLCHAIN.md`.
- COMMITTED LOCALLY, NOT PUSHED — **Execution Phase 1, Batch 3 (Match Centre + Team Centre; supersedes UX-005).** Team lists from stored league feeds, rebuilt `/match/[id]` and `/teams/[slug]`, URLs and canonicals preserved. Report: `docs/reports/goalradar-rebaseline/B3-MATCH-TEAM.md`.
- COMMITTED LOCALLY, NOT PUSHED — **Execution Phase 1, Batch 4 (World Cup consolidation; supersedes UX-006 data work).** Archived WC pages frozen-only, shared presentation, pipelines classified (wc-seed KEEP for legacy fd-id URLs). Reports: `B4-CONSUMER-AUDIT.md`, `B4-WORLD-CUP-CONSOLIDATION.md`.
- COMMITTED LOCALLY, NOT PUSHED — **Execution Phase 1, Batch 5 (commercial readiness).** www canonical origin, consent-gated third-party scripts, cookie policy and corrected legal pages, affiliate/ad disclosure, analytics schema. Reports: `B5-COMMERCIAL-AUDIT.md`, `B5-COMMERCIAL-READINESS.md`.
- COMMITTED LOCALLY, NOT PUSHED — **Execution Phase 1, Batch 6 (release infrastructure).** Remaining in-tree credentials removed + secret scan in CI; preview cron/KV-marker guards; preview noindex; validator script; verified local backup bundle. Preview provisioning, isolation proof and browser QA **BLOCKED** (owner/cloud). Reports: `B6-*.md`.
- VERIFIED (PASS WITH CONDITIONS) — **B6.1 security remediation verification.** Tree and scripts clean, scanner in CI, backup bundle `d392c78` verified and restore-tested; rotation NOT owner-confirmed (PENDING); query-secret callers remain in 2 debug routes + 5 helper scripts; incident impact not excluded. Report: `B6-1-SECURITY-REMEDIATION-VERIFICATION.md`.
- BLOCKERS FOR LAUNCH (owner) — legal placeholders (entity, jurisdiction, transfers), certified CMP for EEA/UK ads, AdSense ids, GA4 property, credential rotation, Vercel Pro + live cron, isolated preview + visual QA, WC duplicate pairs, fd-id → FIFA-id mapping.
- SUPERSEDED BY BATCH 1 — **DEP-0.2C (provider isolation).** Proposed next implementation; scope to be confirmed by the owner (DEP-0.2A §5 D first: keyless short-circuit + live in-flight dedupe; then C + A). Needs owner approval.
- OWNER ACTION — **Vercel Usage → ISR writes by route** for the current period, to attribute the 364K.
- NOT STARTED — DEP-1, UX-005 (→ Batch 3), UX-006 (→ Batch 4). DEP-2 delivered by Batch 1.
- OWNER ACTIONS — rotate football-data key + CRON/REVALIDATE/ADMIN secrets; Vercel Pro + 2-min live cron; preview project + Upstash; canonical host verification.

## Blockers

- **Org monthly spend limit active** — cannot be lifted by AI; requires an org admin. Node/npm now installed locally, so the toolchain half of Gate 0 is cleared and local gates (lint/test/build) run.
- **Uncommitted P1-3 working tree** — 17 files carry unrelated REL-01 + ESLint-migration work. Batch-0 commits were isolated from them via selective staging. `.ai/CHANGELOG.md` and `.ai/HANDOFF.md` updates for Batch 0 are **DEFERRED** because those files hold the P1-3 content; editing them now would mix changesets. They are updated when Batch 8 lands the P1-3 set (or the maintainer decides the dirty-tree handling).
- **Discovery (out of scope):** Vercel KV (Upstash) request quota exhausted (`ERR max requests limit exceeded`, limit 500000) — surfaced during build, handled gracefully (build still passes). Needs a separate task.


## Next Action

- Owner review of ORCH-001, PRODUCT-002, DEP-0 and DEP-0.1 on `feature/goalradar-platform-rebuild`. Then an isolated preview (separate KV store, no production `CRON_SECRET`) to verify Upstash `EVAL`, the workflow gate and real-data pages; then approve DEP-2 (Option A: A1 recent results, A2 upcoming fixtures).

## Review Date

2026-12-02

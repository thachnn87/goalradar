# Current Sprint

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when the active sprint objective, tasks, blockers, next action, or review date changes.
Authority: Live sprint state only. Lower authority than `docs/architecture/DECISIONS.md`.

## Objective

Execute the Production Remediation Program (P0 → P1) from the audit, resolving release-blocking issues without altering GoalRadar's architecture, SEO, cache, provider, or World Cup contracts. Each batch is one isolated, independently-verified commit set.

## Active Tasks

- DONE — **Batch 0 (WC date correctness).** Nested bracket (`/world-cup-2026/bracket`) and fixtures (`/world-cup-2026/fixtures`) pages now derive all knockout dates from the schedule SSOT (`WC_KNOCKOUT_SLOTS` via `getRoundDateRange`/`getRoundIsoRange`); third-place venue corrected (Miami, not MetLife); Final's MetLife venue retained (correct). Commits `937a56d`, `c23762d`. Verified: lint 0, tests 72/72, build 0 (incl. `check:wc-arch`).
- IMPLEMENTED, NOT DEPLOYED — **Batch 1 (orchestrator durability, ORCH-001):** `maxDuration` (300 s / 60 s), ownership-aware fail-closed KV run lock, run budget, per-task OK/SKIPPED/FAILED/DEGRADED with stable reasons, overall outcome (`cron/orchestrator`, `cron/repair-enrichment`). Local commits on `feature/goalradar-platform-rebuild` (not pushed). Verified locally: jest 207/207, build PASS, tsc only the 2 pre-existing `knockout-graph.test.ts` errors. Design: `docs/ORCHESTRATOR_DURABILITY.md`. Remaining gate: owner review + preview-environment check of the Upstash `EVAL` release before merge/deploy.
- PENDING — **Batches 2–9** per the Engineering Design Pack: cron redundancy, secret de-hardcode (+owner rotation/purge), ads.txt pub-id, wire alerting, provider/cache hardening, SEO/social correctness, land P1-3 WIP, endpoint auth + log hygiene.

- IMPLEMENTED, NOT DEPLOYED — **PRODUCT-002 (year-round platform transformation, ADR-010).** UX-001 design system + nav (`3ba1bae`), UX-002 homepage (`24dc291`), UX-003 live/fixtures/results + `/schedule` 308 (`33c9314`, `bd7c43a`), UX-004 League Center + `/standings` hub + `/competition` 308 (`e6596d8`), SEO-001 sitemap (`50da43f`), docs (`docs/product/`). Local commits on `feature/goalradar-platform-rebuild`; ORCH-001 commits untouched. Verified: jest 240/240, build PASS, tsc only the 2 pre-existing errors, local redirect + mobile layout checks. Remaining: UX-005, UX-006, PERF-001, GROWTH-001 (`docs/product/IMPLEMENTATION_ROADMAP.md`).

## Blockers

- **Org monthly spend limit active** — cannot be lifted by AI; requires an org admin. Node/npm now installed locally, so the toolchain half of Gate 0 is cleared and local gates (lint/test/build) run.
- **Uncommitted P1-3 working tree** — 17 files carry unrelated REL-01 + ESLint-migration work. Batch-0 commits were isolated from them via selective staging. `.ai/CHANGELOG.md` and `.ai/HANDOFF.md` updates for Batch 0 are **DEFERRED** because those files hold the P1-3 content; editing them now would mix changesets. They are updated when Batch 8 lands the P1-3 set (or the maintainer decides the dirty-tree handling).
- **Discovery (out of scope):** Vercel KV (Upstash) request quota exhausted (`ERR max requests limit exceeded`, limit 500000) — surfaced during build, handled gracefully (build still passes). Needs a separate task.

- **PRODUCT-002 DEP-2:** league fixtures/results pages are empty in production until the orchestrator refreshes per-league upcoming/recent feeds — needs an owner-approved change to ORCH-001 files (`docs/product/DATA_DISPLAY_CONTRACT.md` §3).

## Next Action

- Owner review of Batch 1 (ORCH-001) and PRODUCT-002 UX-001…UX-004 on `feature/goalradar-platform-rebuild`; decide DEP-1/DEP-2; then a preview deployment with real KV data for visual QA. The P1-3 dirty-tree blocker above refers to the retired OneDrive working copy; the clean clone at `C:\dev\goalradar` does not contain those 17 files.

## Review Date

2026-12-02

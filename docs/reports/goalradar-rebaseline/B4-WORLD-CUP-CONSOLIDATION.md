# B4 — World Cup Consolidation (Execution Phase 1, Batch 4)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a WC pipeline is retired, a WC route changes, or the fd-id → FIFA-id mapping is built.
Authority: Batch report. Audit: `B4-CONSUMER-AUDIT.md`. Rules: ADR-012; `docs/seo/CANONICAL_MAP.md` (unchanged).

Prepared by an AI agent (Claude Code). Local commits only; nothing pushed, merged or deployed; no production KV, cron, workflow, Vercel or DNS access.

## 1. Baseline

- Reported HEAD `c6ae9b7`; actual HEAD `deefd47` — the Batch 3 docs-only commit (report, data contract, sprint/handoff/changelog) requested by the Batch 3 brief; `git diff c6ae9b7 deefd47` touches docs only. Treated as an explained difference.
- Re-run before editing: jest 536/536, tsc 0, lint 0 errors / 85 warnings, `check:wc-arch` PASS, `check:wc-frozen` PASS (`c9498255…`, 104), build PASS (384 pages, 0 provider calls), clean tree.

## 2. Commits

| Commit | Purpose |
|---|---|
| `12f1514` | archived WC pages read the frozen record only; sitemap additive fix; no render-time AF/ESPN enrichment |
| `9a603b0` | shared Match / Team Centre presentation for frozen data; JSON-LD fixes; Batch 4 tests |
| `afedc55` | retire three zero-consumer WC readers in `api.ts` |
| docs commit | this report, consumer audit, sprint / handoff / changelog |

## 3. Architecture before / after

**Before:** two WC truths on public pages — the frozen record (most pages) and the authority cache (11 pages without a frozen branch: 6 nation pages, `-groups`, `-predictions`, `matches-today`, `matches-tomorrow`, `watch-live`). Each authority read cost ≈ 8 KV reads, 1 write and ≈ 13 telemetry writes and, while archived, most likely returned an empty list (I).

**After:** while `WC_2026_HISTORICAL_AVAILABLE` is true, every public WC page and the frozen match page read **only** the frozen `WC-2026@v1` record — zero KV, zero authority, zero telemetry, zero provider. The pre-archive code paths are untouched behind the gate (rollback-safe). Legacy football-data-id WC match URLs keep their KV snapshot path (no provider during render).

## 4. Data authority contract (WC)

| Layer | Role | Rules |
|---|---|---|
| 1. Frozen `WC-2026@v1` | authoritative tournament record (structure + results) | immutable; read-only module; checksum pinned in CI and tests; no writer exists |
| 2. Provider data (football-data, WC competition) | only for the pre-archive path and legacy fd-id pages | fetched by cron only (orchestrator / wc-seed), never by renders |
| 3. KV overlays (authority, live, snapshots) | pre-archive live state; legacy fd-id detail | page-safe reads only; a missing overlay never removes frozen content (archived pages do not read it at all) |
| 4. Fallback | frozen record | always available without KV |

Identity: frozen match ids are FIFA ids (≈ 4×10⁸) and cannot collide with football-data match ids (≈ 5×10⁵) — tested. Team ids of the two providers may overlap numerically, so team links for frozen records resolve only through `frozenTeamHref` (→ `/world-cup-2026/teams/{slug}`), never through the football-data `teamPath`. Records are never merged across providers.

## 5. Components consolidated

- `frozenMatchDetail(id)` adapter (`wc-frozen-view.ts`): same identity/score as `frozenMatches()`, shoot-out score, venue label; events/line-ups/referees empty.
- `MatchHeader`: optional `teamHref`, `competitionHref`, `contextLabel` (defaults unchanged). `FrozenMatchDetail` now uses it; keeps its WC facts (venue with city/country, result, winner), WC links and organizer/superEvent JSON-LD.
- `TeamMatchList`: optional `contextLabel`; shoot-outs marked "pens". `FrozenTeamProfile` uses it for the knockout run and all matches (H/A, stage, shoot-out-aware W/D/L — the old rows showed shoot-out wins as draws).
- Kept separate (different contracts/content): `WCTeamPageContent` (nation guides, newsletter/affiliate surfaces), `WCGroupTable`, `WCRoundPage`, bracket.

Corrections: `FrozenMatchDetail` emitted `eventStatus: EventCompleted` (not a schema.org `EventStatusType`) → `EventScheduled`; its manual BreadcrumbList duplicated the one from `<Breadcrumb>` → removed. Team URLs added to the SportsEvent teams.

## 6. Pipelines

| Pipeline | Decision | Reason / dependency |
|---|---|---|
| `getWCResults`, `getWCKnockoutMatches`, `getWCResultsCached` | **RETIRED** | zero callers (src, scripts, workflows); two could call the provider |
| render-time AF/ESPN enrichment in `buildSnapshot` | **RETIRED** (render path only) | ADR-012; modules kept — `wc-seed` enriches in the cron |
| `wc-seed` | **KEEP** | feeds legacy fd-id `/match/{id}` pages (7-day KV); retiring needs a fd-id → FIFA-id mapping (308) first |
| `wc-all-matches`, `wc-upcoming`, `wc-recent`, `wc-finished` tasks | **DEPRECATE** | inputs to `wc-seed` / legacy path / debug; remove together with `wc-seed` |
| authority-cache write + telemetry | **DEPRECATE** | no public page reads it while archived; still read by drift-scan, debug and the legacy snapshot fallback; the architecture guard (R2/R3) encodes it |
| `wc-live-ssot`, gate-off page branches | **DEPRECATE** | only used when the archive gate is off / by debug |
| `standings-wc`, revalidation | already skipped | — |

No cron, workflow or KV change was made; no KV key was deleted.

## 7. Route preservation matrix

| Route | Before | After |
|---|---|---|
| 6 nation pages | 200, authority data (likely empty) | 200, frozen fixtures/results/group (tested: every page links its frozen matches); same canonical, JSON-LD, newsletter/affiliate/ad surfaces |
| `/world-cup-2026-groups` | 200, KV/authority standings | 200, all 12 frozen group tables (tested) |
| `-predictions`, `matches-today`, `matches-tomorrow`, `watch-live` | 200, authority data | 200, frozen data (archived: no "today/tomorrow" fixtures — correct) |
| `/match/{FIFA id}` | 200 FrozenMatchDetail | 200, same canonical/metadata (`frozenMatchMetadata` unchanged); shared header; valid JSON-LD; one BreadcrumbList |
| `/world-cup-2026/teams/{slug}` | 200 | 200, shared match list |
| sitemap/2 | legacy team list | legacy list **plus** 12 real participants; no entry removed; no duplicates (tested) |
| all other WC routes, redirects, aliases, robots, canonical host | — | unchanged |

Not changed (owner decisions, documented in the audit): duplicate flat/nested self-canonical pairs, legacy "did not take part" team slugs in sitemap/2, retirement of pre-tournament pages.

## 8. Frozen dataset verification

Checksum `c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab` (canonical key-sorted JSON), 104 matches — verified by `check:wc-frozen`, jest (`b4-world-cup`), and `git diff HEAD -- src/data/wc-2026-frozen` (empty). A test asserts no source or script contains a file-write call targeting the frozen directory.

## 9. KV measurement (fake KV; not production figures)

| Case | Reads | Writes | Telemetry | Network |
|---|---|---|---|---|
| One authority read, cold (old per-render cost of the 11 pages) | 8 | 1 | 13 | 0 |
| Three concurrent cold authority reads | 12 | 3 | ≈ 65 | 0 |
| Any archived WC page after Batch 4 | **0** | **0** | **0** | **0** |

The in-flight guard coalesces part of a cold rebuild, but telemetry scales per read. Build log: `[Authority]` rebuild lines 12 → **0**; `[PROVIDER_CALL]` 0.

## 10. Quality gates

| Gate | Baseline | Batch 4 |
|---|---|---|
| jest | 536/536 | **547/547** (+11 `b4-world-cup`; one DEP-0.2B guard regex updated to the new, stronger gate) |
| tsc | 0 | **0** |
| lint | 0 errors / 85 warnings | **0 errors / 85 warnings** (no new warnings; one would-be new warning removed with the dead helper) |
| `check:wc-arch` | PASS | PASS |
| `check:wc-frozen` | PASS | PASS |
| build | 384 pages, 0 provider calls | **384 pages, 0 provider calls** |

## 11. Remaining limitations

- Legacy fd-id WC match URLs still depend on `wc-seed` KV entries; without them they 404. A fd-id → FIFA-id mapping (from stored snapshots or a one-off reconciliation) is needed before the WC cron work can be retired.
- `check-wc-architecture.mjs` R2/R3 still describe the authority cache as the WC source; rewrite to "archived WC surfaces read frozen only" when the authority code is removed.
- Visual QA on populated data remains BLOCKED (no isolated preview); verified by rendering tests only.
- Stale comments in `wc-frozen-dataset.ts` / `wc-frozen.ts` (pre-sign-off wording) left untouched to avoid editing the frozen-gate modules in this batch.

## 12. Rollback

Each commit reverts independently: `git revert afedc55` (readers), `git revert 9a603b0` (presentation), `git revert 12f1514` (frozen branches / sitemap / enrichment). No data, KV or schema migration is involved.

## 13. Owner-only follow-ups

1. Decide the duplicate flat/nested WC pairs (keep both vs 308) and the legacy "did not take part" team URLs.
2. Approve building a fd-id → FIFA-id mapping (then retire `wc-seed`, the WC feed tasks, authority and telemetry).
3. Unchanged from earlier batches: credential rotation, Vercel Pro + live cron, isolated preview + Upstash, branch backup.

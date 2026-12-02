# B4 — World Cup Consumer Audit (Phase A, read-only)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a WC route, pipeline or KV consumer changes.
Authority: Point-in-time audit at `deefd47` (before Batch 4 edits). Decisions taken from it: `B4-WORLD-CUP-CONSOLIDATION.md`.

Prepared by an AI agent (Claude Code) from source only — no build, network, KV or production access. **C** = confirmed in code/grep, **I** = inferred (depends on runtime KV contents or env flags).

## 1. Frozen data

| Item | Finding |
|---|---|
| Files | `src/data/wc-2026-frozen/dataset.json`, `manifest.json` (ARCHIVED / SIGNED_OFF / frozen), `provenance/fifa-*-raw.json` (C) |
| Reader | only `src/lib/wc-frozen-dataset.ts` imports the JSON; everything else goes through `wc-frozen.ts` (gate) and `wc-frozen-view.ts` (C) |
| Gate | `WC_2026_HISTORICAL_AVAILABLE` (`wc-frozen.ts:82`) — 9-check freeze contract incl. a runtime checksum recompute (`wc-frozen-gate.ts`) (C) |
| Integrity checks | runtime recompute; `scripts/verify-frozen-checksum.mjs` (pinned, independent of the manifest, 104 matches; CI); jest (`wc-frozen-dataset`, `wc-frozen-gate`, `dep01-wc-seo`, `b4-world-cup`) (C) |
| Writers | **none** — no code or script writes or regenerates the frozen files (C) |
| Content | 48 teams, 12 groups, 104 matches (`idMatch`, stage, group, `dateUtc`, scores, penalties, winner, venue{name, city, country}), 12 standings, knockout, champion, 16 venues. **No goals, cards, line-ups, referees or half-time scores** (C) |
| Stale comments | `wc-frozen-dataset.ts:11-16` and `wc-frozen.ts:54` still describe a pre-sign-off state (C; documentation only) |

## 2. Dependency graph (archived state, before Batch 4)

```mermaid
flowchart LR
  FZ["frozen WC-2026@v1"] --> FV["wc-frozen-view"]
  FV --> P1["schedule / results / standings / bracket / fixtures / groups / [group] / hub / teams / teams/[slug] / knockout rounds"]
  FV --> FMD["FrozenMatchDetail (/match/{FIFA id})"]
  FV --> SM["sitemap/4 + [alias] (wc-seo-matches)"]
  ORCH["orchestrator WC tasks"] --> KVF[("KV WC feeds")]
  SEED["wc-seed (cron)"] --> KVD[("KV /matches/{fdId} + match:{fdId}")]
  SEED -. "provider when feed > 1 h old" .-> FD["football-data"]
  ORCH --> AUTH[("KV wc:authority:v1")]
  AUTH --> P2["6 nation pages · -groups · -predictions · matches-today · matches-tomorrow · watch-live (NO frozen branch)"]
  P2 --> TEL[("authority telemetry: ~13 writes per read")]
  KVD --> LEG["/match/{legacy fdId} (snapshot path)"]
  LEG -. "AF/ESPN enrichment if flags on" .-> EXT["api-football / ESPN"]
  AUTH --> DS["drift-scan cron, ~15 debug routes"]
```

## 3. Route → data matrix (WC, archived state)

| Route family | Data | Provider reach | Canonical | Sitemap | JSON-LD |
|---|---|---|---|---|---|
| `-schedule`, `-results`, `-standings`, `-bracket` | frozen | no | self | 1 | FAQ, Breadcrumb (+ItemList/SportsEvent) |
| **`-groups`** | `getStandingsCached('WC')` → authority fallback, **no gate** | no | self | 1 | FAQ, Breadcrumb |
| **`-predictions`** | authority, **no gate** | no | self | 1 | Breadcrumb, FAQ |
| `-live-stream`, `-tv-guide` | static | no | self | 1 | FAQ, Breadcrumb |
| hub `/world-cup-2026` | frozen + knockout VM | no | self | 0, 2 | SportsEvent, Breadcrumb |
| `/fixtures`, `/results`, `/groups`, `/[group]`×12, `/bracket`, 6 knockout rounds | frozen | no | self | 2 (nested `/results` not listed) | various |
| **`/matches-today`, `/matches-tomorrow`, `/watch-live`** | authority V2 / cached, **no gate** | no | self | 2 | SportsEvent, FAQ, Breadcrumb |
| `/teams`, `/teams/[slug]` | frozen (`FrozenTeamProfile`) | no | self | 2 — legacy list only; **12 real participants missing** | SportsTeam, Breadcrumb, FAQ |
| **6 nation pages** (`/argentina` …) | `WCTeamPageContent` → authority + WC standings, **no gate** | no | self | 2 | Breadcrumb, SportsTeam |
| predictions (11), venues, host-cities, streaming, TV, watch-live/[country] | static | no | self | 2 | various |
| `/match/{FIFA id}` | `FrozenMatchDetail` | no | slug | 4 | SportsEvent (**`EventCompleted` — invalid**), BreadcrumbList **twice** |
| `/match/{legacy fd id}` | snapshot (KV detail ← wc-seed) | **I**: AF/ESPN if enrichment flags on | slug | no | SportsEvent |

## 4. Pipelines and their consumers

| Pipeline | Public consumer while archived | Other consumers | Classification (see consolidation report) |
|---|---|---|---|
| `wc-all-matches` task | none directly | wc-seed input, authority fallback, debug | DEPRECATE |
| `wc-upcoming`, `wc-recent` | legacy fd-id match path | authority, debug | DEPRECATE |
| `wc-finished` | none | ~15 debug routes | DEPRECATE |
| `standings-wc`, `revalidation` | none | — | already skipped (Batch 1 / DEP-0.2B) |
| `wc-seed` | legacy fd-id match URLs | authority snapshot map, drift-scan, debug | KEEP (until a fd-id → FIFA-id map exists) |
| authority-cache write | 11 ungated pages (fixed in Batch 4 → none) | drift-scan, debug, legacy snapshot fallback | DEPRECATE |
| authority telemetry | written on every authority read | read by `/api/debug/authority-*` only | DEPRECATE (cost now ≈ 0: no page reads authority) |
| `wc-live-ssot` | none (gate-off branches only) | 2 debug routes | DEPRECATE |
| `getWCResults`, `getWCKnockoutMatches`, `getWCResultsCached` | none | none | RETIRE (done) |
| `tv-guide.json` | none | none | candidate (left; data file) |

## 5. Presentation duplicates

| Pair | Contract match? | Decision |
|---|---|---|
| `FrozenMatchDetail` hero ↔ `MatchHeader` | yes, via a frozen → `MatchDetail` adapter + team-link resolver (FIFA namespace) | consolidate |
| `FrozenMatchDetail` facts ↔ `MatchInfoCard` | partly (venue city/country, winner, result line are WC-specific) | keep WC facts card |
| `FrozenTeamProfile` result rows ↔ `TeamMatchList` | yes (`Match[]` with FIFA ids; stage label + shoot-out marker needed) | consolidate |
| `WCTeamPageContent` ↔ `FrozenTeamProfile` | different content (nation guide, newsletter/affiliate surfaces) | keep both; data source unified |
| `WCGroupTable`, `WCRoundPage`, bracket | already frozen-backed; WC-specific | keep |

## 6. Risks found

1. Archived pages silently empty when authority is empty (I) — **fixed in Batch 4**.
2. Legacy fd-id match pages depend on `wc-seed` KV (7-day TTL); stopping the seed would turn them into 404s without a fd-id → FIFA-id map.
3. `check-wc-architecture.mjs` R2/R3 encode "authority:v1 is the one WC source" and run as `prebuild`; must be rewritten before authority code is removed.
4. Duplicate self-canonical flat/nested pairs (schedule/fixtures, results/results, groups/groups, bracket/bracket, predictions/predictions) — SEO decision for the owner.

## 7. Implementation order used

1. Frozen branches on the 11 ungated consumers (no deletions).
2. Sitemap additive fix; render-path enrichment removal.
3. Shared presentation via adapter + optional props.
4. Retire only zero-consumer code.
5. Pipelines: classify; no cron/KV change while legacy URLs depend on them.

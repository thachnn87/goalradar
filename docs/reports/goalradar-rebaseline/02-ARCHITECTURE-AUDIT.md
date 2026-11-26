# 02 — Architecture Audit

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the re-baseline is approved or the data pipeline changes.
Authority: Point-in-time re-baseline report (proposal). Lower authority than `docs/PROJECT_CONTEXT.md` and `docs/architecture/DECISIONS.md`.

Prepared by an AI agent (Claude Code) from source at `a5d2a8c`, read-only; no production system accessed. Labels: CONFIRMED / INFERRED / UNKNOWN / BLOCKED.

## 1. Baseline (CONFIRMED)

| Item | Value |
|---|---|
| Repo / branch / HEAD | `C:\dev\goalradar`, `feature/goalradar-platform-rebuild`, `a5d2a8c`; clean tree |
| Relation to remote | 23 commits ahead of `origin/main` (`832d0a0`), 0 behind; **branch never pushed** — exists on one machine only |
| Stack | Next.js 16.2.7, React 19.0.0, TypeScript 5.9 (strict), Tailwind 3.4, `@vercel/kv` 3, `@vercel/postgres`, Resend; Vercel Hobby; Upstash KV |
| Size | 77 523 lines in `src` (excl. tests): `app` 37 124, `lib` 31 985, `components` 8 071 |
| Tests | jest 459/459 (26 suites) |
| TypeScript | 2 errors, both the known baseline `src/lib/__tests__/knockout-graph.test.ts:144` — not regressions |
| Lint | **Broken**: `npm run lint` → `next lint` (removed in Next 16) fails "Invalid project directory"; legacy `.eslintrc.json`; `eslint-config-next` 15.5.4 |
| `npm audit --omit=dev` | 6 vulnerabilities: **critical in `next` (direct)**; high in postcss, sharp, nanoid, source-map-js (transitive); moderate baseline-browser-mapping |
| Frozen dataset | `WC-2026@v1`: 104 matches; canonical sha256 (recursive key-sorted JSON, per manifest) = `c9498255…54aab` ✔. Note: the raw file bytes hash differently (CRLF working copy, non-canonical form) — the checksum is defined over the canonical form |
| Build | Not re-run (HEAD differs from `b81fa25` by docs only; `b81fa25` build PASS recorded in DEP-0.2B review). A keyless build makes unauthenticated provider calls, so it was skipped |

## 2. System map

```mermaid
flowchart LR
  GH["GitHub Actions (4 workflows)"] -- "Bearer CRON_SECRET → www.goalradar.org" --> CRON["/api/cron/* (orchestrator, health-archive, drift-scan, repair-enrichment)"]
  CRON --> REF["refresh.ts refreshEndpoint"] --> PM["ProviderManager.withFailover"]
  PM --> FD["football-data.org (primary)"]
  PM --> AF["api-football (fallback; season-gated)"]
  REF --> KV[("Upstash KV: main + DR keys")]
  CRON --> PRE["prewarm/worldcup (wc-seed)"] --> KV
  CRON --> AUTH["authority-cache"] --> KV
  PAGE["Pages (ISR)"] --> VIEW["football-view / home-live / api.ts readers"]
  VIEW --> KV
  VIEW -. "cache miss / stale" .-> PM
  PAGE --> SNAP["match-snapshot (self-heal, ESPN enrich)"] --> KV
  SNAP -. miss .-> PM
  SNAP -.-> ESPN["ESPN (enrichment, WC only)"]
  PAGE --> FROZEN["wc-frozen dataset (archive)"]
  CLIENT["Browser"] -- "poll 30 s" --> LS["/api/live-score/[id]"] -.-> PM
  DEBUG["70 /api/debug/* routes + 2 admin pages"] --> KV
```

Other integrations: GA4 (client), GA4 Data API (server, admin only), AdSense, OneSignal, Postgres + Resend newsletter.

## 3. Subsystems by size (CONFIRMED, lines)

| Subsystem | LOC | Comment |
|---|---|---|
| Providers (FD, AF, ESPN, manager, rate-safe, id maps) | 3 271 | ESPN + AF id maps exist mainly for WC enrichment |
| Cache (api.ts, L1, kv-cache, live-cache, policy) | 2 228 | ~17 exported functions in `api.ts` have no importers |
| Snapshots / authority / overlay | 3 111 | four overlapping "match state" mechanisms |
| Orchestration (refresh, tasks, locks, revalidation, prewarm, health) | 2 183 | |
| WC pipeline + WC SEO content | ~7 570 | archive needs only the frozen path + content |
| **Reliability framework (debug-only)** | **7 851** | action/trust/evidence/confidence/incident/SLO/approval-matrix… reachable only from debug routes |
| **Unreachable modules** | **2 174** | `experience-vm`, `experience-story-engine`, `notification-router`, `match-identity`, `repair-verification`, `providers/index` |
| Debug routes | 13 121 | 70 routes |

About **23 000 lines** (reliability framework + unreachable modules + debug routes) deliver no user-facing value. INFERRED from import-graph walk; each removal needs a grep check before deletion.

## 4. Data ownership (CONFIRMED unless noted)

| Data | Primary | Fallback | Reality |
|---|---|---|---|
| Live | FD `/matches?status=IN_PLAY,PAUSED` | AF `fixtures?live=all` | AF ids differ from FD ids → links/overlays break after failover (INFERRED) |
| Today | FD | AF | written by orchestrator, 45 min + 26 h DR |
| League fixtures/results | FD `/competitions/{C}/matches` | AF season-gated → throws for leagues | **No cron writer** — keys empty in production (DEP-2) |
| Standings | FD | AF season-gated | written every 15 min (critical task) |
| Team | FD `/teams/{id}` | AF `/teams?id=` **with an FD id** → can return the wrong team (`api-football.ts:512-515`) | orchestrator ≤25/run + render-time miss |
| Team matches, H2H | FD | AF throws | **No writer**; render paths dead → always empty |
| Match detail | FD `/matches/{id}` | AF with FD id | written only on page render (SWR) |
| Enrichment | ESPN (default on), AF events (default off) | — | only for finished WC matches — archive is frozen, so effectively unused |
| WC 2026 | frozen dataset (`WC_2026_HISTORICAL_AVAILABLE`) | authority:v1 | frozen overrides all |

The provider manager always calls football-data first, **even when its key is unset** (`manager.ts:49,197-204`).

## 5. Page-render provider exposure (CONFIRMED paths)

| Entry | Chain | When |
|---|---|---|
| `/live` | football-view → live-cache → provider | KV live older than 30 s — and the cron writes it with `ex: 30` every 15 min (`refresh.ts:434`), so **almost always** |
| `/api/live-score/[id]` (client polls 30 s, unauthenticated) | live-cache / snapshot → provider | KV cold |
| `/match/[id]`, `/predict/[id]` | snapshot → `getMatchDetail` → FD→AF (+ESPN) | first visit to any league match; self-heal rebuilds |
| `/teams/[slug]` | `getTeamCached` → provider | KV miss |
| 2 ungated WC pages (matches-tomorrow, predictions) | authority cold rebuild → provider | primary + DR miss |

No in-flight dedupe in live-cache; the FD limiter is per process; page renders have no deadline (retry sleep up to 60 s). Duplicate concurrent provider requests are possible (INFERRED under load).

## 6. Freshness and failure behaviour

- `fetchedAt` is stored everywhere but surfaced only for the today feed and live/home. Standings/fixtures/results use `readKVOnly` (drops it) → no "Updated hh:mm", and "no matches" looks like "no data". CONFIRMED.
- **Global 1-hour latch:** a football-data 403 calls `enableRateSafeMode('disabled', 3 600 000)` (`football-data.ts:148`) shared via KV; while active, every `refreshEndpoint` returns `skipped` (`refresh.ts:271`). `wc-seed` still requests WC standings (`prewarm/worldcup.ts:461`), which the code itself documents as 403 on the FD plan (`api.ts:569`). If that 403 fires, standings and today feeds stop refreshing for an hour. Mechanism CONFIRMED; frequency **UNKNOWN** (needs production logs — BLOCKED).
- Retry/recovery stack per request: L1 stale → KV SWR → DR → FD retry → rate-safe → AF retry → snapshot DR → authority DR → cold rebuild → static WC (≈10 layers). Most of it protects data that is now frozen.

## 7. Jobs (CONFIRMED)

All schedules are GitHub Actions calling production `www.goalradar.org`; `vercel.json` is `{}`.

| Job | Schedule | Needed for launch? |
|---|---|---|
| Orchestrator A: 6 league standings | */15 | **Yes** |
| B: today + live | */15 | Today yes; live as written expires after 30 s → useless |
| C: 5 WC feed tasks | */15 (30-min skip) | **No** (archive frozen) |
| D: team detail ≤25/run | */15 (6 h skip) | Yes, simplified |
| `wc-seed`, authority write | */15 | No |
| revalidation | skipped while archived | No |
| repair-enrichment | 04:00 daily | No (no-op while archived) |
| drift-scan | 04:30 daily | No (logs only, no archive gate) |
| health-archive | */15 | No (debug only; sends secret in URL) |
| Tombstones: `/api/refresh/*`, `/api/cron/prewarm-worldcup` | none | No |
| **Missing**: league upcoming/recent, match detail for today/recent | — | **Yes** |

## 8. Security and operations (CONFIRMED unless noted)

1. **Committed credentials.** `.claude/settings.local.json` is tracked and contains a football-data token and a `?secret=` value (5 token-bearing lines, values not printed). Versions with these lines are in **pushed `origin/main` history** (commits `b72c46e` 2026-06-02, `b1a4ef0`, `c696095` 2026-07-02). A 73-character Bearer-shaped string appears in `docs/deployment/DATA9_PRODUCTION_VERIFY.md:294` (also on `origin/main`). Whether the values are still valid is **UNKNOWN**. Treat as leaked → rotate.
2. **Unauthenticated:** `/admin/performance` (KV contents, env presence, live GA4 call per load), `/admin/seo`, `/api/debug/match-537425-trace` (spends FD quota with the server key), `/api/analytics/summary` (GA4 data), `/api/debug/authority-compare` (open while `INTERNAL_TOKEN` unset), `/api/debug/live-minute`, `/api/debug/live-telemetry`, `/api/live-score/[id]` (can hit providers). No middleware/proxy exists.
3. Secrets accepted in query strings (`?secret=`, `?token=`) on ~60 routes; several mutating debug endpoints are GETs.
4. Preview and Production share KV, secrets and provider keys (DEP-0.2, BLOCKED).
5. No consent management platform while AdSense is wired; `ads.txt` and slot IDs are placeholders.
6. Newsletter has no unsubscribe route although the terms promise one.
7. Repo hygiene: committed `build.log` (697 KB, stale Next 15 output), `tsconfig.tsbuildinfo` (rewritten by every `tsc` run), `deploy*.txt`, four production-calling `data*.sh` scripts, 576 docs (206 in `docs/analysis`, 108 in `docs/worldcup`).
8. Unused dependency `fs-extra` (+ types). `ts-jest` 29 with `jest` 30 (major mismatch, INFERRED risk).
9. **Backup:** the 23-commit rebuild branch exists only locally (C:\dev is not synced). One disk failure loses all PRODUCT-002/DEP work.
10. KV quota: build log recorded `ERR max requests limit exceeded` (500 000). Current command volume per month — **UNKNOWN** (BLOCKED: Upstash console).

## 9. Cost signals

- Vercel Hobby: ISR writes 364K / 200K reported (unattributed). Remaining code-derived ISR ceiling after `b81fa25` ≈ 317K/month, 82 % from `/` (60 s) and 30 league-tab pages (300 s). Estimate, not measurement.
- Vercel Hobby is limited to non-commercial use under Vercel's terms (INFERRED from public plan description; owner to confirm). Running AdSense/affiliates on Hobby is a compliance risk independent of usage limits.
- football-data.org free plan: 10 req/min, delayed scores; commercial terms **UNKNOWN** (owner decision listed in `IMPLEMENTATION_ROADMAP.md`).

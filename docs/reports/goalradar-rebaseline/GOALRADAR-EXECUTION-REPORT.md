# GoalRadar — Execution Report (2026-11-28)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Append a new dated section per autonomous execution session.
Authority: Execution evidence. Decision: `GOALRADAR-REBUILD-STRATEGY.md` (ADR-015).

Prepared by an AI agent (Claude Code), session 2026-11-28 14:48–≈16:30 UTC, repository `C:\dev\goalradar`, branch `feature/goalradar-platform-rebuild`, start HEAD `b944f4f`.

## 1. What was implemented

| Change | Why (evidence) | Files |
|---|---|---|
| **KV miss is never pinned in the in-memory cache** — page readers throw `KVMissError` on a miss instead of returning an empty value that `withCache` stored for its TTL | reproduced: a league page rendered "table temporarily unavailable" while KV held the table; standings/team misses were pinned for up to 1 h per instance | `src/lib/cache.ts`, `src/lib/api.ts` (standings, upcoming, recent, today, team, head-to-head) |
| **Single " \| GoalRadar" in every title** — page titles no longer carry the suffix the root layout template adds; `pageTitle()` for variable-built titles | 175 of 366 prerendered pages rendered "… \| GoalRadar \| GoalRadar"; now 0 of 366 | 59 page/metadata files, `src/lib/site.ts`, `src/lib/league-meta.ts`, `src/components/WCRoundPage.tsx` |
| **Local end-to-end harness** — run the real app with fixture football data and an in-process Upstash emulator; audits provider calls | no way existed to see the site working without production KV and a provider token | `scripts/dev/local-harness.mjs`, `scripts/dev/e2e-local.mjs` |
| Tests | regression for both defects (mutation-checked) | `src/lib/__tests__/rebuild-kv-miss-and-titles.test.ts`; two title assertions updated in `b3-match-centre`/`b3-team-centre` (raw title without suffix; rendered title unchanged) |

## 2. Runtime verification (local harness; fixture data — fictional teams "… (fixture)")

| Check | Result |
|---|---|
| Build under the harness | 385 pages, 0 provider calls |
| Real orchestrator route | HTTP 200, PARTIAL, 27 ok / 4 failed (the WC endpoints made to answer 403), rate-safe **inactive**, 31 provider calls, 210 s, 53 KV keys |
| Pages (200 with data) | `/` (116 team mentions), `/live`, `/fixtures`, `/results`, `/standings`, `/league/premier-league` (+ standings, fixtures, results, teams), `/league/la-liga/standings`, `/league/champions-league/fixtures`, `/competition/PL` → league, `/match/8000080` (finished), `/match/8000091` (in play), `/team/990000` → `/teams/990000-…` |
| Freshness visible | home, live, fixtures, results, team ("Updated … UTC · Data: football-data"); league tables: no line (follow-up) |
| Provider calls during page rendering | **0** |
| Secrets in public output | none (harness tokens and the throwaway cron secret searched in every page) |
| Canonicals | correct on every page; `/team/{id}` and `/competition/{code}` redirect to canonical URLs |
| KV outage (`HARNESS_KV_DOWN=1`) | all 20 URLs 200/308, no 5xx, errors only in server logs |
| Unknown ids | `/match/1`, `/teams/1` render a `noindex` "unavailable" page (200) — degraded state by design |
| Frozen WC dataset | `c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab`, 104 matches — before and after |

Reproduce:

```
node scripts/dev/e2e-local.mjs <workDir> build
node scripts/dev/e2e-local.mjs <workDir> ingest 1
node scripts/dev/e2e-local.mjs <workDir> build
node scripts/dev/e2e-local.mjs <workDir> crawl
```

## 3. Gates

| Gate | Result |
|---|---|
| jest | 659/659 (46 suites) |
| TypeScript | 0 errors |
| ESLint | 0 errors / 85 warnings (baseline unchanged) |
| `check:secrets`, `check:url-secrets` | PASS / PASS |
| WC architecture | PASS |
| Frozen dataset | PASS |
| Keyless production build | 385 pages, 0 `[PROVIDER_CALL]`, 0 duplicated titles |

## 4. Acceptance criteria (owner brief)

| # | Criterion | Status |
|---|---|---|
| 1 | Local app starts | ✔ (`next start`, 127.0.0.1) |
| 2–6 | Home, fixtures, match detail, standings, team page render | ✔ with fixture data |
| 7 | Freshness observable | ✔ on 5 page types; league tables pending (follow-up) |
| 8 | No provider calls during public rendering | ✔ 0 |
| 9 | Provider outage does not crash pages | ✔ pages never call providers; WC 403s isolated |
| 10 | KV failure has a defined fallback | ✔ 200 everywhere, degraded states |
| 11 | No secret in public output | ✔ |
| 12 | Canonicals and sitemap valid | ✔ (`/sitemap.xml`, `/robots.txt` 200) |
| 13 | Frozen WC dataset unchanged | ✔ |
| — | Real live data | **not claimed** — needs a valid provider token after CP2, and live scores need a paid football-data tier |

## 5. Deliberately not performed

No push, merge, deployment, DNS change, Production variable change, credential regeneration/revocation, workflow activation, Upstash action or history rewrite. The old football-data token was never used. The retired OneDrive checkout was not touched.

## 6. Remaining blockers (owner)

P0 rotation CP2–CP9; Preview project + dedicated KV; push/deploy approval; scheduler with real cadence; live-score plan decision. See `GOALRADAR-REBUILD-STRATEGY.md` §4–5.

## 7. Next autonomous action

Implement strategy follow-ups 3–5 (drop WC provider tasks after confirming no reader, remove legacy `fetchFromAPI`, league-table freshness line), each with harness verification.

## Continuation — 2026-11-28 (after CP1)

Start HEAD `e91cd44` (verified: 4 commits, bundle `c084edb7…` verify OK, reports present, frozen 104).

### Completed and verified (local)

| Change | Evidence | Files |
|---|---|---|
| **A. WC provider tasks + WC seed skipped while WC-2026 is archived** (`wc_archived_frozen`) — proven unused: public WC pages, the bracket VM and round pages read the frozen dataset; only authenticated diagnostics read the feeds | harness ingest: **SUCCESS** (was PARTIAL), 30 tasks ok, 0 failed, **0 WC requests**; route test asserts all 6 skipped, no `/competitions/WC` call, league standings OK | `src/app/api/cron/orchestrator/route.ts`, `orchestrator-route.test.ts` |
| **B. Legacy direct-HTTP layer removed** (`fetchFromAPI`, `fetchWithKV`, `fetchDirect`, `parseRetryAfter`, `BASE_URL`) — ESLint already reported the two callers as unused; no dynamic or test reference | the provider adapter is now the only file with the football-data URL (test); lint 85 → 83 warnings | `src/lib/api.ts` |
| **C. League table freshness** — "Updated <time> UTC · Data: football-data.org", "data may be out of date" after 3 h, honest "Update time not available" | crawl: `/league/premier-league/standings` shows "Updated 28 Nov, 15:33 UTC"; tests (mutation-checked) | `src/lib/api.ts` (standings carry `fetchedAt`), `data-status.ts`, `league-view.ts`, `LeagueStandings.tsx` |
| Harness: read-only KV during builds; transient missing-file handling | removes the parallel-writer race | `scripts/dev/*` |

### Completed but only locally tested

Everything above runs on fixture data with an emulated KV. No real provider data was ingested (the token is compromised and must not be used).

### Not yet verified

- One intermittent empty build-time prerender (`/league/premier-league/fixtures`, 1 of 2 builds, no KV error) — likely harness; verify on Preview (`PRODUCTION-RECOVERY-PLAN.md` §7).
- ADR-014 runtime isolation on Vercel; workflow outcome gate on GitHub (branch not pushed).

### Blocked by provider limitations

- Live scores: Free plan = delayed (options and costs in `PRODUCTION-RECOVERY-PLAN.md` §8).
- football-data token fingerprint check: session expired; regeneration is owner-only.

### Requires an irreversible production action (owner)

Token regeneration (CP2) and all of CP3–CP9, legacy Preview deletion, push/merge/deploy, scheduler change, plan purchase — package: `PRODUCTION-RECOVERY-PLAN.md`; status: `CREDENTIAL-ROTATION-STATUS.md`.

### Gates

jest 664/664 (47 suites); tsc 0; ESLint 0 errors / **83** warnings; `check:secrets`, `check:url-secrets` PASS; WC architecture PASS; frozen `c9498255…` 104; keyless build 385 pages / 0 provider calls / 0 duplicated titles; harness crawl 20 URLs: 0 bad, 0 provider calls, 0 server errors.

### Next autonomous action

After the owner completes CP2 and the Preview environment: run the Preview validation and two-build prerender check; then the cut-over checklist.

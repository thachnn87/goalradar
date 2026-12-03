# WP2 / WP3 / WP5 release verification — final evidence closure (2026-12-03)

Status: Current. Verdict **PARTIALLY RECOVERED — DATA RESTORE BLOCKED**.
Owner: Project maintainer
Last Reviewed: 2026-12-03
Update Trigger: Update on KV reset, on the first scheduled GitHub run, and after data restore. (Production deploy of the branch: done, §0.)
Authority: Evidence record for WP2 (CDN), WP3 (URLs/SEO), WP5 (scheduled orchestration), sitemap integrity and release gates. Incident: `INC-2026-12-03-KV-QUOTA-EXHAUSTION.md` §8.7.

Evidence classes used: **VERIFIED** (observed in this session, method stated), **REPORTED** (from an earlier record, not re-observed), **NOT VERIFIED**, **BLOCKED**, **FAILED**.

**Environments:**
- **Production** is `www.goalradar.org`, deployment `2BbHF4B2AvpFrPErspm9MEQMsp73` at commit `d6b28dd`. It does **not** contain the branch.
- **Preview** is project `goalradar-preview`, which has its own KV database and no Production secrets. It is protected by Vercel SSO and was read in signed-in Chrome:
  - `goalradar-preview-git-fix-bounded-ca-9675d4-…vercel.app` (branch alias, `180fb2a`)
  - `goalradar-preview-bvjmbb0hu-…` (`77b40dc`)
- **Local** is `next start` of the branch build with KV unset. Redirects and 404s happen before any data read, so they behave the same without KV.

---

## 0. Addendum — Production release `a6f143c` (2026-12-03, 14:32–15:00 UTC)

This addendum supersedes the "NOT deployed" statements in §A, §C, §G and §H. Sections below it are kept as the pre-release record.

**Release (VERIFIED, Vercel dashboard):**
- `main` merged `fix/bounded-cache-keys` (`a02b4b6`) and `chore/ws-ghsa-37g9` (`a6f143c`), pushed 14:32:12 UTC (`d6b28dd..a6f143c`).
- Deployment `6WPAzFYU8pPRwuUR2PGkkwQXPnkZ`: Ready, Production, Current, `www.goalradar.org`, source `main` `a6f143c`.
- Rollback `2BbHF4B2AvpFrPErspm9MEQMsp73` (`d6b28dd`): still Ready in Production history (re-checked ~15:00).
- Gates on the merged tree: lint 0, tsc 0, jest 752/752, build 0, WC hash `c9498255…54aab`, `npm audit` 0, secret scan 0. `ci.yml` does not run on `main` by design; both parents passed CI.

**WP2 in Production (VERIFIED, `curl -sI`, 14:42–14:43 UTC):**

| Route | 1st | 2nd | 3rd |
|---|---|---|---|
| `/match/560668…` | MISS 14.4 s | HIT 0.127 s | HIT |
| `/teams/57-arsenal-fc` | MISS 0.39 s | HIT | HIT |
| `/sitemap/0`, `/2`, `/4`, `/5` | MISS | HIT (0.12–0.15 s) | HIT |
| `/sitemap.xml` | PRERENDER | HIT | — |

Browser `Cache-Control` is unchanged; the edge-only `Vercel-CDN-Cache-Control` takes effect. The §B/§H defect ("MISS on every request") is **fixed in Production**. The 14.4 s cold match render is attributed to KV client timeouts while suspended (BACKLOG P1).

**WP3 in Production (VERIFIED):** the 90-case URL matrix (corrects the earlier "96") gives results **identical** to the local build: 44 cases 0 hops, 46 cases 1 hop, 0 loops. DateNav bounds, noindex and canonicals confirmed.

**Smoke test (VERIFIED, 14:50 UTC):**

| Route | Cache | Age | Time | Data state |
|---|---|---|---|---|
| `/`, `/fixtures`, `/results`, `/live`, `/standings`, `/league/premier-league/standings`, `/match/560668…`, `/teams/57-arsenal-fc` | STALE | 279–455 s | 0.12–0.52 s | unavailable (honest notices, 0 match rows) |
| `/teams/86-real-madrid-cf` | MISS | 0 | — | unavailable |
| `/world-cup-2026` | PRERENDER | — | — | real (frozen dataset: 41 match links, 60 rows) |
| sitemaps | HIT | — | — | 317 URLs (12/8/163/30/104/0) |

All routes return 200 with honest empty or unavailable states. No fabricated data.

**Empty responses at the edge (VERIFIED in code):** every layer expires on its own (match-day 120 s, match/team 300 s, sitemaps 3,600 s, ISR 120–600 s, each plus one SWR serve; in-process memos and breaker 60 s). There is no `unstable_cache` or `use cache`. The KV sitemap cache is written only for non-empty lists. **No purge is needed after KV recovery.** Procedure: `KV-CONTROLLED-RECOVERY-RUNBOOK.md` §13.

**Upstash (VERIFIED, console via Vercel SSO, ~15:00 UTC):** still "Database is suspended due to monthly bandwidth limit". 664K / 500K commands, 28 GB / 10 GB bandwidth, 7 MB storage. The counters are unchanged since the suspension. The console shows no reset date, and the only path it offers is a paid upgrade (not taken).

**WP5:** see §0.1.

### 0.1 WP5 — 15:17 UTC slot (observed 14:51–15:55 UTC)

**Classification: NOT VERIFIED — NO SCHEDULE EVENT OBSERVED.** No downstream failure is inferred.

| Question | Answer | Label |
|---|---|---|
| 1. `schedule` event created? | No. `GET /actions/workflows/orchestrator-cron.yml/runs` at 15:55:38 UTC: the newest run is still `46918978494` (`workflow_dispatch`, 2026-12-02 15:47:54 UTC). Repo-wide `event=schedule`: the newest is `42475828067` (`drift-scan-cron`, 2026-11-08 11:27:33 UTC) | VERIFIED (absence) |
| 2. Expected workflow triggered? | No | VERIFIED (absence) |
| 3. Started and completed? | Not applicable, no run | NOT VERIFIED |
| 4. Authentication succeeded? | Not applicable, no run | NOT VERIFIED |
| 5. Lock acquired or skipped? | Not applicable. With KV suspended, the expected result would be `503 lock_unavailable` (fail-closed) | NOT VERIFIED |
| 6. Ingestion executed? | No | NOT VERIFIED |
| 7. Provider requests succeeded? | None made | NOT VERIFIED |
| 8. Data persisted? | No (KV suspended) | BLOCKED |

**Registration facts (VERIFIED, GitHub REST API, 15:55 UTC):**
- Repo public, not archived, not disabled; default branch `main`.
- `orchestrator-cron.yml` state `active`, `updated_at` 2026-12-03T14:27:24Z (UI disable and re-enable).
- The file on `main` has blob `90141e2…`, identical to `a6f143c`. The trigger is `schedule: cron '17 * * * *'` plus `workflow_dispatch`. The hourly cron has been on `main` since `d6b28dd` (12:12 UTC).
- The last push to `main` was at 14:32:13Z, after the re-enable.
- The commit authors of the last cron edits (`2c93101`, `b1cd43d`) and of `a6f143c` resolve to the GitHub account `thachnn87`.
- githubstatus.com reported all systems operational, with Actions and Webhooks green. The last incident (11:29–11:57 UTC) ended before the re-enable. Push-triggered CI ran normally all day.
- The other scheduled workflows (`drift-scan-cron`, `health-archive-cron`, `repair-enrichment-cron`) are still `disabled_inactivity` (not re-enabled, by design: one schedule only).

**Not done (by rule):** no `workflow_dispatch` to "test" the schedule (it would hit `503 lock_unavailable` and spend KV commands for no evidence), no duplicate schedule, no QStash. The Vercel daily cron (04:15 UTC) remains the floor.

**Next (FREE):** observe the 16:17 and 17:17 slots passively. If there are still none after 24 h, the owner option is a one-line cron-comment commit on `main`, which forces GitHub to re-parse the schedule, or contacting GitHub Support. Both are owner decisions.

---

## A. Executive verdict

**PARTIALLY RECOVERED — DATA RESTORE BLOCKED.** Not READY FOR RELEASE:

- Production KV `goalradar-kv` is still suspended (Upstash Free quota), and the data pages render their unavailable states. This is **BLOCKED**.
- The match/team page and sitemap CDN fixes are **VERIFIED on Preview only**. They are NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED.
- WP5 is **NOT VERIFIED — NO SCHEDULED EVENT OBSERVED**. There was no `schedule` run at or after the 13:17 UTC slot (watched until 13:51:11), and none since 2026-11-07 (§D).
- The sitemap is 317 URLs, against 3,032 before the outage. The 2,715 KV-sourced URLs are not restored (§E).
- The `ws` advisory is open (§G).

The code gates for this branch pass (§H). The branch is the release candidate once the infrastructure blockers clear. Recovery steps are in `KV-CONTROLLED-RECOVERY-RUNBOOK.md`.

## B. WP2 final evidence

Columns:
- **A** = Production before the branch (`d6b28dd`, `curl`).
- **B** = Local after the branch (`next start` of the branch build, KV unset; response headers only, since a local server has no edge).
- **C** = Preview after the branch (Vercel edge, signed-in Chrome `fetch`).
- **D** = Production after the branch.

The branch is not deployed, so column D is not verified for any route. Preview results are not Production recovery.

| Route | A. Production before (VERIFIED) | B. Local after (VERIFIED) | C. Preview after (VERIFIED) | D. Production after |
|---|---|---|---|---|
| `/` | ISR. HIT age 98 → STALE age 120 → HIT age 14 (12:19–12:23). `Cache-Control: public, max-age=0, must-revalidate`, `x-nextjs-prerender: 1` | not changed by the branch | not tested (no change) | n/a (no change) |
| `/fixtures?competition=FL1&cdn=T` | 200 MISS → HIT age 25 → STALE age 192 (+150 s) → HIT age 25 (12:19–12:23). Expired after >720 s idle: MISS 0.42 s → HIT 0.16 s (12:46:31). `Cache-Control: private, no-cache, no-store`; CDN header consumed by the edge | `Vercel-CDN-Cache-Control: max-age=120, stale-while-revalidate=600` present. Normalisation in §C | `/fixtures?competition=PL` MISS (13:18:27). Normalisation 35/35 (§C) | CDN header already live. Normalisation: **NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED** |
| `/results?competition=SA&cdn=T` | same cycle; expired MISS 0.39 s → HIT 0.13 s | as `/fixtures` | §C | as above |
| `/live?cdn=T` | same cycle; expired MISS 2.37 s → HIT 0.14 s | as `/fixtures` | §C | as above |
| `/standings?competition=PD&cdn=T` | 308 (legacy) MISS → HIT → STALE → HIT; expired MISS 0.38 s → HIT 0.16 s | one-hop 308 (§C) | one-hop 308 (§C) | **NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED** |
| `/match/560668-coventry-city-fc-vs-ipswich-town-fc` | **MISS on all 5 requests** (12:19:49, 12:20:01, 12:22:58, 12:23:22, 12:34:03), age 0, `private, no-cache, no-store, max-age=0, must-revalidate` | `Vercel-CDN-Cache-Control: max-age=300, stale-while-revalidate=600` + `Cache-Control: private, no-cache, no-store…` | `180fb2a`: **MISS 705 ms → HIT 51 ms** (13:18:26), browser `Cache-Control` unchanged. `77b40dc`: MISS → HIT (13:18:42) | **NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED** |
| `/teams/57-arsenal-fc` | **MISS on all 5 requests** (12:19:49–12:34:04), same headers | same as match | `180fb2a`: **MISS 726 ms → HIT 43 ms** (13:18:27) | **NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED** |
| `/sitemap.xml` (index, route handler) | **HIT**, age 2307 (13:1x). `Cache-Control: public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400`, `X-Matched-Path: /api/sitemap-index` | same `Cache-Control` + `Vercel-CDN-Cache-Control: max-age=3600, stale-while-revalidate=86400` | not re-measured | already cached before the branch. Header addition: **NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED** |
| `/sitemap/0–5.xml` (children) | **MISS on every fetch** (12:55; 13:1x on 0 and 4), age 0. `Cache-Control: public, max-age=0, must-revalidate`, `X-Matched-Path: /sitemap/[__metadata_id__]` | `/sitemap/2.xml`: `Cache-Control: public, max-age=3600…` + `Vercel-CDN-Cache-Control` (local server applies config headers) | `180fb2a`: `/sitemap/0.xml` HIT age 11 (52 ms); `/sitemap/2.xml` **MISS 296 ms → HIT 39 ms** (13:18:25); browser `Cache-Control` still `public, max-age=0, must-revalidate`. **Control** `77b40dc` (no sitemap header): `/sitemap/3.xml` **MISS ×3** (13:18:40) | **NOT VERIFIED IN PRODUCTION — BRANCH CHANGE NOT DEPLOYED** |

**Why match and team pages were never cached (VERIFIED):**
- The Upstash client defaults every request to `cache: "no-store"` (`node_modules/@upstash/redis/nodejs.mjs:228`). Because of that, Next renders `/match/[id]` and `/teams/[slug]` dynamically:
  - `next build` lists both as `ƒ`;
  - both are absent from `prerender-manifest.json`;
  - their `revalidate = 300` is ineffective.
- The function returns `private, no-cache, no-store`.
- **Branch fix:** add `Vercel-CDN-Cache-Control` from `next.config.ts` `headers()`.
- **Is `Vercel-CDN-Cache-Control` sufficient?** Yes, verified twice on Preview: the first request was MISS and the second, under a second, was HIT. Production already shows the same header making the four match-day routes HIT although they return the same `no-store`.

**Why Vercel shows `max-age=0` on child sitemaps (VERIFIED):**
- Next 16.4.6's metadata-route loader writes `Cache-Control: public, max-age=0, must-revalidate` into the sitemap handler's own response (`next/dist/build/webpack/loaders/next-metadata-route-loader.js:48`, `CACHE_HEADERS.REVALIDATE`).
- The `next.config.ts` rule regex does match `/sitemap/0.xml`, checked with Next's matcher and `routes-manifest.json`.
- On Vercel, the function's own `Cache-Control` wins over the routing-config `Cache-Control`. Under local `next start` the config value wins, so local testing cannot show this.
- The index route handler sets no `Cache-Control`, which is why `/sitemap.xml` is HIT.
- **`Vercel-CDN-Cache-Control` is sufficient for the children.** The function never sets that header, and the Preview control above shows MISS without it and HIT with it.
- The Dec 2 audit (§6) had already recorded this as P2 open: REPORTED.

**Layer attribution:**

| Layer | Evidence | Class |
|---|---|---|
| Edge cache | `x-vercel-cache`, `age` | VERIFIED |
| Function | Inferred from MISS (synchronous, 0.38–2.4 s) or STALE (background refill) | VERIFIED (by headers and timing; function logs not read) |
| Instance memory (pool/home-live memo 60 s, overlay 30 s) | not exposed | NOT VERIFIED |
| KV | Suspended. Pages show unavailable states: `/results` "not available right now", `/standings` "temporarily unavailable", `/fixtures` 0 match links | BLOCKED (VERIFIED symptom) |
| Provider | None during render (ADR-012; `match-snapshot.ts:520`) | VERIFIED in code; NOT VERIFIED at runtime |

## C. WP3 final evidence

**Final behaviour.** Local means 96 `curl` cases with hop counting. Preview means 35 URLs in Chrome: `redirect:'manual'` for the first response, then the final status and URL. Both are VERIFIED and identical.

| URL | First response | Final |
|---|---|---|
| `/fixtures`, `?competition=PL`, `?competition=all` | 200 | 200 (same URL) |
| `/fixtures?competition=ZZ`, `?competition=zz` | **404** | 404 |
| `/fixtures?competition=TOOLONGX`, `%3Cx%3E`, `%E0%A4%A` | 404 | 404 |
| `/fixtures?competition=pl` | 308 | 200 `/fixtures?competition=PL` |
| `/fixtures?competition=ALL` | 308 | 200 `/fixtures?competition=all` |
| `/fixtures?competition=` | 308 | 200 `/fixtures` |
| `/fixtures?competition=PL&competition=SA` | 308 | 200 `/fixtures?competition=PL` |
| `/fixtures?utm_source=x` | 308 | 200 `/fixtures` |
| `/fixtures?competition=PL&fbclid=abc` | 308 | 200 `/fixtures?competition=PL` |
| `/fixtures?competition=PL&date=2026-12-03` | 308 | 200 `/fixtures?date=2026-12-03&competition=PL` |
| `/fixtures?date=2027-01-02` (+30), `?date=2026-11-03` (−30) | 200 | 200 |
| `/fixtures?date=2027-01-03`, `2026-11-02`, `2026-02-30`, `abc` | 404 | 404 |
| `/fixtures?status=nope`, `?team=a/b`, 41-char team | 404 | 404 |
| `/fixtures?date=2026-12-04&team=` | 308 | 200 `/fixtures?date=2026-12-04` |
| `/results?date=2026-11-20`, `&competition=PL` | 200 | 200 (data BLOCKED: "No results found" in Production) |
| `/results?competition=TOOLONGX` | 404 | 404 |
| `/results?status=finished` | 308 | 200 `/results` |
| `/live?competition=ZZ` | 404 | 404 |
| `/live?date=2026-12-03` | 308 | 200 `/live` |
| `/live?competition=PL&fbclid=1` | 308 | 200 `/live?competition=PL` |
| `/standings?competition=PL`, `&fbclid=abc` | 308 | 200 `/league/premier-league/standings` (one hop; was 2) |
| `/standings?competition=ZZ`, `?competition=`, `?utm_source=x` | 308 | 200 `/standings` |
| `/standings?competition=WC` | 308 | 200 `/world-cup-2026-standings` |
| `/fixtures?competition=%50%4C` (encoded `PL`) | 200 | 200. See residual 1. |

**Confirmations:**

| Check | Result | Class |
|---|---|---|
| ≤ 1 hop | Local hop counter: maximum 1 across 96 cases | VERIFIED |
| No loops | 0 | VERIFIED |
| Valid params preserved | Kept in canonical order `date, competition, status, team`; first value wins on duplicates | VERIFIED |
| Unsupported competition codes | 404 on match-day pages; collapse to `/standings`. No 200 duplicates. Variants are `noindex, nofollow` with a canonical to the bare path | VERIFIED |
| Validation before data reads | `nonCanonicalQuery` and `invalidMatchDayParams` run before `getMatchPool` (fixtures l.58–65, results l.52–57) and before the `/live` feeds (l.54–64). `/standings` redirects before `getLeagueView` | VERIFIED in code |
| Internal links canonical | On Preview, a fully filtered `/fixtures` page has 16 links: 0 non-canonical; search-form fields in order `date,competition,status,team`. Unit test on `withParams` | VERIFIED |
| DateNav | Preview `?date=2026-11-03`: no previous link, next link present, picker `2026-11-03..2027-01-02`. `?date=2027-01-02`: previous link present, no next link | VERIFIED |
| Historical results URLs | URL behaviour correct. Data absent in Production | BLOCKED |

**SEO in Production (VERIFIED):**
- **robots.txt** disallows `/fixtures?`, `/results?`, `/live?` and `/standings?`, and declares the www sitemap.
- **Sitemap URLs:** all 317 return 200; none has a query string, the apex host or a non-www host.
- **Hosts:** apex → www in one 308. `http://goalradar.org/*` takes 2 hops; this is Vercel domain configuration, pre-existing and unchanged.

## D. WP5 final investigation

**Classification: NOT VERIFIED — NO SCHEDULED EVENT OBSERVED.**

Method: the public GitHub REST API (no credentials), polled every 3 minutes from 12:55 to 13:51:11 UTC (34 minutes past the expected 13:17 slot), plus a run-history query. No manual run was triggered and the lock was not touched.

| # | Question | Answer | Class |
|---|---|---|---|
| 1 | Scheduled event at the 13:17 UTC slot? | **No.** No `schedule` run for `orchestrator-cron` was created by 13:51:11. The newest scheduled run is **2026-11-07 16:27:54 UTC** (run https://github.com/thachnn87/goalradar/actions/runs/42391415353, `head_sha` `832d0a02ecc6904c816a59b01c01c02272d21c5b`) | VERIFIED |
| 2 | Workflow started? | No run exists | VERIFIED (absence) |
| 3 | Branch / commit executed | None. The default branch is `main`; the workflow file at `origin/main` `d6b28dd` has `schedule: cron '17 * * * *'` and `workflow_dispatch` | VERIFIED |
| 4 | Enabled on the default branch? | `state: active` (workflow API, 13:51). `updated_at` 2026-12-02 14:29:52 UTC (the re-enable) | VERIFIED |
| 5–11 | Endpoint reached, HTTP status, auth, lock, ingestion, provider calls, persistence | **No scheduled request was sent**, so there is nothing to observe. While KV is suspended, any run is expected to end `503 lock_unavailable` (fail-closed). That is not observed this round | NOT VERIFIED |

**Repository history (VERIFIED):**
- Runs created since 2026-12-02 14:00 UTC, across all workflows: 5 `push`, 1 `workflow_dispatch`, **0 `schedule`**.
- The only orchestrator run in that period is the manual `workflow_dispatch` at 2026-12-02 15:47:54 UTC (https://github.com/thachnn87/goalradar/actions/runs/46918978494, conclusion `success`). Its response was `lock_held` (REPORTED from the Dec 2 record; log not re-read).
- The newest `schedule` run of **any** workflow in the repository is 2026-11-08 11:27:33 (`drift-scan-cron`).
- Three sibling scheduled workflows have been `disabled_inactivity` since 2026-11-07/08: `drift-scan-cron`, `health-archive-cron`, `repair-enrichment-cron`.
- The schedule was `*/15` on `main` from the re-enable (Dec 2 14:29) until 12:12 UTC Dec 3, then `17 * * * *`. That is about 22 h with **0** scheduled events, where about 88 were expected.

**Cause:**
- **REPORTED pattern:** GitHub's 60-day-inactivity auto-disable stopped all scheduled workflows on Nov 7–8.
- **Why the Dec 2 re-enable has produced no events, NOT VERIFIED:** neither the re-enable nor the 12:12 push of a changed cron expression to `main` restarted schedule delivery. The GitHub API exposes no per-workflow schedule-registration state, so the cause cannot be determined from here.
- **Owner options (free; none executed):**
  1. In the Actions UI, disable and then re-enable `WC cache orchestrator`.
  2. Push one more commit touching the workflow file on `main` (this deploys Production only if the Ignored Build Step allows it).
  3. Keep the Vercel daily 04:15 UTC cron as the only scheduler.
- **Effect today:** none on data, because KV is suspended and every run would fail closed. QStash stays paused.

## E. Sitemap integrity and URL count discrepancy

| Child | Content | Source of URLs | 2026-12-02 audit (REPORTED) | Production 2026-12-03 13:2x (VERIFIED) | Preview `180fb2a` (VERIFIED) |
|---|---|---|---|---|---|
| 0 | core and static | code | 12 | 12 | 12 |
| 1 | WC flat SEO | code | 8 | 8 | 8 |
| 2 | WC hubs | code | 163 | 163 | 163 |
| 3 | competition/league | code | 30 | 30 | 30 |
| 4 | match + predict pages | WC: frozen dataset (KV-free). Leagues: `getRecentMatches` / `getUpcomingMatches`, then the KV cache `goalradar:sitemap:matches` | 2,708 (104 WC + 2,604 league) | **104** | 104 |
| 5 | team pages | `getStandings`, then the KV cache `goalradar:sitemap:teams` | 111 | **0** | 0 |
| Total | | | 3,032 | **317** | 317 |

**Findings:**
- **Cause (VERIFIED):** the whole reduction, 2,604 + 111 = 2,715 URLs, is in the two KV-dependent children. Both read through `readKVOnly`, with the KV sitemap cache as the fallback (`src/app/sitemap.ts` 445–600), and KV is suspended. Children 0–3 and the 104 frozen WC match URLs are generated without KV, are unchanged, and all 317 Production URLs return 200.
- **Can the old count be reproduced? NOT VERIFIED.** No source outside Production KV holds the league match or standings lists:
  - the repository has only the frozen WC dataset;
  - the Preview KV holds 51 seed keys and gives the same 317.
  - The 3,032 figure and its per-child split are REPORTED from `docs/reports/SEO-SITEMAP-INTEGRITY-AUDIT-2026-12-02.md` §4.
- **No URLs were fabricated.**
- **SEO recovery is not claimed.** 2,715 match, predict and team URLs are missing from the sitemap until KV returns and one ingestion has run.
- **After the branch is deployed:** children are edge-cached for 1 h with stale-while-revalidate for 24 h. After KV recovery, each child serves the reduced list at most once more before its background refresh. Allow up to about 1 h before re-counting.

**Arithmetic (VERIFIED):**
- 12 + 8 + 163 + 30 + 104 + 0 = **317** (Production, Preview).
- 3,032 − 317 = **2,715** = 2,604 (child 4: 2,708 − 104 WC) + 111 (child 5).

**The 2,715 URLs have not been restored.** They are not lost: they regenerate from KV-stored feeds once ingestion succeeds (runbook step 8).

## F. Production data recovery status

| Item | Status | Class |
|---|---|---|
| Production KV `goalradar-kv` | Suspended (Upstash Free quota). Data pages show their unavailable states (checked 12:39) | BLOCKED |
| Standings / fixtures / results / live | Not restored | BLOCKED |
| Team profiles (111) and league match URLs (2,604) | Not restored | BLOCKED |
| Results older than 30 days | Not restorable by ingestion (30-day window). Never claimed | NOT VERIFIED |
| WC-2026 archive | Intact (frozen dataset, `c9498255…54aab`) | VERIFIED |
| Recovery runbook | `KV-CONTROLLED-RECOVERY-RUNBOOK.md`: 12 steps, stop rules at 8K commands/day, 160 MB/day and 80 % of the month. Not executed | VERIFIED (document exists) |

## G. Security advisory and separate remediation plan

The `ws@8.21.0` finding (GHSA-37g9-w4hg-h9qr):
- **Severity:** high, CVSS 7.5.
- **Affected range:** 8.0.0–8.22.2; 8.23.x is available.
- **Path:** `goalradar → @vercel/postgres@0.10.0 → ws`, used server-side only by `src/lib/db.ts` and `api/subscribers`. No `ws` server or direct import in `src`.
- **Status:** open and not waived. Low internet exploitability, because the peer is the database endpoint.
- **Remediation:** lockfile-only `npm audit fix` on a separate branch `chore/ws-ghsa-37g9`, with full gates. Details and test requirements: `SEC-ADVISORY-WS-GHSA-37g9-w4hg-h9qr.md`.

The current branch is not modified for this.

## H. Release gate matrix (branch `fix/bounded-cache-keys` @ `180fb2a` + docs commit, vs `origin/main` `d6b28dd`)

| Gate | Result | Evidence |
|---|---|---|
| Git diff | **PASS** | 14 files at `180fb2a` (+420/−15). App (8): 4 match-day pages, `filters.ts`, `FilterBar.tsx`, `DateNav.tsx`, `next.config.ts`. 1 test. Docs. No package, lockfile, workflow or data changes |
| Lint | **PASS** | `eslint src next.config.ts --quiet`, exit 0 |
| TypeScript | **PASS** | `tsc --noEmit`, exit 0 |
| Tests | **PASS** | jest 752/752 (53 suites). GitHub CI success on the branch pushes |
| Build | **PASS** | `next build` exit 0. Vercel Preview Ready (`180fb2a`) |
| Frozen WC hash | **PASS** | `c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab`, 104 matches. No diff in `src/data/wc-2026-frozen` |
| Secret scan | **PASS** | Added lines in the branch diff: 0 credential patterns |
| Dependency advisory | **FAIL** | `ws` high (pre-existing, open). Separate remediation (§G) |
| WP2 evidence | **NOT VERIFIED** in Production | Preview MISS → HIT for match, team and sitemap children, with a control. Production unchanged (branch not deployed) |
| WP3 evidence | **PASS** (Local + Preview) | 96/96 local; 35/35 Preview; 16/16 links and the form canonical; ≤ 1 hop; 0 loops |
| WP5 evidence | **NOT VERIFIED** | No scheduled event observed (§D) |
| Production KV availability | **BLOCKED** | Suspended |
| Data restoration | **BLOCKED** | Not started (runbook ready) |
| Rollback availability | **PASS** (REPORTED IDs) | Production `2BbHF4B2AvpFrPErspm9MEQMsp73`; previous `G8HccoDwjhDxh41k7zwxcXsFAHCy`; bundles `goalradar-0344e50-2026-12-03.bundle`, `goalradar-18bdd2f-2026-12-03.bundle`. Not re-opened this round |

## I. Exact commits and changed files

| Commit | Files |
|---|---|
| `77b40dc` fix(cache): bounded cache keys, DateNav window, edge cache for match/team pages | `src/app/fixtures/page.tsx`, `src/app/results/page.tsx`, `src/app/live/page.tsx`, `src/app/standings/page.tsx`, `src/components/ui/DateNav.tsx`, `src/lib/filters.ts`, `src/lib/__tests__/kv-read-amplification.test.ts`, `next.config.ts`, `docs/reports/goalradar-rebaseline/FOOTBALL-DATA-LICENSING-INQUIRY.md` |
| `6b94e94` fix(urls): closed competition set, canonical case/order/empties, single-hop /standings | `src/lib/filters.ts`, `src/app/standings/page.tsx`, `src/components/ui/FilterBar.tsx`, `src/lib/__tests__/kv-read-amplification.test.ts` |
| `180fb2a` fix(cdn): edge cache for sitemaps; WP2/WP3 release verification record | `next.config.ts`, `src/lib/__tests__/kv-read-amplification.test.ts`, `docs/reports/goalradar-rebaseline/INC-2026-12-03-KV-QUOTA-EXHAUSTION.md`, this file, `.ai/HANDOFF.md`, `.ai/CHANGELOG.md` |
| docs commit (this round) | this file, `docs/reports/goalradar-rebaseline/KV-CONTROLLED-RECOVERY-RUNBOOK.md`, `docs/reports/goalradar-rebaseline/SEC-ADVISORY-WS-GHSA-37g9-w4hg-h9qr.md`, `.ai/HANDOFF.md` |

## J. Next recommended action

1. **Owner (free, no code):**
   - **WP5:** in GitHub Actions, disable and then re-enable `WC cache orchestrator`, then watch one `:17` slot. Expected result while KV is suspended: a `schedule` run that ends `503 lock_unavailable`, which is BLOCKED — PRODUCTION KV INFRASTRUCTURE.
   - **KV:** watch the Upstash console for unsuspension.
2. **When KV is reachable:** execute `KV-CONTROLLED-RECOVERY-RUNBOOK.md` step by step.
   - **Deploy decision:** deploying `fix/bounded-cache-keys` **before** the first ingestion lowers KV reads (match/team/sitemap edge caching). Owner decision, with all code gates passing.
3. **Separately:** the `ws` remediation branch (§G).

## Residual issues

1. **Percent-encoded spellings of valid values** (`%50%4C` = `PL`) are separate edge cache keys. The set is bounded, the pages are `noindex`, and robots.txt disallows `?` URLs.
2. **The 404 page under `/fixtures` carries the `/fixtures` title.** The status is a correct 404 (cosmetic, pre-existing).
3. **`http://goalradar.org/*` takes 2 hops** (Vercel domain configuration; unchanged).
4. **Today-feed TTL:** 45 min against the hourly cadence (runbook facts table). Readers fall back to the DR copy. Revisit after recovery.

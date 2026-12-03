# INC-2026-12-03 — Production KV quota exhausted (site shows no data)

Status: Current. **P0 open.** The read-amplification fix is implemented and tested on branch `fix/kv-read-amplification`; Production data stays unavailable until the Upstash Free monthly quota resets (timing undocumented). FREE-ONLY policy: no upgrade (owner decision 2026-12-03).
Owner: Project maintainer
Last Reviewed: 2026-12-03
Update Trigger: Update on deployment, on KV reset, after the first post-reset ingestion, and after each budget review.
Authority: Incident record and the KV free-tier operating budget. Operations: `docs/deployment/OPERATIONS.md`. Scheduler: `docs/deployment/EXTERNAL-SCHEDULER-RUNBOOK.md` (branch `scheduler/qstash-recovery`).

## 1. Symptoms (2026-12-03 ≈ 11:31 UTC)

Every data page returned HTTP 200 with no data:
- the homepage (counts, today, standings, results, fixtures);
- `/live`, `/fixtures`, `/results`, `/standings`;
- all six league tables;
- team pages.

The pages showed "temporarily unavailable" or "data issue on our side".

## 2. Root cause (confirmed)

**1. The Production KV is suspended.** In the Vercel-managed Upstash console, `goalradar-kv` (Free, us-east-1) shows "Database is suspended due to monthly bandwidth limit". Usage:
- **Commands 664K / 500K per month**: 16,150 writes, 647,555 reads;
- **Bandwidth 28 GB / 10 GB per month**;
- storage 8 MB.

The daily chart shows Sun–Tue at about zero and **Wednesday 2026-12-02 at about 650K**, the day of the cut-over (rebuild live at 13:20 UTC). Vercel runtime logs show every page read failing: `[KV] readKVOnly(WithMeta) error … ERR This database has reached current Fixed plan limits`.

**2. Why the rebuild read so much: on-demand renders × uncached KV reads.**

Vercel Observability, last 12 h, function invocations by route:

| Route | Invocations |
|---|---|
| `/fixtures` | 35K |
| `/results` | 5.2K |
| `/match/[id]` | 3.7K |
| `/live` | 3.5K |
| `/standings` | 3.5K |
| `/teams/[slug]` | 870 |
| `/` | 168 |

Mechanism:
- `/fixtures`, `/results`, `/live` and `/standings` read `searchParams`, so they render on demand for every URL (`revalidate` does not apply).
- `DateNav` and `FilterBar` link to date × competition × status variants. `/fixtures` also accepts free-text `team`.
- The variants were `noindex, follow`, so crawlers kept walking an unbounded URL space.

Per-request KV cost, measured with the local harness meter (`scripts/dev/e2e-local.mjs <dir> meter`; fixture data, so byte counts are lower than in Production):

| Route | Before (cold / warm), commands | After (cold / warm), commands |
|---|---|---|
| `/fixtures` and **every** `?date=/competition=/status=` variant | 13 / 13 | 12 GETs once per 15-min L1 window, then **0** |
| `/fixtures?date=2028-01-07` | 13 (HTTP 200) | **404, 0** |
| `/results` (± params) | 13 / 13 | 0 / 0 |
| `/standings` | 18 / 18 | 6 / 0 |
| `/live` | 2 / 1 | 3 / 0 |
| `/match/[id]` | 21 / 21 | 2 / 2 (snapshot GET + build-lock SET NX, only when no snapshot exists) |
| `/teams/[id]` | 25 / 24 | 1 / 0 |

Reconstruction from the 12-hour invocation counts:

| Route | Calculation | Commands |
|---|---|---|
| `/fixtures` | 35K × 13 | ≈ 455K |
| `/match` | 3.7K × 21 | ≈ 78K |
| `/results` | 5.2K × 13 | ≈ 68K |
| `/standings` | 3.5K × 18 | ≈ 63K |
| `/live` | | ≈ 5K |
| **Total** | | **≈ 670K** (Upstash counted 664K) |

The bandwidth came from `MGET`s of full `goalradar:match:{id}` snapshots (head-to-head, standings, lists) for up to 120 ids per feed.

**Like-for-like:** the same 42 requests (21 routes, cold then warm) cost **371 KV commands before and 26 after (−93 %)**. Bytes fell from 362 KB to 257 KB on fixture data; the 257 KB is one-off L1 refills. In Production, snapshot `MGET`s dominated the bytes and are now limited to in-play candidates.

**Source of the amplification:**
- `src/lib/match-state-overlay.ts` `overlayMatchStates`: an **uncached** `MGET` of up to 120 snapshots per call, called for each of the 12 league feeds in `getMatchPool`, and from `getUpcomingMatchesCached` / `getRecentMatchesCached` (`src/lib/api.ts:201,224`) **outside** the L1 cache.
- `src/app/fixtures/page.tsx`, `src/app/results/page.tsx`: unbounded params; invalid values fell back to "today" (duplicate pages); `follow: true` on the variants.
- `src/components/ui/DateNav.tsx`, `src/components/ui/FilterBar.tsx`: followable links into the variant space.
- `src/lib/home-live.ts` `readHomeLiveInputs`: one uncached `MGET` of the live and today feeds plus their DR copies on every homepage and `/live` regeneration (30–60 s).

**3. Contributing factor: no working frequent scheduler.**
- GitHub `schedule` has not fired since re-enable on 2026-12-02 14:29:56 UTC: 0 scheduled runs in about 21 h, and historically gaps of 4–7 h.
- QStash is paused (authentication unresolved).
- Only the Vercel daily cron (04:15 UTC) remains.

This did not cause the outage. It does mean the site would have aged even without the quota problem.

## 3. Fixes (branch `fix/kv-read-amplification`)

| File | Change |
|---|---|
| `src/lib/match-state-overlay.ts` | Reads snapshots only for matches that can have advanced (in play, or not finished with kick-off in [now − 4 h, now + 15 min]); in-process cache 30 s per id; no KV call when nothing qualifies; breaker-aware |
| `src/lib/kv-breaker.ts` (new) | After a KV error, KV reads are skipped for 60 s per instance, so a suspended or failing DB is not hammered |
| `src/lib/kv-cache.ts` | `readKVOnly` / `readKVOnlyWithMeta` honour the breaker and trip it on error (the DR fallback is unchanged) |
| `src/lib/home-live.ts` | `readHomeLiveInputs` memoised 60 s per instance; breaker-aware |
| `src/lib/football-view.ts` | `getMatchPool` memoised 60 s per instance (per day); a failed load is never pinned |
| `src/lib/filters.ts` | `invalidMatchDayParams`: date ±30 days (the data window), status allow-list, competition format, team ≤ 40 chars with safe characters |
| `src/app/fixtures/page.tsx`, `src/app/results/page.tsx` | Invalid or out-of-window params → `notFound()` before any data load; variants `noindex, nofollow` |
| `src/app/live/page.tsx` | variants `noindex, nofollow`; `revalidate` 30 → 60 |
| `src/app/page.tsx` | `revalidate` 60 → 120 (data changes only on ingest) |
| `src/app/match/[id]/page.tsx` | `revalidate` 60 → 300 |
| `src/app/robots.ts` | `Disallow: /fixtures?`, `/results?`, `/live?`, `/standings?`; the canonical bare paths remain crawlable and indexable |
| `src/components/ui/DateNav.tsx`, `FilterBar.tsx` | `rel="nofollow"` on variant links |
| `scripts/dev/local-harness.mjs`, `scripts/dev/e2e-local.mjs` | KV meter (`HARNESS_KV_METER`) and `meter` step, for budget measurement |

Unchanged:
- no provider call from page rendering;
- stale and unavailable labels;
- authentication;
- the frozen WC dataset (`c9498255…`, 104 matches);
- the WC archive pages, which measured 0 KV reads.

Tests: `src/lib/__tests__/kv-read-amplification.test.ts` (25 tests: overlay eligibility, cache and breaker; breaker on page-safe reads with the DR fallback intact; param bounds; robots). `dep0-home-live.test.ts` gains memo isolation and a memo test.
- Full suite 736/736.
- tsc 0.
- ESLint 0 errors (83 baseline warnings).
- Secret scans clean.

## 4. Free-tier operating budget (Upstash Free: 500K commands / 10 GB per month)

Daily allowance ≈ **16K commands / 330 MB**. Operating target ≤ **50 %**: **8K commands / 160 MB per day**.

| Consumer | Unit cost (measured) | Daily estimate |
|---|---|---|
| Orchestrator run | ≈ **106 commands** (70 GET, 35 SET, 1 EVAL), ≈ 0.3 MB read + similar written | 30-min cadence: 48 runs → **5.1K / ≈ 30 MB**. 60-min: 2.5K / 15 MB. 15-min: 10.2K (over target). |
| League feeds L1 refill | 12 GETs per instance per 15 min | ≈ 1.2K per warm instance |
| Standings L1 refill | 6 GETs per instance per hour | ≈ 0.15K |
| Home and live inputs | ≤ 1 MGET per instance per minute | ≤ 1.4K (fewer when idle) |
| Match pages | 1 GET per page regeneration (≤ 1 per 5 min per page) | crawler-dependent; Dec 2 rate at most about 7K, expected ≤ 2–3K after the 5× longer revalidate |
| Param variants | 0 (pool memo); out-of-window 404 with 0 | ≈ 0 |

Expected total with a 30-min cadence: **≈ 8–10K commands per day (50–60 %)**. With a 60-min cadence: **≈ 5–7K (35–45 %)**.

Decision rule:
- Start at 30 min.
- Read Upstash usage daily for 3 days after recovery.
- If commands exceed 10K per day or bandwidth exceeds 200 MB per day, move to 60 min and investigate the top route.

## 5. Recovery plan (no paid service)

Unknown (Upstash docs): the reset anchor (calendar month or rolling), whether a suspended free database unsuspends automatically, and whether rejected commands count.

1. **Do not** flush, delete or recreate `goalradar-kv`. Do not send repeated requests: the breaker limits Production to about one probe per instance per minute.
2. **Deploy this fix first**, so that when KV returns it is not re-exhausted.
3. Daily read-only check: the Upstash console for `goalradar-kv`, the usage counters, and the absence of the suspension banner.
4. When the database is available:
   1. One controlled ingestion via the Vercel Cron **Run** (authenticated with the Production `CRON_SECRET`).
   2. Verify `[Cron] orchestrator done | outcome=SUCCESS` and the six standings on www.
   3. Note: DR copies written 2026-12-02 expire on 2026-12-09. After that, pages show data only after a fresh ingest.
5. Scheduler:
   - The Vercel daily cron (04:15 UTC) is the guaranteed path.
   - QStash stays paused until its 401 is resolved (owner-side key check). When resumed, use a **30-min** cron per the budget, not 15.
   - GitHub `orchestrator-cron` stays enabled as best effort, but it has not fired.
6. If the quota does not reset by the start of the next calendar month, open the P1 free-storage comparison. No migration without a documented plan.

## 6. Remaining risks

- The data outage continues until the quota resets.
- Ingestion frequency is limited by the scheduler (QStash 401 open; GitHub schedule not firing).
- Match-page crawl volume is the largest unknown in the budget.
- Non-Google crawlers may ignore `robots.txt`. Variant renders now cost 0 KV, but they still use Vercel function invocations (Hobby free allowance).

## 7. Deployment (2026-12-03)

| Item | Value |
|---|---|
| Branch | `fix/kv-read-amplification` @ `18bdd2f` (pushed) |
| Preview | `goalradar-preview` `GeAAhmUvHMxFhcUYS8yzKoNHnx9V`. Cloud checks: robots.txt disallows; `/fixtures?date=2028-01-07`, `?date=yesterday`, `?status=everything`, `/results?date=2026-10-01` → 404 `noindex`; `?status=finished` → 200 `noindex, nofollow`; `rel="nofollow"` on date and filter links; canonical pages unchanged |
| Merge | `e0e659b` (`--no-ff`, tree identical to `18bdd2f`); `git push origin main` `98edd22..e0e659b`, no force |
| Production | **`G8HccoDwjhDxh41k7zwxcXsFAHCy`**: Ready, `goalradar-preview` "Canceled by Ignored Build Step" for `main` |
| Smoke test | apex 308 → www; `/`, `/live`, `/fixtures`, `/results`, `/standings`, `/leagues`, PL standings, WC hub and bracket, team page, sitemap all 200; new robots.txt live; bounded params 404; no Preview banner. Data still "temporarily unavailable" (KV suspended): expected and honestly labelled |
| Breaker | Runtime log `[KV-BREAKER] OPEN for 60s — ERR This database has reached current Fixed plan limits…`: at most one probe per instance per minute |
| Rollback | Promote `ER9LL7h24eHeihYDxTR9K2zbLsj9` (`98edd22`) or `CoRZF82D…` (`bd73aa4`); bundle `C:\dev\goalradar-backups\goalradar-18bdd2f-2026-12-03.bundle` (sha256 `4576a67a…`, verified) |
| WC frozen dataset | `c9498255d554bb46…`, 104 matches, unchanged before and after |

## 8. Stabilisation round (2026-12-03, branch `fix/free-tier-stabilization`)

### 8.1 Backups and DR (WP1), verified 12:10 UTC

- The Upstash console → `goalradar-kv` → Backups shows **"No data"**: no daily backup and no exports exist.
- The `goalradar:dr:*` copies live **inside the same suspended database**. They are not independently recoverable while it is suspended.
- What happens to TTLs during suspension is undocumented. Assume the copies written on 2026-12-02 (7-day TTL) are gone by 2026-12-09.
- Impact is low. Standings, fixtures, 30 days of results, team profiles and match details are all **re-derivable by one ingestion** from football-data.org. The WC-2026 archive is in the repository (`c9498255…`, 104 matches) and needs no KV.
- Restoring data therefore means waiting for the database to be reachable again, then one controlled ingestion. No backup restore is involved.

### 8.2 Corrections

| Item | Change | Why |
|---|---|---|
| Overlay look-back | 4 h → **6 h** (`OVERLAY_LOOKBACK_MS`) | covers long delays, extra time and penalties; `IN_PLAY`/`PAUSED` are always candidates at any age |
| Shared CDN cache | `Vercel-CDN-Cache-Control: max-age=120, stale-while-revalidate=600` on `/fixtures`, `/results`, `/live`, `/standings` (`next.config.ts`) | these pages are dynamic (searchParams) and were a function invocation plus KV read per request on whichever instance served them. Responses do not vary per user (no cookies or headers are read). The Vercel edge now serves repeats for all instances; browsers still revalidate |
| GitHub `orchestrator-cron` | `*/15` → **`17 * * * *`** (hourly, off the top of the hour) | a run costs about 106 KV commands even when skip-if-fresh avoids provider calls. Hourly is the free-tier baseline |

### 8.3 Corrected budget (replaces §4 "start at 30 min")

Baseline **hourly**: 24 runs × about 106 = **≈ 2.5K commands per day**, plus pages ≈ 3–5K, gives **≈ 5.5–7.5K per day** (34–47 % of the ≈ 16K daily allowance), under the 8K target. This is an estimate until measured after recovery.

A 30-min cadence is allowed only when measured usage over 3 days stays below 6K per day.

### 8.4 SEO review of the crawler controls

- `robots.txt` `Disallow: /fixtures?` and similar are prefix rules. They block only URLs with a query string; the bare canonical paths stay crawlable.
- A blocked URL cannot be fetched, so its `noindex` is not seen. Google can, rarely, list a blocked URL without content if it is linked externally. Mitigations: the variant links are `rel="nofollow"`, the canonical points to the bare path, and the variants are not in the sitemap.
- Date pages are noindex variants by design; they are not intended for indexing. Canonical pages are unaffected and the sitemap is unchanged.

### 8.5 Secondary free provider evaluation (WP5): research only, not integrated

Official pages read on 2026-12-03 (no sign-up, no API calls).

**football-data.org (primary).** Free: 10 calls per minute, 12 competitions including all six MVP, "Scores delayed".
- The terms (2018) do not address commercial use; email info@football-data.org to confirm.
- Credit required: "Football data provided by the Football-Data.org API".

**API Ninjas: fails.** The free tier is "personal, non-commercial" only and forbids caching and storage.

**TheSportsDB: fails.** The free key is for development; results and tables are capped (next/previous = 1, table = 5); live data is premium.

**SportScore: conditional pass.**
- About 10K requests per day per IP, no key, live with ≤ 60 s cache.
- Commercial use is allowed with a dofollow "Powered by SportScore" badge on every page, but the "early-stage" wording is undefined.
- Only `premier-league` and `uefa-champions-league` are confirmed; the other four are undocumented.
- No date or competition filter, so it fits a live overlay, not a source of record.

Gates before any integration:
1. Confirm the four league slugs.
2. Accept the badge.
3. Get written confirmation of free commercial use.
4. Human legal review (organisation policy).

Never overwrite trusted completed results from football-data.org.

### 8.6 Deployment (stabilisation)

| Item | Value |
|---|---|
| Branch | `fix/free-tier-stabilization` (`2c93101`, `0344e50`) |
| Preview | `8aDbx4C3RthVYP7CtSH8KsPkkRz8`: `/fixtures`, `/fixtures?status=finished`, `/standings` showed `x-vercel-cache` MISS → **HIT** |
| Merge | `d6b28dd`, pushed `e0e659b..d6b28dd` |
| Production | **`2BbHF4B2AvpFrPErspm9MEQMsp73`**: `/fixtures`, `/results`, `/standings`, `?status=finished` MISS → HIT (age 1–2 s); browser `Cache-Control` unchanged (`private, no-store`); out-of-window date 404; apex 308 → www; robots.txt live |
| Rollback | promote `G8HccoDwjhDxh41k7zwxcXsFAHCy` (`e0e659b`); bundle `goalradar-0344e50-2026-12-03.bundle` (verified) |
| Scheduler | GitHub `orchestrator-cron` now `17 * * * *`. While KV is suspended each run ends `503 lock_unavailable` (fail-closed, no provider calls) and the job fails visibly. QStash stays paused (401). Vercel daily cron stays at 04:15 UTC |

### 8.7 Release verification round (WP2/WP3/WP5, branch `fix/bounded-cache-keys`)

Full evidence: `WP2-WP3-WP5-RELEASE-VERIFICATION-2026-12-03.md`.

- **CDN (VERIFIED, Production):**
  - The four match-day routes cycle MISS → HIT → STALE (age > 120 s) → HIT after a background refill, then MISS once idle for more than 720 s.
  - **Defect:** `/match/*`, `/teams/*` and the sitemaps were MISS on every request. The match and team routes are dynamic because the Upstash client fetch is `no-store`; the sitemap `Cache-Control` is replaced on Vercel.
  - **Fix on branch:** `Vercel-CDN-Cache-Control` (300 s and 3600 s). Production effect NOT VERIFIED until deployed.
- **URLs (VERIFIED, local build plus isolated Preview):**
  - Unknown keys, duplicates, empty values, case variants and non-canonical key order redirect with one 308.
  - Unknown competition codes (now a closed set), out-of-window or impossible dates and invalid status or team values return 404 before any data read.
  - `/standings` resolves in one hop. No loops.
  - DateNav arrows and the date picker are bounded at ±30 days.
- **SEO (VERIFIED):** robots `?` disallows, sitemap URLs have no query string and no apex host, variant pages carry noindex with a canonical to the bare path, and apex → www is one 308. The sitemap shrank to 317 URLs while KV is suspended (BLOCKED on data).
- **Gates:** lint, tsc, 752/752 tests, build, WC hash and secret scan all pass. **The infrastructure gate is BLOCKED** (KV suspended), so Production was not deployed.
- **WP5:** NOT VERIFIED — NO SCHEDULED EVENT OBSERVED. There was no `schedule` run at or after the 13:17 UTC slot (watched until 13:51), and none repo-wide since 2026-11-08. The workflow is `active`.
- **Recovery runbook:** `KV-CONTROLLED-RECOVERY-RUNBOOK.md`. The `ws` advisory is tracked in `SEC-ADVISORY-WS-GHSA-37g9-w4hg-h9qr.md`.

### 8.8 Production release and post-deploy verification (2026-12-03, 14:32–15:55 UTC)

Full evidence: `WP2-WP3-WP5-RELEASE-VERIFICATION-2026-12-03.md` §0.

- **Release (VERIFIED):** `main` `a6f143c` (bounded cache keys, edge cache for match/team/sitemaps, `ws` 8.23.1) is live as deployment `6WPAzFYU8pPRwuUR2PGkkwQXPnkZ`. The rollback target is `2BbHF4B2AvpFrPErspm9MEQMsp73` (`d6b28dd`), still Ready.
- **CDN (VERIFIED):** `/match/*`, `/teams/*` and the sitemaps go MISS → HIT in Production. The WP3 matrix (90 cases) in Production is identical to local.
- **Availability (VERIFIED, 14:50 UTC):** every public route returns 200 with honest unavailable or empty states. `/world-cup-2026` serves real frozen data. The sitemap has 317 URLs.
- **Caches self-recover (VERIFIED in code):** no purge is needed after KV returns. Procedure: runbook §13.
- **Upstash (VERIFIED, console ~15:00 UTC):** still suspended at 664K / 500K commands, 28 GB / 10 GB, 7 MB stored. The counters are unchanged, no reset date is shown, and the only offered path is a paid upgrade (not taken).
- **WP5:** NOT VERIFIED — NO SCHEDULE EVENT OBSERVED for the 15:17 UTC slot (watched until 15:55 UTC). The workflow is `active` and registered from `main`.
- **Data:** still BLOCKED. The verdict stays **PARTIALLY RECOVERED — DATA RESTORE BLOCKED**.

### 8.9 Cold match render while KV is suspended (2026-12-03 17:00 UTC)

- **Symptom (VERIFIED):** every cold `/match/{id}` took about 14.5 s (TTFB 0.4 s, then a streamed boundary), including unknown ids.
- **Cause (VERIFIED, Vercel runtime logs for `/match/999999999`):**
  - Upstash rejected each command in about 1 s with a plan-limit error;
  - the snapshot build lock (`SET NX` with `.catch(() => null)`) took that error for contention and slept 3 s ("LOCK-MISS … waiting 3s");
  - the snapshot, DR, live and authority readers did not use the KV breaker.
- **Fix:** `8827e2f` (branch `fix/kv-breaker-snapshot`, CI run 47157075626 succeeded), deployment `9wix4Ekn3XkP4x8V967oXFzhbKAp`.
- **Production after (VERIFIED, 17:02 UTC):** 2.2 s for the first cold render (it trips the breaker), then 0.4–0.7 s. Logs show no KV round trips while the breaker is open. Other routes return 200. The sitemap is unchanged. The WC hash is unchanged.
- **Unchanged:** the orchestrator run lock (fail-closed), and the not-found rendering for matches without data (pre-existing; BACKLOG).

# Production KV controlled recovery runbook

Status: Prepared. **Do not execute while `goalradar-kv` is suspended.**
Owner: Project maintainer
Last Reviewed: 2026-12-03
Update Trigger: Update after each recovery step is executed, and if the KV database, plan or provider changes.
Authority: Step order and stop rules for restoring Production data after INC-2026-12-03. Incident and budget: `INC-2026-12-03-KV-QUOTA-EXHAUSTION.md` (§4, §8.3). Evidence: `WP2-WP3-WP5-RELEASE-VERIFICATION-2026-12-03.md`.

**Rules:**
- FREE-only, with no upgrade or paid service at any step.
- No secrets in terminals, chat, screenshots or files.
- One writer: only the main checkout deploys, and only one ingestion runs at a time.
- Do not flush, delete or recreate Production KV.
- Do not bypass the orchestrator run lock.
- QStash stays paused.
- The frozen WC-2026 dataset is not touched. Its SHA-256 must stay `c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab` (104 matches) before and after recovery; check with `npm run check:wc-frozen`.

**Facts the steps rely on (VERIFIED in code unless marked):**

| Item | Value | Source |
|---|---|---|
| Ingestion entry point | `GET /api/cron/orchestrator`. Bearer `CRON_SECRET` (cron scope); tasks run sequentially | `src/app/api/cron/orchestrator/route.ts` |
| Run lock | `goalradar:lock:cron:orchestrator`, `SET NX EX 360`, compare-and-delete release. Fail-closed `503 lock_unavailable` when KV is unreachable | `src/lib/cron-run-lock.ts` |
| Skip-if-fresh | standings and WC fixtures 30 min; today 55 s; teams 6 h | `route.ts` 116–150 |
| Team profiles per run | at most 25 provider calls, plus the run budget (`maxDuration` 300 s) | `route.ts:148` |
| Results retention | last-30-days window (`resultsWindow`) | `src/lib/match-feed-policy.ts:10,52` |
| Competitions ingested | WC, PL, PD, BL1, SA, FL1, CL. WC comes from the frozen archive (KV-free for pages and sitemap) | `src/lib/refresh.ts:503`, `src/lib/leagues.ts` |
| Provider limit | football-data.org Free: 10 requests/min, enforced at 7 s per request | `route.ts:141` (code comment) |
| Snapshot builds | no provider calls | `src/lib/match-snapshot.ts:520` |
| Sitemap sources | children 4 and 5 read KV through the stored league feeds, standings and the `goalradar:sitemap:{matches,teams}` caches | `src/app/sitemap.ts` 445–600 |
| One orchestrator run | ≈ 106 KV commands (70 GET, 35 SET, 1 EVAL) | REPORTED (INC §4 measurement) |
| Free allowance | ≈ 16K commands/day and 330 MB/day (500K and 10 GB per month). **Safety budget: 8K commands/day and 160 MB/day** | REPORTED (INC §8.3) |
| Today feed TTL | `TODAY_STALE_SEC` = 45 min, tied to a 15-min cadence. At the hourly cadence the key expires about 15 min before the next run, and readers fall back to the 26 h DR copy | VERIFIED in code (`route.ts` 130–137). Risk noted, not changed |

---

## Step 0 — Preconditions (all must hold; otherwise stop)

- Production is `2BbHF4B2AvpFrPErspm9MEQMsp73`, or `fix/bounded-cache-keys` if the owner has deployed it. Note the rollback ID.
- No deploy is in progress. QStash is paused. The scheduler worktree is not pushed.

## 1. Confirm KV connectivity and command availability

- **Upstash console** (`goalradar-kv`, Vercel-managed account, us-east-1): status is not "Suspended". Record the monthly commands and bandwidth counters (the starting point for step 11).
- **Data Browser:** confirm the database answers reads. Read-only; no writes, no flush.
- **Public signal:** after the next page render, `/standings` no longer shows "temporarily unavailable".

**Stop rule:** if the console still shows suspended, or reads fail, end the run here and keep the verdict BLOCKED.

## 2. Confirm namespace and configuration

- **Vercel → goalradar-v2 → Environment Variables (Production):**
  - the KV URL host belongs to `goalradar-kv`, not the preview database;
  - confirm by name only; never reveal values.
- **Data Browser:** `goalradar:env` is absent or not `"preview"`.
  - The preview marker belongs to the separate `goalradar-preview-kv` account.
  - If Production holds `"preview"`, stop: this is the wrong database.
- **Key families present:** `goalradar:live:matches`, `goalradar:match:*`, `goalradar:dr:*`, `goalradar:wc:authority:v1`. Note whether the DR keys (7-day TTL) survived the suspension. That decides whether pages can serve DR data before ingestion.

## 3. Confirm no concurrent ingestion

- **GitHub Actions `orchestrator-cron`:** no run in progress. If the hourly schedule is generating events by then, choose a window at least 10 minutes away from :17.
- **Vercel cron:** the daily 04:15 UTC run is not in progress.
- **Data Browser:** `goalradar:lock:cron:orchestrator` is absent. If it is present, wait for its TTL (≤ 360 s). Never delete it.

## 4. Validate provider limits and coverage

- The football-data.org key is Free tier.
- The six MVP leagues (PL, PD, BL1, SA, FL1, CL) are available on Free. National-team profiles return 403 on Free (REPORTED), so they are out of scope.
- **One ingestion run makes about:**
  - 6 standings calls;
  - 6 results calls (30-day window);
  - 6 upcoming calls;
  - 1 today call;
  - up to 25 team calls.

  At 7 s each that is about 300 s and fits the run budget. No secondary provider.

## 5. Restore the six competition datasets (standings, upcoming, results)

- **Trigger exactly one run.** Use the Vercel cron (`Run` in Vercel → Cron Jobs, which sends Vercel's own cron auth), or GitHub `workflow_dispatch` on `orchestrator-cron`. Never both, never parallel.
- **Read the response summary:** HTTP 200, outcome `SUCCESS` or `PARTIAL`, the per-task OK/SKIPPED/FAILED list and the lock result.
- **Stop rule:** `503 lock_unavailable`, or any `FAILED` with a quota or 429 reason. Do not retry in a loop. Wait for the next hourly slot.

## 6. Fixtures and results within the retention window

- Results cover the last 30 days only (`resultsWindow`). Older history is **not** restored by ingestion and is not claimed.
- Upcoming fixtures cover the provider's upcoming window per competition.
- **Check:** `/results` lists matches for each of the six competitions, and `/fixtures` lists upcoming days. `/results?date=` for a date within 30 days shows matches where games were played.

## 7. Team pages and match details

- **Team profiles:** at 25 provider calls per run, the 111 league teams (Dec 2 sitemap count) need **at least 5 runs** at the hourly cadence (≈ 5 h), not one. Track the count of `goalradar:/teams/{id}` keys (written by `refreshEndpoint('/teams/${id}')`, `route.ts:540`, through `kv-cache.ts:127`), or the team sitemap count, per run.
- **Match detail:** built from stored feeds with no provider call. Pages are available once step 5 succeeds. The 104 WC matches come from the frozen archive and are unaffected.

## 8. Rebuild the sitemap from persisted records

- No manual sitemap writes and no fabricated URLs.
- Children 4 and 5 regenerate from the stored feeds and standings on every render.
  - The KV copies `goalradar:sitemap:{matches,teams}` (`SITEMAP_CACHE_TTL_SEC` = 24 h, `src/app/sitemap.ts:76`) are only the fallback when that read fails.
  - Edge cache, if the branch is deployed: 1 h plus 24 h stale-while-revalidate. The first fetch after recovery may still serve the reduced list once.
- **Expected after full recovery:** about 2,708 entries in child 4 and 111 in child 5 (Dec 2 baseline, REPORTED). Accept the real count and record any difference with its reason.

## 9. Verify counts, timestamps and freshness

- **Per competition:** standings rows (20 or 18 per league; CL league phase); recent-results count; upcoming count; `fetchedAt` within the last run.
- **Pages:** the freshness labels on `/`, `/live` and `/results` show the new `fetchedAt`, not a fallback.
- **WC hash:** `npm run check:wc-frozen` is unchanged.

## 10. Representative public pages (read-only `curl` or browser)

- `/`, `/fixtures`, `/results`, `/live`, `/standings`, `/league/premier-league/standings`;
- one match page per league, and one team page per league;
- `/sitemap.xml` plus children 0–5.

Expect 200 with real data and no "temporarily unavailable" states.

## 11. Measure KV commands and bandwidth

- Take the Upstash counters before step 5, after each run, and after 1 h and 24 h of normal traffic.
- **Compute:** commands per run (expected ≈ 106, REPORTED), page traffic per hour, and MB per day.
- **Compare against the safety budget:** 8K commands/day and 160 MB/day.

## 12. Stop rules (consumption)

- **Stop triggering runs** and leave the schedule as it is if any of these hold:
  - daily commands are projected above **8K**;
  - bandwidth is projected above **160 MB/day**;
  - month-to-date usage passes **80 %** of 500K commands or 10 GB.
- Then record the counters and escalate to the owner. No paid upgrade.
- Reduce load only with free measures already available: the CDN cache (branch deploy), crawler controls, and a longer cadence.

## After recovery

- Update INC §8 and the verification report. Re-count the sitemap.
- Re-run WP5 (first scheduled event) and the historical results check.
- **Verdict:** move to RECOVERED only when steps 5–10 pass and consumption is within budget for 24 h.

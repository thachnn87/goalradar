# GoalRadar Recovery Execution Report — 2026-11-30

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update after the next execution phase (Preview validation or cut-over).
Authority: Summary of the recovery phase. Details: `DATA-PIPELINE-RECOVERY-AUDIT.md`, `FOOTBALL-PROVIDER-DECISION.md`, `PREVIEW-ISOLATION-READINESS.md`, `PRODUCTION-RECOVERY-CUTOVER.md`.

Prepared by an AI agent (Claude Code). Nothing was pushed, merged or deployed; no Production setting, credential, workflow or KV entry was changed; no provider request was made with any token.

## 1. Baseline (verified 2026-11-30)

| Item | Reported | Actual |
|---|---|---|
| Branch / HEAD before work | `feature/goalradar-platform-rebuild` @ `82ce718` | ✔ clean tree; 71 commits ahead of `origin/main` |
| Backup | `goalradar-3c9670b-2026-11-28.bundle` | ✔ verified, sha256 `a41cd3c1…` |
| Production | `2zXUdCnFAuCRt6SmkMSdRCVQtHm4`, `main` `832d0a0`, Ready | ✔ |
| `FOOTBALL_API_KEY` | one, Production only | ✔ |
| Workflows | "disabled since Nov 8" | ✔ but **cause found**: `disabled_inactivity` (GitHub, 60 days without a commit on `main`) |
| Vercel projects / stores | — | one project `goalradar-v2`; one store `goalradar-kv`; no Preview project, no `PREVIEW_*` variable |
| `ENABLE_API_FOOTBALL` | — | not set (branch failover off) |

## 2. What changed (commit `d7cace5`, code; docs commit follows)

| Change | Why | Test |
|---|---|---|
| League upcoming/recent tasks critical | Fixtures/Results are P0; SUCCESS must mean their data refreshed | `b1-ingest-isolation.test.ts` |
| `vercel.json` daily Vercel Cron 04:15 UTC | floor under the external scheduler; GitHub cron proved unreliable | `recovery-scheduler.test.ts` |
| `scripts/dev/seed-preview-kv.mjs` | predictable, labelled Preview data without a provider key | `seed-preview-kv.test.ts` (4) |
| ADR-016 + 5 reports + OPERATIONS | single provider; scheduler design; cut-over | — |

## 3. Acceptance (fixture data, **locally tested** only)

| # | Check | Result |
|---|---|---|
| 1 | Production build | ✔ 385/385 pages, 0 provider calls |
| 2–7 | Home, fixtures, results, standings, match, team | ✔ 200 with fixture data (team page via 308 to `/teams/…`) |
| 8 | Freshness visible | ✔ "Updated … UTC", delayed/last-known notices (tests) |
| 9 | Provider errors don't crash pages | ✔ per-endpoint 403/timeout isolation; pages read KV only |
| 10 | KV outage | ✔ every crawled page 200/308, no 5xx; errors only in logs |
| 11 | Zero provider calls while rendering | ✔ 0 during both crawls |
| 12 | No secrets in client bundles | ✔ 0 secret variable names / provider host in `.next/static`; no leak in crawled HTML |
| 13 | Frozen WC data | ✔ sha256 `c9498255…`, 104 matches |
| 14 | Canonical + sitemap | ✔ canonicals `https://www.goalradar.org/…`; `sitemap.xml` 200 |
| — | Ingest | ✔ one real orchestrator run: SUCCESS, 30 provider calls, 0 failed, rate-safe inactive, 55 KV keys |
| — | Gates | jest **672/672** (49 suites), tsc 0, ESLint 0 errors / 83 warnings, secret + URL-secret scans PASS, WC architecture PASS |

Known harness-only issue: in about half of harness builds a few prerendered league pages come out empty; a direct full build on the same data rendered all 12 league table/club pages, and the pages are ISR (300 s) so an empty prerender would self-heal. To confirm on real Upstash during Preview validation.

**Real football data has not been verified** on the branch (cloud-tested: no; production-tested: no).

## 4. Recommendations

- **Provider:** football-data.org Free now (delayed, labelled); €12/month live tier when live scores matter; retire API-Football at cut-over (CP3 = retire, not rotate).
- **Schedule:** one full orchestrator run every 15 min (~1,090 provider calls/day, ≤ 8.6/min) from an external scheduler; daily Vercel Cron floor; GitHub as backup.
- **Preview:** code isolation ready; infrastructure missing.

## 5. Owner actions, in order

1. CP7: scope every `goalradar-v2` variable to Production only; disconnect `goalradar-kv` from Preview/Development.
2. Create `goalradar-preview` + Upstash `goalradar-preview-kv`; set `PREVIEW_KV_REST_API_URL/TOKEN`, `PREVIEW_CRON_SECRET`, `PREVIEW_REVALIDATE_SECRET`.
3. Approve pushing the branch (it becomes public); seed fixture data; agent validates Preview.
4. CP5/CP6: new `CRON_SECRET` and `REVALIDATE_SECRET`; delete `DEBUG_TOKEN`.
5. Approve the fast-forward of `main`; delete `API_FOOTBALL_KEY` + `ENABLE_AF_ENRICHMENT`; revoke the API-Football key.
6. One controlled orchestrator run → agent KV + page checks → create the external 15-min scheduler job → enable GitHub orchestrator, then health-archive and drift-scan after 24 h.
7. CP4 Upstash rotation in a maintenance window; delete the legacy Preview deployment.

**Next recommended step:** owner does steps 1–2 (≈ 30 min, no cost on free tiers), then tells the agent to verify the scopes and the Preview database.

## Addendum — Preview execution readiness (2026-12-02, second pass)

Nothing was pushed, created, re-scoped, deleted or deployed. Vercel was read only. One dropdown was opened to read its options and closed without saving.

| Area | Result |
|---|---|
| State | Re-verified: HEAD `7ad6c67` before this pass; 15 variables with unchanged scopes; System Environment Variables exposed; Production branch `main` (domains `www.goalradar.org`, `goalradar-v2.vercel.app`); Standard Protection; four workflows `disabled_inactivity`; branch not on GitHub. |
| Ignored Build Step | Vercel does not document the commands its presets generate, so the guide uses Custom commands tested in bash, sh and dash. `goalradar-v2` always builds Production and fails open; `goalradar-preview` builds only when `VERCEL_ENV=preview`. |
| Legacy Preview `4UGLFw7…` | Ready; behind Vercel sign-in (302); 2 `vercel.app` URLs, no custom domain; production values and pre-isolation code. Recommended: delete after Gate A. Not done. |
| Preview project creation | Importing deploys `main` as Production, and under Standard Protection the production `vercel.app` domain is public (observed on `goalradar-v2`). Gate C makes the first build fail (`exit 1`), then sets All Deployments protection (offered on Hobby) and a preview-only skip command before any real build. |
| Marker | Gap found: `goalradar:env = preview` was checked only by cron. Now checked before any KV use on Preview (build + runtime), and by the seed script. 9 new tests. |
| Provider | Retries: 403 never; 429 waits Retry-After then 1 retry; 5xx/timeout 1 retry; all through the 7 s limiter. A 403 or timeout blocks only its endpoint; only a 429 trips the global latch. A run lock prevents overlapping runs. The 30 requests per cold run were measured on **fixture data in the local harness**. Real-provider counts are still to be measured at the first controlled run. |
| Canonical | The branch uses `SITE_ORIGIN = https://www.goalradar.org` for metadata, sitemap and robots. No bare-domain URL apart from mailto addresses and comments. |
| Verification | 688/688 tests (50 suites); tsc 0; ESLint 0 errors / 83 warnings; keyless build 385/385. |

Next: owner Gate A (guide). Isolation is **not** cloud-verified.

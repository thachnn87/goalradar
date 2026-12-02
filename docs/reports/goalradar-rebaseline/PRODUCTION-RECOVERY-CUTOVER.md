# Production Recovery Cut-over

Status: Current — **prepared; every Production step needs owner authorization**
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update when the target commit, environment design or scheduler changes; record each executed step.
Authority: Cut-over runbook. Supersedes the cut-over/workflow parts of `PRODUCTION-RECOVERY-PLAN.md` §4–5; credential steps stay in `P0-ROTATION-CHECKPOINTS.md`.

Prepared by an AI agent (Claude Code). [V] verified, [L] locally tested, [I] inferred, [?] unknown. Nothing below has been executed.

## 0. Preconditions

| # | Item | State |
|---|---|---|
| P1 | CP2 football-data token | ✔ done 2026-11-30 |
| P2 | CP3 → **retire** API-Football at step 4 (no rotation) | decided (`FOOTBALL-PROVIDER-DECISION.md`) |
| P3 | CP4 Upstash `goalradar-kv` token rotation | owner, maintenance window — may run before or right after cut-over |
| P4 | CP5/CP6 new `CRON_SECRET` (Vercel + scheduler + GitHub), new `REVALIDATE_SECRET`, delete `DEBUG_TOKEN` | owner, **before** step 5 (the scheduler gets the new secret once) |
| P5 | Preview isolated and validated (`PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md` §1–8) | owner + agent |

## 1. What is deployed

`feature/goalradar-platform-rebuild` at the HEAD recorded in `GOALRADAR-RECOVERY-EXECUTION-REPORT.md` (tested commit). `origin/main` (`832d0a0`) is an ancestor [V], so `main` can **fast-forward** — no merge commit, Production Branch stays `main`, Vercel builds Production from it.

## 2. Environment variables

| Variable | Production (`goalradar-v2`) | Preview (`goalradar-preview`) | Development |
|---|---|---|---|
| `FOOTBALL_API_KEY` | ✔ (Production only) | — | — |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` | `goalradar-kv`, Production only | — | — |
| `PREVIEW_KV_REST_API_URL/TOKEN` | — | `goalradar-preview-kv` | — |
| `CRON_SECRET` / `PREVIEW_CRON_SECRET` | new (CP5) | own value | — |
| `REVALIDATE_SECRET` / `PREVIEW_REVALIDATE_SECRET` | new (CP6) | own value | — |
| `DEBUG_TOKEN` | **delete** (header-only `ADMIN_SECRET` if diagnostics are needed) | optional `PREVIEW_DEBUG_TOKEN` | — |
| `API_FOOTBALL_KEY`, `ENABLE_AF_ENRICHMENT` | **delete** at step 4 | — | — |
| `AUTHORITY_CACHE_ENABLED`, `AUTHORITY_CACHE_PILOT`, `ENABLE_ESPN_ENRICHMENT` | keep, Production only (no credential) | — | — |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Production only | `NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID` or unset | — |

Databases: `goalradar-kv` (Production) and `goalradar-preview-kv` (Preview, new, free tier [?]). Nothing else.

## 3. Scheduler

| Scheduler | Schedule | Role |
|---|---|---|
| External HTTP scheduler (cron-job.org or Upstash QStash) — `GET https://www.goalradar.org/api/cron/orchestrator` with header `Authorization: Bearer <CRON_SECRET>` | every 15 min | **primary** |
| Vercel Cron (`vercel.json`, in the deployed commit) | daily 04:15 UTC | floor if the primary stops |
| GitHub `orchestrator-cron` | `*/15` best-effort | backup + outcome gate in logs; auto-disables after 60 days without a commit on `main` |
| GitHub `health-archive`, `drift-scan` | as defined | enable after the first verified day |
| GitHub `repair-enrichment` | — | **stays disabled** |

Overlaps are safe: the run lock answers `SKIPPED lock_held`, and skip-if-fresh guards avoid duplicate provider calls [L].

## 4. Sequence

| Step | Who | Action | Pass criterion (never HTTP 200 alone) |
|---|---|---|---|
| 1 | owner | approve push of the branch; `git push origin feature/goalradar-platform-rebuild` | Preview build in `goalradar-preview` only (see readiness §3) |
| 2 | agent | Preview validation on fixture data | `preview-validate.mjs` PASS; Preview DB keys only |
| 3 | owner | approve Production; `git push origin feature/goalradar-platform-rebuild:main` (fast-forward) | Vercel Production deployment **Ready** |
| 4 | owner | delete `API_FOOTBALL_KEY`, `ENABLE_AF_ENRICHMENT`, `DEBUG_TOKEN` in Vercel; revoke the API-Football key in its dashboard | variables gone; redeploy Ready |
| 5 | owner | **one** manual orchestrator run (GitHub "Run workflow" on `orchestrator-cron`, or the scheduler's "run now") — no other job | JSON `outcome: SUCCESS` (or `PARTIAL` with `criticalNotRefreshed: []`); see §5 |
| 6 | agent | read-only KV inspection (Upstash Data Browser: key list + TTL; no writes) | §6 keys present, `fetchedAt` within 15 min |
| 7 | agent | page validation | §7 |
| 8 | owner | enable the external scheduler (15 min); then GitHub orchestrator | next two runs SUCCESS |
| 9 | owner | after 24 h of SUCCESS: enable health-archive, then drift-scan | their first run passes |

## 5. Expected first-run outcome

- Critical tasks OK: `standings-{pl,pd,bl1,sa,fl1,cl}`, `today-matches`, `live-matches`, `upcoming-*`, `recent-*` (20 provider calls ≈ 140 s).
- SKIPPED `wc_archived_frozen`: `wc-all-matches`, `wc-upcoming`, `wc-finished`, `wc-recent`, `standings-wc`, `wc-seed`, `revalidation`.
- Team tasks: up to 25 OK, the rest SKIPPED `cap_reached`/`time_budget` (non-critical; finish over the next runs).
- `rateSafe` inactive; no 403. A 403 on one competition → that league FAILED, others OK, outcome FAILED → stop and investigate (no retry loop).

## 6. KV keys to inspect (prefix `goalradar:`)

`/competitions/{PL,PD,BL1,SA,FL1,CL}/standings`, `/competitions/{code}/matches?status=SCHEDULED,TIMED`, `/competitions/{code}/matches?dateFrom=…&dateTo=…`, `/matches?dateFrom=<today>&dateTo=<today>`, `live:matches`; each entry's `fetchedAt` ≤ 15 min old and TTL > 0.

## 7. Page validation

`/`, `/live`, `/fixtures`, `/results`, `/standings`, `/league/premier-league/standings`, one finished match, one team page: 200, real team names (not "(fixture)"), "Updated … UTC" within the last run, no "unavailable" state, canonical `https://www.goalradar.org/…`, `sitemap.xml` 200. Real provider data counts as **verified** only after this step.

## 8. Rollback

Vercel → Deployments → promote `2zXUdCnFAuCRt6SmkMSdRCVQtHm4` (`main` `832d0a0`) back to Production ("Instant Rollback"), then `git push --force-with-lease origin 832d0a0:main` **only with owner approval** (or leave `main` ahead and redeploy the old deployment). KV payloads written by the branch keep the provider shape; `main` reading branch-only keys is not expected [I]. Pause the external scheduler during rollback.

## 9. Monitoring after deployment

- Scheduler failure e-mail on non-2xx (external scheduler setting).
- GitHub outcome gate fails the run on FAILED / critical PARTIAL / `lock_unavailable`.
- Daily: league table "Updated" time < 3 h; today feed < 15 min during match days.
- Uptime monitor on `/` (UptimeRobot, Bearer-free public URL).
- Weekly: Upstash command count vs ~1,100 provider-driven writes/day baseline.

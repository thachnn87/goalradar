# GoalRadar — Rebuild Strategy Decision

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Update when the strategy changes or a listed blocker is resolved.
Authority: Strategy decision (ADR-015). Evidence: `GOALRADAR-EXECUTION-REPORT.md`, `CP1-FOOTBALL-DATA-ACCOUNT-REVIEW.md`.

Prepared by an AI agent (Claude Code). Evidence labels: **[V]** verified at runtime on 2026-11-28 (local harness: real app, real orchestrator route, fixture provider, emulated KV), **[R]** repository evidence, **[H]** historical report, **[?]** hypothesis needing production validation.

## 1. Why the live site fails today

| Cause | Evidence |
|---|---|
| Production runs `main` (`832d0a0`, 2026-09-08), not the rebuild branch | [R] GitHub `main`; branch never deployed |
| On `main`, any football-data 403 suspends **all** provider calls for 1 h; HTTP 200 hides it | [V] Actions logs runs #1656/#1660: 0 ok / 12 skipped, rate-safe `disabled` |
| GitHub delivers the `*/15` schedule every ~4–7 h; feeds expire in between | [V] run timestamps |
| All four scheduled workflows are disabled since 2026-11-08 → no ingest at all | [V] GitHub Actions |
| **Free plan has no live scores** (delayed scores/schedules, 10 calls/min) | [V] football-data pricing / account |
| Page readers cached KV misses for up to 1 h (standings, teams) | [V] reproduced locally; **fixed** |
| 175 of 366 pages had "… \| GoalRadar \| GoalRadar" titles | [V] built HTML; **fixed** |

## 2. Is the rebuild branch's architecture sound?

Yes — verified end-to-end on 2026-11-28 [V]:

- Ingest: the real orchestrator route wrote 53 KV keys from 31 provider calls in 210 s; 27 tasks ok; the 4 WC endpoints answering 403 failed **alone** (rate-safe stayed inactive) — the `main` failure mode is fixed.
- Build: 385 pages, **0 provider calls**.
- Serving: home, live, fixtures, results, standings, league overview/table/fixtures/results/teams, competition redirect, finished and in-play match pages, team page all 200 **with data**; freshness lines on home/live/fixtures/results/team; **0 provider calls** during page rendering; no secret in any page; canonicals correct.
- KV outage simulation: all 20 pages still 200/308, no 5xx; errors only in logs.
- Frozen WC dataset unchanged (`c9498255…`, 104 matches); 659 tests.

## 3. Options

| | A — Continue the rebuild branch | B — Simplify selected subsystems | C — Fresh application |
|---|---|---|---|
| What | keep ingest→KV→read-only pages (ADR-012), fix verified defects, deploy | A + remove proven waste (WC provider tasks in the orchestrator, legacy `fetchFromAPI` dead code, duplicate audit logging), add scheduler with real cadence | new app; port data, components, SEO, monetisation |
| Engineering effort | hours (defects fixed in this session) | 1–3 days, incremental | 3–6 weeks |
| Time to first working site | **as soon as the owner completes rotation + Preview + deploy approval** | same, plus the B changes | weeks |
| Reuse | everything (659 tests, SEO surfaces, consent, frozen WC) | ~all | data/components only; tests and SEO behaviour re-proven |
| Main risks | production cutover; scheduler cadence; Free-plan limits | small regressions in touched modules | SEO equity loss, re-introducing solved bugs, long time with a broken site |
| Operational complexity | one orchestrator + 3 light jobs; KV; GitHub/Vercel cron | lower (fewer provider calls/run) | unknown until built |

## 4. Decision

**Option A now, with targeted Option B follow-ups.** A fresh rebuild (C) is rejected: the runtime evidence shows the branch architecture already works end-to-end; the failures are in `main`, scheduling and plan limits, which a rewrite would not fix. Rejected alternatives and their evidence are recorded above; durable rule changes are in ADR-015.

### Follow-ups (B, ordered by value)

1. **Scheduler with real cadence** (owner/infra): GitHub cron is best-effort (~6 h gaps). Options: Vercel Pro cron (`OPERATIONS.md` has the exact `vercel.json`), or an external scheduler sending `Authorization: Bearer` (UptimeRobot custom headers). Without this, "live" stays ~hours old regardless of code.
2. **Live scores** (business): Free tier = delayed. Real live requires the €12/month tier (or another provider). The code already has `scope=live` runs and a live feed.
3. Drop WC provider tasks from the orchestrator once confirmed unused by pages (WC is archived/frozen) — saves ~5 calls × 7 s per run of a 300 s budget.
4. Remove legacy `fetchFromAPI` in `src/lib/api.ts` (documented dead code).
5. League table pages: add the freshness line shown on other pages.

## 5. Production path (owner-gated, unchanged)

P0 rotation (`P0-ROTATION-CHECKPOINTS.md` CP2–CP9) → Preview project + dedicated KV (`B6-3-OWNER-RUNBOOK.md` E–J) → owner-approved push of `feature/goalradar-platform-rebuild` → Preview validation (`node scripts/preview-validate.mjs`) → Production deploy approval → scheduler cadence.

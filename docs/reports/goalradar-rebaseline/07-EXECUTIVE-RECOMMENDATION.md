# 07 — Executive Recommendation

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the owner decides on OD-1…OD-9 (`06-RISK-AND-DECISION-REGISTER.md`).
Authority: Proposal for owner decision.

Prepared by an AI agent (Claude Code) after a read-only audit of `a5d2a8c`. Evidence: reports 01–06.

## Recommendation in one paragraph

**Keep the stack and the new frontend; simplify the data backend hard; rebuild only the match and team pages; remove the debug/reliability sprawl and the World Cup live pipeline.** A full rebuild is not justified: the expensive-to-recreate assets (UX-001…004 pages, the frozen WC dataset, the orchestrator lock/task model, `refreshEndpoint` validation, SEO surface) are sound. What blocks launch is narrow and fixable: missing data writers, provider calls from page renders, a global 1-hour refresh latch, leaked credentials, unauthenticated debug/admin surfaces, an undecided canonical host, and two legacy page types. Estimated **≈ 20–23 engineering days** on the critical path plus owner actions.

## Answers

| Question | Answer |
|---|---|
| Keep the current architecture? | Keep **Next.js + Vercel + Upstash KV + football-data.org** and the new UI. Do not keep the backend "unchanged" (ADR-010 assumption) — it has grown ~23K lines that serve no user. |
| Simplify it? | **Yes — the main move.** Provider → one scheduled ingest → KV `{data, fetchedAt}` + last-known-good → read-only pages with freshness labels. FD-only for launch. |
| Rebuild selected modules? | **Yes:** match page (2 628 → ~500 lines), team page, live path (KV-only). |
| Full rebuild justified? | **No.** It would re-create working SEO, archive and UI for no user gain and push launch out by months. |
| What can be removed? | WC live pipeline (authority cache, wc-seed, WC tasks, ESPN/AF enrichment), reliability framework (7.9K LOC), 67 of 70 debug routes, admin pages, 3 of 4 workflows, ~39 duplicate/obsolete WC pages (via 308), unreachable modules, repo junk. Removal plan: 03 §3. |
| Minimum viable launch? | Home, Live ("In play"), Fixtures, Results, Leagues + 6 League Centers, Standings hub, Match, Team, consolidated WC 2026 archive, legal pages. No predictions/H2H/lineups/newsletter/push at launch. |
| Fastest safe route? | Owner unblock (secrets, host, plan, preview) → Foundation (CI, lint, security cut, host constant) → Data (ingest + KV-only) → Match/Team rebuild → SEO/consent → preview validation → deploy. |
| What first? | **Owner:** rotate the leaked football-data key and `CRON_SECRET` (R-01) and approve OD-1. **Engineering:** D-01 ingest task list (below). |

## Self-challenge (product-owner review)

1. *Right product?* Yes — scores, fixtures, results, tables for six leagues match the stated audience and the data actually available.
2. *Legacy complexity carried?* Only the parts with value: orchestrator core, frozen archive, UI. Everything else is scheduled for removal.
3. *Solving non-blockers?* Docs archive, search, favourites, affiliate, newsletter, paid data plan are explicitly post-launch.
4. *Simpler stack?* Same technologies, fewer layers: 1 job instead of 4, 1 read path instead of 4 match-state mechanisms, 3 debug routes instead of 70.
5. *Maintainable by a small team?* Yes — data pipeline estimated to shrink from ~10.8K to ≤ ~3K lines (INFERRED).
6. *Launch without the historical backlog?* Yes — DEP-1 is largely done (`readKVOnlyWithMeta`); DEP-2 becomes D-01; DEP-0.2C becomes D-02; UX-005/006 become M-01/M-02/M-04.
7. *SEO and WC protected?* Frozen dataset untouched; URLs kept or 308-redirected; one host.
8. *Costs controlled?* Provider calls become schedule-bound; ISR bounded by `revalidate` ≥ ingest cadence; plan decision (Pro) removes the Hobby ISR cap and commercial-use risk.
9. *Unnecessary services?* OneSignal, GA4 server reporting, Postgres/Resend can stay dormant until used; ESPN and api-football leave the launch path.
10. *Single highest-value next task?* **D-01** — without it, half the core pages are empty in production and a single 403 can freeze all refreshes for an hour.

## Recommended next Claude Code task (after owner approves OD-1)

```
GOALRADAR — D-01: INGEST TASK LIST (league feeds, live TTL, per-endpoint rate-safe)

Repo C:\dev\goalradar, branch feature/goalradar-platform-rebuild. Read
docs/reports/goalradar-rebaseline/02, 04 §3 and 08 (D-01) first.

Goal: every KV key read by a public page has a scheduled writer, and one
provider error can no longer stop unrelated refreshes.

Do:
1. Orchestrator (src/app/api/cron/orchestrator/route.ts, src/lib/refresh.ts,
   src/lib/orchestrator-tasks.ts): add tasks for the 6 tracked leagues —
   upcoming (/competitions/{C}/matches?status=SCHEDULED,TIMED, skip-if-fresh 6 h)
   and recent (/competitions/{C}/matches?dateFrom..dateTo FINISHED window used by
   the readers, skip-if-fresh 1 h). Use the exact key strings the readers in
   src/lib/api.ts / league-view use. Non-critical; within the run budget; max
   10 provider calls per run.
2. Live: write goalradar:live:matches with TTL >= 3 x cron cadence (not 30 s),
   and only call the provider when today's feed has a match within its in-play
   window; otherwise mark the task SKIPPED with a stable reason.
3. src/lib/rate-safe.ts + providers/football-data.ts: scope the latch per
   endpoint family; a 403 on one endpoint must not skip other endpoints.
4. While WC_2026_HISTORICAL_AVAILABLE: skip standings-wc and the four WC feed
   tasks with reason wc_archived_frozen. Do NOT touch wc-seed or legacy fd-id
   match URLs in this task (D-04).
5. Tests: orchestrator-route (new tasks, budget, skip reasons), rate-safe
   isolation (403 on A, B still refreshes), live TTL/skip logic.

Do not: change pages, package files, frozen data, workflows, env vars, Vercel
settings; push, merge, deploy, or call production/providers.
Verify: jest, tsc (only the 2 baseline errors), build (keyless), frozen checksum
c9498255...54aab, git diff. Update docs/ORCHESTRATOR_DURABILITY.md, .ai/CHANGELOG.md,
.ai/CURRENT_SPRINT.md. One local commit only if the owner asks. Report and stop.
```

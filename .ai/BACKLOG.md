# Backlog

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-07-01
Update Trigger: Update when backlog priority changes. Do not store live sprint state here.
Authority: Planning backlog only. Lower authority than `.ai/CURRENT_SPRINT.md` and current docs.

## P0

- **Production data restore (INC-2026-12-03).** BLOCKED until `goalradar-kv` is unsuspended (Upstash Free; reset timing undocumented; no free unsuspend path). Execute `docs/reports/goalradar-rebaseline/KV-CONTROLLED-RECOVERY-RUNBOOK.md` when it is.
- **GitHub scheduled events:** re-enabled 2026-12-03 14:27 UTC. No `schedule` event at the 15:17 UTC slot (report §0.1). Observe passively for 24 h. If still none, the owner chooses between a cron-comment commit on `main` and GitHub Support. Never add a duplicate schedule.
- **Owner decision on the Upstash Free reset:** ask support@upstash.com for the reset anchor and whether a suspended Free database resumes automatically.
- **Owner decision on rotation:** treat `CRON_SECRET` as potentially exposed (QStash form incident) and plan a coordinated rotation across Vercel, the GitHub secret and the paused QStash schedule.

## P1 (incident follow-ups)

- DONE 2026-12-03 — **Cold match-page render took 14.4 s** while KV was suspended. The cause was not KV latency: the snapshot build lock treated a KV error as contention (3 s sleep), and the snapshot/live/authority readers bypassed the KV breaker (≈ 1 s per failed command). Fixed in `8827e2f` (deployment `9wix4Ekn3XkP4x8V967oXFzhbKAp`): 14.5 s → 2.2 s for the first cold render, then 0.4–0.7 s.
- DONE 2026-12-03 (`757e353`, deployment `EJTGZYN2QYQQyDofeVw6dJ3hfy53`) — while the KV breaker is open, `/match/[id]` renders "Match details are temporarily unavailable" (`noindex, follow`) instead of `notFound()`. With KV healthy, an unknown id still 404s.
  - Open: "KV healthy but the record is not yet ingested" cannot be told apart from "unknown id"; both still 404.
  - Open: the unavailable render is edge-cached like any `/match` response (300 s + 600 s SWR). It cannot be excluded per response in the App Router without restructuring, and caching it is what keeps crawler traffic off KV during an outage.
  - HTTP status stays 200 (streamed); a 503 cannot be set reliably once streaming has started.
- **Dev-dependency advisories:** the critical `cross-spawn` was fixed 2026-12-03 (7.0.6 → 7.1.2, lockfile only, `d1cc9ee`). 19 remain (1 high `brace-expansion`, 18 moderate `glob`/`minimatch`, via jest/eslint), deferred until after data recovery; no broad jest major. Production audit (`--omit=dev`) is 0.
- **Percent-encoded query values** (`%50%4C` = `PL`) are separate edge cache keys. The set is bounded, and the pages are noindex and robots-disallowed.
- **`http://goalradar.org`** takes 2 hops to www (Vercel domain configuration).
- The 404 page under `/fixtures` carries the `/fixtures` title.

## P0 (documentation)

- Review historical reports that still use "canonical", "source of truth", or "final verdict" language.
- Promote still-current historical findings into authoritative docs.
- Verify cron/cache/KV readiness before high-traffic events. See `docs/deployment/OPERATIONS.md`.

## P1

- Maintain `docs/seo/CANONICAL_MAP.md` as route and indexability decisions evolve.
- Maintain `docs/business/REVENUE_READINESS.md` as analytics, AdSense, and affiliate status changes.
- Verify Search Console sitemap submission and index coverage.
- Add or verify site-wide Open Graph image strategy.
- Decide whether admin dashboards should remain unauthenticated MVP tools.
- Prevent local/dev environments from silently sharing the production football-data.org API key and rate-limit quota. Observed 2026-07-01: running the dev server with production credentials pulled via `vercel env pull` caused real rate-limiter contention (queue depth 15, provider timeout, 87s page load) — a genuine production-impact risk, not theoretical. Needs either a sandboxed/mock provider for local dev, or an explicit warning when `NODE_ENV=development` detects a production API key. Kept at P1, not escalated to P0: follow-up Vercel production logs from the same window showed `[LIVE CACHE] set` succeeding intermittently (count flapping between 0 and 1) with no `RATE_LIMIT`/circuit-breaker lines — actual production impact from this incident was not confirmed, only the underlying risk.

## P2

- Expand automated tests around provider failover, sitemap generation, canonical URL generation, and static World Cup fallback.
- Add stronger monitoring for KV freshness and provider rate-limit exhaustion.
- Improve admin dashboard source-of-truth clarity across in-process counters, KV endpoint freshness, and GA4.
- Add richer docs indexes for architecture, SEO, revenue, and operations if current indexes become too large.
- Improve handoff templates with links to active PRs/issues when available.

## Future Ideas

- Editorial CMS or data entry flow for content updates.
- Better visual assets and OG images per page cluster.
- More granular ad placement experiments.
- A/B testing for affiliate, newsletter, and push CTA copy.
- AI-readable route map generated from `src/app`.
- AI-readable component inventory generated from `src/components`.
- Automated documentation freshness check in CI.
- Agent-specific onboarding prompts for Claude Code, Codex, and ChatGPT Web.

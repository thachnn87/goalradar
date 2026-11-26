# B0 — Security Baseline (Execution Phase 1, Batch 0)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when credentials are rotated, history is cleaned, or an endpoint changes class.
Authority: Batch report. Durable rules: ADR-011 in `docs/architecture/DECISIONS.md`; operations: `docs/deployment/OPERATIONS.md` §Endpoint authentication.

Prepared by an AI agent (Claude Code). **No secret value appears in this report.** Values were never printed during the work; detection used pattern, length and equality checks only.

## 1. Credential exposure inventory

| # | Location | Secret type | Length | Exposure scope | Working-tree action |
|---|---|---|---|---|---|
| C1 | `.claude/settings.local.json` (4 permission rules) | football-data.org API token (`X-Auth-Token`) | 32 | tracked; **pushed** in `origin/main` history (`b72c46e` 2026-06-02, `b1a4ef0`, `c696095` 2026-07-02) and local branch history | rules removed; file untracked + `.gitignore` |
| C2 | `.claude/settings.local.json` (1 rule) | `?secret=` value in a debug URL (CRON-style secret) | 47 | same as C1 | rule removed; file untracked |
| C3 | `docs/deployment/DATA9_PRODUCTION_VERIFY.md:294` | Bearer token for `/api/revalidate` (REVALIDATE_SECRET) | 73 | tracked; present on `origin/main` | replaced with `$REVALIDATE_SECRET` |
| C4 | `scripts/data14b_revalidate.mjs:8` | same value as C3 (equality check) | 73 | tracked; in `origin/main` history (`c696095`, `fa96916` touch this path) | reads `process.env.REVALIDATE_SECRET`, sends it as a Bearer header, exits if unset |
| C5 | `scripts/data12b_sample.ps1:14,18` | `$env:CRON_SECRET = "…"` doc examples | 19 | tracked | **not changed** — lowercase words, no digits: INFERRED placeholder |

Rescan after remediation (football-data token headers, `?secret=`/`?token=` ≥ 24 chars, Bearer ≥ 40 chars, hard-coded `*SECRET*` constants) over every tracked file: **0 matches**.

Also untracked (kept on disk, now ignored): `tsconfig.tsbuildinfo`, `build.log`, `deploy.txt`, `deplo2y.txt`, `deploy3.txt`.

**Removing a value from the working tree does not revoke it.** C1–C4 must be treated as compromised until rotated.

### Owner rotation checklist (owner-only)

1. football-data.org: issue a new API token; revoke the old one. Update `FOOTBALL_API_KEY` (and `FOOTBALL_DATA_API_KEY` if used) in Vercel Production only.
2. Generate new `CRON_SECRET`, `REVALIDATE_SECRET`, `ADMIN_SECRET`, `DEBUG_TOKEN` (≥ 32 random characters each). Update Vercel Production and the GitHub Actions secret `CRON_SECRET`.
3. Redeploy production (environment values bind per deployment).
4. Verify: old token rejected by football-data; old secrets → 401 on `/api/cron/orchestrator`.
5. If an UptimeRobot (or similar) monitor calls `?secret=` URLs: it stops working after rotation and after this batch. Either set `CRON_ALLOW_QUERY_SECRET=true` temporarily, or move the monitor to a header-capable service.

## 2. Git history cleanup plan (prepared, not executed)

History is **not** rewritten. A rewrite only helps after rotation, and mainly if the repository is or may become public.

| Step | Action |
|---|---|
| Prerequisite | Rotation complete. Decide repository visibility. |
| Backup | `git clone --mirror https://github.com/thachnn87/goalradar.git goalradar-backup.git`; push or archive the local-only branch `feature/goalradar-platform-rebuild` first. |
| Affected refs | `origin/main` and every remote branch containing `b72c46e` (`git branch -r --contains b72c46e`), local `main`, `feature/goalradar-platform-rebuild`, tags. |
| Tool | `git filter-repo --path .claude/settings.local.json --invert-paths`, plus `--replace-text` with an expressions file (kept outside the repo) for the C3/C4 value. |
| Coordination | Freeze pushes; every clone re-clones after the force-push; open PRs are recreated; if public, ask GitHub Support to purge cached objects. |
| Verify | Pattern rescan over `git log -p --all`; CI green; Vercel builds from the rewritten `main`. |

## 3. Endpoint authentication model

- `src/lib/endpoint-auth.ts` — one helper: Bearer header, constant-time comparison, **fail closed** when no secret is configured (development included), HTTP Basic only for admin pages, query secrets only for the cron scope behind the transitional opt-in `CRON_ALLOW_QUERY_SECRET=true`.
- `src/proxy.ts` (Next 16 Proxy) — central gate for `/admin/*`, `/api/debug/*`, `/api/analytics/*`, `/api/cache-stats`, `/api/newsletter/{admin,migrate}`, `/api/push/stats`, `/api/subscribers`. Unconfigured → 404 (hidden); missing or wrong credential → 401 with `X-Robots-Tag: noindex`. Route-level checks remain as a second layer.
- Scope secrets: `admin` = `ADMIN_SECRET`; `debug` = `ADMIN_SECRET` | `CRON_SECRET` | `DEBUG_TOKEN`; `cron` = `CRON_SECRET`.
- `refresh.ts` `isAuthorizedCronRequest` / `isAuthorizedExternalRequest` use the helper (header only unless opted in).
- `DEBUG_TOKEN` routes (`providers`, `provider-health`, `provider-smoke`, `rate-limiter`, `push/stats`) read the token from the Bearer header instead of `?token=`.
- `authority-compare` was open when `INTERNAL_TOKEN` was unset → now fails closed (and sits behind the proxy).
- `cron/health-archive` sends its secret in the `Authorization` header instead of the URL.
- Retired: `/api/debug/match-537425-trace` (unauthenticated, spent provider quota with the server key, one-off, no consumer).
- Provider manager: with no `FOOTBALL_API_KEY` it throws `ApiUnavailableError('not_configured')` with no network request and no failover; failover to api-football also requires its key. Keyless build: **0 `[PROVIDER_CALL]`** (was 3).

### Classification (generated from source: 94 routes)

PUBLIC 10 · AUTHENTICATED 6 · INTERNAL_ONLY 66 · RETIRE_CANDIDATE 12. Every unauthenticated route outside the proxy gate is PUBLIC by design. The only one that can reach a provider (`/api/live-score/[matchId]`) becomes KV-only in Batch 1. RETIRE_CANDIDATE routes stay (gated) until consumers are confirmed absent.

<details><summary>Full endpoint table</summary>

| Route | Methods | Route-level auth | Proxy gate | Provider | KV write | Class |
|---|---|---|---|---|---|---|
| `/api/analytics/summary` | GET | none | admin |  |  | INTERNAL_ONLY |
| `/api/cache-stats` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/calendar/[matchId]` | GET | none | — |  |  | PUBLIC |
| `/api/cron/drift-scan` | GET | CRON (route copy) | — |  |  | AUTHENTICATED |
| `/api/cron/health-archive` | GET | CRON (route copy) | — |  |  | AUTHENTICATED |
| `/api/cron/orchestrator` | GET | CRON (hdr; query opt-in) | — |  |  | AUTHENTICATED |
| `/api/cron/prewarm-worldcup` | GET | CRON (hdr; query opt-in) | — |  |  | RETIRE_CANDIDATE |
| `/api/cron/repair-enrichment` | GET | CRON (route copy) | — |  | yes | AUTHENTICATED |
| `/api/debug/api-audit` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/debug/authority-adoption` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/debug/authority-attribution` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/debug/authority-compare` | GET | INTERNAL_TOKEN | debug |  |  | RETIRE_CANDIDATE |
| `/api/debug/authority-drift` | GET | CRON (route copy) | debug |  |  | RETIRE_CANDIDATE |
| `/api/debug/authority-freshness` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/authority-readiness` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/authority-slo` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/authority-telemetry` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/autonomous-reliability` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/cache-health` | GET | ADMIN | debug |  |  | INTERNAL_ONLY |
| `/api/debug/cache` | GET | ADMIN | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/cron-status` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/data-sources` | GET | ADMIN | debug |  |  | INTERNAL_ONLY |
| `/api/debug/data18c0-audit` | GET | CRON (route copy) | debug |  |  | RETIRE_CANDIDATE |
| `/api/debug/data18c1-repair-test` | GET | CRON (route copy) | debug |  | yes | RETIRE_CANDIDATE |
| `/api/debug/data18c2-bulk-repair` | GET | CRON (route copy) | debug |  | yes | RETIRE_CANDIDATE |
| `/api/debug/data18d-perf-benchmark` | GET | CRON (route copy) | debug |  |  | RETIRE_CANDIDATE |
| `/api/debug/data18d-stability` | GET | CRON (route copy) | debug |  |  | RETIRE_CANDIDATE |
| `/api/debug/data18d1-integrity-audit` | GET | CRON (route copy) | debug |  |  | RETIRE_CANDIDATE |
| `/api/debug/data18d2-simulation` | GET | none | debug |  | yes | RETIRE_CANDIDATE |
| `/api/debug/decision-ranking` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/early-warning` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/enrichment-health` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/espn-enrichment/[matchId]` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/evidence-dashboard` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/evidence-readiness` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/feed-integrity` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/full-audit` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/hybrid-enrichment/[matchId]` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/hybrid-enrichment/refresh-lookup` | POST | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/incident-history` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/integrity-repair` | GET | CRON (route copy) | debug |  | yes | INTERNAL_ONLY |
| `/api/debug/knockout-graph` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/kv` | GET | ADMIN | debug |  | yes | INTERNAL_ONLY |
| `/api/debug/live-consistency` | GET | CRON (route copy) | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/live-health` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/live-minute` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/debug/live-source-map` | GET | CRON (route copy) | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/live-telemetry` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/debug/match-cache` | GET | ADMIN | debug |  |  | INTERNAL_ONLY |
| `/api/debug/match-state/[id]` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/minute-health` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/minute-trace/[id]` | GET | CRON (route copy) | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/performance` | GET | ADMIN | debug |  |  | INTERNAL_ONLY |
| `/api/debug/prediction-accuracy` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/predictive-risk` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/prewarm-status` | GET | CRON (hdr; query opt-in) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/provider-health` | GET | DEBUG_TOKEN | debug |  |  | INTERNAL_ONLY |
| `/api/debug/provider-smoke` | GET | DEBUG_TOKEN | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/provider-switch` | GET | ADMIN | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/providers` | GET | DEBUG_TOKEN | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/purge-match-snapshot` | GET | CRON (route copy) | debug |  | yes | INTERNAL_ONLY |
| `/api/debug/rate-limiter` | GET | DEBUG_TOKEN | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/reliability-executive` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/reliability-governance` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/reliability-kb` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/reliability-learning` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/reliability` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/repair-telemetry` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/revalidation` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/scheduler-health` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/slo-compliance` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/standings-audit` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/state-divergence` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/team-cache` | GET | CRON (route copy) | debug | yes |  | INTERNAL_ONLY |
| `/api/debug/test-alert` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/trust-candidates` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/debug/worldcup-health` | GET | CRON (route copy) | debug |  |  | INTERNAL_ONLY |
| `/api/geo` | GET | none | — |  |  | PUBLIC |
| `/api/live-score/[matchId]` | GET | none | — | yes |  | PUBLIC |
| `/api/newsletter/admin` | GET | ADMIN | debug |  |  | INTERNAL_ONLY |
| `/api/newsletter/confirm/[token]` | GET | none | — |  |  | PUBLIC |
| `/api/newsletter/migrate` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/newsletter/subscribe` | POST | none | — |  | yes | PUBLIC |
| `/api/prewarm/match/[id]` | GET | none | — |  |  | PUBLIC |
| `/api/push/opt-in` | POST | none | — |  | yes | PUBLIC |
| `/api/push/stats` | GET | DEBUG_TOKEN | debug |  |  | INTERNAL_ONLY |
| `/api/refresh/standings` | GET | CRON hdr | — |  |  | RETIRE_CANDIDATE |
| `/api/refresh/wc-fixtures` | GET | CRON hdr | — |  |  | RETIRE_CANDIDATE |
| `/api/revalidate/match/[id]` | POST | CRON (route copy) | — |  |  | AUTHENTICATED |
| `/api/revalidate` | POST,GET | REVALIDATE | — |  |  | AUTHENTICATED |
| `/api/sitemap-index` | GET | none | — |  |  | PUBLIC |
| `/api/subscribers` | GET | none | debug |  |  | INTERNAL_ONLY |
| `/api/telemetry/live` | POST | none | — |  |  | PUBLIC |
| `/api/telemetry/navigation` | POST | none | — |  |  | PUBLIC |

</details>

Callers: all four GitHub workflows already send `Authorization: Bearer` (verified). Local scripts that used `?secret=` must send the header (`scripts/data14b_revalidate.mjs` updated).

## 4. Next.js security advisory

| Item | Value |
|---|---|
| Before | `next` 16.2.7 (`^16.2.7`, lockfile 16.2.7) |
| Advisories | 25 affecting `>=16.0.0` through `<=16.4.4`, including critical RCE: GHSA-p293-qw3h-jr36 (Windows-hosted servers, <16.3.3), GHSA-2xp9-vwfh-vxw4 (Image Optimization AVIF, <16.3.3), GHSA-vcvr-r3jv-pc5j (`next/og`, 16.2.0–<16.3.6), GHSA-2464-fhr4-w9xw (Image Optimization SVG, ≤16.4.0), GHSA-673q-mjm6-r5xr (`use cache` typed arrays, ≤16.4.0); high including **GHSA-6gpp-xcg3-4w24 Middleware/Proxy bypass** (<16.2.11) — directly relevant to the new proxy gate |
| Fixed in | 16.4.5 for all listed; chosen **16.4.6** (latest stable, published 2026-11-09) |
| Compatibility | peer `react`/`react-dom` `^18.2.0 \|\| ^19.0.0` → React 19.0.0 OK; Node ≥ 20.9 (local 24.22.3); Vercel supports Next 16 |
| After | `npm audit --omit=dev`: **0 vulnerabilities** (non-breaking `npm audit fix` also cleared transitive source-map-js and baseline-browser-mapping) |
| Dev-only | full `npm audit`: 20 findings (1 critical `handlebars`, 3 high) in test/lint tooling — not shipped; tracked for Batch 2 |
| Side effect | Next 16.4.6 type-checks every `tsconfig` file during `next build`, so the 2 baseline errors at `knockout-graph.test.ts:144` failed the build. Fixed with a non-null assertion already guaranteed by the preceding `expect(parents).toEqual([5, 6])` (test semantics unchanged). `tsc` now reports **0 errors**. |

## 5. Validation (executed)

| Check | Result |
|---|---|
| jest | 28 suites, **477/477** passed (+18 new: 16 auth, 2 keyless provider; `dep0-season-guard` now sets test-only provider keys) |
| tsc | **0 errors** |
| build (keyless) | PASS, Next 16.4.6, 384 static pages (385 minus the retired trace route), `ƒ Proxy (Middleware)` registered, 0 provider calls |
| `check:wc-arch` | PASS |
| Frozen dataset | canonical sha256 `c9498255…54aab`, 104 matches (unchanged) |
| Lint | **Not run — toolchain broken** (`next lint` removed in Next 16); Batch 2 |
| Secret rescan | 0 matches in tracked files |

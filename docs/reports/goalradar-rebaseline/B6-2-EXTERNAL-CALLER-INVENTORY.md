# B6.2 — External Caller Inventory (cron, revalidate)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a scheduler, monitor or script calling a protected route is added, removed or verified by the owner.
Authority: Read-only inventory. Auth rules: ADR-011, `src/lib/endpoint-auth.ts`. Previous: `B6-2-SECRET-TRANSPORT-REMEDIATION.md`.

Prepared by an AI agent (Claude Code) from the repository only. **No monitoring service, Vercel or GitHub settings were accessed** (no connector for UptimeRobot/EasyCron; Vercel and GitHub dashboards out of scope). No secret was read or printed; no production call was made.

## 1. Deployment context

| Fact | Evidence |
|---|---|
| Production runs `origin/main` code (pre-Batch 0), which still accepts `?secret=` on these routes | branch not deployed (`ORCHESTRATOR_DURABILITY.md`, B6 audit) |
| This branch: query secrets rejected everywhere except the cron opt-in (§3) | B6.2 |
| ⇒ any **query-secret caller works today and will receive 401 after this branch is deployed** unless migrated | — |
| No Vercel-native cron | `vercel.json` is `{}` |

## 2. Caller inventory

Routes in scope: `/api/cron/orchestrator`, `/api/cron/drift-scan`, `/api/cron/health-archive`, `/api/cron/repair-enrichment`, `/api/revalidate`, `/api/revalidate/match/{id}` (the brief's `/api/orchestrator` etc. are served under `/api/cron/`).

| # | Caller | Target | Classification | Evidence | Verified |
|---|---|---|---|---|---|
| C-1 | GitHub Actions `orchestrator-cron.yml` (`*/15`) | `/api/cron/orchestrator` | **Header** (`Authorization: Bearer ${{ secrets.CRON_SECRET }}`) | workflow file | config verified in repo; GitHub secret value and run history **not** checked |
| C-2 | GitHub Actions `drift-scan-cron.yml` (`30 4 * * *`) | `/api/cron/drift-scan` | **Header** | workflow file | same |
| C-3 | GitHub Actions `health-archive-cron.yml` (`*/15`) | `/api/cron/health-archive` | **Header** | workflow file | same |
| C-4 | GitHub Actions `repair-enrichment-cron.yml` (`0 4 * * *`) | `/api/cron/repair-enrichment` | **Header** | workflow file | same |
| C-5 | UptimeRobot monitor, 30 min (recommended "Architecture D") | `/api/cron/orchestrator` | **Query secret** (`?secret=` URL in the setup instructions) | `docs/deployment/OPS2_SCHEDULER_HARDENING.md` §Recommendation; `src/lib/scheduler-health.ts` names "UptimeRobot (30 min hard cadence)" as the scheduler source | **Unknown / unverified** — `DATA18OPS2B1_SCHEDULER_VERIFICATION.md`: "UptimeRobot backup status: NOT CONFIRMED"; `CRON_SECRET_USAGE_REPORT.md`: no monitor config in the repo |
| C-6 | Suggested external alert monitor | `/api/debug/scheduler-health` (debug scope, related) | **Query secret** | `DATA18OPS2D_FINAL_VERDICT.md` recommendation 3 | **Unknown / unverified**; debug scope never accepts query secrets on this branch (the opt-in is cron-only) |
| C-7 | EasyCron / cron-job.org | cron routes (generic) | named in old comments/docs only | `DATA18OPS2A_CRON_INVENTORY.md`, `prewarm-worldcup` comment | **Unknown** — no configuration evidence anywhere |
| C-8 | `data11d_rollout.sh` (manual) | `/api/revalidate/match/{id}` (+ debug) | **Header** (B6.2) | script | tested (fake curl) |
| C-9 | `scripts/data14b_revalidate.mjs` (manual) | `/api/revalidate`, `/api/revalidate/match/{id}` | **Header** | script | tested (fail-closed) |
| C-10 | `scripts/preview-validate.mjs` | `/api/cron/orchestrator`, `/api/revalidate` | **No credentials** — asserts they are *not* 2xx without auth | script | by design |
| C-11 | Vercel Cron | — | none | `vercel.json` `{}` | verified |
| C-12 | In-app callers of these routes | — | none found (`src/` only references the paths in messages/metadata) | repo search | verified |
| C-13 | Deprecated aliases `/api/cron/prewarm-worldcup`, `/api/refresh/{standings,wc-fixtures}` | return a "use orchestrator" message after auth | header (shared helpers) | route code | any old scheduler still calling them is **unknown** |

**Not claimed:** that any external monitor has been migrated, or that none exists.

## 3. Remaining query-secret compatibility

| Path | Scope | Default | Conditions |
|---|---|---|---|
| `authorizeRequest(…, 'cron')` in `src/lib/endpoint-auth.ts` | `orchestrator`, `drift-scan`, `health-archive`, `repair-enrichment`, `prewarm-worldcup` (all via the shared cron gate) | **disabled** | `CRON_ALLOW_QUERY_SECRET` must be exactly `true` **and** `VERCEL_ENV !== 'preview'` (Preview guard added in B6.2.3); value compared constant-time against `CRON_SECRET` |

Header-only (no compatibility path): `/api/revalidate`, `/api/revalidate/match/{id}`, `data18d2-simulation`, every `/api/debug/*`, admin and analytics routes. Tests: `b62-secret-transport.test.ts` ("CRON_ALLOW_QUERY_SECRET compatibility path", "server rejects query-string secrets").

## 4. Owner verification required (before deploying this branch)

1. **UptimeRobot** (and any EasyCron/cron-job.org account): list monitors whose URL contains `goalradar.org/api/` and record, per monitor, the path and whether the URL contains a secret. Do not paste URLs containing secrets anywhere; note only "contains secret: yes/no".
2. For each query-secret monitor, choose one:
   - **a.** switch it to send `Authorization: Bearer <CRON_SECRET>` (UptimeRobot "custom HTTP headers" — check plan availability in your account), then remove the secret from its URL; or
   - **b.** delete it (GitHub Actions `*/15` remains the primary scheduler); or
   - **c.** temporarily set `CRON_ALLOW_QUERY_SECRET=true` in **Production only** (cron routes only; never Preview) and plan its removal — not recommended (secret in monitor/provider logs).
3. Remove any monitor on `/api/debug/*?secret=` (C-6) or switch it to a header; debug routes will reject query secrets.
4. After rotating `CRON_SECRET` (B6.1 E-4), update the GitHub Actions secret and any header-based monitor together.
5. Optional: after deploy, check `GET /api/debug/cron-status` (header auth) — `triggeredBy: "queryparam"` would reveal a remaining query caller.

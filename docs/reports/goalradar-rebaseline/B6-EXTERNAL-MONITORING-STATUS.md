# B6 — External Monitoring Status

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when the owner verifies or migrates a monitor/scheduler.
Authority: Status register. Detailed evidence: `B6-2-EXTERNAL-CALLER-INVENTORY.md`.

Prepared by an AI agent (Claude Code). **No external service was accessed:** this session has no UptimeRobot, EasyCron, cron-job.org, Vercel or Upstash connector, and neither `gh` nor `vercel` CLI is installed. Nothing below is claimed as migrated.

| Service | Monitor / job | Target | Auth method | Current status | Required migration | Verification evidence |
|---|---|---|---|---|---|---|
| GitHub Actions | `orchestrator-cron.yml` (`*/15`) | `/api/cron/orchestrator` | Bearer header (`secrets.CRON_SECRET`) | configured in repo | none (update secret on rotation) | workflow file; run history **not** checked (no `gh`) |
| GitHub Actions | `drift-scan-cron.yml` (`30 4 * * *`) | `/api/cron/drift-scan` | Bearer | configured in repo | none | same |
| GitHub Actions | `health-archive-cron.yml` (`*/15`) | `/api/cron/health-archive` | Bearer | configured in repo | none | same |
| GitHub Actions | `repair-enrichment-cron.yml` (`0 4 * * *`) | `/api/cron/repair-enrichment` | Bearer | configured in repo | none | same |
| Vercel Cron | — | — | — | none (`vercel.json` = `{}`) | none | repo file |
| UptimeRobot | orchestrator cadence monitor (30 min), per OPS2 "Architecture D" | `/api/cron/orchestrator?secret=…` | **query secret** | **unknown** — 2026-06 audit: "NOT CONFIRMED" | **OWNER ACTION REQUIRED**: header or delete | none available |
| UptimeRobot / other | scheduler-health alert (suggested) | `/api/debug/scheduler-health?secret=…` | **query secret** | **unknown** | **OWNER ACTION REQUIRED**: header or delete (debug scope never accepts query secrets) | none |
| EasyCron | any | cron routes | unknown | **unknown** (named in old comments only) | **OWNER ACTION REQUIRED**: confirm none exist | none |
| cron-job.org | any | cron routes | unknown | **unknown** | **OWNER ACTION REQUIRED**: confirm none exist | none |

## Owner instructions

1. Sign in to each service (UptimeRobot, EasyCron, cron-job.org, any other pinger). List monitors whose URL contains `goalradar.org/api/`. Record name, path, interval and "URL contains secret: yes/no" — never copy the URL itself into chat, tickets or docs.
2. For a query-secret monitor on `/api/cron/orchestrator`:
   - preferred: edit the monitor → set URL to `https://www.goalradar.org/api/cron/orchestrator` (no query) → add custom HTTP header `Authorization: Bearer <CRON_SECRET>` (UptimeRobot offers custom headers on some plans — check yours) → keep the 30-minute interval; or
   - delete it (GitHub Actions `*/15` remains; effective cadence may degrade under GitHub throttling — see `OPS2_SCHEDULER_HARDENING.md`).
   - **Do not** set `CRON_ALLOW_QUERY_SECRET=true`.
3. Delete or header-migrate any `/api/debug/*?secret=` monitor.
4. Do this **after** rotating `CRON_SECRET` (so the old value is never re-entered) and **before** deploying this branch to Production.
5. After deployment, `GET /api/debug/cron-status` (Bearer) shows `triggeredBy`; any `"queryparam"` indicates a remaining query caller.

## Update 2026-11-27 (B6.3, read-only via the owner's browser)

- GitHub Actions: all four scheduled workflows are **Disabled**; last runs 2026-11-08 (GMT+7). Re-enable only after rotating `CRON_SECRET` (runbook B2).
- Actions secret `CRON_SECRET` last updated 2026-06-12 (before its exposure).
- UptimeRobot: login page shown — not inspected (**OWNER ACTION REQUIRED**). EasyCron / cron-job.org: not inspected.
- Vercel Cron: none.

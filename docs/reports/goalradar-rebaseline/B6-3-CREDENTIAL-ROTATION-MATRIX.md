# B6.3 — Credential Rotation Matrix

Status: Current — **no rotation confirmed**
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when the owner rotates or revokes a credential.
Authority: Execution matrix. Register and rollback principles: `B6-CREDENTIAL-ROTATION-REGISTER.md`. Exposure: `B6-1-SECURITY-REMEDIATION-VERIFICATION.md` §2.

Prepared by an AI agent (Claude Code). Metadata observed read-only on 2026-11-27 (dates only, never values). Exposure commits are all on `origin/main` of a **public** repository.

| Credential | Exposure (last commit) | Last change seen | Consumed by (repo) | Must be updated in | Depends on | Order | Validation | Rollback | Evidence to declare complete |
|---|---|---|---|---|---|---|---|---|---|
| `CRON_SECRET` | E-4 (2026-07-02) | Vercel 2026-06-12; GitHub secret 2026-06-12 → **not rotated since exposure** | 64 `src` files (cron, debug, `endpoint-auth`), 4 workflows, helper scripts (env) | Vercel Production; GitHub Actions secret; header-based monitors | GitHub workflows (currently disabled), monitors | 3 | `workflow_dispatch` orchestrator → HTTP 200; old value → 401 on `/api/debug/cron-status` | update callers, never restore the exposed value | Vercel + GitHub "updated" dates after rotation; old-value 401; owner statement |
| `REVALIDATE_SECRET` | E-3 (2026-06-29) | Vercel 2026-06-16 → **not rotated since exposure** | `api/revalidate`, `scripts/data14b_revalidate.mjs` | Vercel Production | none scheduled | 4 | `POST /api/revalidate` with new Bearer → 200; old → 401 | set previous non-exposed value impossible → re-issue | updated date; old-value 401 |
| `DEBUG_TOKEN` | E-4 if reused | Vercel added 2026-06-08 → **not rotated** | `endpoint-auth` (debug scope), 5 debug routes | Vercel Production | none | 4 | `/api/debug/providers` new Bearer → 200; old → 401 | re-issue | updated date; old-value 401 |
| `ADMIN_SECRET` | E-4 if reused | **not present** in Vercel (admin surface fails closed) | `endpoint-auth` (admin), `/admin/*`, analytics | Vercel Production (when admin is wanted) | — | 4 | `/admin/performance` Basic auth | — | owner decision |
| `FOOTBALL_API_KEY` | E-1 (2026-06-27; in tree until 2026-11-26) | Vercel 2026-07-04 → **unknown** (changed after exposure; may be the same token) | provider adapters (6 `src`), 2 scripts | football-data.org (regenerate), Vercel Production | orchestrator ingest | 2 | next orchestrator run SUCCESS; football-data dashboard shows new token in use | keep old token until new verified, then revoke | football-data.org shows token regenerated after 2026-06-27; Vercel updated after that |
| `API_FOOTBALL_KEY` | E-2 (2026-06-16) | Vercel 2026-07-04 → **unknown** | 6 `src` (failover opt-in, ADR-012), 1 script | api-football dashboard; Vercel (or delete if failover stays off) | none by default | 2 | dashboard request count; or variable removed | same | key regenerated after 2026-06-16, or variable deleted |
| `KV_REST_API_TOKEN` / `KV_URL` / `REDIS_URL` | not in history; loaded by retired checkout during incident; All Environments scope | Vercel added 2026-06-06 | 62 `src` files via `@vercel/kv` | Upstash (`goalradar-kv`) token reset → Vercel Production | everything | 5 | page renders + orchestrator run SUCCESS | Upstash: create new token, switch, verify, then revoke old | Upstash shows old token revoked |
| `RESEND_API_KEY`, `POSTGRES_URL`, `GOOGLE_SERVICE_ACCOUNT_*` | not in history; retired `.env.local` | not present in Vercel list | newsletter, analytics | provider consoles (if in use) | newsletter | 6 | — | — | owner confirms not in use or rotated |

**Order rationale:** 1) prepare (inventory every location, incl. retired `.env.local` names), 2) provider keys (no in-app dependency), 3) `CRON_SECRET` with GitHub secret in the same window, 4) other endpoint secrets, 5) Upstash token, 6) remaining services. Every Vercel change needs a redeploy of Production (owner approval) to take effect.

**Preview:** never copy any of these; Preview receives `PREVIEW_*` values only (`B6-3-OWNER-RUNBOOK.md` §G). Current Production variables must be re-scoped to **Production** only.

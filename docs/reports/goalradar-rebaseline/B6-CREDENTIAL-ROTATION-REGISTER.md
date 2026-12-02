# B6 — Credential Rotation Register

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when the owner confirms a rotation or invalidation.
Authority: Rotation tracking. Exposure evidence: `B6-1-SECURITY-REMEDIATION-VERIFICATION.md` §2 (fingerprints only).

Prepared by an AI agent (Claude Code). No credential-management integration (Vercel, GitHub secrets, provider consoles, Upstash) is available in this session; nothing was inspected, rotated or tested. **No rotation is confirmed.** A variable's presence is never treated as evidence of rotation.

## Register

| Credential | Historical exposure | Owner rotation confirmed | New env wiring verified | Old value invalidated | Consumers migrated | Final status |
|---|---|---|---|---|---|---|
| `FOOTBALL_API_KEY` (football-data.org) | **yes** — E-1 `cc18ffda`, pushed | no | code reads env only (no default) — config not verifiable | no | n/a (env-only) | **PENDING — owner** |
| `API_FOOTBALL_KEY` | **yes** — E-2 `22dba43c`, pushed | no | env only | no | n/a | **PENDING — owner** |
| `REVALIDATE_SECRET` | **yes** — E-3 `333060a8`, pushed | no | env only; header-only routes | no | scripts use header | **PENDING — owner** |
| `CRON_SECRET` | **yes** — E-4 `fc9a153a`, pushed | no | env + GitHub Actions secret; header-only callers in repo | no | GitHub Actions ✔ (repo); external monitors **unknown** | **PENDING — owner** |
| `ADMIN_SECRET` | possible (E-4 if the value was reused) | no | env only | no | n/a | **PENDING — owner** (rotate with CRON) |
| `DEBUG_TOKEN` | possible (E-4 if reused) | no | env only | no | n/a | **PENDING — owner** |
| `KV_REST_API_TOKEN` / `KV_REST_API_URL` (Upstash) | not found in git history; shared with Preview scope (DEP-0.2) and present in the retired checkout's `.env.local`, which was loaded during the incident | no | env only | no | n/a | **RECOMMENDED — owner** |
| `RESEND_API_KEY`, Google service-account key | not found in history; Preview scope / retired `.env.local` | no | env only | no | n/a | **RECOMMENDED — owner** |

## Safe rotation order

1. **Prepare** (no change yet): list every place each value lives — Vercel Production, Vercel Preview, GitHub Actions secret `CRON_SECRET`, external monitors (`B6-EXTERNAL-MONITORING-STATUS.md`), local `.env.local` files (incl. the retired checkout).
2. **Provider keys first** (no in-app dependency besides ingest):
   football-data.org → generate/request a new token → set Vercel **Production only** `FOOTBALL_API_KEY` → redeploy → confirm the next orchestrator run succeeds → revoke the old token at football-data.org. Same for api-football (or delete the variable if failover stays off, ADR-012).
3. **Shared secrets** (generate ≥ 32 random characters each, e.g. a password manager generator):
   `CRON_SECRET`: update Vercel Production **and** GitHub Actions secret in the same window → redeploy → run `orchestrator-cron` via *workflow_dispatch* → expect 200. Then header-based monitors.
   `REVALIDATE_SECRET`, `ADMIN_SECRET`, `DEBUG_TOKEN`: Vercel Production → redeploy. Use **different** values for each.
4. **Upstash**: rotate the REST token in the Upstash console (or create a new token and delete the old) → Vercel Production → redeploy → confirm a page render and an orchestrator run.
5. **Preview**: never copy production values; Preview gets its own (see `B6-PREVIEW-ISOLATION-READINESS.md`). Change every production variable's scope to "Production" only.
6. **Local**: update the active `C:\dev\goalradar` environment only if needed; remove or archive the retired checkout's `.env.local` (after evidence preservation, `B6-INCIDENT-CLOSURE.md`).
7. Record date + "rotated: yes" + "old value revoked: yes" per row above (never the value).

## Rollback

- Provider keys: keep the old token active until the new one is confirmed working, then revoke; if the new token fails, restore the previous Vercel value and redeploy (only possible before revocation).
- Shared secrets: if a scheduler fails after rotation, update the caller (GitHub secret/monitor) — do not revert to the exposed value.
- Upstash: Upstash allows multiple tokens; create new → switch → verify → delete old. If verification fails, switch back before deleting.
- Every Vercel change requires a redeploy to take effect; "Instant Rollback" to the previous deployment restores the previous environment snapshot.

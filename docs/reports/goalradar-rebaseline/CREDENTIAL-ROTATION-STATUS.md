# Credential Rotation Status

Status: Current — **football-data token: rotated, live in Production, scope Production only (CP2 complete 2026-11-30)**
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update after any credential is regenerated, revoked or re-scoped.
Authority: Live status of every credential. Execution steps: `P0-ROTATION-CHECKPOINTS.md`; package: `PRODUCTION-RECOVERY-PLAN.md`.

Prepared by an AI agent (Claude Code). Names and metadata only — no value was read, printed, stored or used.

## 0. CP2 result — 2026-11-30

| Item | Result | Who / evidence |
|---|---|---|
| Token regenerated | **yes**, 02:55 UTC (09:55 UTC+7) | owner, football-data.org |
| Old token disappeared from the account page | **yes** (provider shows one token; treated as invalidated) | owner report |
| New token saved in Vercel `FOOTBALL_API_KEY` | **yes**, Updated ≈ 02:55 UTC; one variable, no duplicate | owner; agent checked the list (name/scope only) |
| Scope | saved as Production and Preview; owner unticked Preview → **Production only**, one row, Updated ≈ 03:04 UTC (Production value unchanged, no redeploy needed) | agent checked the Vercel list (name/scope only), 03:04 UTC |
| Redeploy | `2zXUdCnFAuCRt6SmkMSdRCVQtHm4` (redeploy of `4qkmQdh59rhkZ7HSbYMiwX8KRz8P`, `main` `832d0a0`, no build cache), started 02:58 UTC, **Ready** ≈ 03:00 UTC (1m 21s), serving www.goalradar.org; build log without provider/HTTP errors | agent (owner entered the Vercel 2FA code) |
| Homepage | 200, renders, canonical `https://goalradar.org` | agent, 03:01 UTC |
| Premier League `/competition/PL` | 200, renders, canonical `https://goalradar.org/competition/PL`; **"Standings not available yet", no results/fixtures** — expected while ingest is stopped (since 2026-11-08) | agent |
| Live-data pipeline | **not restored** (workflows disabled; out of scope for CP2) | — |
| Old screenshot — local copies | **none found** in Downloads, Pictures, Screenshots, Desktop, OneDrive Pictures/Desktop, `C:\dev`, Claude image cache | agent, 2026-11-30 |
| Old screenshot — elsewhere (chat attachment, other devices) | **not verified** — owner | — |
| Token seen, typed or stored by the agent | **no**; no API request with either token | — |

Notes: the canonical host (apex vs `www`) and the doubled " | GoalRadar" title are pre-existing on `main` and fixed on the rebuild branch. On `main`, page-time code may call football-data with the new token during normal serving; the agent made no such request.

## 1. football-data.org token — exposure on 2026-11-28

| Item | Status | Evidence |
|---|---|---|
| Exposure | the owner shared a screenshot of the account page showing the token → **compromised** | owner instruction 2026-11-28 |
| Same value as the public-history token (E-1, fingerprint `cc18ffda`)? | **unknown** — a metadata-only fingerprint comparison was attempted, but the football-data session had expired (login page; the agent does not sign in) | 2026-11-28 ≈ 16:0x UTC |
| Token used by the agent | **never** (no API request, no copy) | this session |
| Old/new coexistence on regeneration | **unknown** — the account page shows one token and one "Generate New Token" control; the public docs do not describe regeneration. Plan for **immediate replacement** | docs.football-data.org (overview, policies, errors) |
| Who may regenerate | **owner only** — generating displays the new token on screen; the agent must not see API keys (organisation policy) | — |

### Where the old value may live (names/locations only)

| Location | Status |
|---|---|
| football-data.org account (source) | active |
| Vercel `goalradar-v2` → `FOOTBALL_API_KEY` (Production **and** Preview, updated Jul 4) | observed 2026-11-27 |
| Current Production deployment (environment snapshot) | inferred — changes need a redeploy |
| Legacy Preview deployment `4UGLFw7H22U5fcSnCnBVgfXQwQSG` (snapshot of 2026-09-08) | inferred |
| GitHub Actions secrets | **not present** (only `CRON_SECRET`) |
| `C:\dev\goalradar` | no env file except `.env.local.example` (placeholder) |
| Retired OneDrive checkout `.env.local` | likely; not inspected (never accessed) |
| Public git history (E-1) | value present; equal to the current token: unknown |
| The shared screenshot | wherever it was sent — delete it after rotation |

### Rotation decision

Production ingest has been stopped since 2026-11-08 (all workflows disabled), so the scheduled pipeline does not depend on the token today; `main`'s page-time provider refreshes may. Regenerating causes at most a few minutes of failed refreshes on `main` until Vercel is updated and redeployed. **Recommendation: rotate now (CP2), in one sitting:** regenerate → paste into Vercel `FOOTBALL_API_KEY` (Production only) → redeploy Production → delete the screenshot. Steps and secure entry: `PRODUCTION-RECOVERY-PLAN.md` §3 R1.

## 2. All credentials

| Credential | Exposure | Rotation status | Next step |
|---|---|---|---|
| football-data token | public history (E-1) + screenshot | **rotated 2026-11-30**, Production redeployed, Production only | owner: delete off-device screenshot copies |
| API-Football key | public history (E-2) | not rotated | CP3 (regenerate; delete after the branch is deployed) |
| Upstash `goalradar-kv` (5 variables) | All-Environments scope; retired `.env.local`; legacy Preview | not rotated | CP4 maintenance window |
| `CRON_SECRET` | public history (E-4), not changed since 2026-06-12 | not rotated | CP5 (Vercel + GitHub together) |
| `REVALIDATE_SECRET` | public history (E-3) | not rotated | CP6 |
| `DEBUG_TOKEN` | possibly reused E-4 | not rotated | CP6: **delete** (production `main` accepts it only in URLs) |
| `ADMIN_SECRET` | — | not set | create only if needed |

Nothing in this table is marked rotated until the owner confirms the provider-side action and the post-rotation check passes.

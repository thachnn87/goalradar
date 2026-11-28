# CP1 — football-data.org Account Review

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Update when the plan, token or provider behaviour changes, or after CP2.
Authority: CP1 evidence for `P0-ROTATION-CHECKPOINTS.md`.

Prepared by an AI agent (Claude Code), 2026-11-28 ≈ 14:48–14:50 UTC, read-only in the owner's already signed-in Chrome session (no login, password, MFA or CAPTCHA involved). Page text was extracted through a script that **replaced every token-shaped string with `[REDACTED]` before it reached the agent**; no screenshot was taken of the account page.

**Statement:** the old football-data.org token was **not** used in any API request, **not** regenerated, revoked, copied or modified. No account, subscription or environment setting was changed.

## Executive summary

The account is active on the **Free** plan, which includes all competitions GoalRadar uses — but the Free plan has **delayed scores and schedules, no live scores, and a 10 calls/minute limit**. Live scores require a paid tier (from €12/month, "Free w/ Livescores"). The dashboard shows only a cumulative request counter; it offers **no dated usage history, no error log and no notices**, so the intermittent 403s of 2026-11-06/07 cannot be explained from the account. football-data documents 403 as "Restricted Resource" (resource exists but not available to this client, e.g. requires a paid subscription or authentication).

## Findings

| # | Item | Value / observation | When (UTC) | Source | Confidence | Implication for GoalRadar |
|---|---|---|---|---|---|---|
| 1 | Account status | signed in; account page loads; nav badge "FREE"; no restriction message | 2026-11-28 14:49 | client/home | confirmed | account usable |
| 2 | Plan / billing | Subscription "Free"; "Paid period valid until: Forever"; no billing | same | client/home | confirmed | no cost; no SLA |
| 3 | Limits | Free: 12 competitions, **scores delayed**, fixtures, **schedules delayed**, league tables, **10 calls/minute** | same | /pricing (public) | confirmed | orchestrator limiter (7 s/call) fits; a 300 s run ≈ 40 calls max |
| 4 | Competitions | WC, CL, BL1, DED, BSA, PD, FL1, ELC, PPL, EC, SA, PL | same | client/home | confirmed | all six leagues + WC covered |
| 5 | Usage 2026-11-06…08 | **UNKNOWN** — only "Total requests 7709 (counter is asynchronous and thus delayed)" | same | client/home | unavailable | no per-day evidence |
| 6 | Rate-limit / quota events | none shown | same | client/home | unavailable | — |
| 7 | 403 / authorization events | none shown; docs: 403 = "Restricted Resource" — not available to the client (authentication, paid subscription or API version) | same | docs.football-data.org/general/v4/errors | confirmed (definition) / unavailable (events) | intermittent 403 is consistent with requests for restricted resources, but the cause is **not proven** |
| 8 | Token last updated | not shown | same | client/home | unavailable | rotation date must be recorded at CP2 |
| 9 | Security notices | none on the page; e-mail inbox not inspected (out of scope) | same | client/home | unavailable | — |
| 10 | Provider explanation of 403s | none available | — | — | unavailable | escalate only if 403s recur after CP2 |

The account page also displays the owner's name and e-mail; they are intentionally not reproduced here.

## 403 investigation

- Observed (GitHub Actions logs, `P0-ROTATION-SUPPORT.md` §4): 403 → rate-safe `disabled` on 2026-11-06 18:29 and 2026-11-07 16:27 UTC; successes at 11:35 (11-06) and 10:15 (11-07).
- Not observed: any account-side event. The plan includes WC, so "competition not in plan" is unlikely; the most likely class is a restricted sub-resource or filter on the Free tier (e.g. live-status or delayed-data endpoints) — **hypothesis, unverified**.
- Engineering mitigation already on the rebuild branch (verified 2026-11-28 with the local harness): a 403 blocks only its own endpoint for 1 h; other tasks continue (`GOALRADAR-EXECUTION-REPORT.md`). `main` blocks *all* provider calls for 1 h on any 403 — the run #143 root cause.

## Recommendation for CP2

Proceed with CP2 (regenerate the token in the provider UI; update Vercel Production only). After the branch is deployed, watch the orchestrator JSON for `rate-safe` / endpoint blocks; if 403s recur on specific endpoints, list those endpoints and contact football-data support with the endpoint list (no token). Decide separately whether live scores are a product requirement — they need a paid tier (business decision, see `GOALRADAR-REBUILD-STRATEGY.md`).

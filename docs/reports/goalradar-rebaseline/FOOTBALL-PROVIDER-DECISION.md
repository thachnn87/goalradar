# Football Provider Decision

Status: Current — **football-data.org only; retire API-Football at cut-over (ADR-016)**
Owner: Project maintainer
Last Reviewed: 2026-11-30
Update Trigger: Update when the provider plan, live-score requirement or provider set changes.
Authority: Provider choice. Budget and schedule: `DATA-PIPELINE-RECOVERY-AUDIT.md` §4. Prices: `PRODUCTION-RECOVERY-PLAN.md` §8 (list prices observed 2026-11-28).

Prepared by an AI agent (Claude Code). [V] verified, [I] inferred, [?] unknown. No purchase, no key regenerated or revoked.

## 1. Does the rebuild branch need API-Football?

| Consumer | Branch behaviour | Evidence |
|---|---|---|
| Public pages | none read API-Football data; pages read KV only (ADR-012) | [V] import graph |
| Orchestrator | no API-Football task | [V] `buildTasks` |
| Failover (`providers/manager.ts`) | opt-in: needs `ENABLE_API_FOOTBALL=true` **and** a key | [V] code; `ENABLE_API_FOOTBALL` is **not set** in Vercel [V 2026-11-30] → off |
| Enrichment (`af-id-map`, `prewarm/worldcup.ts`) | only the archived WC prewarm; `ENABLE_AF_ENRICHMENT` exists in Vercel (value not read) | [V] |
| Debug routes (7) | authenticated diagnostics only | [V] |
| `main` (Production today) | failover **on by default** — uses `API_FOOTBALL_KEY` when football-data fails | [V 2026-11-28 audit] |

Answer: **no**. After cut-over, API-Football is dead weight with an exposed key (public history E-2) and its own id mapping.

## 2. Options

| | A — football-data Free only | B — football-data paid live tier | C — football-data + API-Football |
|---|---|---|---|
| Scores | delayed (labelled) | live | live via second provider |
| Cost | €0 | €12/month ("Free w/ Livescores", 20 calls/min) | +$16/month (Pro, 7,500/day); Free 100/day is too small |
| Code change | none | none to start (same API); optional: halve the 7 s spacing to use 20/min | live-merge rules, id mapping (`af-id-map`), conflict resolution, second data model |
| Coverage | 12 competitions (6 implemented) | same 12 | wider, but unused |
| Reliability | one provider; branch isolates per-endpoint failures and serves last-known data | same | failover adds a path that has never run in production on this branch |
| Scheduler needed | 15 min | 1–2 min for live (Vercel Pro or external) | same as B |
| Time to working site | **shortest** | same + purchase | longest |

## 3. Decision

1. **Launch on A.** Delayed scores are honestly labelled; nothing waits on a purchase.
2. **B when live scores become a product requirement** (owner purchase; then add a 2-minute `scope=live` schedule and lower the rate spacing).
3. **C rejected**: no current consumer, highest complexity, second credential to protect.
4. **CP3 changes from "rotate" to "retire"**: at cut-over delete `API_FOOTBALL_KEY` and `ENABLE_AF_ENRICHMENT` from Vercel and revoke the key in the api-football dashboard (owner). Until cut-over, `main` keeps its failover; the exposed key's realistic risk is quota use on the owner's API-Football account [I].
5. Code removal (adapter, `af-id-map`, AF debug routes) is a follow-up after cut-over; the code is inert without the key and flag [V].

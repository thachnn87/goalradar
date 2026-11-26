# 04 — New Site Blueprint

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the owner approves, amends or rejects the blueprint.
Authority: Proposal. Becomes binding only through decisions recorded in `docs/architecture/DECISIONS.md`.

Prepared by an AI agent (Claude Code). Principle: **simplify the existing system, do not replace the stack.**

## 1. Product structure (MVP)

| Nav | Route | Content | Data |
|---|---|---|---|
| Home | `/` | in play, today, top-5 standings, latest results, coming up, WC archive card | today, live, standings, league recent/upcoming |
| Live | `/live` | in-play board, "scores may be delayed" | live, today |
| Fixtures | `/fixtures` (`?date`, `?league` noindex) | next 7 days across 6 leagues | league upcoming |
| Results | `/results` | last 7 days | league recent |
| Leagues | `/leagues`, `/league/{slug}` + `standings`, `fixtures`, `results`, `teams` | 6 leagues × 5 tabs | standings, league upcoming/recent |
| (hub) Standings | `/standings` | all 6 tables | standings |
| Match | `/match/{id}-{slug}` (URL unchanged) | score/status with freshness, competition, kickoff (user TZ), venue, both teams' standings rows, recent form from league feeds | today/recent/upcoming feeds + `/matches/{id}` for today/recent |
| Team | `/teams/{id}-{slug}` (URL unchanged) | crest, league position, next/last matches (from league feeds), squad if available | `/teams/{id}`, standings, league feeds |
| WC 2026 archive | `/world-cup-2026` + ~12 families | champion, results, schedule, groups, bracket, 48 teams, venues | frozen `WC-2026@v1` only |
| Legal | about, contact, privacy-policy, terms, affiliate-disclosure | restyled | static |

Out of MVP (kept alive or redirected, not deleted): `/predict/*` (noindex), newsletter/push (hidden), affiliate (inert), search (later), favourites (GROWTH-001, later).

Trade-off: no predictions, H2H, lineups or player data. Those need a paid data plan; showing empty or fabricated sections is worse than omitting them (`DATA_DISPLAY_CONTRACT`).

## 2. Stack

| Concern | Choice | Change? |
|---|---|---|
| Rendering | Next.js 16 App Router, server components, ISR | Keep. Patch `next` for the critical advisory |
| Styling | Tailwind 3 + `ui/*` tokens | Keep |
| Data fetch (pages) | `readKVOnlyWithMeta` only — never a provider | **Change** (enforce) |
| Cache | L1 per-instance + Upstash KV (main + last-known-good) | Simplify |
| Persistence | KV only for football data; Postgres only if newsletter returns | No new DB |
| Scheduled updates | one orchestrator route, GitHub Actions */5–*/15 | Simplify |
| Provider | football-data.org (current plan) | api-football off for launch; revisit with a paid plan |
| Monitoring | cron outcome gate (exists), Vercel logs, 1 health route, uptime ping | Simplify |
| SEO | one `SITE_URL`, existing sitemaps/JSON-LD, OG image | Fix |
| Deployment | Vercel **Pro** (commercial use, ISR headroom) + separate preview project with its own Upstash | **Owner decision** |

No replacement technology is recommended. Each would cost migration time without a launch benefit.

## 3. Target data architecture

```mermaid
flowchart LR
  subgraph Ingest["Ingest (scheduled only)"]
    GA["GitHub Actions */5–*/15"] --> ORCH["/api/cron/orchestrator (lock, budget, task outcomes)"]
    ORCH --> T1["standings ×6"]
    ORCH --> T2["league upcoming ×6 / recent ×6"]
    ORCH --> T3["today"]
    ORCH --> T4["live (only if today has in-play window)"]
    ORCH --> T5["team detail (capped)"]
    ORCH --> T6["match detail for today + last 48 h"]
  end
  T1 & T2 & T3 & T4 & T5 & T6 --> RE["refreshEndpoint: validate → normalise → guard"] --> FD["football-data.org"]
  RE --> KV[("KV: main {data, fetchedAt} + LKG")]
  KV --> R["readKVOnlyWithMeta → {data, tier, ageSec}"] --> P["Pages / ISR (read-only)"]
  FROZEN["WC-2026@v1 frozen JSON"] --> P
  P --> UI["Freshness label: Current / Updated hh:mm / Last known / Unavailable"]
```

Rules:
1. **Only ingest calls providers.** Pages, `/api/live-score`, sitemaps read KV or frozen data. A unit test asserts provider mocks are never called during render.
2. **Contracts:** each key holds `{ data, fetchedAt }`; readers return `{ data, tier: main|lkg|miss, ageSec }`. Normalised `Match`/`Standing`/`Team` types stay as today (`src/lib/types`).
3. **Refresh frequency (FD free plan, 10 req/min):** live 1 call per run when in-play window; today 1/run; standings 6 every 1 h; league upcoming 6 every 6 h; recent 6 every 1 h (2 h off-peak); team ≤10/run with 7-day freshness; match detail ≤10/run. Max ≈ 10 calls per run, inside the ORCH-001 budget. INFERRED; validate on preview.
4. **TTL:** main = 3× cadence (never shorter than the writer interval); LKG = 7 days (30 d for finished matches).
5. **Stale handling:** age ≤ cadence×1.5 → "Current"; ≤ 6 h → "Updated hh:mm"; LKG → "Last known"; miss → "Unavailable". "No matches" only when the feed is fresh and empty.
6. **Outage:** FD error → task FAILED/SKIPPED, LKG keeps serving; rate-safe is **per endpoint** and a 403 on one endpoint does not suspend others.
7. **Rate-limit protection:** sequential calls inside the run lock; no render-path calls, so traffic can't create provider load.

Cost effect (INFERRED): provider calls become a function of the schedule only (≈ 10 × runs/day); ISR writes are bounded by `revalidate` ≥ ingest cadence (≈ 900 s for league pages, 300 s for `/` and `/live`).

## 4. System architecture

```mermaid
flowchart TB
  U["Users / crawlers"] --> V["Vercel (Pro) — Next.js"]
  V --> PAGES["Public pages (ISR)"]
  V --> API["/api: cron/orchestrator (Bearer), live-score (KV-only), revalidate (Bearer), sitemap, newsletter (later)"]
  PAGES --> KV[("Upstash KV prod")]
  API --> KV
  GHA["GitHub Actions"] -->|Bearer| API
  API --> FD["football-data.org"]
  subgraph Preview["Preview project (separate)"]
    VP["Vercel preview"] --> KVP[("Upstash KV preview")]
  end
```

**Route structure:** core (`/`, `/live`, `/fixtures`, `/results`, `/standings`, `/leagues`, `/league/[slug]/*`), entities (`/match/[id]`, `/teams/[slug]`), archive (`/world-cup-2026*` reduced), legal, redirects (`/team/[id]`, `/competition/[code]`, `/schedule`, `/[alias]`, retired WC paths via `next.config.ts`).

**Components:** `components/ui/*` only for new and rebuilt pages; legacy components removed as UX-005/006 land.

**Environment separation:** Production project — prod KV, prod keys, GA, AdSense. Preview project — own Upstash, own `CRON_SECRET`, FD key unset or separate, GA/Ads unset, Vercel Authentication on, `X-Robots-Tag: noindex`. Local — `.env.local` with preview values only.

**Deployment:** feature branch → PR → CI (test, tsc, lint, build) → preview project validation → merge to `main` → production deploy (owner-triggered) → post-deploy checks (cron outcome, sitemap, 10 key URLs, Vercel usage after 72 h).

## 5. Reuse vs replace

| Reuse unchanged | Reuse, trimmed | Replace / remove |
|---|---|---|
| `ui/*`, new pages, `nav`, `football-view`, `home-live`, `match-freshness`, `data-status`, `league-*`, `wc-frozen*`, frozen dataset, `cron-run-lock`, `orchestrator-tasks`, `cron-recorder`, `rate-limiter`, `providers/football-data`, `match-feed-policy`, sitemaps, JSON-LD, Breadcrumb | `refresh.ts` (task list), `kv-cache.ts` (read-with-meta + write), `api.ts` (readers only), `live-cache.ts` (KV read), `rate-safe.ts` (per endpoint), `manager.ts` (FD-only, keyless guard), orchestrator route | match page, team page (rebuild); authority/overlay/snapshot self-heal, ESPN/AF id maps, WC background tasks, reliability framework, 67 debug routes, admin pages, health/drift/repair jobs |

## 6. URL strategy

- **One host**, chosen by the owner. Recommendation: **`www.goalradar.org`**, because production already serves it (per `CANONICAL_MAP.md`) and the workflows target it; apex 308 → www at the Vercel domain level. All canonicals, sitemaps and `robots.ts` read one `SITE_URL` constant.
- Match: `/match/{fdId}-{slug}` canonical; legacy WC fd-id URLs 308 to the frozen FIFA-id URL.
- Team: `/teams/{id}-{slug}` canonical; `/team/[id]` 308 (exists).
- League: `/league/{slug}`; `/competition/[code]` 308 (exists).
- WC: one URL per intent (01 §5); every retired path 308 in `next.config.ts`; sitemap lists only kept URLs; archive `changeFrequency: yearly`, fixed `lastModified`.

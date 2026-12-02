# B3 — Match Centre & Team Centre (Execution Phase 1, Batch 3)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the match/team pages, their data paths or their routes change.
Authority: Batch report. Data contract: `B1-DATA-PIPELINE.md` §2 (categories 6–7 updated here). Durable rule: ADR-012.

Prepared by an AI agent (Claude Code). Commits: `a5fdf36` (team match reads), `79d283c` (Match Centre), `c6ae9b7` (Team Centre), plus the docs commit. Nothing pushed or deployed.

## 1. Pre-flight (verified)

HEAD `4bf2692`, clean tree; baseline jest 499/499, tsc 0, lint 0 errors / 105 warnings, frozen checksum `c9498255…54aab`. No credential was read or printed; all tests stub `fetch` and use the in-memory fake KV.

## 2. Team match-list correction

- **Before:** `getTeamMatchesCached` read `goalradar:/teams/{id}/matches?status=FINISHED&limit=10` — no writer anywhere, so the team page's results and the prediction page's form were always empty. Upcoming fixtures came from a single league's upcoming feed only.
- **After:** `src/lib/team-view.ts` derives a team's lists from the stored league feeds of all six MVP competitions (Batch 1 keys). `getTeamMatchesCached` (still used by `/predict/[id]`) is reimplemented on the stored recent feeds. No new cache, no new KV key, no provider call.
- **Identity:** football-data ids only; records whose `provider` is another namespace are dropped **before** merging by id, so an id from another provider cannot match or overwrite a football-data match or team. Team-to-match association is by `homeTeam.id` / `awayTeam.id`.
- **Missing vs empty:** a league whose feeds were never stored is reported (`missingLeagues`) instead of shown as "no fixtures"; the reported update time is the oldest known feed time.

## 3. Match Centre (`/match/[id]`)

- New pure view model `src/lib/match-centre.ts` (phase, status label, scoreline incl. extra time / penalties / half-time, ordered timeline with injury time and team attribution, info rows, freshness, unsupported-data notes, schema.org status).
- Components `src/components/match/`: `MatchHeader` (competition + emblem, crests, score hierarchy, status with distinct styling per phase, kick-off in UTC plus the user's timezone, venue), `MatchEvents` (goals / own goals / penalties, cards, substitutions — rendered only when stored), `MatchInfoCard` (competition, round/matchday, group, venue, referee, status — only present fields; explains that line-ups, statistics and events are not supplied when absent), `MatchRelated` (both teams' rows in the league table, each team's next fixtures and recent results, competition links).
- States: route `loading.tsx` mirrors the header (no layout shift); `error.tsx` restyled; unknown match → real 404 (`notFound()`); stored data unavailable → message + `noindex`; postponed / cancelled / suspended notice; in-play: "In play" / "Half-time", "Scores may be delayed", stale records flagged; `LiveRefresher` only while in progress; `AddToCalendar` only for scheduled matches.
- Removed from this page (not from the repo): the WC funnels, story cards, FAQ JSON-LD, head-to-head (no writer, deferred), prediction/affiliate/newsletter/push blocks (deferred by the owner directive). Old page 2,628 lines → page + components + view model ≈ 750 lines.
- The archived WC-2026 branch (`FrozenMatchDetail`) is unchanged.

## 4. Team Centre (`/teams/[slug]`)

- `src/lib/team-centre.ts`: identity from the stored team record; **fallback** to the team's own league-table row when the record is missing (name and crest only; official metadata then omitted with a note). League position, points, record, form and two places either side, for every MVP league the team is in.
- `src/components/team/TeamMatchList.tsx`: date/status, **H/A**, opponent crest and name, competition, score and W/D/L from the team's perspective, fully keyboard-accessible links with descriptive labels.
- Header facts only when stored (country, founded, stadium, head coach, colours, website with `rel="noopener noreferrer nofollow"`, non-http(s) websites rejected). Last-five results strip from stored results.
- States: feed freshness ("Updated …", flagged after 6 h); missing league feeds notice; empty upcoming/recent messages; team in no stored record → unavailable message + `noindex` (no redirect, so no loop).

## 5. Route preservation report

| Route | Before | After | Canonical | Notes |
|---|---|---|---|---|
| `/match/{id}` (bare) | 307 → slug (when snapshot exists) | same | — | Redirect still outside the try block. Tested. |
| `/match/{id}-{home}-vs-{away}` | 200 | 200 | self (`matchPath`) | Projected TBD fixtures keep the `-tbd-vs-tbd` form (`deriveMatchPageState`). Wrong team words in the slug still render with the correct canonical (unchanged behaviour). |
| `/match/{frozenWcId}…` | FrozenMatchDetail | unchanged | unchanged | Not touched. |
| `/match/{unknownId}` | 200 "unavailable" card | **404** | — | Correct status for an id in no stored record. |
| `/teams/{id}-{slug}` | 200 | 200 | self | 308 for any non-canonical slug (incl. bare id) — unchanged. Tested. |
| `/teams/{id}` with no stored data | 200 "unavailable" | 200 "unavailable" + `noindex` | none | No redirect → no loop with `/team/[id]`'s last-resort hop. |
| `/team/[id]` | 308 → `/teams/{id}-{slug}` | unchanged (file not modified) | — | Uses team record, then standings name. |
| `/[alias]`, `/world-cup-2026/team/[slug]`, WC match aliases | unchanged | unchanged | unchanged | Not touched. |

Metadata: titles/descriptions keep their structure; "LIVE … in real time" became "In play … scores may be delayed". SportsEvent JSON-LD keeps teams, start date, status, URL; location only when a venue is stored (no fabricated place). SportsTeam JSON-LD keeps name, logo, founding date, website, coach, stadium, league membership. BreadcrumbList comes from the shared `Breadcrumb` component (no duplicate). Canonical host unchanged (`goalradar.org`, owner decision pending). No World Cup URL retired.

## 6. Data path, KV cost (measured with the fake KV)

| Render | KV reads | KV writes |
|---|---|---|
| Match page, first build of a match with cold L1 | 32 `get` + 1 `mget` | 3 (snapshot, DR snapshot, build lock — pre-existing snapshot caching) |
| + related section | +2 `get` (team lists share the L1-cached league reads; no N+1) | 0 |
| Match page, cold build with warm L1 | 5 `get` + 1 `mget` | 3 |
| Team page, warm L1 | 12 `get` | 0 |
| Telemetry writes on either page | **0** | — |

Authority telemetry (`authority-telemetry.ts`) issues **14** KV hash/expiry writes per authority read; it is reached only by legacy WC paths (not by the MVP match/team pages). Retirement belongs to Batch 4.

## 7. Validation (executed)

| Gate | Batch 2 baseline | Batch 3 |
|---|---|---|
| jest | 499/499 | **536/536** (+37: 9 team lists, 18 Match Centre, 10 Team Centre) |
| tsc | 0 | **0** |
| lint | 0 errors / 105 warnings | **0 errors / 85 warnings** (old match page findings removed; no new warnings in Batch 3 files) |
| `check:wc-arch` | PASS | PASS |
| `check:wc-frozen` | `c9498255…` | `c9498255…`, 104 matches |
| build (keyless) | PASS, 384 pages, 0 provider calls | PASS, 384 pages, **0 provider calls**; `/match/[id]`, `/teams/[slug]`, `/team/[id]` remain dynamic |

Test coverage: scheduled, in play, paused, finished (ET/penalties/half-time), postponed/cancelled/suspended, missing score, missing events, stale in-play, missing data (404 / noindex / unavailable); team upcoming, recent, empty vs missing feeds, stale feed time, home/away, multiple competitions (PL + CL), provider-namespace isolation, no obsolete key reads, no `fetch`; metadata, canonical, slug redirects, internal links (team ↔ match ↔ league).

## 8. Limitations (honest)

- **No match events for league matches** in the stored data (football-data list feeds carry no goals/cards; per-match detail ingestion is not implemented). The page says so instead of showing empty sections. Events appear automatically if a stored `/matches/{id}` detail exists.
- **Line-ups, statistics, head-to-head** are not available and are not shown.
- **Visual QA on populated production-like data is BLOCKED** (no isolated preview; DEP-0.2). Verified by static rendering tests only; contrast relies on the existing design tokens.
- `/predict/[id]` still renders its legacy layout (deferred); its form data now comes from the league feeds.
- The shared `Breadcrumb` component still uses legacy grey classes (outside this batch).

# Page Specifications

Status: Current (PRODUCT-002)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when a page's purpose, sections, data source or states change.
Authority: Functional spec per page. States follow `DATA_DISPLAY_CONTRACT.md`.

Each page answers: **Why visit · Need now · Next step · Why return · Why index.**

## Homepage `/` — implemented (UX-002)

Why/need: "What's happening in football today?" → overview counts, in-play matches, today's games. Next: fixtures, league, match. Return: daily dashboard changes every day. Index: brand + "football scores today" intent.
Sections (in order): Overview (H1 "Football, all in one place.", subtitle, 3 real counts — hidden as "—" with an explanation when today's feed is empty) · In play now (only when present) · Today's matches by competition · Popular leagues (6 cards; leader shown only when a real table with played games exists) · League tables (top-5, accessible tabs) · Latest results · Coming up · World Cup 2026 archive card (small, last). "Featured teams / insights" intentionally omitted — no reliable data.
Data: `getMatchPool`, `getLiveSnapshotPageSafe` (KV-only live read — no provider call from homepage), `getAllLeagueStandings`. ISR 60 s.

## Live `/live` — implemented (UX-003)

Sections: In play · Half-time · Still to come today · Finished today · Postponed/suspended/cancelled. Filter: competition (`?competition=`). Refresh: existing `LiveRefresher` (`router.refresh()` every `RUNTIME_POLL_INTERVAL`) — re-reads cache, never calls a provider from the client. Data path unchanged from before (`getLiveMatchesCached` + today feed). Team filter: on `/fixtures` (live board is short enough).

## Fixtures `/fixtures` — implemented (UX-003)

Date nav (‹ Yesterday · Today · Tomorrow › + native date picker, GET form), filters competition / status (All, In play, Upcoming, Finished) / team (text). Statuses distinguished: scheduled & timed (kick-off UTC + local), in play, paused (HT), finished (FT/AET/FT (P)), postponed (PST), suspended, cancelled. Empty states: filtered-out, outside cached window, no matches found (never "offseason"). Match days are UTC (stated on page).

## Results `/results` — implemented (UX-003)

Default last 7 days, newest day first, grouped by competition; `?date=` single day; competition filter.

## Leagues `/leagues` and League Center `/league/{slug}` — implemented (UX-004)

One template, five tabs: Overview (table top-6, next 5, last 5, clubs) · Standings (all TOTAL tables; groups labelled) · Fixtures (next 21 match days) · Results (newest first) · Teams (from table). Header: emblem/flag, region, type, season label when the payload has season dates. Season selector: not shown (DEP-3). Statistics tab: omitted (no free data).

## Standings `/standings` — implemented (UX-004)

Six league previews with "Full table" links. Fields in full table: #, club, P, W, D, L, GF, GA, GD, Pts, form (when supplied). Mobile hides W/D/L (< 640 px) and GF/GA (< 768 px) rather than scrolling. States: UNAVAILABLE ("temporarily unavailable … not an off-season"), UPCOMING, ARCHIVED (final table shown with notice).

## Team `/teams/{id}-{slug}` — existing, UX-005 pending

Keep data (KV team detail, standings position, recent/upcoming). Redesign on tokens: identity header, current position (link to league table, highlighted row), form, recent results, next fixtures. No players/stats unless a reliable source exists.

## Match `/match/{id}-…` — existing, UX-005 pending

Keep snapshot pipeline. Redesign: header (teams, score, status with delay notice, competition link, kick-off UTC+local, venue if present), events/lineups/stats **only if present**, recent form, related fixtures. Thin-page guard: noindex scheduled league matches older than N days with no events (proposal; needs GSC data).

## World Cup 2026 archive `/world-cup-2026…` — existing, UX-006 pending

Frozen `WC-2026@v1` only. Copy to past tense, remove countdown/"watch live"/predictions CTAs from hub, keep groups A–L, bracket, teams, venues, results, match pages. Not in default selections anywhere (verified: `/standings`, `/fixtures`, homepage no longer default to WC).

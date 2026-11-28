/**
 * League Center data assembly (PRODUCT-002 UX-004). One function feeds every
 * league tab; React.cache() inside getStandingsCached dedupes the layout and
 * page reads within a render. Page-safe reads only.
 */
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { leagueBySlug, LEAGUES, type League } from './leagues';
import { getLeagueFeeds, getLeagueStandings, getTodayFeed } from './football-view';
import { mergeMatches, byKickoff, isoDay } from './football-day';
import { resolveStandingsState, totalTable, readSeason, seasonLabel, type DisplayState, type StandingsPayload } from './data-status';
import type { Match, StandingTable } from './types';

export interface LeagueView {
  league: League;
  payload: StandingsPayload | null;
  state: DisplayState;
  tables: StandingTable[];      // TOTAL tables (one for leagues; several for group formats)
  season: string | null;
  emblem: string;
  upcoming: Match[];
  results: Match[];
  today: string;
  /** Time the view was built (epoch ms) — lets renderers judge staleness without impure calls. */
  nowMs: number;
}

export const LEAGUE_STATIC_PARAMS = LEAGUES.map((l) => ({ slug: l.slug }));

export function requireLeague(slug: string): League {
  const league = leagueBySlug(slug);
  if (!league) notFound();
  return league;
}

export const getLeagueView = cache(async (slug: string): Promise<LeagueView> => {
  const league = requireLeague(slug);
  const now = new Date();
  const today = isoDay(now);
  const [payload, feeds, todayFeed] = await Promise.all([
    getLeagueStandings(league),
    getLeagueFeeds(league),
    getTodayFeed(),
  ]);
  const todayForLeague = todayFeed.filter((m) => m.competition?.code === league.code);
  const all = mergeMatches(feeds.recent, feeds.upcoming, todayForLeague);
  const nowMs = now.getTime();
  const upcoming = all
    .filter((m) => m.status === 'IN_PLAY' || m.status === 'PAUSED' || ((m.status === 'SCHEDULED' || m.status === 'TIMED') && Date.parse(m.utcDate) > nowMs - 3 * 3_600_000))
    .sort(byKickoff);
  const results = all.filter((m) => m.status === 'FINISHED').sort((a, b) => byKickoff(b, a));
  const tables = (payload?.standings ?? []).filter((t) => t.type === 'TOTAL' && t.table.length > 0);

  return {
    league,
    payload,
    state: resolveStandingsState(payload, today),
    tables: tables.length ? tables : (totalTable(payload?.standings) ? [totalTable(payload?.standings)!] : []),
    season: seasonLabel(readSeason(payload)),
    emblem: payload?.competition?.emblem ?? '',
    upcoming,
    results,
    today,
    nowMs,
  };
});

/** "Group A" style label for multi-table formats; null for a single league table. */
export function tableLabel(t: StandingTable, count: number): string | null {
  if (count <= 1) return null;
  if (!t.group) return t.stage.replace(/_/g, ' ').toLowerCase();
  return t.group.replace(/^GROUP_/, 'Group ').replace(/_/g, ' ');
}

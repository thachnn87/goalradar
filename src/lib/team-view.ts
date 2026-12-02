/**
 * Batch 3 — team match lists derived from the stored league feeds.
 *
 * Source of truth: the league upcoming / recent feeds the orchestrator writes
 * (Batch 1, B1-DATA-PIPELINE.md §2 categories 3–4). There is no per-team match
 * cache: the legacy `/teams/{id}/matches` key never had a writer.
 *
 * Identity: team and match ids are football-data.org ids. Records from any
 * other provider namespace (Match.provider set to something else) are dropped
 * BEFORE merging by id, so an id from one provider can never stand in for a
 * different match or team from another provider.
 *
 * Pure functions are exported for tests; getTeamMatchLists does KV reads only
 * (through the shared, L1-cached league readers — no N+1, no provider call).
 */
import type { Match } from './types';
import { LEAGUES, type League } from './leagues';
import { getLeagueFeeds, type LeagueFeeds } from './football-view';
import { mergeMatches, byKickoff } from './football-day';

/** The only provider namespace the MVP accepts (ADR-012). */
export function isFootballDataRecord(m: Pick<Match, 'provider'>): boolean {
  return m.provider === undefined || m.provider === 'football-data';
}

export function involvesTeam(m: Match, teamId: number): boolean {
  return m.homeTeam?.id === teamId || m.awayTeam?.id === teamId;
}

/** 'home' | 'away' from the team's perspective; null if the team is not in the match. */
export function sideOf(m: Match, teamId: number): 'home' | 'away' | null {
  if (m.homeTeam?.id === teamId) return 'home';
  if (m.awayTeam?.id === teamId) return 'away';
  return null;
}

/** W / D / L from the team's perspective for a finished match with a full-time score. */
export function resultFor(m: Match, teamId: number): 'W' | 'D' | 'L' | null {
  if (m.status !== 'FINISHED') return null;
  const side = sideOf(m, teamId);
  const h = m.score?.fullTime?.home;
  const a = m.score?.fullTime?.away;
  if (!side || h == null || a == null) return null;
  if (m.score?.winner === 'DRAW' || (m.score?.winner == null && h === a)) return 'D';
  const winner = m.score?.winner === 'HOME_TEAM' ? 'home' : m.score?.winner === 'AWAY_TEAM' ? 'away' : h > a ? 'home' : 'away';
  return winner === side ? 'W' : 'L';
}

export interface TeamMatchLists {
  /** Not-yet-finished matches, soonest first (includes in-progress and postponed). */
  upcoming: Match[];
  /** Finished matches, most recent first. */
  recent: Match[];
  /** Competitions (MVP leagues) whose feeds contain this team. */
  leagues: League[];
  /** Oldest KNOWN last-successful-update across the feeds that contain the team (null = none known). */
  fetchedAt: number | null;
  /** Expected leagues whose feeds have never been stored (data unavailable, not "no matches"). */
  missingLeagues: League[];
}

const IN_PROGRESS_GRACE_MS = 3 * 3_600_000;

/**
 * Pure: build a team's match lists from league feeds.
 * `expectedCodes` = competitions the team is known to play (from its team
 * record); used to report a missing feed honestly instead of an empty list.
 */
export function buildTeamMatchLists(
  feeds: readonly LeagueFeeds[],
  teamId: number,
  nowMs: number,
  expectedCodes: readonly string[] = [],
): TeamMatchLists {
  const leagues: League[] = [];
  const times: Array<number | null> = [];
  const pools: Match[][] = [];

  for (const f of feeds) {
    const mine = [...f.upcoming, ...f.recent].filter((m) => isFootballDataRecord(m) && involvesTeam(m, teamId));
    if (mine.length > 0) {
      leagues.push(f.league);
      pools.push(mine);
      times.push(f.upcomingFetchedAt, f.recentFetchedAt);
    }
  }

  const all = mergeMatches(...pools);
  const upcoming = all
    .filter((m) => m.status !== 'FINISHED' && m.status !== 'CANCELLED'
      && (m.status === 'IN_PLAY' || m.status === 'PAUSED' || Date.parse(m.utcDate) >= nowMs - IN_PROGRESS_GRACE_MS))
    .sort(byKickoff);
  const recent = all
    .filter((m) => m.status === 'FINISHED')
    .sort((a, b) => Date.parse(b.utcDate) - Date.parse(a.utcDate));

  const known = times.filter((t): t is number => typeof t === 'number');
  // A feed that was never stored has no time; it does not make the stored ones unknown
  // (wholly missing leagues are reported in missingLeagues).
  const fetchedAt = known.length > 0 ? Math.min(...known) : null;

  const missingLeagues = feeds
    .filter((f) => expectedCodes.includes(f.league.code) && f.upcomingFetchedAt === null && f.recentFetchedAt === null)
    .map((f) => f.league);

  return { upcoming, recent, leagues, fetchedAt, missingLeagues };
}

/** KV-only: the six league feeds (shared L1-cached readers), filtered for one team. */
export async function getTeamMatchLists(
  teamId: number,
  expectedCodes: readonly string[] = [],
  now: Date = new Date(),
): Promise<TeamMatchLists> {
  const feeds = await Promise.all(LEAGUES.map(getLeagueFeeds));
  return buildTeamMatchLists(feeds, teamId, now.getTime(), expectedCodes);
}

/**
 * Server-side view assembly for the year-round football pages (PRODUCT-002).
 *
 * Reuses ONLY the existing page-safe read functions from src/lib/api.ts and
 * src/lib/live-cache.ts (ADR-005 / ADR-006). It adds no provider integration,
 * no cache keys and no KV writes. Every function degrades to empty data.
 */

import {
  getTodayMatchesCached,
  getUpcomingMatchesCached,
  getRecentMatchesCached,
  getStandingsCached,
  getLiveMatchesCached,
} from './api';
import { readKVLiveMatches } from './live-cache';
import type { Match } from './types';
import { LEAGUES, type League } from './leagues';
import { mergeMatches, byKickoff, matchDay, isoDay, shiftDay } from './football-day';
import type { StandingsPayload } from './data-status';

async function settled<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p; } catch { return fallback; }
}

/** Today's cross-competition feed (orchestrator-refreshed, KV only). */
export async function getTodayFeed(): Promise<Match[]> {
  return (await settled(getTodayMatchesCached(), { matches: [] })).matches;
}

/**
 * Live matches for the homepage: KV-only read (never triggers a provider call).
 * Falls back to in-progress matches in today's feed when the 30 s live key
 * has expired.
 */
export async function getLiveSnapshotPageSafe(today: Match[]): Promise<Match[]> {
  const kvLive = await settled(readKVLiveMatches(), null);
  const fromToday = today.filter((m) => m.status === 'IN_PLAY' || m.status === 'PAUSED');
  const merged = mergeMatches(fromToday, kvLive ?? []);
  return merged.filter((m) => m.status === 'IN_PLAY' || m.status === 'PAUSED').sort(byKickoff);
}

/**
 * Live matches for /live — keeps the existing /live data path
 * (getLiveMatchesCached → live-cache with provider coalescing), unchanged.
 */
export async function getLiveBoardFeed(): Promise<{ matches: Match[]; error: boolean }> {
  try {
    const { matches } = await getLiveMatchesCached();
    return { matches, error: false };
  } catch {
    return { matches: [], error: true };
  }
}

export interface LeagueFeeds {
  league: League;
  upcoming: Match[];
  recent: Match[];
}

export async function getLeagueFeeds(league: League): Promise<LeagueFeeds> {
  const [up, rec] = await Promise.all([
    settled(getUpcomingMatchesCached(league.code), { matches: [], resultSet: { count: 0 } }),
    settled(getRecentMatchesCached(league.code), { matches: [] }),
  ]);
  return { league, upcoming: up.matches, recent: rec.matches };
}

export async function getLeagueStandings(league: League): Promise<StandingsPayload | null> {
  const data = await settled(getStandingsCached(league.code), null);
  return data as StandingsPayload | null;
}

export async function getAllLeagueStandings(): Promise<{ league: League; payload: StandingsPayload | null }[]> {
  return Promise.all(LEAGUES.map(async (league) => ({ league, payload: await getLeagueStandings(league) })));
}

export interface MatchPool {
  matches: Match[];
  /** Days (UTC) for which at least one feed holds data. */
  coveredDays: Set<string>;
  /** Earliest / latest day covered by the per-league recent/upcoming feeds. */
  windowStart: string;
  windowEnd: string | null;
}

/**
 * Every match the cache currently holds for tracked leagues plus today's
 * cross-competition feed. Used by /fixtures and /results.
 *
 * The per-league recent feed covers the last 30 days; the upcoming feed covers
 * whatever SCHEDULED/TIMED horizon the provider returned. Both depend on the
 * KV keys being populated (see DEP-2 in DATA_DISPLAY_CONTRACT.md).
 */
export async function getMatchPool(now = new Date()): Promise<MatchPool> {
  const today = isoDay(now);
  const [todayFeed, leagueFeeds] = await Promise.all([
    getTodayFeed(),
    Promise.all(LEAGUES.map(getLeagueFeeds)),
  ]);
  const matches = mergeMatches(
    ...leagueFeeds.flatMap((f) => [f.recent, f.upcoming]),
    todayFeed,
  ).sort(byKickoff);
  const coveredDays = new Set(matches.map(matchDay));
  const future = leagueFeeds.flatMap((f) => f.upcoming).map(matchDay).sort();
  return {
    matches,
    coveredDays,
    windowStart: shiftDay(today, -30),
    windowEnd: future.length ? future[future.length - 1] : null,
  };
}

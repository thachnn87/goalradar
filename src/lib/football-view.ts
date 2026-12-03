/**
 * Server-side view assembly for the year-round football pages (PRODUCT-002).
 *
 * Reuses ONLY the existing page-safe read functions from src/lib/api.ts and
 * src/lib/live-cache.ts (ADR-005 / ADR-006). It adds no provider integration,
 * no cache keys and no KV writes. Every function degrades to empty data.
 */

import {
  getTodayMatchesCachedWithMeta,
  getUpcomingMatchesCached,
  getRecentMatchesCached,
  getStandingsCached,
  getLiveMatchesWithMeta,
} from './api';
import type { Match } from './types';
import { classifyTodayFeed, type TodayFeedState } from './match-freshness';
import { isInProgress } from './data-status';
import { LEAGUES, type League } from './leagues';
import { mergeMatches, byKickoff, matchDay, isoDay, shiftDay } from './football-day';
import type { StandingsPayload } from './data-status';

async function settled<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p; } catch { return fallback; }
}

/** Today's cross-competition feed (orchestrator-refreshed, KV only). */
export async function getTodayFeed(): Promise<Match[]> {
  return (await getTodayFeedWithState()).matches;
}

export interface TodayFeed {
  matches: Match[];
  /** DEP-0.1 (F2): freshness of the entry actually served (MAIN or DR) by its real fetch time. */
  state: TodayFeedState;
  /** Ids today's feed itself reports as IN_PLAY/PAUSED. */
  inProgressIds: Set<number>;
}

export async function getTodayFeedWithState(now = new Date()): Promise<TodayFeed> {
  const r = await settled(getTodayMatchesCachedWithMeta(now), { matches: [] as Match[], tier: 'miss' as const, fetchedAt: null });
  return {
    matches: r.matches,
    state: classifyTodayFeed({ tier: r.tier, fetchedAt: r.fetchedAt }, now.getTime()),
    inProgressIds: new Set(r.matches.filter(isInProgress).map((m) => m.id)),
  };
}

// Homepage live board: see src/lib/home-live.ts (DEP-0 cached fallback with known ages).

/**
 * Live matches for /live — keeps the existing /live data path
 * (getLiveMatchesCached → live-cache with provider coalescing), unchanged.
 */
export async function getLiveBoardFeed(): Promise<{ matches: Match[]; fetchedAt: number | null; error: boolean }> {
  try {
    // DEP-0.1 (F3): same data path, plus the real fetch time of what was served.
    const { matches, fetchedAt } = await getLiveMatchesWithMeta();
    return { matches, fetchedAt, error: false };
  } catch {
    return { matches: [], fetchedAt: null, error: true };
  }
}

export interface LeagueFeeds {
  league: League;
  upcoming: Match[];
  recent: Match[];
  /** Batch 1: last successful ingest of each feed (null = never stored). */
  upcomingFetchedAt: number | null;
  recentFetchedAt: number | null;
}

export async function getLeagueFeeds(league: League): Promise<LeagueFeeds> {
  const [up, rec] = await Promise.all([
    settled(getUpcomingMatchesCached(league.code), { matches: [] as Match[], resultSet: { count: 0 }, fetchedAt: null }),
    settled(getRecentMatchesCached(league.code), { matches: [] as Match[], fetchedAt: null }),
  ]);
  return {
    league,
    upcoming: up.matches,
    recent: rec.matches,
    upcomingFetchedAt: up.fetchedAt ?? null,
    recentFetchedAt: rec.fetchedAt ?? null,
  };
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
  /** DEP-0.1 (F2): today's feed freshness and the ids it reports in play. */
  today: TodayFeedState;
  todayInProgressIds: Set<number>;
  /**
   * Batch 1: OLDEST last-successful-ingest time across the league fixture /
   * result feeds (conservative), or null when any feed has never been stored.
   */
  upcomingFetchedAt: number | null;
  recentFetchedAt: number | null;
}

function oldest(times: Array<number | null>): number | null {
  if (times.length === 0 || times.some((t) => t === null)) return null;
  return Math.min(...(times as number[]));
}

/**
 * Every match the cache currently holds for tracked leagues plus today's
 * cross-competition feed. Used by /fixtures and /results.
 *
 * The per-league recent feed covers the last 30 days; the upcoming feed covers
 * whatever SCHEDULED/TIMED horizon the provider returned. Both depend on the
 * KV keys being populated (see DEP-2 in DATA_DISPLAY_CONTRACT.md).
 */
/**
 * 2026-12-03 (INC KV read amplification): /fixtures and /results render on
 * demand for every query-string variant. The pool is identical for all of them
 * within a day, so it is memoised in-process for a short TTL — repeated renders
 * (crawlers walking date/filter links) cost no KV commands.
 */
export const MATCH_POOL_TTL_MS = 60_000;
let _poolMemo: { day: string; exp: number; pool: Promise<MatchPool> } | null = null;

/** Exposed for tests. */
export function _resetMatchPoolMemo(): void { _poolMemo = null; }

export async function getMatchPool(now = new Date()): Promise<MatchPool> {
  const day = isoDay(now);
  const nowMs = now.getTime();
  if (_poolMemo && _poolMemo.day === day && _poolMemo.exp > nowMs) return _poolMemo.pool;
  const pool = loadMatchPool(now);
  _poolMemo = { day, exp: nowMs + MATCH_POOL_TTL_MS, pool };
  // Never pin a failed load.
  pool.catch(() => { if (_poolMemo?.pool === pool) _poolMemo = null; });
  return pool;
}

async function loadMatchPool(now: Date): Promise<MatchPool> {
  const today = isoDay(now);
  const [todayFeed, leagueFeeds] = await Promise.all([
    getTodayFeedWithState(now),
    Promise.all(LEAGUES.map(getLeagueFeeds)),
  ]);
  const matches = mergeMatches(
    ...leagueFeeds.flatMap((f) => [f.recent, f.upcoming]),
    todayFeed.matches,
  ).sort(byKickoff);
  const coveredDays = new Set(matches.map(matchDay));
  const future = leagueFeeds.flatMap((f) => f.upcoming).map(matchDay).sort();
  return {
    matches,
    coveredDays,
    windowStart: shiftDay(today, -30),
    windowEnd: future.length ? future[future.length - 1] : null,
    today: todayFeed.state,
    todayInProgressIds: todayFeed.inProgressIds,
    upcomingFetchedAt: oldest(leagueFeeds.map((f) => f.upcomingFetchedAt)),
    recentFetchedAt: oldest(leagueFeeds.map((f) => f.recentFetchedAt)),
  };
}

/**
 * Data display contract — frontend side (PRODUCT-002).
 *
 * Pure functions that turn what the existing page-safe reads return into an
 * honest display state. No I/O. Spec: docs/product/DATA_DISPLAY_CONTRACT.md
 *
 * Important limitation (documented as DEP-1): page-safe reads
 * (readKVOnly → getStandingsCached / get*MatchesCached) return only the
 * payload. They drop the KV envelope's `fetchedAt`, whether the value came
 * from the MAIN or the 7-day DR key, and whether an empty result was a cache
 * miss, a provider failure or a genuinely empty response. Until that metadata
 * is exposed, the frontend:
 *   - never fabricates a fetch timestamp (uses provider `lastUpdated` only);
 *   - reports present-but-unaged data as AVAILABLE, not FRESH;
 *   - reports an empty read as UNAVAILABLE (never as off-season).
 */

import type { Match, StandingTable } from './types';

export type DataStatus =
  | 'FRESH'        // present, age known and within the freshness window
  | 'AVAILABLE'    // present, age unknown (interim until DEP-1)
  | 'DELAYED'      // present, but scores may lag real time (provider tier)
  | 'STALE'        // present, but older than the freshness window
  | 'UNAVAILABLE'  // nothing to show; cause unknown or a failure
  | 'EMPTY_VALID'  // confirmed empty (e.g. a date with no tracked matches)
  | 'UPCOMING'     // season / competition has not started
  | 'ARCHIVED';    // season / competition completed; historical data

export type DataReason =
  | 'ok'
  | 'no_data'            // page-safe read returned nothing
  | 'season_not_started'
  | 'season_completed'
  | 'provider_timestamp_old'
  | 'outside_window';    // requested date is outside the cached data window

export interface DisplayState {
  status: DataStatus;
  reason: DataReason;
  /** Real timestamp from the provider payload, ISO, or null. Never fabricated. */
  lastUpdated: string | null;
}

/** Optional season block present on raw football-data.org standings payloads. */
export interface SeasonInfo {
  startDate?: string | null;
  endDate?: string | null;
  currentMatchday?: number | null;
}

export interface StandingsPayload {
  standings: StandingTable[];
  competition: { name: string; emblem: string };
  season?: SeasonInfo | null;
  /** Last successful GoalRadar ingest of this table (epoch ms); null/absent when unknown. */
  fetchedAt?: number | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

function day(iso: string | null | undefined): string | null {
  return iso && ISO_DAY.test(iso) ? iso.slice(0, 10) : null;
}

/** Extract a well-formed season block from an unknown payload. */
export function readSeason(payload: unknown): SeasonInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const s = (payload as { season?: unknown }).season;
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, unknown>;
  const start = typeof o.startDate === 'string' ? o.startDate : null;
  const end = typeof o.endDate === 'string' ? o.endDate : null;
  if (!day(start) && !day(end)) return null;
  return {
    startDate: start,
    endDate: end,
    currentMatchday: typeof o.currentMatchday === 'number' ? o.currentMatchday : null,
  };
}

/** "2026/27" style label from season dates, or null. */
export function seasonLabel(season: SeasonInfo | null | undefined): string | null {
  const s = day(season?.startDate);
  const e = day(season?.endDate);
  if (!s || !e) return null;
  const sy = s.slice(0, 4);
  const ey = e.slice(0, 4);
  return sy === ey ? sy : `${sy}/${ey.slice(2)}`;
}

export function totalTable(standings: StandingTable[] | null | undefined): StandingTable | null {
  if (!standings) return null;
  return standings.find((t) => t.type === 'TOTAL' && t.table.length > 0) ?? null;
}

/**
 * Resolve the display state for a league table.
 *
 * Off-season / not-started are ONLY reported when the payload's own season
 * dates prove it. Missing data is always UNAVAILABLE.
 */
export function resolveStandingsState(
  payload: StandingsPayload | null | undefined,
  todayIso: string,
): DisplayState {
  const today = todayIso.slice(0, 10);
  const table = totalTable(payload?.standings);
  const season = payload ? readSeason(payload) : null;
  const start = day(season?.startDate);
  const end = day(season?.endDate);

  if (!table) {
    return { status: 'UNAVAILABLE', reason: 'no_data', lastUpdated: null };
  }
  if (start && today < start) {
    return { status: 'UPCOMING', reason: 'season_not_started', lastUpdated: null };
  }
  if (end && today > end) {
    return { status: 'ARCHIVED', reason: 'season_completed', lastUpdated: null };
  }
  return { status: 'AVAILABLE', reason: 'ok', lastUpdated: null };
}

type TimedMatch = Pick<Match, 'lastUpdated'> & Partial<Pick<Match, 'provider'>>;

/**
 * The provider's own update time for a match, in ms, or NaN when there is none.
 * api-football records carry the kick-off time in `lastUpdated` (DEP-0 A4), so
 * they never yield an update time. Never fabricates a value.
 */
export function providerUpdateMs(m: TimedMatch): number {
  if (m.provider === 'api-football') return NaN;
  return m.lastUpdated ? Date.parse(m.lastUpdated) : NaN;
}

/** Latest provider update time across matches (ISO), or null. */
export function latestProviderUpdate(matches: readonly TimedMatch[]): string | null {
  let bestMs = -Infinity;
  for (const m of matches) {
    const ms = providerUpdateMs(m);
    if (Number.isFinite(ms) && ms > bestMs) bestMs = ms;
  }
  return Number.isFinite(bestMs) ? new Date(bestMs).toISOString() : null;
}

/** In-play match not updated by the provider for this long is flagged. */
export const LIVE_STALE_AFTER_MS = 10 * 60 * 1000;

export function isInProgress(m: Pick<Match, 'status'>): boolean {
  return m.status === 'IN_PLAY' || m.status === 'PAUSED';
}

/**
 * Live-score honesty: scores from the configured providers' free tiers are
 * not guaranteed real-time, so in-progress matches are DELAYED by default,
 * and STALE when the provider timestamp is older than LIVE_STALE_AFTER_MS.
 */
export function resolveLiveMatchState(
  m: Pick<Match, 'status'> & TimedMatch,
  nowMs: number,
): DisplayState {
  const ms = providerUpdateMs(m);
  const lastUpdated = Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  if (!isInProgress(m)) return { status: 'AVAILABLE', reason: 'ok', lastUpdated };
  if (lastUpdated && nowMs - Date.parse(lastUpdated) > LIVE_STALE_AFTER_MS) {
    return { status: 'STALE', reason: 'provider_timestamp_old', lastUpdated };
  }
  return { status: 'DELAYED', reason: 'ok', lastUpdated };
}

/** Display state for a list of matches returned by a page-safe read. */
export function resolveMatchListState(
  matches: readonly TimedMatch[],
  opts: { inWindow?: boolean } = {},
): DisplayState {
  if (opts.inWindow === false) {
    return { status: 'UNAVAILABLE', reason: 'outside_window', lastUpdated: null };
  }
  if (matches.length === 0) {
    return { status: 'UNAVAILABLE', reason: 'no_data', lastUpdated: null };
  }
  return { status: 'AVAILABLE', reason: 'ok', lastUpdated: latestProviderUpdate(matches) };
}

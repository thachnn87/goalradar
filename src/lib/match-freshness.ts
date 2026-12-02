/**
 * match-freshness.ts — DEP-0.1 (F2, F3). Pure, independently testable rules
 * for how old cached match data may be presented.
 *
 * F2 — today's feed (`/matches?dateFrom=D&dateTo=D`) is kept 45 min in MAIN and
 * 26 h in DR. A page must not present an IN_PLAY/PAUSED record as current once
 * the feed it came from is older than 45 min (or its age is unknown): such
 * records are shown as "last known", with a list-level stale notice and the
 * real fetch time. Finished results and upcoming fixtures are kept as they are.
 *
 * F3 — a fresh (≤ 60 s), valid live feed is authoritative for WHICH matches are
 * in play. An in-progress record from another source whose id is absent from
 * that feed is not shown as in play. A stale, missing or invalid live feed is
 * never interpreted as "this match is no longer in play".
 *
 * Presentation states (list level):
 *   CURRENT      feed ≤ 45 min old, nothing in play               → "Updated HH:MM UTC"
 *   DELAYED      feed ≤ 45 min old, matches in play               → "In play" + "scores may be delayed"
 *   LAST_KNOWN   feed > 45 min old or fetch time unknown          → stale notice, in-play rows marked "Last known"
 *   EMPTY_VALID  feed ≤ 45 min old and genuinely empty            → "No matches today"
 *   UNAVAILABLE  cache miss / KV error (never EMPTY_VALID)        → "not available right now"
 */
import type { Match } from './types';
import { isInProgress } from './data-status';
import { LIVE_FEED_FRESH_MAX_MS } from './match-feed-policy';

/** Today's feed may be presented as current up to this age (same window as home-live STALE). */
export const TODAY_FEED_CURRENT_MAX_MS = 45 * 60_000;
/**
 * A live feed is authoritative for the in-play set up to this age.
 * Batch 1: 1.5 x the scope=live cadence (was 60 s, which assumed renders could
 * fetch the provider on demand; pages now read KV only).
 */
export const LIVE_FEED_AUTHORITATIVE_MAX_MS = LIVE_FEED_FRESH_MAX_MS;
/** Tolerated clock skew for a fetchedAt slightly in the future. */
const FUTURE_SKEW_MS = 60_000;

export type FeedTier = 'main' | 'dr' | 'miss';

export interface FeedMeta {
  tier: FeedTier;
  /** KV write time (epoch ms) of the entry served, or null when unknown. Never invented. */
  fetchedAt: number | null;
}

export type TodayFeedFreshness = 'CURRENT' | 'LAST_KNOWN' | 'UNAVAILABLE';

export interface TodayFeedState {
  freshness: TodayFeedFreshness;
  tier: FeedTier;
  fetchedAt: number | null;
}

function knownTime(t: unknown): t is number {
  return typeof t === 'number' && Number.isFinite(t) && t > 0;
}

/** Classify today's feed by the age of the entry actually served (MAIN or DR alike). */
export function classifyTodayFeed(meta: FeedMeta | null | undefined, nowMs: number): TodayFeedState {
  if (!meta || meta.tier === 'miss') return { freshness: 'UNAVAILABLE', tier: 'miss', fetchedAt: null };
  if (!knownTime(meta.fetchedAt)) return { freshness: 'LAST_KNOWN', tier: meta.tier, fetchedAt: null };
  const age = nowMs - meta.fetchedAt;
  const current = age <= TODAY_FEED_CURRENT_MAX_MS && age >= -FUTURE_SKEW_MS;
  return { freshness: current ? 'CURRENT' : 'LAST_KNOWN', tier: meta.tier, fetchedAt: meta.fetchedAt };
}

export interface LiveFeedSnapshot {
  matches?: unknown;
  fetchedAt?: unknown;
}

/**
 * Ids in play according to a fresh, valid live feed — or null when the live
 * feed cannot vouch (missing, stale, unknown age, malformed). An empty set is a
 * valid answer: "nothing is in play".
 */
export function authoritativeLiveIds(live: LiveFeedSnapshot | null | undefined, nowMs: number): Set<number> | null {
  if (!live || !Array.isArray(live.matches) || !knownTime(live.fetchedAt)) return null;
  const age = nowMs - live.fetchedAt;
  if (age > LIVE_FEED_AUTHORITATIVE_MAX_MS || age < -FUTURE_SKEW_MS) return null;
  const ms = live.matches as Match[];
  if (!ms.every((m) => m && typeof m.id === 'number' && typeof m.status === 'string')) return null;
  return new Set(ms.filter(isInProgress).map((m) => m.id));
}

export interface InPlayInputs {
  today: TodayFeedState;
  /** Ids that today's feed itself reports as IN_PLAY/PAUSED. */
  todayInProgressIds: ReadonlySet<number>;
  /** From authoritativeLiveIds(); null when no fresh valid live feed. */
  liveIds: ReadonlySet<number> | null;
}

/**
 * Decide, per in-progress record, whether it may be shown as currently in play.
 *   - fresh live feed present → current iff its id is in that feed;
 *   - otherwise              → current iff today's feed is CURRENT and reports it in play.
 * Everything else in progress is "last known". Non-in-progress records
 * (finished, upcoming, postponed, cancelled) are never touched.
 */
export function lastKnownInPlayIds(matches: readonly Match[], i: InPlayInputs): Set<number> {
  const out = new Set<number>();
  for (const m of matches) {
    if (!isInProgress(m)) continue;
    const current = i.liveIds
      ? i.liveIds.has(m.id)
      : i.today.freshness === 'CURRENT' && i.todayInProgressIds.has(m.id);
    if (!current) out.add(m.id);
  }
  return out;
}

export type TodayListStatus = 'CURRENT' | 'DELAYED' | 'LAST_KNOWN' | 'EMPTY_VALID' | 'UNAVAILABLE';

export interface TodayListState {
  status: TodayListStatus;
  /** Real fetch time of today's feed (epoch ms), or null when unknown. */
  fetchedAt: number | null;
}

/** List-level state for today's match lists (homepage, /fixtures today, /live). */
export function resolveTodayListState(
  shown: readonly Match[],
  today: TodayFeedState,
  lastKnownIds: ReadonlySet<number>,
): TodayListState {
  const fetchedAt = today.fetchedAt;
  if (today.freshness !== 'CURRENT') {
    // A miss or an old/unknown-age feed can never vouch for "no matches" or for
    // completeness. Rows other feeds contributed are shown as last known.
    return { status: shown.length > 0 ? 'LAST_KNOWN' : 'UNAVAILABLE', fetchedAt };
  }
  if (shown.length === 0) return { status: 'EMPTY_VALID', fetchedAt };
  if (lastKnownIds.size > 0) return { status: 'LAST_KNOWN', fetchedAt };
  return { status: shown.some(isInProgress) ? 'DELAYED' : 'CURRENT', fetchedAt };
}

export function formatUtcTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
}

/** The exact notice copy for each state (exported for tests). */
export function todayListNotice(s: TodayListState): { tone: 'normal' | 'warn'; text: string } {
  const at = s.fetchedAt != null ? formatUtcTime(s.fetchedAt) : null;
  switch (s.status) {
    case 'CURRENT':
      return { tone: 'normal', text: at ? `Updated ${at}.` : 'Update time not available.' };
    case 'DELAYED':
      return { tone: 'normal', text: `${at ? `Updated ${at}` : 'Update time not available'} · in-play scores may be delayed.` };
    case 'LAST_KNOWN':
      return {
        tone: 'warn',
        text: `${at ? `Last known data from ${at}` : 'Last known data (update time not available)'} — this may be out of date. Matches marked "Last known" may have finished or changed.`,
      };
    case 'EMPTY_VALID':
      return { tone: 'normal', text: `No matches today in the competitions we track.${at ? ` Updated ${at}.` : ''}` };
    case 'UNAVAILABLE':
    default:
      return { tone: 'warn', text: "Today's match data isn't available right now." };
  }
}

/**
 * Homepage "In play now" — page-safe cached fallback (DEP-0 homepage fix).
 *
 * The homepage previously read only the 30 s live key (goalradar:live:matches),
 * which the 15-min cron leaves expired almost all the time, so the section was
 * nearly always empty in production. It now combines, with KNOWN ages:
 *
 *   source       key                                      used as in-play if age ≤
 *   live         goalradar:live:matches                   LIVE_MAIN_MAX_AGE_MS  → DELAYED
 *   today        goalradar:/matches?dateFrom=D&dateTo=D   TODAY_DELAYED_MAX_MS  → DELAYED
 *                (MAIN, else DR)                          TODAY_STALE_MAX_MS    → STALE
 *   live DR      goalradar:dr:live:matches                LIVE_DR_MAX_AGE_MS    → STALE
 *
 * Older data is never presented as in play. A newer football-data record
 * (e.g. FINISHED in today's feed) overrides an older in-play one. Scores are
 * always labelled delayed (free provider tier); nothing is ever labelled LIVE.
 *
 * One KV MGET per render (1 command) — no provider import, no provider call.
 * Distinct from /live, which keeps its own data path (getLiveMatchesCached).
 */
import { kv } from '@vercel/kv';
import { kvBreakerOpen, tripKvBreaker } from './kv-breaker';
import type { Match } from './types';
import { mergeMatches, byKickoff } from './football-day';
import { isInProgress } from './data-status';
import { authoritativeLiveIds } from './match-freshness';
import { LIVE_FEED_FRESH_MAX_MS } from './match-feed-policy';

// Batch 1: same window as match-freshness (1.5 x the scope=live cadence; was 60 s).
export const LIVE_MAIN_MAX_AGE_MS = LIVE_FEED_FRESH_MAX_MS;
export const TODAY_DELAYED_MAX_MS = 20 * 60_000;
export const TODAY_STALE_MAX_MS   = 45 * 60_000;
export const LIVE_DR_MAX_AGE_MS   = 20 * 60_000;

interface LiveEntry  { matches?: unknown; fetchedAt?: unknown }
interface TodayEntry { data?: { matches?: unknown }; fetchedAt?: unknown }

export interface HomeLiveInputs {
  liveMain:  LiveEntry  | null;
  liveDr:    LiveEntry  | null;
  todayMain: TodayEntry | null;
  todayDr:   TodayEntry | null;
}

export type HomeLiveStatus = 'DELAYED' | 'STALE' | 'EMPTY_VALID' | 'UNAVAILABLE';

export interface HomeLiveResult {
  status: HomeLiveStatus;
  matches: Match[];
  /** fetchedAt (epoch ms) of the newest source used, or null. Real KV time — never invented. */
  asOfMs: number | null;
  /** DEP-0.1 (F3): in-play ids from a fresh, valid live key (authoritative), else null. */
  liveIds: Set<number> | null;
}

function entry(matches: unknown, fetchedAt: unknown): { matches: Match[]; at: number } | null {
  if (!Array.isArray(matches) || typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt)) return null;
  const ok = matches.every((m) => m && typeof (m as Match).id === 'number' && typeof (m as Match).status === 'string');
  return ok ? { matches: matches as Match[], at: fetchedAt } : null;
}

/** Pure resolution — see module comment for the rules. */
export function resolveHomeLive(i: HomeLiveInputs, nowMs: number): HomeLiveResult {
  const live  = entry(i.liveMain?.matches, i.liveMain?.fetchedAt);
  const liveD = entry(i.liveDr?.matches, i.liveDr?.fetchedAt);
  const today = entry(i.todayMain?.data?.matches, i.todayMain?.fetchedAt)
             ?? entry(i.todayDr?.data?.matches, i.todayDr?.fetchedAt);
  const age = (e: { at: number } | null) => (e ? nowMs - e.at : Infinity);

  type Src = { matches: Match[]; at: number; stale: boolean };
  const used: Src[] = [];
  if (live && age(live) <= LIVE_MAIN_MAX_AGE_MS) used.push({ ...live, stale: false });
  if (today && age(today) <= TODAY_STALE_MAX_MS) used.push({ ...today, stale: age(today) > TODAY_DELAYED_MAX_MS });
  if (liveD && age(liveD) <= LIVE_DR_MAX_AGE_MS) used.push({ ...liveD, stale: true });

  if (used.length === 0) return { status: 'UNAVAILABLE', matches: [], asOfMs: null, liveIds: null };

  // DEP-0.1 (F3): a fresh, valid live key is authoritative for WHICH matches are
  // in play — an in-progress record from today's feed or the live DR copy whose
  // id it does not list is not shown. Without one, the fallback rules apply.
  const liveIds = authoritativeLiveIds(i.liveMain, nowMs);

  // Newer provider records win (FINISHED in a newer feed hides an older in-play copy).
  const merged = mergeMatches(...[...used].sort((a, b) => a.at - b.at).map((s) => s.matches));
  const inPlay = merged
    .filter((m) => isInProgress(m) && (!liveIds || liveIds.has(m.id)))
    .sort(byKickoff);
  const asOfMs = Math.max(...used.map((s) => s.at));
  const anyFresh = used.some((s) => !s.stale);

  if (inPlay.length === 0) {
    // Only a source inside its DELAYED window can vouch that nothing is in play.
    return anyFresh ? { status: 'EMPTY_VALID', matches: [], asOfMs, liveIds } : { status: 'UNAVAILABLE', matches: [], asOfMs: null, liveIds };
  }
  return { status: anyFresh ? 'DELAYED' : 'STALE', matches: inPlay, asOfMs, liveIds };
}

const KV_ENABLED = () =>
  !!process.env.KV_REST_API_URL && !!process.env.KV_REST_API_TOKEN;

/**
 * 2026-12-03 (INC KV read amplification): the homepage and /live re-read the
 * live + today feeds (and their DR copies) on every ISR regeneration. The feeds
 * only change when the orchestrator ingests, so the MGET result is memoised
 * in-process for HOME_LIVE_CACHE_TTL_MS (freshness is still judged against the
 * entries' own fetchedAt at render time).
 */
export const HOME_LIVE_CACHE_TTL_MS = 60_000;
let _homeLiveMemo: { day: string; exp: number; inputs: HomeLiveInputs } | null = null;

/** Exposed for tests. */
export function _resetHomeLiveMemo(): void { _homeLiveMemo = null; }

/** One KV MGET (1 command) at most once per TTL. Errors / KV disabled → all null (→ UNAVAILABLE). */
export async function readHomeLiveInputs(todayIso: string, nowMs: number = Date.now()): Promise<HomeLiveInputs> {
  const empty: HomeLiveInputs = { liveMain: null, liveDr: null, todayMain: null, todayDr: null };
  if (!KV_ENABLED() || kvBreakerOpen(nowMs)) return empty;
  if (_homeLiveMemo && _homeLiveMemo.day === todayIso && _homeLiveMemo.exp > nowMs) return _homeLiveMemo.inputs;
  const todayKey = `/matches?dateFrom=${todayIso}&dateTo=${todayIso}`;
  try {
    const [liveMain, liveDr, todayMain, todayDr] = await kv.mget<[LiveEntry, LiveEntry, TodayEntry, TodayEntry]>(
      'goalradar:live:matches', 'goalradar:dr:live:matches',
      `goalradar:${todayKey}`, `goalradar:dr:${todayKey}`,
    );
    const inputs = { liveMain: liveMain ?? null, liveDr: liveDr ?? null, todayMain: todayMain ?? null, todayDr: todayDr ?? null };
    _homeLiveMemo = { day: todayIso, exp: nowMs + HOME_LIVE_CACHE_TTL_MS, inputs };
    return inputs;
  } catch (err) {
    tripKvBreaker(err, nowMs);
    console.error('[HomeLive] KV mget failed:', err instanceof Error ? err.message : String(err));
    return empty;
  }
}

export async function getHomeLive(now: Date = new Date()): Promise<HomeLiveResult> {
  const inputs = await readHomeLiveInputs(now.toISOString().slice(0, 10), now.getTime());
  return resolveHomeLive(inputs, now.getTime());
}

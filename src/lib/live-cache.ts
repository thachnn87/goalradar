/**
 * live-cache.ts
 *
 * Single shared KV cache for all live match data.
 *
 * Problem
 * ───────
 * getLiveMatches() and getWCLiveMatches() were backed by two separate KV keys,
 * meaning each 30-second window could trigger up to 2 football-data.org API
 * calls for live data — one for all competitions, one WC-only.
 *
 * Solution
 * ────────
 * One canonical source:  goalradar:live:matches  (30s TTL)
 * Populated by a single call to /matches?status=IN_PLAY,PAUSED.
 * getWCLiveMatches() filters the shared result in memory — zero extra API call.
 *
 * Cache hierarchy
 * ───────────────
 *   L1  in-memory (this process)  — sub-ms,  30s TTL, per-instance
 *   L2  Vercel KV (shared Redis)  — ~10 ms,  30s TTL, cross-instance
 *   L3  football-data.org API     — 100+ ms, actual source
 *
 * KV key
 * ──────
 *   goalradar:live:matches   ← /matches?status=IN_PLAY,PAUSED (all competitions)
 *
 * Logging
 * ───────
 *   [LIVE CACHE] hit  | live-matches | L1 in-memory
 *   [LIVE CACHE] hit  | live-matches | KV age 8s
 *   [LIVE CACHE] miss | live-matches | fetching from API
 *   [LIVE CACHE] set  | live-matches | ttl=30s | count=3
 */

import { kv } from '@vercel/kv';
import type { Match } from './types';
import { formatLog } from './tracing';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const KV_ENABLED =
  typeof process.env.KV_REST_API_URL === 'string' &&
  process.env.KV_REST_API_URL !== '' &&
  typeof process.env.KV_REST_API_TOKEN === 'string' &&
  process.env.KV_REST_API_TOKEN !== '';

/** Shared TTL for live data — must match the L1 TTL in cache.ts (TTL.LIVE=30s). */
const LIVE_TTL_SEC = 30;

/** Single canonical KV key for all live match data. */
const KV_KEY = 'goalradar:live:matches';

/** Disaster-recovery key — 7-day TTL, written on every successful fetch.
 *  Served when KV misses AND the API is unavailable (403/429/5xx). */
const DR_KEY = 'goalradar:dr:live:matches';

// ---------------------------------------------------------------------------
// L1 in-process store
// ---------------------------------------------------------------------------

interface L1Entry {
  matches:   Match[];
  cachedAt:  number; // epoch ms — when this instance cached it (drives L1 expiry, unchanged behaviour)
  fetchedAt: number; // epoch ms — when the data itself was fetched (DEP-0.1: reported to pages)
}

const _l1 = new Map<string, L1Entry>();

function l1Get(key: string): L1Entry | null {
  const entry = _l1.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > LIVE_TTL_SEC * 1000) return null; // expired
  return entry;
}

/**
 * L1 expiry still runs from the moment of caching (as before), so a DR copy
 * served during an outage is cached for 30 s and does not cause a provider
 * retry on every request. fetchedAt keeps the data's real age (KV/DR write time).
 */
function l1Set(key: string, matches: Match[], fetchedAt: number = Date.now()): void {
  _l1.set(key, { matches, cachedAt: Date.now(), fetchedAt });
}

// ---------------------------------------------------------------------------
// KV helpers
// ---------------------------------------------------------------------------

interface KVEntry {
  matches:   Match[];
  fetchedAt: number;
}

async function kvGet(key: string): Promise<KVEntry | null> {
  if (!KV_ENABLED) return null;
  try {
    return await kv.get<KVEntry>(key);
  } catch (err) {
    console.error(formatLog(
      `[LIVE CACHE] KV read error on ${key}: ${err instanceof Error ? err.message : String(err)}`,
    ));
    return null;
  }
}

function kvSet(key: string, matches: Match[]): void {
  if (!KV_ENABLED) return;
  const entry: KVEntry = { matches, fetchedAt: Date.now() };
  kv.set(key, entry, { ex: LIVE_TTL_SEC }).catch((err) =>
    console.error(formatLog(
      `[LIVE CACHE] KV write error on ${key}: ${err instanceof Error ? err.message : String(err)}`,
    )),
  );
}

/** Write disaster-recovery key with 7-day TTL — fire-and-forget. */
function kvSetDR(key: string, matches: Match[]): void {
  if (!KV_ENABLED) return;
  const entry: KVEntry = { matches, fetchedAt: Date.now() };
  kv.set(key, entry, { ex: 7 * 24 * 3_600 }).catch((err) =>
    console.error(formatLog(
      `[LIVE CACHE] DR write error on ${key}: ${err instanceof Error ? err.message : String(err)}`,
    )),
  );
}

// ---------------------------------------------------------------------------
// Core fetch function
// ---------------------------------------------------------------------------

/**
 * Fetch live matches with L1 → L2 (KV) → API caching.
 * Always uses the single canonical KV key (KV_KEY).
 *
 * @param fetcher  Async function that calls /matches?status=IN_PLAY,PAUSED
 */
/** DEP-0.1 (F3): live matches plus the real fetch time of the data served (null when none). */
export interface LiveFetchResult {
  matches:   Match[];
  fetchedAt: number | null;
}

async function fetchLiveCached(
  fetcher: () => Promise<{ matches: Match[] }>,
): Promise<Match[]> {
  return (await fetchLiveCachedWithMeta(fetcher)).matches;
}

async function fetchLiveCachedWithMeta(
  fetcher: () => Promise<{ matches: Match[] }>,
): Promise<LiveFetchResult> {

  // ── 1. L1 hit ─────────────────────────────────────────────────────────────
  const l1 = l1Get(KV_KEY);
  if (l1) {
    console.log(formatLog(`[LIVE CACHE] hit  | live-matches | L1 in-memory`));
    return { matches: l1.matches, fetchedAt: l1.fetchedAt };
  }

  // ── 2. L2 (KV) hit ────────────────────────────────────────────────────────
  const kvEntry = await kvGet(KV_KEY);
  if (kvEntry) {
    const ageMs = Date.now() - kvEntry.fetchedAt;
    if (ageMs < LIVE_TTL_SEC * 1000) {
      const ageSec = Math.ceil(ageMs / 1000);
      console.log(formatLog(`[LIVE CACHE] hit  | live-matches | KV age ${ageSec}s`));
      l1Set(KV_KEY, kvEntry.matches, kvEntry.fetchedAt); // warm L1 for subsequent requests in this instance
      return { matches: kvEntry.matches, fetchedAt: kvEntry.fetchedAt };
    }
    // KV entry exists but is stale — fetch fresh
    console.log(formatLog(`[LIVE CACHE] stale KV entry for live-matches — fetching fresh`));
  }

  // ── 3. API fetch ──────────────────────────────────────────────────────────
  console.log(formatLog(`[LIVE CACHE] miss | live-matches | fetching from API`));

  try {
    const { matches } = await fetcher();
    const fetchedAt = Date.now();

    l1Set(KV_KEY, matches, fetchedAt);
    kvSet(KV_KEY, matches);
    kvSetDR(DR_KEY, matches); // update disaster-recovery key on every successful fetch
    console.log(formatLog(`[LIVE CACHE] set  | live-matches | ttl=${LIVE_TTL_SEC}s | count=${matches.length}`));

    return { matches, fetchedAt };

  } catch (fetchErr) {
    // ── 4. Stale fallback — disaster-recovery key (7-day TTL) ───────────────
    console.error(formatLog(
      `[API] FALLBACK live-matches | fetch failed: ${fetchErr instanceof Error ? fetchErr.message : String(fetchErr)} | checking disaster-recovery key`,
    ));
    if (KV_ENABLED) {
      try {
        const dr = await kv.get<KVEntry>(DR_KEY);
        if (dr) {
          const ageSec = Math.ceil((Date.now() - dr.fetchedAt) / 1000);
          console.warn(formatLog(`[API] FALLBACK live-matches | serving ${ageSec}s old disaster-recovery data | count=${dr.matches.length}`));
          // DEP-0.1: keep the DR write time so this old copy is never treated as fresh.
          l1Set(KV_KEY, dr.matches, dr.fetchedAt); // warm L1 to avoid re-reading KV on next request
          return { matches: dr.matches, fetchedAt: dr.fetchedAt };
        }
      } catch (drErr) {
        console.error(formatLog(`[API] FALLBACK live-matches | disaster-recovery read failed: ${drErr instanceof Error ? drErr.message : String(drErr)}`));
      }
    }
    // No stale data at all — return empty rather than throwing.
    // Live match data is best-effort; an empty list renders "no live matches"
    // which is far better than an error page.
    console.warn(formatLog(`[STALE] EXPIRED live-matches | no stale data available — returning empty`));
    return { matches: [], fetchedAt: null };
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * All live matches across all competitions.
 * Backed by goalradar:live:matches (30s TTL).
 *
 * @param fetcher  () => fetchDirect('/matches?status=IN_PLAY,PAUSED', TTL.LIVE)
 */
/** DEP-0.1 (F3): as getCachedLiveMatches, plus the real fetch time of the data served. */
export async function getCachedLiveMatchesWithMeta(
  fetcher: () => Promise<{ matches: Match[] }>,
): Promise<LiveFetchResult> {
  return fetchLiveCachedWithMeta(fetcher);
}

export async function getCachedLiveMatches(
  fetcher: () => Promise<{ matches: Match[] }>,
): Promise<{ matches: Match[] }> {
  const matches = await fetchLiveCached(fetcher);
  return { matches };
}

/**
 * WC live matches only.
 * Reads from the SAME goalradar:live:matches key and filters in memory.
 * No second API call — zero extra quota usage.
 *
 * @param fetcher  () => fetchDirect('/matches?status=IN_PLAY,PAUSED', TTL.LIVE)
 *                 (same fetcher as getCachedLiveMatches — WC filtering is local)
 */
export async function getCachedWCLiveMatches(
  fetcher: () => Promise<{ matches: Match[] }>,
): Promise<{ matches: Match[] }> {
  const all = await fetchLiveCached(fetcher);
  const wc  = all.filter((m) => m.competition?.code === 'WC');
  return { matches: wc };
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

/**
 * Read live matches directly from KV, bypassing the in-process L1 cache.
 *
 * Use this in API endpoints (e.g. /api/live-score) where cross-instance
 * consistency is required. L1 is per-instance and can lag up to 30s behind
 * KV after the KV is updated — different instances can diverge. Reading from
 * KV directly guarantees every instance sees the same data within the KV TTL.
 *
 * Returns null if KV is disabled, the key is absent, or the entry is expired.
 * Callers should fall back to getLiveMatches() (which may hit provider) on null.
 */
export async function readKVLiveMatches(): Promise<Match[] | null> {
  const entry = await kvGet(KV_KEY);
  if (!entry) return null;
  const ageMs = Date.now() - entry.fetchedAt;
  if (ageMs >= LIVE_TTL_SEC * 1000) return null; // expired — caller should refresh
  return entry.matches;
}

export function getLiveCacheStats() {
  const now = Date.now();
  return {
    kvEnabled: KV_ENABLED,
    kvKey:     KV_KEY,
    l1Entries: [..._l1.entries()].map(([key, entry]) => ({
      key,
      ageMs:     now - entry.fetchedAt,
      count:     entry.matches.length,
      expiresIn: Math.max(0, LIVE_TTL_SEC * 1000 - (now - entry.cachedAt)),
    })),
  };
}

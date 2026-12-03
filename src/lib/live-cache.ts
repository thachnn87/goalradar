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
import { kvBreakerOpen, tripKvBreaker } from './kv-breaker';
import type { Match } from './types';
import { LIVE_FEED_FRESH_MAX_MS } from './match-feed-policy';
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
  if (!KV_ENABLED || kvBreakerOpen()) return null;
  try {
    return await kv.get<KVEntry>(key);
  } catch (err) {
    console.error(formatLog(
      `[LIVE CACHE] KV read error on ${key}: ${err instanceof Error ? err.message : String(err)}`,
    ));
    tripKvBreaker(err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Core read function — KV only (Batch 1, ADR-012)
// ---------------------------------------------------------------------------

/** DEP-0.1 (F3): live matches plus the real fetch time of the data served (null when none). */
export interface LiveFetchResult {
  matches:   Match[];
  fetchedAt: number | null;
}

/**
 * L1 → KV main → KV disaster-recovery → empty. NEVER calls a provider.
 *
 * Before Batch 1 a KV entry older than 30 s triggered a provider request from
 * the page render, and the orchestrator wrote the key with a 30 s TTL, so
 * nearly every render of /live fetched from football-data. The orchestrator
 * (scope=live) is now the only writer; this returns whatever it last wrote,
 * with its real fetchedAt, and callers decide how to label it
 * (LIVE_FEED_FRESH_MAX_MS in match-feed-policy.ts).
 */
async function readLiveWithMeta(): Promise<LiveFetchResult> {
  // ── 1. L1 hit (per-instance, 30 s) ─────────────────────────────────────────
  const l1 = l1Get(KV_KEY);
  if (l1) return { matches: l1.matches, fetchedAt: l1.fetchedAt };

  // ── 2. KV main (TTL set by the writer) ─────────────────────────────────────
  const kvEntry = await kvGet(KV_KEY);
  if (kvEntry && Array.isArray(kvEntry.matches) && typeof kvEntry.fetchedAt === 'number') {
    l1Set(KV_KEY, kvEntry.matches, kvEntry.fetchedAt);
    return { matches: kvEntry.matches, fetchedAt: kvEntry.fetchedAt };
  }

  // ── 3. KV disaster-recovery copy (7 d) — keeps its real (old) fetchedAt ────
  const dr = await kvGet(DR_KEY);
  if (dr && Array.isArray(dr.matches) && typeof dr.fetchedAt === 'number') {
    console.warn(formatLog(`[LIVE CACHE] main miss | serving DR copy | age=${Math.ceil((Date.now() - dr.fetchedAt) / 1000)}s`));
    l1Set(KV_KEY, dr.matches, dr.fetchedAt);
    return { matches: dr.matches, fetchedAt: dr.fetchedAt };
  }

  // ── 4. Nothing stored — unknown, not "no live matches" (fetchedAt null) ────
  return { matches: [], fetchedAt: null };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Live matches across all competitions, with the data's real fetch time. KV only. */
export async function getCachedLiveMatchesWithMeta(): Promise<LiveFetchResult> {
  return readLiveWithMeta();
}

/** Live matches across all competitions. KV only. */
export async function getCachedLiveMatches(): Promise<{ matches: Match[] }> {
  return { matches: (await readLiveWithMeta()).matches };
}

/** WC live matches only — same KV key, filtered in memory. KV only. */
export async function getCachedWCLiveMatches(): Promise<{ matches: Match[] }> {
  const all = (await readLiveWithMeta()).matches;
  return { matches: all.filter((m) => m.competition?.code === 'WC') };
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
 * Returns null when the entry is older than LIVE_FEED_FRESH_MAX_MS (Batch 1).
 */
export async function readKVLiveMatches(): Promise<Match[] | null> {
  const entry = await kvGet(KV_KEY);
  if (!entry) return null;
  const ageMs = Date.now() - entry.fetchedAt;
  if (ageMs >= LIVE_FEED_FRESH_MAX_MS) return null; // not current — caller uses its own fallback (never a provider)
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

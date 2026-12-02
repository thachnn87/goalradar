/**
 * src/lib/rate-safe.ts
 *
 * RATE-SAFE MODE — automatic provider circuit-breaker.
 *
 * When football-data.org signals 429 (rate limit) or 403 (disabled), all
 * background refresh operations must stop immediately.  User-facing requests
 * continue to be served from the KV cache (stale-while-revalidate — no user
 * impact).  The mode expires automatically when the Retry-After window passes.
 *
 * ── Two-layer state ──────────────────────────────────────────────────────────
 *
 *   In-process flag  — set synchronously, checked without any I/O overhead.
 *                      Cleared when the TTL expires.  Scope: this serverless
 *                      instance only.  Survives for the process lifetime.
 *
 *   KV key           — goalradar:rate-safe:active (written fire-and-forget).
 *                      Shared across ALL instances / cron invocations.
 *                      TTL = retryAfterMs so it self-deletes when safe to retry.
 *                      Read once at orchestrator startup via readRateSafeFromKV().
 *
 * ── Tier-aware refresh TTLs ──────────────────────────────────────────────────
 *
 *   LIVE     (IN_PLAY / PAUSED)      →   30 s
 *   TODAY    (kicks off today UTC)   →    5 min
 *   NEXT-3D  (within 3 days)         →   15 min
 *   FUTURE   (> 3 days away)         →    6 h
 *   FINISHED                         →   24 h
 *
 * Used by prewarmWorldCup() to skip matches whose cached snapshot is still
 * fresh for their tier — eliminating redundant KV writes and ensuring we
 * never touch the provider for matches that don't need updating.
 *
 * ── Log lines ────────────────────────────────────────────────────────────────
 *
 *   [RATE_SAFE] MODE ENABLED  | reason=rate_limit | retryAfterMs=60000 | expiresAt=...
 *   [RATE_SAFE] MODE DISABLED | refresh operations resumed
 *   [RATE_SAFE] SKIP          | reason=rate_limit | expiresIn=42s
 */

import { kv } from '@vercel/kv';
import type { Match } from './types';

// ---------------------------------------------------------------------------
// KV key
// ---------------------------------------------------------------------------

export const RATE_SAFE_KV_KEY = 'goalradar:rate-safe:active';

const KV_ENABLED =
  typeof process.env.KV_REST_API_URL   === 'string' && process.env.KV_REST_API_URL   !== '' &&
  typeof process.env.KV_REST_API_TOKEN === 'string' && process.env.KV_REST_API_TOKEN !== '';

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------

export type RateSafeReason = 'rate_limit' | 'disabled' | 'manual' | 'timeout';

export interface RateSafeState {
  reason:       RateSafeReason;
  enabledAt:    number;   // epoch ms
  expiresAt:    number;   // epoch ms
  retryAfterMs: number;
}

// ---------------------------------------------------------------------------
// In-process singleton — zero I/O when checking
// ---------------------------------------------------------------------------

let _active = false;
let _state:  RateSafeState | null = null;

// ---------------------------------------------------------------------------
// Tier-aware refresh TTLs
// ---------------------------------------------------------------------------

// PERF-10: 'next-24h' split out of 'next-3d' so tomorrow's matches stay hot
// (predictions traffic peaks in the 24 h before kick-off) while 72-h matches
// can be refreshed far less often.
export type MatchTier = 'live' | 'today' | 'next-24h' | 'next-3d' | 'future' | 'finished';

/** PERF-10 hot buckets — always reseeded on every orchestrator cycle. */
export const HOT_TIERS: ReadonlySet<MatchTier> = new Set(['live', 'today', 'next-24h']);

/** Seeding priority — hot matches are seeded first each cycle. */
export const TIER_PRIORITY: Record<MatchTier, number> = {
  'live': 0, 'today': 1, 'next-24h': 2, 'next-3d': 3, 'future': 4, 'finished': 5,
};

/**
 * Minimum seconds between re-seeds for a match at each tier.
 *
 * PERF-10: thresholds < cron interval (30 min) mean "every cycle";
 * cold tiers were raised (next-3d 15 min → 2 h, future 6 h → 12 h) to cut
 * KV write volume. 'finished' is special-cased in prewarm: reseed only when
 * the snapshot is missing entirely (scores never change).
 */
export const TIER_REFRESH_SEC: Record<MatchTier, number> = {
  'live':     30,
  'today':    5  * 60,
  'next-24h': 15 * 60,
  'next-3d':  2  * 3_600,
  'future':   12 * 3_600,
  'finished': 7 * 24 * 3_600,
};

/**
 * Classify a match into a refresh tier based on its current status and
 * time until kick-off (UTC).
 */
export function getMatchTier(match: Match): MatchTier {
  if (match.status === 'IN_PLAY' || match.status === 'PAUSED') return 'live';
  if (match.status === 'FINISHED') return 'finished';

  const now     = Date.now();
  const kickoff = new Date(match.utcDate).getTime();

  // End of today in UTC
  const todayEnd = new Date();
  todayEnd.setUTCHours(23, 59, 59, 999);

  if (kickoff <= todayEnd.getTime()) return 'today';

  const msUntil = kickoff - now;
  if (msUntil <= 24 * 3_600 * 1000)     return 'next-24h';
  if (msUntil <= 3 * 24 * 3_600 * 1000) return 'next-3d';
  return 'future';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns true when rate-safe mode is active in this process.
 * Checks expiry and auto-clears if the window has passed.
 * Zero I/O — safe to call on every refresh tick.
 */
export function isRateSafeModeActive(): boolean {
  if (!_active) return false;
  if (_state && Date.now() >= _state.expiresAt) {
    _active = false;
    _state  = null;
    console.log('[RATE_SAFE] MODE EXPIRED | refresh operations automatically resumed');
    return false;
  }
  return true;
}

/** Returns current state, or null when not active. */
export function getRateSafeState(): RateSafeState | null {
  return isRateSafeModeActive() ? _state : null;
}

/**
 * Enable rate-safe mode.
 *
 * @param reason        What triggered the mode (rate_limit | disabled | manual).
 * @param retryAfterMs  How long to suspend refresh (default 5 min).
 *                      Pass the Retry-After header value when available.
 */
export function enableRateSafeMode(
  reason:       RateSafeReason,
  retryAfterMs: number = 5 * 60_000,
): void {
  // Clamp durations per reason:
  //   disabled → at least 1 h (account-level block; manual clearance needed)
  //   timeout  → 15–60 min  (transient outage; auto-recover after backoff)
  //   rate_limit / manual → 60 s–1 h
  const clampedMs = reason === 'disabled'
    ? Math.max(retryAfterMs, 3_600_000)
    : reason === 'timeout'
      ? Math.min(Math.max(retryAfterMs, 15 * 60_000), 60 * 60_000)
      : Math.min(Math.max(retryAfterMs, 60_000), 3_600_000);

  const now     = Date.now();
  _state  = { reason, enabledAt: now, expiresAt: now + clampedMs, retryAfterMs: clampedMs };
  _active = true;

  console.warn(
    `[RATE_SAFE] MODE ENABLED | reason=${reason}` +
    ` | retryAfterMs=${clampedMs}` +
    ` | expiresAt=${new Date(_state.expiresAt).toISOString()}` +
    ` | all provider refresh suspended`,
  );

  // Persist to KV so OTHER serverless instances (next cron tick) see the flag.
  if (KV_ENABLED) {
    const ttlSec = Math.ceil(clampedMs / 1000);
    kv.set(RATE_SAFE_KV_KEY, _state, { ex: ttlSec }).catch((err) =>
      console.error('[RATE_SAFE] KV write failed:', err instanceof Error ? err.message : String(err)),
    );
  }
}

/**
 * Manually disable rate-safe mode (e.g. via an admin endpoint).
 * Also deletes the KV key so other instances see the change.
 */
export function disableRateSafeMode(): void {
  _active = false;
  _state  = null;
  console.log('[RATE_SAFE] MODE DISABLED | refresh operations resumed');
  if (KV_ENABLED) {
    kv.del(RATE_SAFE_KV_KEY).catch(() => undefined);
  }
}

/**
 * Read rate-safe state from KV and sync the in-process flag.
 * Call once at orchestrator startup to pick up state set by OTHER instances.
 * Returns the active state, or null if not in rate-safe mode.
 */
export async function readRateSafeFromKV(): Promise<RateSafeState | null> {
  if (!KV_ENABLED) return null;
  try {
    const stored = await kv.get<RateSafeState>(RATE_SAFE_KV_KEY);
    if (!stored) return null;

    const now = Date.now();
    if (now >= stored.expiresAt) {
      // KV TTL should have removed it, but guard against clock skew
      return null;
    }

    // Sync in-process flag so subsequent checks are zero-I/O
    _active = true;
    _state  = stored;
    console.warn(
      `[RATE_SAFE] MODE ACTIVE (from KV) | reason=${stored.reason}` +
      ` | expiresIn=${Math.round((stored.expiresAt - now) / 1000)}s`,
    );
    return stored;
  } catch (err) {
    console.error('[RATE_SAFE] KV read failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * Log a skip event with remaining TTL.  Call when a refresh is skipped
 * because rate-safe mode is active.
 */
export function logRateSafeSkip(label: string): void {
  if (!_state) return;
  const expiresIn = Math.max(0, Math.round((_state.expiresAt - Date.now()) / 1000));
  console.warn(`[RATE_SAFE] SKIP ${label} | reason=${_state.reason} | expiresIn=${expiresIn}s`);
}

// ---------------------------------------------------------------------------
// Batch 1 (2026-11-26): endpoint-level failure isolation
// ---------------------------------------------------------------------------
//
// A 403 from football-data.org is usually endpoint-specific (a competition or
// resource outside the plan, e.g. WC standings), not an account-wide block.
// Before Batch 1 it opened the GLOBAL latch above for 1 h and every other
// refresh (league standings, today) was skipped. Now a 403 or an exhausted
// timeout blocks only that endpoint family; the global latch is reserved for
// 429 (the rate limit is per API key, so it really is account-wide).
// A blocked endpoint is never retried until its block expires.

export type EndpointBlockReason = 'forbidden' | 'timeout';

export interface EndpointBlock {
  reason:    EndpointBlockReason;
  expiresAt: number; // epoch ms
}

/** Single KV key holding every active block (read once per orchestrator run). */
export const ENDPOINT_BLOCKS_KV_KEY = 'goalradar:rate-safe:endpoints';

const _blocks = new Map<string, EndpointBlock>();

/**
 * Stable family for an endpoint: path plus sorted query, with date values
 * dropped (a day change must not evade a block).
 *   /competitions/PL/matches?dateFrom=2026-10-27&dateTo=2026-11-26
 *     → /competitions/PL/matches?dateFrom&dateTo
 */
export function endpointFamily(endpoint: string): string {
  const q = endpoint.indexOf('?');
  if (q < 0) return endpoint;
  const params = new URLSearchParams(endpoint.slice(q + 1));
  const parts = [...new Set(params.keys())].sort()
    .map((k) => (k === 'dateFrom' || k === 'dateTo' ? k : `${k}=${params.get(k)}`));
  return `${endpoint.slice(0, q)}?${parts.join('&')}`;
}

function activeBlocks(now = Date.now()): Array<[string, EndpointBlock]> {
  for (const [k, b] of _blocks) if (b.expiresAt <= now) _blocks.delete(k);
  return [..._blocks.entries()];
}

/** Block one endpoint family for `ms`. Persisted to KV (fire-and-forget). */
export function blockEndpoint(endpoint: string, reason: EndpointBlockReason, ms: number): void {
  const now = Date.now();
  const family = endpointFamily(endpoint);
  _blocks.set(family, { reason, expiresAt: now + ms });
  console.warn(`[RATE_SAFE] ENDPOINT BLOCKED | ${family} | reason=${reason} | for ${Math.round(ms / 1000)}s`);
  if (KV_ENABLED) {
    const entries = activeBlocks(now);
    const ttlSec = Math.max(1, Math.ceil((Math.max(...entries.map(([, b]) => b.expiresAt)) - now) / 1000));
    kv.set(ENDPOINT_BLOCKS_KV_KEY, Object.fromEntries(entries), { ex: ttlSec }).catch((err) =>
      console.error('[RATE_SAFE] KV endpoint-block write failed:', err instanceof Error ? err.message : String(err)),
    );
  }
}

/** Active block for this endpoint's family, or null. */
export function getEndpointBlock(endpoint: string): EndpointBlock | null {
  const family = endpointFamily(endpoint);
  const b = _blocks.get(family);
  if (!b) return null;
  if (b.expiresAt <= Date.now()) {
    _blocks.delete(family);
    return null;
  }
  return b;
}

/** Merge blocks recorded by other instances. Returns the number of active blocks. */
export async function readEndpointBlocksFromKV(): Promise<number> {
  if (!KV_ENABLED) return activeBlocks().length;
  try {
    const stored = await kv.get<Record<string, EndpointBlock>>(ENDPOINT_BLOCKS_KV_KEY);
    const now = Date.now();
    for (const [family, b] of Object.entries(stored ?? {})) {
      if (b && typeof b.expiresAt === 'number' && b.expiresAt > now) {
        const local = _blocks.get(family);
        if (!local || local.expiresAt < b.expiresAt) _blocks.set(family, b);
      }
    }
  } catch (err) {
    console.error('[RATE_SAFE] KV endpoint-block read failed:', err instanceof Error ? err.message : String(err));
  }
  return activeBlocks().length;
}

/** Test / operator helper: clear all in-process endpoint blocks. */
export function clearEndpointBlocks(): void {
  _blocks.clear();
}

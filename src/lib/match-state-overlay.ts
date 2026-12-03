/**
 * match-state-overlay.ts — DATA-1 Live State Consistency
 *
 * Problem: list surfaces (schedule, WC hub, homepage) render from bulk KV
 * list entries that only the cron orchestrator refreshes. Match pages build
 * per-match snapshots on demand, so a match can show FULL TIME on its own
 * page while the schedule still renders it as upcoming ("Mexico –") from a
 * stale list payload — observed in production for Mexico vs South Africa.
 *
 * Fix: before rendering, overlay each listed match with its KV snapshot
 * (goalradar:match:{id}) when the snapshot's state is AHEAD of the list's
 * (SCHEDULED → LIVE → FINISHED never goes backwards). One kv.mget per ISR
 * regeneration — KV-only, zero provider calls, no ISR change.
 *
 * Result: as soon as ANY user (or the prewarm cron) produces a fresh
 * snapshot, every list surface converges within its ISR window (30–300 s),
 * even if the bulk list entry is stale.
 */

import { kv } from '@vercel/kv';
import type { Match } from './types';
import type { MatchSnapshot } from './match-snapshot';
import { kvBreakerOpen, tripKvBreaker } from './kv-breaker';

const KV_ENABLED =
  typeof process.env.KV_REST_API_URL === 'string' &&
  process.env.KV_REST_API_URL !== '' &&
  typeof process.env.KV_REST_API_TOKEN === 'string' &&
  process.env.KV_REST_API_TOKEN !== '';

/** Forward-only state machine rank: SCHEDULED/TIMED → LIVE → FINISHED.
 *  Exported (DATA-4) so the prewarm can refuse to regress snapshot state. */
export const STATE_RANK: Record<string, number> = {
  SCHEDULED: 0,
  TIMED:     0,
  POSTPONED: 1,
  SUSPENDED: 1,
  CANCELLED: 1,
  IN_PLAY:   2,
  PAUSED:    2,
  FINISHED:  3,
};

/** Bound the mget size — list pages never display more than this. */
const MAX_OVERLAY = 120;

/**
 * DATA-2 — canonical merge rule: the snapshot is the single source of truth
 * for match STATE. It wins whenever it is ahead in the forward-only state
 * machine (SCHEDULED → LIVE → FINISHED — never backwards), and supplies the
 * fresher score while both sides agree the match is live.
 * Returns the input `listMatch` unchanged when the snapshot adds nothing.
 */
export function mergeSnapshotState(listMatch: Match, snapMatch: Match | undefined | null): Match {
  if (!snapMatch || snapMatch.id !== listMatch.id) return listMatch;

  const listRank = STATE_RANK[listMatch.status] ?? 0;
  const snapRank = STATE_RANK[snapMatch.status] ?? 0;

  // Snapshot ahead in the state machine → adopt status + score + minute.
  if (snapRank > listRank) {
    return { ...listMatch, status: snapMatch.status, score: snapMatch.score, minute: snapMatch.minute, lastUpdated: snapMatch.lastUpdated };
  }
  // Same live state → snapshot usually has the fresher score/minute.
  if (snapRank === listRank && (snapMatch.status === 'IN_PLAY' || snapMatch.status === 'PAUSED')) {
    return { ...listMatch, score: snapMatch.score, minute: snapMatch.minute, lastUpdated: snapMatch.lastUpdated };
  }
  return listMatch;
}

/**
 * Overlay stale list entries with fresher per-match snapshot state.
 * Forward transitions only (a snapshot can never demote FINISHED → upcoming).
 * Best-effort: any KV failure returns the input unchanged.
 */
// ---------------------------------------------------------------------------
// 2026-12-03 (INC KV read amplification): the overlay ran a full mget of up to
// 120 match SNAPSHOTS (large payloads) on every list render, uncached — 12–13
// mgets per /fixtures or /results request. Crawler-driven renders exhausted the
// Upstash Free quota (664K commands / 28 GB on 2026-12-02).
//
// A snapshot can only ever move a match FORWARD (scheduled → live → finished),
// so only matches that could be in play right now are candidates. Everything
// else (finished matches, future kick-offs) is returned unchanged with no KV
// read. Snapshot states are cached in-process for a short TTL.
// ---------------------------------------------------------------------------

/** Kick-off window in which a listed match can have advanced: [now − 6 h, now + 15 min]. */
export const OVERLAY_LOOKBACK_MS = 6 * 3_600_000; // covers delays, extra time, penalties (in-play statuses are always candidates)
export const OVERLAY_LOOKAHEAD_MS = 15 * 60_000;
/** In-process cache for snapshot match state (incl. "no snapshot"). */
export const OVERLAY_CACHE_TTL_MS = 30_000;

const _overlayCache = new Map<number, { match: Match | null; exp: number }>();

/** Exposed for tests. */
export function _resetOverlayCache(): void { _overlayCache.clear(); }

/** True when a snapshot could still change this match's displayed state. */
export function isOverlayCandidate(m: Match, nowMs: number = Date.now()): boolean {
  if (m.status === 'IN_PLAY' || m.status === 'PAUSED') return true;
  if ((STATE_RANK[m.status] ?? 0) >= STATE_RANK.FINISHED) return false;
  const kickoff = Date.parse(m.utcDate);
  if (!Number.isFinite(kickoff)) return false;
  return kickoff >= nowMs - OVERLAY_LOOKBACK_MS && kickoff <= nowMs + OVERLAY_LOOKAHEAD_MS;
}

export async function overlayMatchStates(matches: Match[], nowMs: number = Date.now()): Promise<Match[]> {
  if (!KV_ENABLED || matches.length === 0) return matches;

  const subject = matches.slice(0, MAX_OVERLAY);
  const candidates = subject.filter((m) => isOverlayCandidate(m, nowMs));
  if (candidates.length === 0) return matches; // nothing can have advanced — no KV read
  if (kvBreakerOpen(nowMs)) return matches;    // KV failing — don't add load

  try {
    const missing = [...new Set(candidates.map((m) => m.id))].filter((id) => {
      const c = _overlayCache.get(id);
      return !c || c.exp <= nowMs;
    });
    if (missing.length > 0) {
      const snaps = await kv.mget<(MatchSnapshot | null)[]>(
        ...missing.map((id) => `goalradar:match:${id}`),
      );
      missing.forEach((id, i) => {
        _overlayCache.set(id, { match: snaps[i]?.match ?? null, exp: nowMs + OVERLAY_CACHE_TTL_MS });
      });
    }

    let overlaid = 0;
    const merged = subject.map((m) => {
      if (!isOverlayCandidate(m, nowMs)) return m;
      const out = mergeSnapshotState(m, _overlayCache.get(m.id)?.match);
      if (out.status !== m.status) overlaid++;
      return out;
    });

    if (overlaid > 0) {
      console.log(`[StateOverlay] advanced ${overlaid}/${candidates.length} matches from snapshots`);
    }
    return matches.length > MAX_OVERLAY ? [...merged, ...matches.slice(MAX_OVERLAY)] : merged;
  } catch (err) {
    tripKvBreaker(err, nowMs);
    return matches; // overlay is best-effort — never break the page
  }
}

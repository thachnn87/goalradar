/**
 * kv-breaker.ts — 2026-12-03 (INC KV read amplification / quota suspension)
 *
 * When Upstash rejects commands (plan limit reached, outage), page renders
 * kept issuing KV reads on every request — each one a failed round trip against
 * a suspended database. After a KV error the breaker opens for a short window
 * and page-safe reads return "no data" immediately (pages then show their
 * accurate unavailable / last-known states). One probe per window per instance.
 *
 * In-process only (per serverless instance); no KV state of its own.
 */

export const KV_BREAKER_OPEN_MS = 60_000;

let _openUntil = 0;
let _trips = 0;

/** True while KV reads should be skipped. */
export function kvBreakerOpen(nowMs: number = Date.now()): boolean {
  return nowMs < _openUntil;
}

/** Record a KV failure; opens the breaker for KV_BREAKER_OPEN_MS. */
export function tripKvBreaker(err: unknown, nowMs: number = Date.now()): void {
  const wasOpen = kvBreakerOpen(nowMs);
  _openUntil = nowMs + KV_BREAKER_OPEN_MS;
  _trips++;
  if (!wasOpen) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[KV-BREAKER] OPEN for ${KV_BREAKER_OPEN_MS / 1000}s — ${msg.slice(0, 160)}`);
  }
}

/** Exposed for tests. */
export function _resetKvBreaker(): void { _openUntil = 0; _trips = 0; }
export function kvBreakerTrips(): number { return _trips; }

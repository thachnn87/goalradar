/**
 * DEP-0 B1 — execution deadline for provider retries.
 *
 * A cron run (orchestrator) has a hard platform limit (maxDuration). The
 * football-data adapter used to sleep for the full Retry-After before its one
 * retry, so a long Retry-After could outlive the function and get it killed
 * mid-run. The run now publishes its safe deadline through AsyncLocalStorage
 * (per async context — concurrent page renders in the same instance are not
 * affected) and the adapter asks retryDecision() before sleeping.
 *
 * Pure decision logic + a tiny ALS store. No KV, no provider, no Next.js.
 */
import { AsyncLocalStorage } from 'async_hooks';

const store = new AsyncLocalStorage<{ deadlineMs: number }>();

/**
 * Set the provider deadline (epoch ms) for the rest of the CURRENT async
 * execution context (and everything it awaits/spawns). Call once at the start
 * of a cron run, e.g. with RunBudget.deadline.
 */
export function enterProviderDeadline(deadlineMs: number): void {
  store.enterWith({ deadlineMs });
}

/** Run fn with a provider deadline (scoped alternative to enterProviderDeadline). */
export function runWithProviderDeadline<T>(deadlineMs: number, fn: () => T): T {
  return store.run({ deadlineMs }, fn);
}

export function currentProviderDeadline(): number | null {
  return store.getStore()?.deadlineMs ?? null;
}

/** Longest Retry-After we will ever sleep for, with or without a deadline. */
export const MAX_RETRY_WAIT_MS = 60_000;

/**
 * Time a retry needs AFTER its wait: one rate-limiter slot (7 s) + the fetch
 * timeout (10 s) + margin. A retry is only started when it can also finish
 * inside the deadline.
 */
export const RETRY_ATTEMPT_RESERVE_MS = 20_000;

export type RetryDecision =
  | { retry: true; waitMs: number }
  | { retry: false; waitMs: number; reason: 'wait_exceeds_cap' | 'exceeds_deadline' };

export function retryDecision(waitMs: number, nowMs: number, deadlineMs: number | null): RetryDecision {
  // DEP-0.1 (F6): a non-finite wait (an absurdly long Retry-After that parsed to
  // Infinity, or NaN) exceeds the cap — it is never treated as 0, which would
  // retry immediately. Negative finite waits still clamp to 0.
  if (!Number.isFinite(waitMs)) return { retry: false, waitMs, reason: 'wait_exceeds_cap' };
  const w = waitMs > 0 ? waitMs : 0;
  if (w > MAX_RETRY_WAIT_MS) return { retry: false, waitMs: w, reason: 'wait_exceeds_cap' };
  if (deadlineMs !== null && nowMs + w + RETRY_ATTEMPT_RESERVE_MS > deadlineMs) {
    return { retry: false, waitMs: w, reason: 'exceeds_deadline' };
  }
  return { retry: true, waitMs: w };
}

/**
 * Parse a Retry-After header into milliseconds.
 *   delta-seconds ("120", "0")  → seconds × 1000
 *                                 (too large to represent → Infinity = "longer than any cap")
 *   HTTP-date                   → max(0, date − now)
 *   missing / invalid           → 60 000 (provider-safe default, unchanged)
 */
export function parseRetryAfterMs(raw: string | null | undefined, nowMs: number = Date.now()): number {
  if (raw == null) return 60_000;
  const v = raw.trim();
  if (/^\d+$/.test(v)) {
    const ms = Number(v) * 1_000;
    return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
  }
  if (/[A-Za-z]/.test(v)) {
    const t = Date.parse(v);
    if (Number.isFinite(t)) return Math.max(0, t - nowMs);
  }
  return 60_000;
}

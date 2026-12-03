/**
 * src/lib/errors.ts
 *
 * Shared error types for the API and provider layers.
 *
 * Kept in a separate module to avoid circular imports:
 *   api.ts imports providerManager (providers/manager.ts)
 *   providers/* import these error types
 *   → both can safely import from this file without creating a cycle.
 */

export class NotFoundError extends Error {
  constructor() { super('Not found'); this.name = 'NotFoundError'; }
}

/**
 * DEP-0 A3: a provider was asked for season-scoped data (standings, league
 * fixtures/results) but the season it would use is not verified for the
 * current date. Thrown instead of silently querying a possibly-wrong season.
 * Deliberately NOT an ApiUnavailableError: it must never trigger failover and
 * callers must keep their existing (valid) cached data.
 */
export class SeasonUnverifiedError extends Error {
  constructor(public readonly provider: string, public readonly competition: string) {
    super(`${provider}: season for ${competition} is not verified for the current date`);
    this.name = 'SeasonUnverifiedError';
  }
}

/**
 * 2026-12-03 (INC KV suspension, checkpoint 03 D1): the KV store is failing
 * (breaker open), so "no stored data" does not prove that a record is unknown.
 * Pages must render a temporary-unavailability state, never notFound().
 */
export class KvUnavailableError extends Error {
  constructor() { super('Stored data temporarily unavailable (KV unavailable)'); this.name = 'KvUnavailableError'; }
}

export class ApiUnavailableError extends Error {
  /**
   * `not_configured` (Batch 0): the provider's API key is not set, so no request
   * was sent. Never triggers failover and never latches rate-safe mode.
   */
  constructor(public readonly reason: 'http' | 'timeout' | 'rate_limit' | 'disabled' | 'not_configured' | 'unknown' = 'unknown') {
    super('Data temporarily unavailable');
    this.name = 'ApiUnavailableError';
  }
}

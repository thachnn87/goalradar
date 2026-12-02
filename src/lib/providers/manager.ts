/**
 * src/lib/providers/manager.ts
 *
 * ProviderManager — single-entry-point for all data fetches.
 *
 * Failover behaviour
 * ──────────────────
 * 1. Every call is routed to FootballDataProvider (primary).
 * 2. If the primary throws ApiUnavailableError (403 / 429 / 5xx / timeout),
 *    the call is transparently retried on ApiFootballProvider (secondary).
 * 3. Every failover is logged:
 *      [FAILOVER] football-data -> api-football | reason: … | endpoint: …
 * 4. Failover events are stored in-memory (last 50) and exposed via
 *    getHealth() for the /api/debug/providers endpoint.
 *
 * NotFoundError is NOT a failover trigger — a 404 on football-data.org
 * means the resource genuinely does not exist, not a provider outage.
 *
 * Usage
 * ─────
 * import { providerManager } from '@/lib/providers/manager';
 *
 * // In a page or API route (wraps in your usual cache layers first):
 * const data = await providerManager.getFixtures('WC');
 *
 * Wiring: api.ts delegates getMatchDetail, getUpcomingMatches, getRecentMatches,
 * getStandings, getLiveMatches, and getWCLiveMatches to this manager.
 * Cache layers (withCache / withKVCache / getCachedLiveMatches) remain in api.ts.
 */

import { FootballDataProvider } from './football-data';
import { ApiFootballProvider }  from './api-football';
import { ApiUnavailableError, SeasonUnverifiedError }  from '@/lib/errors';
import type {
  MatchProvider,
  ProviderName,
  FailoverEvent,
  FailbackEvent,
  ProviderHealth,
  ProvidersDebugResponse,
} from './types';
import { recordDataSource } from '../data-source-tracker';
import { formatLog } from '../tracing';

// ---------------------------------------------------------------------------
// Config checks (read once at module load time)
// ---------------------------------------------------------------------------

const FD_KEY_CONFIGURED = typeof process.env.FOOTBALL_API_KEY === 'string' &&
                          process.env.FOOTBALL_API_KEY.trim() !== '';

const AF_KEY_CONFIGURED = typeof process.env.API_FOOTBALL_KEY === 'string' &&
                          process.env.API_FOOTBALL_KEY.trim() !== '';

/**
 * Feature flag: ENABLE_API_FOOTBALL
 *
 * When set to "false", api-football is removed from the normal request path:
 *   - No automatic failover from football-data to api-football
 *   - No rate-limiter slot consumed for api-football
 *   - KV disaster-recovery key is the sole fallback before static WC data
 *
 * Set ENABLE_API_FOOTBALL=false to reduce operational complexity and keep
 * api-football as an emergency-only provider.
 *
 * Batch 1 (ADR-012): default OFF — football-data.org is the only active
 * provider for the MVP. api-football is queried with football-data ids for
 * team/match lookups (different id namespaces → wrong records possible) and
 * its league seasons are unverified. Opt in with ENABLE_API_FOOTBALL=true.
 */
const API_FOOTBALL_ENABLED = process.env.ENABLE_API_FOOTBALL === 'true';

// Startup log — emitted once when the module is first imported.
console.log(formatLog(
  `[PROVIDER] football-data: ${FD_KEY_CONFIGURED ? 'enabled (FOOTBALL_API_KEY set)' : 'DISABLED — FOOTBALL_API_KEY missing'}`,
));
console.log(formatLog(
  `[PROVIDER] api-football: ${
    !API_FOOTBALL_ENABLED
      ? 'disabled (opt-in: ENABLE_API_FOOTBALL=true)'
      : AF_KEY_CONFIGURED
        ? 'enabled (API_FOOTBALL_KEY set)'
        : 'disabled — API_FOOTBALL_KEY not set (failover unavailable)'
  }`,
));

// ---------------------------------------------------------------------------
// Provider singletons
// ---------------------------------------------------------------------------

const PRIMARY:   MatchProvider = new FootballDataProvider();
const SECONDARY: MatchProvider = new ApiFootballProvider();

// ---------------------------------------------------------------------------
// In-process state (resets on cold start / process restart)
// ---------------------------------------------------------------------------

interface ProviderStats {
  requestCount:      number;
  errorCount:        number;
  consecutiveErrors: number;
  lastError:         string | null;
  lastErrorAt:       number | null;
}

const stats: Record<ProviderName, ProviderStats> = {
  'football-data': { requestCount: 0, errorCount: 0, consecutiveErrors: 0, lastError: null, lastErrorAt: null },
  'api-football':  { requestCount: 0, errorCount: 0, consecutiveErrors: 0, lastError: null, lastErrorAt: null },
};

const failoverLog:  FailoverEvent[]  = [];
const failbackLog:  FailbackEvent[]  = [];
const MAX_LOG_SIZE = 50;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function recordError(provider: ProviderName, err: unknown): void {
  const s   = stats[provider];
  const msg = err instanceof Error ? `${(err as ApiUnavailableError).reason ?? ''}: ${err.message}` : String(err);
  s.errorCount++;
  s.consecutiveErrors++;
  s.lastError   = msg;
  s.lastErrorAt = Date.now();
}

function recordSuccess(provider: ProviderName, endpoint: string): void {
  const s = stats[provider];
  const wasUnhealthy = s.consecutiveErrors > 0;
  const prevErrors   = s.consecutiveErrors;
  s.consecutiveErrors = 0;

  // Detect failback: primary recovered after being in error state.
  if (wasUnhealthy && provider === 'football-data') {
    const event: FailbackEvent = {
      provider,
      endpoint,
      errorsBeforeRecovery: prevErrors,
      timestamp:            Date.now(),
    };
    failbackLog.push(event);
    if (failbackLog.length > MAX_LOG_SIZE) failbackLog.shift();

    console.log(formatLog(
      `[FAILBACK] api-football -> football-data | endpoint: ${endpoint} | recovered after ${prevErrors} error(s) | ts: ${new Date(event.timestamp).toISOString()}`,
    ));
  }
}

function pushFailoverEvent(event: FailoverEvent): void {
  failoverLog.push(event);
  if (failoverLog.length > MAX_LOG_SIZE) failoverLog.shift();
}

/**
 * Only ApiUnavailableError triggers a failover.
 * NotFoundError (404) is a business-logic error — the resource doesn't
 * exist on the primary provider and is unlikely to exist on the secondary.
 */
function isFailoverTrigger(err: unknown): err is ApiUnavailableError {
  return err instanceof ApiUnavailableError;
}

// ---------------------------------------------------------------------------
// FORCE_PROVIDER override (testing / emergency manual switch)
// Set env var FORCE_PROVIDER=api-football to skip primary entirely.
// ---------------------------------------------------------------------------

const FORCE_PROVIDER = (process.env.FORCE_PROVIDER ?? '') as ProviderName | '';

if (FORCE_PROVIDER) {
  console.warn(formatLog(`[PROVIDER] FORCE_PROVIDER=${FORCE_PROVIDER} — primary provider bypassed`));
}

// ---------------------------------------------------------------------------
// Core withFailover wrapper
// ---------------------------------------------------------------------------

async function withFailover<T>(
  endpoint: string,
  primaryFn:   () => Promise<T>,
  secondaryFn: () => Promise<T>,
): Promise<T> {
  // ── FORCE_PROVIDER override ───────────────────────────────────────────────
  if (FORCE_PROVIDER === 'api-football') {
    if (!AF_KEY_CONFIGURED) throw new ApiUnavailableError('not_configured');
    stats['api-football'].requestCount++;
    console.log(formatLog(`[PROVIDER_CALL] provider=api-football | endpoint=${endpoint} | forced`));
    recordDataSource('api-football');
    try {
      const result = await secondaryFn();
      recordSuccess('api-football', endpoint);
      return result;
    } catch (err) {
      recordError('api-football', err);
      throw err;
    }
  }

  // ── 0. Fail closed when the primary key is missing (Batch 0) ────────────
  // Previously the primary was called even without FOOTBALL_API_KEY, sending
  // unauthenticated requests (e.g. during keyless builds/previews). No network
  // call and no failover: callers fall back to KV / last-known data.
  if (!FD_KEY_CONFIGURED) {
    console.warn(formatLog(`[PROVIDER] football-data not configured — request skipped | endpoint=${endpoint}`));
    throw new ApiUnavailableError('not_configured');
  }

  // ── 1. Try primary ────────────────────────────────────────────────────────
  stats['football-data'].requestCount++;
  console.log(formatLog(`[PROVIDER_CALL] provider=football-data | endpoint=${endpoint}`));
  recordDataSource('football-data');
  try {
    const result = await primaryFn();
    recordSuccess('football-data', endpoint);
    return result;
  } catch (primaryErr) {
    recordError('football-data', primaryErr);

    // 403 disabled — account/key blocked; log prominently before failing over.
    if (primaryErr instanceof ApiUnavailableError && primaryErr.reason === 'disabled') {
      console.error(formatLog(
        `[PROVIDER_DISABLED] football-data | account/key blocked (403)` +
        ` | failing over to api-football | endpoint=${endpoint}`,
      ));
    }

    if (!isFailoverTrigger(primaryErr)) {
      // Non-failover error (e.g. NotFoundError) — propagate immediately.
      throw primaryErr;
    }

    // ── 2. Check feature flag before attempting failover ─────────────────
    if (!API_FOOTBALL_ENABLED || !AF_KEY_CONFIGURED) {
      const reason = primaryErr.reason ?? 'unknown';
      console.warn(formatLog(
        `[PROVIDER] api-football ${API_FOOTBALL_ENABLED ? 'not configured' : 'disabled (ENABLE_API_FOOTBALL=false)'}` +
        ` | skipping failover | reason=${reason} | endpoint=${endpoint}` +
        ` | KV disaster-recovery key is next fallback`,
      ));
      throw primaryErr; // propagate to withKVCache → disaster-recovery path
    }

    // ── 3. Log failover ───────────────────────────────────────────────────
    const reason = primaryErr.reason ?? 'unknown';
    const event: FailoverEvent = {
      fromProvider: 'football-data',
      toProvider:   'api-football',
      reason,
      endpoint,
      timestamp:    Date.now(),
    };
    pushFailoverEvent(event);

    console.log(formatLog(
      `[FAILOVER] football-data -> api-football | reason: ${reason} | endpoint: ${endpoint} | ts: ${new Date(event.timestamp).toISOString()}`,
    ));

    // ── 3. Try secondary ──────────────────────────────────────────────────
    stats['api-football'].requestCount++;
    console.log(formatLog(`[PROVIDER_CALL] provider=api-football | endpoint=${endpoint}`));
    recordDataSource('api-football');
    try {
      const result = await secondaryFn();
      recordSuccess('api-football', endpoint);
      return result;
    } catch (secondaryErr) {
      recordError('api-football', secondaryErr);

      console.error(formatLog(
        `[FAILOVER] api-football also failed | endpoint: ${endpoint} | err: ${secondaryErr instanceof Error ? secondaryErr.message : String(secondaryErr)}`,
      ));

      // DEP-0 A3: the secondary refused because it cannot prove it would query
      // the current season. That is "no fallback available", not a new failure:
      // surface the PRIMARY error so callers classify the real cause (timeout,
      // 429, 5xx …) and keep their existing cached data.
      if (secondaryErr instanceof SeasonUnverifiedError) {
        console.warn(formatLog(
          `[FAILOVER] api-football season not verified — fallback skipped, keeping primary error | endpoint: ${endpoint}`,
        ));
        throw primaryErr;
      }

      // Both providers failed — throw the secondary error as the final result.
      throw secondaryErr;
    }
  }
}

// ---------------------------------------------------------------------------
// Public provider manager
// ---------------------------------------------------------------------------

export const providerManager = {

  // ── Data methods ─────────────────────────────────────────────────────────

  getMatch(id: number) {
    return withFailover(
      `getMatch(${id})`,
      () => PRIMARY.getMatch(id),
      () => SECONDARY.getMatch(id),
    );
  },

  getFixtures(competition: string) {
    return withFailover(
      `getFixtures(${competition})`,
      () => PRIMARY.getFixtures(competition),
      () => SECONDARY.getFixtures(competition),
    );
  },

  getResults(competition: string, window?: { dateFrom: string; dateTo: string }) {
    return withFailover(
      `getResults(${competition})`,
      () => PRIMARY.getResults(competition, window),
      () => SECONDARY.getResults(competition, window),
    );
  },

  getStandings(competition: string) {
    return withFailover(
      `getStandings(${competition})`,
      () => PRIMARY.getStandings(competition),
      () => SECONDARY.getStandings(competition),
    );
  },

  getLiveMatches() {
    return withFailover(
      'getLiveMatches()',
      () => PRIMARY.getLiveMatches(),
      () => SECONDARY.getLiveMatches(),
    );
  },

  getAllMatches(competition: string) {
    return withFailover(
      `getAllMatches(${competition})`,
      () => PRIMARY.getAllMatches(competition),
      () => SECONDARY.getAllMatches(competition),
    );
  },

  getTodayMatches(date?: string) {
    return withFailover(
      'getTodayMatches()',
      () => PRIMARY.getTodayMatches(date),
      () => SECONDARY.getTodayMatches(date),
    );
  },

  getTeamMatches(id: string) {
    return withFailover(
      `getTeamMatches(${id})`,
      () => PRIMARY.getTeamMatches(id),
      () => SECONDARY.getTeamMatches(id),
    );
  },

  getTeam(id: string) {
    return withFailover(
      `getTeam(${id})`,
      () => PRIMARY.getTeam(id),
      () => SECONDARY.getTeam(id),
    );
  },

  getHeadToHead(matchId: string) {
    return withFailover(
      `getHeadToHead(${matchId})`,
      () => PRIMARY.getHeadToHead(matchId),
      () => SECONDARY.getHeadToHead(matchId),
    );
  },

  // ── Observability ────────────────────────────────────────────────────────

  /**
   * Returns a snapshot of provider health and the last N failover events.
   * Used by /api/debug/providers.
   */
  getDebugSnapshot(): ProvidersDebugResponse {
    function buildHealth(name: ProviderName): ProviderHealth {
      const s = stats[name];
      return {
        name,
        requestCount:      s.requestCount,
        errorCount:        s.errorCount,
        consecutiveErrors: s.consecutiveErrors,
        lastError:         s.lastError,
        lastErrorAt:       s.lastErrorAt,
        healthy:           s.consecutiveErrors === 0,
      };
    }

    const primaryHealthy   = stats['football-data'].consecutiveErrors === 0;
    const secondaryHealthy = stats['api-football'].consecutiveErrors === 0;

    // "active provider": primary when healthy, secondary otherwise.
    // This is a per-call selection — there is no latched circuit-breaker state.
    const activeProvider: ProviderName = primaryHealthy ? 'football-data' : 'api-football';

    return {
      activeProvider,
      primaryHealthy,
      secondaryHealthy,
      footballDataConfigured: FD_KEY_CONFIGURED,
      apiFootballConfigured:  AF_KEY_CONFIGURED,
      apiFootballEnabled:     API_FOOTBALL_ENABLED,
      primary:                buildHealth('football-data'),
      secondary:              buildHealth('api-football'),
      lastFailover:           failoverLog[failoverLog.length - 1]  ?? null,
      lastFailback:           failbackLog[failbackLog.length - 1]  ?? null,
      failoverCount:          failoverLog.length,
      failbackCount:          failbackLog.length,
      recentFailovers:        failoverLog.slice(-10),
      requestsByProvider: {
        'football-data': stats['football-data'].requestCount,
        'api-football':  stats['api-football'].requestCount,
      },
      generatedAt: new Date().toISOString(),
    };
  },

  /** Exposed for testing — resets in-process state. */
  _resetState(): void {
    for (const name of ['football-data', 'api-football'] as ProviderName[]) {
      stats[name] = { requestCount: 0, errorCount: 0, consecutiveErrors: 0, lastError: null, lastErrorAt: null };
    }
    failoverLog.length  = 0;
    failbackLog.length  = 0;
  },
};

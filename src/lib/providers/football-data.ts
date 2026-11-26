/**
 * src/lib/providers/football-data.ts
 *
 * FootballDataProvider — wraps api.football-data.org/v4.
 *
 * This is the PRIMARY provider. It implements MatchProvider directly
 * against the HTTP API without going through the cache tier, so the
 * ProviderManager can observe real failures (cache hits would hide them).
 *
 * Rate limiting
 * ─────────────
 * Every HTTP attempt is gated through footballDataLimiter.acquire(), which
 * enforces at most 1 request per 7 seconds (≈8.5 req/min). This keeps us
 * well below the free-plan cap of 10 req/min and prevents the burst patterns
 * that caused the manual account suspension.
 *
 * Retry policy (conservative — avoids hammering a limited API)
 * ─────────────────────────────────────────────────────────────
 *   403  → throw immediately, NEVER retry (account/key-level block)
 *   429  → wait EXACTLY the Retry-After duration (default 60 s), then
 *           ONE retry through the rate limiter; throw rate_limit on 2nd 429
 *   5xx  → ONE retry after 1 s through the rate limiter
 *   timeout / network → ONE retry after 1 s through the rate limiter
 *   404  → throw NotFoundError immediately, never retry
 *
 * Throws:
 *   NotFoundError        — HTTP 404
 *   ApiUnavailableError  — all other non-200 responses + network/timeout
 *     .reason: 'rate_limit' | 'disabled' | 'http' | 'timeout' | 'unknown'
 */

import { parseRetryAfterMs, retryDecision, currentProviderDeadline } from '../provider-deadline';
import type { Match, MatchDetail, StandingTable, HeadToHead, TeamDetail } from '@/lib/types';
import { NotFoundError, ApiUnavailableError } from '@/lib/errors';
import { footballDataLimiter } from '@/lib/rate-limiter';
import { recordRetry } from '@/lib/match-perf-tracker';
import { blockEndpoint, enableRateSafeMode, getEndpointBlock, isRateSafeModeActive } from '@/lib/rate-safe';
import type { MatchProvider } from './types';

const BASE_URL    = 'https://api.football-data.org/v4';
const MAX_ATTEMPTS = 2;   // 1 initial + max 1 retry
const TIMEOUT_MS   = 10_000;

// Duration to open the circuit breaker after all retry attempts timeout.
// Reads CIRCUIT_BREAKER_TIMEOUT_MINS env var (default 15 min).
function timeoutCircuitMs(): number {
  const raw = parseInt(process.env.CIRCUIT_BREAKER_TIMEOUT_MINS ?? '15', 10);
  const mins = isNaN(raw) || raw < 1 ? 15 : Math.min(raw, 60);
  return mins * 60_000;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Retry-After in ms (strict delta-seconds or HTTP-date; default 60 s) — provider-deadline.ts. */
function retryAfterMsOf(headers: Headers): number {
  return parseRetryAfterMs(headers.get('retry-after'));
}

/**
 * DEP-0 B1: may this attempt sleep `waitMs` and retry? Never sleeps past
 * MAX_RETRY_WAIT_MS, nor past the caller's execution deadline (cron runs set
 * one via enterProviderDeadline). Logs when a retry is abandoned.
 */
function mayRetry(endpoint: string, waitMs: number): boolean {
  const d = retryDecision(waitMs, Date.now(), currentProviderDeadline());
  if (!d.retry) {
    console.warn(`[FD] RETRY-SKIPPED ${endpoint} | waitMs=${d.waitMs} | reason=${d.reason}`);
  }
  return d.retry;
}

// ---------------------------------------------------------------------------
// Raw HTTP fetch — rate-limited, single retry, strict error taxonomy
// ---------------------------------------------------------------------------

async function fetchRaw<T>(endpoint: string): Promise<T> {
  // ── Circuit-breaker: if rate-safe mode is active, reject without queuing ────
  // This prevents new requests from piling into the rate-limiter queue during
  // a 429 / 403 / timeout window.  Callers should serve KV / static fallback.
  if (isRateSafeModeActive()) {
    console.log(`[FD] CIRCUIT-OPEN — rate-safe active, discarding ${endpoint}`);
    throw new ApiUnavailableError('rate_limit');
  }
  // Batch 1: endpoint-level block (403 / exhausted timeout) — never re-request
  // a blocked endpoint until its block expires; other endpoints are unaffected.
  const block = getEndpointBlock(endpoint);
  if (block) {
    console.log(`[FD] ENDPOINT-BLOCKED ${endpoint} | reason=${block.reason}`);
    throw new ApiUnavailableError(block.reason === 'forbidden' ? 'disabled' : 'timeout');
  }

  const apiKey = process.env.FOOTBALL_API_KEY ?? '';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // ── Gate through the global rate limiter before every HTTP attempt ──────
    await footballDataLimiter.acquire();

    const controller = new AbortController();
    const timer      = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let   res!: Response;

    // ── Network layer (timeout + connection errors) ─────────────────────────
    try {
      res = await fetch(`${BASE_URL}${endpoint}`, {
        headers: { 'X-Auth-Token': apiKey },
        signal:  controller.signal,
        // No next.revalidate — raw provider layer; caching handled by callers.
      });
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err instanceof DOMException && err.name === 'AbortError';
      console.error(
        `[FD] ${isTimeout ? 'TIMEOUT' : 'NETWORK'} ${endpoint}` +
        ` (attempt ${attempt}/${MAX_ATTEMPTS}):` +
        ` ${isTimeout ? `${TIMEOUT_MS / 1_000}s exceeded` : (err instanceof Error ? err.message : String(err))}`,
      );
      if (attempt < MAX_ATTEMPTS && mayRetry(endpoint, 1_000)) { await sleep(1_000); continue; }
      // All attempts exhausted — open circuit breaker so no further requests queue.
      if (isTimeout) {
        const cbMs = timeoutCircuitMs();
        console.warn(
          `[FD] TIMEOUT ${endpoint} — all ${MAX_ATTEMPTS} attempts failed` +
          ` | blocking this endpoint for ${cbMs / 60_000}min`,
        );
        // Batch 1: endpoint-scoped (was a global latch that stopped every refresh).
        blockEndpoint(endpoint, 'timeout', cbMs);
      }
      throw new ApiUnavailableError(isTimeout ? 'timeout' : 'unknown');
    }
    clearTimeout(timer);

    // ── HTTP success ────────────────────────────────────────────────────────
    if (res.ok) return res.json() as Promise<T>;

    const body = await res.text().catch(() => '');

    // ── 404 — resource does not exist; never retry ──────────────────────────
    if (res.status === 404) {
      console.warn(`[FD] 404 ${endpoint}`);
      throw new NotFoundError();
    }

    // ── 403 — account disabled or API key invalid; NEVER retry ──────────────
    if (res.status === 403) {
      console.error(
        `[PROVIDER_DISABLED] football-data | endpoint=${endpoint}` +
        ` | ${body.slice(0, 160)}`,
      );
      // Batch 1: block THIS endpoint for 1 h (never retried meanwhile). A 403 is
      // usually resource-specific (e.g. a competition outside the plan); it must
      // not suspend unrelated refreshes. An account-wide 403 costs at most one
      // request per endpoint per hour.
      blockEndpoint(endpoint, 'forbidden', 3_600_000);
      throw new ApiUnavailableError('disabled');
    }

    // ── 429 — rate limited; respect Retry-After exactly ─────────────────────
    if (res.status === 429) {
      const waitMs = retryAfterMsOf(res.headers);
      console.warn(
        `[RETRY_AFTER] football-data | endpoint=${endpoint}` +
        ` | waitMs=${waitMs} | attempt=${attempt}/${MAX_ATTEMPTS}`,
      );
      // Activate rate-safe mode: suspend all background refresh for the
      // Retry-After window so the orchestrator stops hammering the API.
      enableRateSafeMode('rate_limit', waitMs);
      recordRetry();
      // DEP-0 B1: the rate-safe window above still covers the full Retry-After
      // (clamped to 1 h by rate-safe.ts); only the in-process SLEEP is bounded.
      if (attempt < MAX_ATTEMPTS && mayRetry(endpoint, waitMs)) { await sleep(waitMs); continue; }
      throw new ApiUnavailableError('rate_limit');
    }

    // ── 5xx — server error; one retry ───────────────────────────────────────
    if (res.status >= 500) {
      console.error(
        `[FD] ${res.status} SERVER_ERROR ${endpoint}` +
        ` (attempt ${attempt}/${MAX_ATTEMPTS}): ${body.slice(0, 200)}`,
      );
      if (attempt < MAX_ATTEMPTS && mayRetry(endpoint, 1_000)) { await sleep(1_000); continue; }
      throw new ApiUnavailableError('http');
    }

    // ── Other 4xx (400, 401, …) — never retry ───────────────────────────────
    console.error(`[FD] ${res.status} ${endpoint}: ${body.slice(0, 200)}`);
    throw new ApiUnavailableError('http');
  }

  // Should never reach here — every loop branch returns, throws, or continues.
  throw new ApiUnavailableError();
}

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

export class FootballDataProvider implements MatchProvider {
  readonly name = 'football-data' as const;

  getMatch(id: number): Promise<MatchDetail> {
    return fetchRaw(`/matches/${id}`);
  }

  getFixtures(competition: string): Promise<{ matches: Match[]; resultSet: { count: number } }> {
    return fetchRaw(`/competitions/${competition}/matches?status=SCHEDULED,TIMED`);
  }

  getResults(competition: string, window?: { dateFrom: string; dateTo: string }): Promise<{ matches: Match[] }> {
    const today = window?.dateTo   ?? new Date().toISOString().split('T')[0];
    const from  = window?.dateFrom ?? new Date(Date.now() - 30 * 86_400_000).toISOString().split('T')[0];
    return fetchRaw(`/competitions/${competition}/matches?dateFrom=${from}&dateTo=${today}`);
  }

  getStandings(competition: string): Promise<{
    standings:   StandingTable[];
    competition: { name: string; emblem: string };
  }> {
    return fetchRaw(`/competitions/${competition}/standings`);
  }

  getLiveMatches(): Promise<{ matches: Match[] }> {
    return fetchRaw('/matches?status=IN_PLAY,PAUSED');
  }

  getAllMatches(competition: string): Promise<{ matches: Match[] }> {
    return fetchRaw(`/competitions/${competition}/matches`);
  }

  getTodayMatches(date?: string): Promise<{ matches: Match[] }> {
    const today = date ?? new Date().toISOString().split('T')[0];
    return fetchRaw(`/matches?dateFrom=${today}&dateTo=${today}`);
  }

  getTeamMatches(id: string): Promise<{ matches: Match[] }> {
    return fetchRaw(`/teams/${id}/matches?status=FINISHED&limit=10`);
  }

  getTeam(id: string): Promise<TeamDetail> {
    return fetchRaw(`/teams/${id}`);
  }

  getHeadToHead(matchId: string): Promise<HeadToHead> {
    return fetchRaw(`/matches/${matchId}/head2head`);
  }
}

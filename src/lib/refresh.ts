/**
 * Background cache refresh helpers.
 *
 * Used by externally-triggered cron route handlers to proactively populate
 * KV so that user requests always read from cache (never block on a live
 * API call).
 *
 * Key format mirrors kv-cache.ts ("goalradar:<endpoint>") so the same
 * cache entries are served to users by the existing fetchWithKV() flow.
 */

import { kv }                from '@vercel/kv';
import { providerManager }  from './providers/manager';
import { ApiUnavailableError, NotFoundError } from './errors';
import { isRateSafeModeActive, logRateSafeSkip } from './rate-safe';

const KV_PREFIX  = 'goalradar:';

// INC-STANDINGS-AVAILABILITY-002: 7-day last-known-good disaster-recovery
// retention for standings — matches the live DR key (refreshLiveMatches) and
// kv-cache.ts DISASTER_TTL_SECONDS. readKVOnly() already falls back MAIN -> DR.
const STANDINGS_DR_TTL_SEC = 7 * 24 * 3_600;

/**
 * True when a provider standings payload has at least one non-empty TOTAL table
 * — i.e. real data safe to persist as last-known-good. Guards MAIN and DR so a
 * malformed/empty provider response can never overwrite good standings with
 * garbage (or []). Pure; no IO.
 */
function standingsPayloadIsGood(data: unknown): boolean {
  const tables = (data as { standings?: unknown } | null | undefined)?.standings;
  if (!Array.isArray(tables)) return false;
  return tables.some((t) => {
    const tbl = t as { type?: unknown; table?: unknown };
    return tbl?.type === 'TOTAL' && Array.isArray(tbl.table) && tbl.table.length > 0;
  });
}

// ---------------------------------------------------------------------------
// Prewarm run record — persisted in KV after each prewarm execution
// ---------------------------------------------------------------------------

/** Result of a single warmed endpoint within a prewarm run. */
export interface PrewarmTaskResult {
  label:     string;
  status:    'ok' | 'fail' | 'skip';
  elapsedMs: number;
  error?:    string;
  // ORCH-001 (additive, optional — older readers ignore them)
  taskStatus?: 'OK' | 'SKIPPED' | 'FAILED' | 'DEGRADED';
  critical?:   boolean;
  reason?:     string;
}

/** Full record of one prewarm run, stored in KV for the status endpoint. */
export interface PrewarmRecord {
  timestamp:   string;  // ISO 8601
  elapsedMs:   number;
  ok:          number;
  failed:      number;
  total:       number;
  results:     PrewarmTaskResult[];
  triggeredBy: 'header' | 'queryparam' | 'unknown';
  // PERF-3 enrichment — populated when worldcup seeding runs
  seededMatches?:    number;
  seededStandings?:  boolean;
  seededGroups?:     boolean;
  seededResults?:    boolean;
  coveragePercent?:  number;
  seedErrors?:       string[];
  seedDurationMs?:   number;
  priorityMatches?:  number;
  // ORCH-001 (additive, optional)
  runId?:    string;
  outcome?:  'SUCCESS' | 'PARTIAL' | 'FAILED' | 'SKIPPED';
}

/** KV key where the last prewarm run result is stored. TTL: 7 days. */
export const PREWARM_RECORD_KEY = 'goalradar:prewarm:last-run';
const PREWARM_RECORD_TTL = 7 * 24 * 3_600; // 604 800 s

const KV_ENABLED =
  typeof process.env.KV_REST_API_URL === 'string' &&
  process.env.KV_REST_API_URL !== '' &&
  typeof process.env.KV_REST_API_TOKEN === 'string' &&
  process.env.KV_REST_API_TOKEN !== '';

/** Persist a prewarm run record to KV. Fire-and-forget — never throws. */
export function savePrewarmRecord(record: PrewarmRecord): void {
  if (!KV_ENABLED) return;
  kv.set(PREWARM_RECORD_KEY, record, { ex: PREWARM_RECORD_TTL }).catch((err) =>
    console.error('[Prewarm] KV write failed for run record:', err instanceof Error ? err.message : String(err)),
  );
}

/** Read the last prewarm run record from KV. Returns null on miss or KV unavailable. */
export async function loadPrewarmRecord(): Promise<PrewarmRecord | null> {
  if (!KV_ENABLED) return null;
  try {
    return await kv.get<PrewarmRecord>(PREWARM_RECORD_KEY);
  } catch {
    return null;
  }
}

interface KVEntry<T> {
  data:       T;
  fetchedAt:  number;
  freshUntil: number;
}

/**
 * ORCH-001: stable, machine-readable reason for a non-'ok' RefreshResult.
 * Provider reasons are derived from ApiUnavailableError.reason, which the
 * football-data adapter sets per HTTP outcome (403 → disabled, 429 → rate_limit,
 * abort → timeout, 5xx/other 4xx → http, network → unknown).
 */
export type RefreshReason =
  | 'fresh'                    // skipped: KV entry younger than minIntervalSec
  | 'rate_safe'                // skipped: rate-safe circuit open
  | 'provider_forbidden'       // HTTP 403 (account/key disabled)
  | 'provider_rate_limited'    // HTTP 429
  | 'provider_timeout'         // request aborted after timeout
  | 'provider_http_error'      // 5xx / other 4xx
  | 'provider_unavailable'     // network / unknown provider failure
  | 'provider_not_found'       // HTTP 404
  | 'invalid_payload'          // standings payload failed validation — not written
  | 'kv_write_failed'          // provider OK but MAIN KV write failed
  | 'exception';               // anything else (e.g. no provider mapping)

export interface RefreshResult {
  endpoint:    string;
  status:      'ok' | 'error' | 'skipped';
  fetchedAt:   string;
  freshUntil:  string;
  error?:      string;
  reason?:     RefreshReason;
}

/** Map a provider-layer error to a stable RefreshReason. Pure. */
export function classifyProviderError(err: unknown): RefreshReason {
  if (err instanceof NotFoundError) return 'provider_not_found';
  if (err instanceof ApiUnavailableError) {
    switch (err.reason) {
      case 'disabled':   return 'provider_forbidden';
      case 'rate_limit': return 'provider_rate_limited';
      case 'timeout':    return 'provider_timeout';
      case 'http':       return 'provider_http_error';
      default:           return 'provider_unavailable';
    }
  }
  return 'exception';
}

// ---------------------------------------------------------------------------
// Endpoint → ProviderManager method dispatch
// ---------------------------------------------------------------------------

/**
 * Maps a football-data.org endpoint path to the correct providerManager
 * method so the refresh layer benefits from the same failover as page routes.
 *
 * Matched patterns (longest-match order):
 *   /competitions/{code}/matches?status=SCHEDULED,TIMED  → getFixtures(code)
 *   /competitions/{code}/matches?status=FINISHED          → getResults(code)  ← best-effort
 *   /competitions/{code}/matches                          → getAllMatches(code)
 *   /competitions/{code}/standings                        → getStandings(code)
 *   /matches?status=IN_PLAY,PAUSED                        → getLiveMatches()
 *   /matches?dateFrom=…&dateTo=…                          → getTodayMatches()
 *   (fallback)                                            → throws Error
 */
async function dispatchToProvider(endpoint: string): Promise<unknown> {
  // Standings
  const standingsM = endpoint.match(/^\/competitions\/([^/]+)\/standings/);
  if (standingsM) return providerManager.getStandings(standingsM[1]);

  // Fixtures (scheduled/timed)
  if (endpoint.includes('/matches') && endpoint.includes('SCHEDULED,TIMED')) {
    const m = endpoint.match(/^\/competitions\/([^/]+)\/matches/);
    if (m) return providerManager.getFixtures(m[1]);
  }

  // Finished results
  if (endpoint.includes('/matches') && endpoint.includes('FINISHED')) {
    const m = endpoint.match(/^\/competitions\/([^/]+)\/matches/);
    if (m) return providerManager.getResults(m[1]);
  }

  // All competition matches (bracket / knockout)
  const allMatchesM = endpoint.match(/^\/competitions\/([^/]+)\/matches(\?.*)?$/);
  if (allMatchesM) return providerManager.getAllMatches(allMatchesM[1]);

  // Live matches
  if (endpoint.includes('/matches') && endpoint.includes('IN_PLAY')) {
    return providerManager.getLiveMatches();
  }

  // Today's matches
  if (endpoint.includes('/matches') && endpoint.includes('dateFrom')) {
    return providerManager.getTodayMatches();
  }

  // Team detail
  const teamM = endpoint.match(/^\/teams\/(\d+)$/);
  if (teamM) return providerManager.getTeam(teamM[1]);

  // Unknown — throw so the caller records an error
  throw new Error(`[Refresh] No providerManager mapping for endpoint: ${endpoint}`);
}

// ---------------------------------------------------------------------------
// Core: fetch one endpoint and write to KV
// ---------------------------------------------------------------------------

/**
 * Fetches fresh data via ProviderManager (with failover) and stores it in Vercel KV.
 * Maps endpoint paths to the appropriate providerManager method.
 *
 * @param endpoint        API path, e.g. "/competitions/WC/matches?status=SCHEDULED,TIMED"
 * @param freshSec        How long (seconds) the entry is considered fully fresh.
 * @param staleSec        KV TTL — entry auto-expires after this many seconds.
 * @param options.minIntervalSec  Skip the provider call if the existing KV entry
 *                                was fetched less than this many seconds ago.
 *                                Prevents redundant refreshes when cron fires more
 *                                often than data actually changes.
 * @param options.caller  Logical caller name for logging (e.g. 'cron/orchestrator').
 */
export async function refreshEndpoint(
  endpoint: string,
  freshSec: number,
  staleSec: number,
  options?: { minIntervalSec?: number; caller?: string },
): Promise<RefreshResult> {
  const start  = Date.now();
  const caller = options?.caller ?? 'cron';
  const minIntervalSec = options?.minIntervalSec;

  // ── Rate-safe mode guard ────────────────────────────────────────────────
  // If football-data.org returned 429/403/timeout in this process (or another
  // instance set the KV flag), skip the provider call entirely.
  if (isRateSafeModeActive()) {
    logRateSafeSkip(endpoint);
    return {
      endpoint,
      status:    'skipped',
      fetchedAt: new Date(start).toISOString(),
      freshUntil: '',
      error:     'rate-safe mode active',
      reason:    'rate_safe',
    };
  }

  // ── Skip-if-fresh guard ─────────────────────────────────────────────────
  // When a minimum refresh interval is specified, check the existing KV entry.
  // If the data is younger than minIntervalSec, skip the provider call to avoid
  // redundant fetches that inflate queue depth.
  if (minIntervalSec !== undefined && KV_ENABLED) {
    try {
      const existing = await kv.get<KVEntry<unknown>>(`${KV_PREFIX}${endpoint}`);
      if (existing?.fetchedAt) {
        const ageMs  = start - existing.fetchedAt;
        const ageSec = Math.round(ageMs / 1000);
        if (ageMs < minIntervalSec * 1_000) {
          console.log(
            `[Refresh] SKIP-FRESH ${endpoint}` +
            ` | age=${ageSec}s < minInterval=${minIntervalSec}s | caller=${caller}`,
          );
          return {
            endpoint,
            status:     'skipped',
            fetchedAt:  new Date(existing.fetchedAt).toISOString(),
            freshUntil: new Date(existing.freshUntil).toISOString(),
            reason:     'fresh',
          };
        }
      }
    } catch {
      // KV error — proceed with the provider refresh rather than blocking
    }
  }

  console.log(`[Refresh] START ${endpoint} | caller=${caller}`);

  let data: unknown;
  try {
    // Route through ProviderManager so failover to api-football is active
    // when football-data.org is down. Endpoint → method mapping mirrors api.ts.
    data = await dispatchToProvider(endpoint);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Refresh] FAIL  ${endpoint} | caller=${caller}: ${msg}${err instanceof ApiUnavailableError ? ' [both providers failed]' : ''}`);
    return { endpoint, status: 'error', fetchedAt: new Date(start).toISOString(), freshUntil: '', error: msg, reason: classifyProviderError(err) };
  }

  // INC-STANDINGS-AVAILABILITY-002: never persist a malformed/empty standings
  // payload. Leave the existing MAIN and DR last-known-good intact rather than
  // overwriting them with garbage. Standings endpoints only; every other endpoint
  // keeps its existing write behavior unchanged.
  const isStandings = endpoint.endsWith('/standings');
  if (isStandings && !standingsPayloadIsGood(data)) {
    console.warn(`[Refresh] SKIP-WRITE ${endpoint} | invalid/empty standings payload — MAIN/DR left intact | caller=${caller}`);
    return { endpoint, status: 'error', fetchedAt: new Date(start).toISOString(), freshUntil: '', error: 'invalid standings payload', reason: 'invalid_payload' };
  }

  const now        = Date.now();
  const freshUntil = now + freshSec * 1000;
  const entry: KVEntry<unknown> = { data, fetchedAt: now, freshUntil };

  try {
    await kv.set(`${KV_PREFIX}${endpoint}`, entry, { ex: staleSec });
    // INC-STANDINGS-AVAILABILITY-002: persist a 7-day last-known-good DR copy for
    // standings (mirrors refreshLiveMatches). readKVOnly() falls back MAIN -> DR,
    // so an expired MAIN during a provider/scheduler/rate-safe refresh gap no
    // longer blanks a previously-healthy standings page. Fire-and-forget: a DR
    // write failure must never fail the task or roll back the MAIN write.
    if (isStandings) {
      kv.set(`${KV_PREFIX}dr:${endpoint}`, entry, { ex: STANDINGS_DR_TTL_SEC })
        .catch((err) => console.error(`[Refresh] DR-WRITE-FAIL ${endpoint}: ${err instanceof Error ? err.message : String(err)}`));
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Refresh] KV-WRITE-FAIL ${endpoint}: ${msg}`);
    return { endpoint, status: 'error', fetchedAt: new Date(now).toISOString(), freshUntil: '', error: msg, reason: 'kv_write_failed' };
  }

  const elapsed = Date.now() - start;
  console.log(`[Refresh] OK    ${endpoint} | fresh ${freshSec}s | stale ${staleSec}s | caller=${caller} | ${elapsed}ms`);

  return {
    endpoint,
    status:    'ok',
    fetchedAt: new Date(now).toISOString(),
    freshUntil: new Date(freshUntil).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Refresh live matches — writes to the canonical live-cache KV key
// ---------------------------------------------------------------------------

/**
 * Fetches live match data via ProviderManager and writes directly to the
 * canonical KV key used by live-cache.ts (goalradar:live:matches).
 *
 * Bypasses live-cache.ts's L1/freshness checks on purpose — cron jobs must
 * always push fresh data regardless of whether the in-process cache is warm.
 *
 * Also updates the disaster-recovery key (7-day TTL) on every successful fetch.
 */
export async function refreshLiveMatches(): Promise<RefreshResult> {
  const start    = Date.now();
  const endpoint = '/matches?status=IN_PLAY,PAUSED';

  // Live matches bypass rate-safe mode — a 429 on the WC fixture endpoints
  // does not mean /matches?status=IN_PLAY,PAUSED is also throttled, and live
  // state is the most user-visible data on the site.
  let result: Awaited<ReturnType<typeof providerManager.getLiveMatches>>;
  try {
    result = await providerManager.getLiveMatches();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Refresh] FAIL  ${endpoint}: ${msg}${err instanceof ApiUnavailableError ? ' [both providers failed]' : ''}`);
    return { endpoint, status: 'error', fetchedAt: new Date(start).toISOString(), freshUntil: '', error: msg, reason: classifyProviderError(err) };
  }

  const now   = Date.now();
  const entry = { matches: result.matches, fetchedAt: now };

  if (KV_ENABLED) {
    // Mirror the exact KVEntry format and TTLs used by live-cache.ts
    kv.set('goalradar:live:matches', entry, { ex: 30 }).catch((err) =>
      console.error('[Refresh] KV live write failed:', err instanceof Error ? err.message : String(err)),
    );
    // Disaster-recovery key: 7-day TTL, fire-and-forget
    kv.set('goalradar:dr:live:matches', entry, { ex: 7 * 24 * 3_600 }).catch(() => {});
  }

  const elapsed = Date.now() - start;
  console.log(`[Refresh] OK    ${endpoint} | live | count=${result.matches.length} | ${elapsed}ms`);

  return {
    endpoint,
    status:     'ok',
    fetchedAt:  new Date(now).toISOString(),
    freshUntil: new Date(now + 30_000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Team ID discovery — used by orchestrator Phase 4
// ---------------------------------------------------------------------------

/**
 * Reads standings KV entries for all competitions and returns the unique set
 * of football-data.org numeric team IDs found in the table rows.
 *
 * Called by the orchestrator after Phase 3 (standings refresh) so the IDs
 * come from freshly-written KV rather than a hard-coded list.  On KV miss
 * or cold start, returns [] — Phase 4 is a no-op until standings are warm.
 */
export async function extractTeamIdsFromStandings(): Promise<number[]> {
  if (!KV_ENABLED) return [];
  const CODES = ['WC', 'PL', 'PD', 'BL1', 'SA', 'FL1', 'CL'];
  const ids   = new Set<number>();
  for (const code of CODES) {
    try {
      const entry = await kv.get<KVEntry<{
        standings: Array<{ table: Array<{ team: { id: number } }> }>;
      }>>(`${KV_PREFIX}/competitions/${code}/standings`);
      for (const table of entry?.data?.standings ?? []) {
        for (const row of table.table ?? []) {
          if (typeof row.team?.id === 'number' && row.team.id > 0) {
            ids.add(row.team.id);
          }
        }
      }
    } catch (err) {
      console.warn(
        `[Refresh] extractTeamIdsFromStandings: KV read failed for ${code}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// Auth helpers — shared by all cron / refresh route handlers
// ---------------------------------------------------------------------------

/**
 * Returns true if the request carries a valid CRON_SECRET.
 *
 * Checks the `Authorization: Bearer <secret>` header only.
 * Used by the existing /api/refresh/* routes which receive the header
 * from GitHub Actions / EasyCron / etc.
 *
 * Fails CLOSED: if CRON_SECRET is not set, always returns false.
 * An absent secret must never be treated as "allow all" — these routes
 * trigger real football-data.org API calls and unauthenticated access
 * would allow rate-limit exhaustion attacks.
 */
export function isAuthorizedCronRequest(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('[Auth] CRON_SECRET is not set — cron endpoint denied.');
    return false;
  }
  return authHeader === `Bearer ${secret}`;
}

/**
 * Flexible auth check for externally-triggered endpoints.
 *
 * Accepts the CRON_SECRET via EITHER:
 *   1. Authorization: Bearer <secret>  header  — EasyCron, GitHub Actions, curl
 *   2. ?secret=<secret>                query param — UptimeRobot (free plan cannot
 *                                                    set custom headers; URL param
 *                                                    is the only option)
 *
 * The query-param path is intentional and not a security downgrade: the
 * transport is HTTPS so the secret is not exposed in plaintext, and the
 * endpoint only triggers read operations against football-data.org.
 *
 * Usage: replace isAuthorizedCronRequest on any route that external
 * schedulers need to call without header support.
 */
export function isAuthorizedExternalRequest(req: {
  headers: { get(name: string): string | null };
  url: string;
}): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('[Auth] CRON_SECRET is not set — external endpoint denied.');
    return false;
  }

  // 1. Header check (preferred)
  if (req.headers.get('authorization') === `Bearer ${secret}`) return true;

  // 2. Query param check (UptimeRobot free plan, simple curl)
  try {
    const url    = new URL(req.url);
    const qParam = url.searchParams.get('secret');
    if (qParam === secret) return true;
  } catch {
    // Malformed URL — deny
  }

  return false;
}

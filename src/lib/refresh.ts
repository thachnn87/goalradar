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
import { ApiUnavailableError, NotFoundError, SeasonUnverifiedError } from './errors';
import { getEndpointBlock, isRateSafeModeActive, logRateSafeSkip } from './rate-safe';
import { configuredSecrets, isAuthorizedFor } from './endpoint-auth';
import {
  classifyEndpoint, resultsWindow, isValidMatchList, onlyFinished,
  shouldRejectEmpty, drTtlSec, standingsSeasonVerdict, LIVE_FEED_KV_TTL_SEC, LIVE_FEED_FRESH_MAX_MS,
} from './match-feed-policy';

const KV_PREFIX  = 'goalradar:';

// INC-STANDINGS-AVAILABILITY-002 / DEP-0: last-known-good DR retention per feed
// kind lives in match-feed-policy.ts drTtlSec() (standings 7 d, date-scoped
// match feeds 26 h). readKVOnly() already falls back MAIN -> DR.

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
  | 'rate_safe'                // skipped: global rate-safe circuit open (429 — per-key rate limit)
  | 'endpoint_blocked'         // skipped: this endpoint returned 403 / timed out recently (Batch 1 isolation)
  | 'provider_forbidden'       // HTTP 403 (account/key disabled)
  | 'provider_rate_limited'    // HTTP 429
  | 'provider_timeout'         // request aborted after timeout
  | 'provider_http_error'      // 5xx / other 4xx
  | 'provider_unavailable'     // network / unknown provider failure
  | 'provider_not_found'       // HTTP 404
  | 'invalid_payload'          // payload failed validation — not written (MAIN/DR kept)
  | 'suspicious_empty'         // DEP-0: empty answer for a date window that already held matches — not written
  | 'season_regression'        // DEP-0: standings from an older season than cached — not written
  | 'season_unverified'        // DEP-0: season cannot be verified (provider or payload) — not written
  | 'window_mismatch'          // DEP-0: key's date window differs from the provider query window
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
  if (err instanceof SeasonUnverifiedError) return 'season_unverified';
  if (err instanceof WindowMismatchError) return 'window_mismatch';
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

/** DEP-0 A2: the cache key's date window does not match the provider query window. */
export class WindowMismatchError extends Error {
  constructor(endpoint: string) {
    super(`[Refresh] date window of ${endpoint} does not match the provider query window`);
    this.name = 'WindowMismatchError';
  }
}

/**
 * Maps a football-data.org-shaped cache key to the providerManager method that
 * returns exactly the data that key promises (DEP-0 A2), so the refresh layer
 * gets the same failover as page routes.
 *
 *   /competitions/{C}/standings                         → getStandings(C)
 *   /competitions/{C}/matches?status=SCHEDULED,TIMED    → getFixtures(C)
 *   /competitions/{C}/matches?status=FINISHED           → getAllMatches(C), FINISHED only
 *   /competitions/{C}/matches?dateFrom=F&dateTo=T       → getResults(C), FINISHED only;
 *                                                         F/T must equal the provider window
 *   /competitions/{C}/matches                           → getAllMatches(C)
 *   /matches?status=IN_PLAY,PAUSED                      → getLiveMatches()
 *   /matches?dateFrom=D&dateTo=D                        → getTodayMatches(D); D must be today (UTC)
 *
 * DEP-0.1 (F4): `nowMs` is the caller's single clock reading (the orchestrator
 * derives the key from the same instant), and the key's own dates are passed
 * to the provider, so the fetched date always equals the cache key's date —
 * a payload for one UTC day can never be written under another day's key.
 *   /teams/{id}                                         → getTeam(id)
 *   (anything else)                                     → throws
 *
 * Before DEP-0 the date-window key fell through to getAllMatches (whole season
 * stored under a "last 30 days" key) and status=FINISHED went to getResults
 * (a 30-day window of every status stored under a "finished" key).
 */
async function dispatchToProvider(endpoint: string, nowMs = Date.now()): Promise<unknown> {
  const feed = classifyEndpoint(endpoint);
  const c = feed.competition ?? '';
  switch (feed.kind) {
    case 'standings': return providerManager.getStandings(c);
    case 'upcoming':  return providerManager.getFixtures(c);
    case 'finished': {
      const data = await providerManager.getAllMatches(c);
      return isValidMatchList(data) ? onlyFinished(data) : data;
    }
    case 'recent': {
      const w = resultsWindow(nowMs);
      if (feed.dateFrom !== w.dateFrom || feed.dateTo !== w.dateTo) throw new WindowMismatchError(endpoint);
      const data = await providerManager.getResults(c, { dateFrom: w.dateFrom, dateTo: w.dateTo });
      return isValidMatchList(data) ? onlyFinished(data) : data;
    }
    case 'all':       return providerManager.getAllMatches(c);
    case 'today': {
      if (feed.dateFrom !== new Date(nowMs).toISOString().slice(0, 10)) throw new WindowMismatchError(endpoint);
      return providerManager.getTodayMatches(feed.dateFrom);
    }
    default: break;
  }

  // Live matches
  if (/^\/matches\?status=IN_PLAY/.test(endpoint)) return providerManager.getLiveMatches();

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
  options?: {
    minIntervalSec?: number;
    caller?: string;
    /** DEP-0.1 (F4): the instant the caller derived a date-scoped key from (default: now). */
    nowMs?: number;
  },
): Promise<RefreshResult> {
  const start  = Date.now();
  const caller = options?.caller ?? 'cron';
  const minIntervalSec = options?.minIntervalSec;

  // ── Rate-safe mode guard ────────────────────────────────────────────────
  // Global latch: football-data.org returned 429 (the rate limit is per API
  // key) in this process or another instance. Skip the provider call.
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

  // ── Batch 1: endpoint-level isolation ───────────────────────────────────
  // This endpoint returned 403 / exhausted its timeout recently. Skip only it;
  // every other endpoint in the run still refreshes. MAIN/DR stay intact.
  const block = getEndpointBlock(endpoint);
  if (block) {
    console.warn(`[Refresh] SKIP-BLOCKED ${endpoint} | reason=${block.reason} | caller=${caller}`);
    return {
      endpoint,
      status:    'skipped',
      fetchedAt: new Date(start).toISOString(),
      freshUntil: '',
      error:     `endpoint blocked (${block.reason})`,
      reason:    'endpoint_blocked',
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
    data = await dispatchToProvider(endpoint, options?.nowMs ?? Date.now());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Refresh] FAIL  ${endpoint} | caller=${caller}: ${msg}${err instanceof ApiUnavailableError ? ' [both providers failed]' : ''}`);
    return { endpoint, status: 'error', fetchedAt: new Date(start).toISOString(), freshUntil: '', error: msg, reason: classifyProviderError(err) };
  }

  const feed        = classifyEndpoint(endpoint);
  const isStandings = feed.kind === 'standings';
  const isMatchList = feed.kind === 'today' || feed.kind === 'recent' || feed.kind === 'finished'
    || feed.kind === 'upcoming' || feed.kind === 'all';
  const reject = (reason: RefreshReason, error: string): RefreshResult => {
    console.warn(`[Refresh] SKIP-WRITE ${endpoint} | ${reason}: ${error} — MAIN/DR left intact | caller=${caller}`);
    return { endpoint, status: 'error', fetchedAt: new Date(start).toISOString(), freshUntil: '', error, reason };
  };

  // INC-STANDINGS-AVAILABILITY-002: never persist a malformed/empty standings
  // payload. Leave the existing MAIN and DR last-known-good intact rather than
  // overwriting them with garbage.
  if (isStandings && !standingsPayloadIsGood(data)) return reject('invalid_payload', 'invalid standings payload');
  // DEP-0 A1/A2: the same protection for match-list feeds (provider error bodies,
  // partial objects and non-array payloads are never written).
  if (isMatchList && !isValidMatchList(data)) return reject('invalid_payload', 'invalid match-list payload');

  // DEP-0: guards that need the currently cached MAIN + DR values. Read only
  // when a guard can apply (standings; empty date-scoped match lists).
  const needsExisting = isStandings
    || ((feed.kind === 'today' || feed.kind === 'recent') && (data as { matches: unknown[] }).matches.length === 0);
  if (needsExisting && KV_ENABLED) {
    let existing: unknown[];
    try {
      const [main, dr] = await Promise.all([
        kv.get<KVEntry<unknown>>(`${KV_PREFIX}${endpoint}`),
        kv.get<KVEntry<unknown>>(`${KV_PREFIX}dr:${endpoint}`),
      ]);
      existing = [main?.data, dr?.data].filter((v) => v != null);
    } catch (err) {
      // Cannot see what is cached → cannot prove the write is safe → fail closed.
      return reject(isStandings ? 'season_unverified' : 'suspicious_empty',
        `existing entry unreadable: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (isStandings) {
      const verdict = standingsSeasonVerdict(data, existing);
      if (verdict !== 'ok') return reject(verdict, 'standings season older than, or not comparable with, cached data');
    } else if (shouldRejectEmpty(feed.kind, data as { matches: unknown[] }, existing as Array<{ matches?: unknown[] }>)) {
      return reject('suspicious_empty', 'empty answer for a date window that already holds matches');
    }
  }

  const now        = Date.now();
  const freshUntil = now + freshSec * 1000;
  const entry: KVEntry<unknown> = { data, fetchedAt: now, freshUntil };
  const drTtl      = drTtlSec(feed.kind);

  try {
    await kv.set(`${KV_PREFIX}${endpoint}`, entry, { ex: staleSec });
    // INC-STANDINGS-AVAILABILITY-002 (standings, 7 d) + DEP-0 A1 (today / recent
    // date-scoped feeds, 26 h): persist a last-known-good DR copy. readKVOnly()
    // falls back MAIN -> DR, so a refresh gap never blanks a healthy page. Only
    // payloads that passed every guard above reach this point. Fire-and-forget:
    // a DR write failure must never fail the task or roll back the MAIN write.
    if (drTtl !== null) {
      kv.set(`${KV_PREFIX}dr:${endpoint}`, entry, { ex: drTtl })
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

  // Batch 1: a blocked live endpoint (403 / timeout) is skipped, never retried.
  const block = getEndpointBlock(endpoint);
  if (block) {
    return { endpoint, status: 'skipped', fetchedAt: new Date(start).toISOString(), freshUntil: '',
      error: `endpoint blocked (${block.reason})`, reason: 'endpoint_blocked' };
  }

  // The refresh layer does not pre-check the global 429 latch here; the
  // provider adapter rejects without a request while it is open.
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

  if (!isValidMatchList(result)) {
    console.warn(`[Refresh] SKIP-WRITE ${endpoint} | invalid_payload — live keys left intact`);
    return { endpoint, status: 'error', fetchedAt: new Date(start).toISOString(), freshUntil: '',
      error: 'invalid live payload', reason: 'invalid_payload' };
  }

  if (KV_ENABLED) {
    // Batch 1: the orchestrator is the ONLY writer of the live key (pages read
    // KV only). TTL spans the scheduler cadence many times over; readers judge
    // freshness from fetchedAt (LIVE_FEED_FRESH_MAX_MS). Was 30 s, which left
    // the key missing for ~97 % of a 15-min cadence.
    try {
      await kv.set('goalradar:live:matches', entry, { ex: LIVE_FEED_KV_TTL_SEC });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Refresh] KV live write failed:', msg);
      return { endpoint, status: 'error', fetchedAt: new Date(now).toISOString(), freshUntil: '', error: msg, reason: 'kv_write_failed' };
    }
    // Disaster-recovery key: 7-day TTL, fire-and-forget
    kv.set('goalradar:dr:live:matches', entry, { ex: 7 * 24 * 3_600 }).catch(() => {});
  }

  const elapsed = Date.now() - start;
  console.log(`[Refresh] OK    ${endpoint} | live | count=${result.matches.length} | ${elapsed}ms`);

  return {
    endpoint,
    status:     'ok',
    fetchedAt:  new Date(now).toISOString(),
    freshUntil: new Date(now + LIVE_FEED_FRESH_MAX_MS).toISOString(),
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
  if (configuredSecrets('cron').length === 0) {
    console.error('[Auth] CRON_SECRET is not set — cron endpoint denied.');
    return false;
  }
  // Header only — the query opt-in is not honoured on this path.
  return isAuthorizedFor({ headers: { get: () => authHeader }, url: 'http://localhost/' }, 'cron', {
    env: { ...process.env, CRON_ALLOW_QUERY_SECRET: undefined },
  });
}

/**
 * Auth check for externally-triggered cron endpoints (Batch 0, 2026-11-26).
 *
 * Accepts `Authorization: Bearer <CRON_SECRET>`. The legacy `?secret=` query
 * parameter (UptimeRobot free plan) is accepted ONLY when the transitional
 * opt-in `CRON_ALLOW_QUERY_SECRET=true` is set: query secrets leak into access
 * logs and browser history. Fails closed when CRON_SECRET is unset.
 */
export function isAuthorizedExternalRequest(req: {
  headers: { get(name: string): string | null };
  url: string;
}): boolean {
  if (configuredSecrets('cron').length === 0) {
    console.error('[Auth] CRON_SECRET is not set — external endpoint denied.');
    return false;
  }
  return isAuthorizedFor(req, 'cron');
}

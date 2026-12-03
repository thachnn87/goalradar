/**
 * DATA-18B/18C: Authority Cache Builder — activated by DATA-18C.1.
 *
 * AUTHORITY_CACHE_ENABLED=true + orchestrator wiring added in DATA-18C.1.
 *
 * Responsibilities:
 *   buildAllCanonicalMatches() — batch-build 104 CanonicalMatch objects from
 *     FD feeds, live cache, per-match KV snapshots, and ESPN ID lookups.
 *     Zero network calls; all inputs are read before this function runs.
 *
 *   writeAuthorityCache()      — build + write goalradar:wc:authority:v1 with
 *     a versioned envelope and DR copy. Single-flight guard prevents concurrent
 *     rebuilds from racing. Also writes goalradar:authority:last-write record.
 *
 *   readAuthorityCache()       — primary → DR → cold rebuild (single-flight).
 *
 * Cache keys:
 *   goalradar:wc:authority:v1       — primary (TTL: 30s / 300s / 900s)
 *   goalradar:dr:wc:authority:v1    — disaster-recovery (7-day TTL)
 *   goalradar:authority:last-write  — write audit record (10-day TTL)
 *
 * Versioned envelope (version: 1):
 *   builtAt, matchCount, liveCount, ttlTier, matches[]
 *
 * Must pass: npx tsc --noEmit
 */

import { kv } from '@vercel/kv';
import { readKVOnly } from './kv-cache';
import { kvBreakerOpen, tripKvBreaker } from './kv-breaker';
import type { Match } from './types';
import { recordAuthorityRead } from './authority-telemetry';
import type { MatchSnapshot } from './match-snapshot';
import { buildCanonicalMatch, type CanonicalMatch, type LiveEntry } from './canonical-match';
import { espnLookupKvKey, espnMissSuppressed, type LookupMiss } from './espn-id-map';
import { STATE_RANK } from './match-state-overlay';
import { WC_2026_HISTORICAL_AVAILABLE } from './wc-frozen';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const KV_ENABLED =
  typeof process.env.KV_REST_API_URL   === 'string' && process.env.KV_REST_API_URL   !== '' &&
  typeof process.env.KV_REST_API_TOKEN === 'string' && process.env.KV_REST_API_TOKEN !== '';

/** Primary KV key for the authority cache. */
export const AUTHORITY_KEY    = 'goalradar:wc:authority:v1';
/** Disaster-recovery KV key — 7-day TTL. */
export const AUTHORITY_DR_KEY = 'goalradar:dr:wc:authority:v1';
/** Write audit record key — updated on every successful writeAuthorityCache() call. */
export const AUTHORITY_WRITE_RECORD_KEY = 'goalradar:authority:last-write';

/** Audit record written after each successful cache write. */
export interface AuthorityWriteRecord {
  builtAt:    string;
  matchCount: number;
  liveCount:  number;
  ttlTier:    AuthorityCacheEnvelope['ttlTier'];
  durationMs: number;
  source:     string;
}

/** TTL tiers in seconds, matching ISR intervals in the migration plan. */
const TTL_LIVE   =  30;  // any match is IN_PLAY or PAUSED
const TTL_TODAY  = 300;  // any match kicks off today UTC
const TTL_NORMAL = 900;  // no live or today matches

/** 7-day disaster-recovery TTL — written on every successful cache write. */
const DR_TTL_SEC = 7 * 24 * 3_600; // 604 800 s

/**
 * Maximum age for a DR-sourced authority cache when live matches are present.
 * After this threshold, readAuthorityCache() triggers a cold rebuild rather than
 * returning stale 'live' state from DR — prevents hub from showing finished
 * matches as LIVE during orchestrator cron gaps.
 */
const DR_LIVE_STALE_MAX_MS = 120_000; // 2 minutes

// ---------------------------------------------------------------------------
// Versioned cache envelope (version: 1)
// ---------------------------------------------------------------------------

export interface AuthorityCacheEnvelope {
  /** Envelope version. Increment when shape changes to invalidate stale DR copies. */
  version:    1;
  /** ISO-8601 build timestamp (passed in by caller — never Date.now() here). */
  builtAt:    string;
  /** Total matches in this payload. */
  matchCount: number;
  /** Matches with state==='live' at build time. */
  liveCount:  number;
  /** TTL tier applied to the primary key. DR key always uses DR_TTL_SEC. */
  ttlTier:    'live' | 'today' | 'normal';
  /** All CanonicalMatch objects for this tournament. */
  matches:    CanonicalMatch[];
}

// ---------------------------------------------------------------------------
// Authority telemetry
// ---------------------------------------------------------------------------

/** Per-process telemetry counters — reset on cold start. */
const telemetry = {
  hits:          0,
  drHits:        0,
  coldRebuilds:  0,
  writeCount:    0,
  lastBuildMs:   0,   // duration of most recent cold rebuild
  lastWriteMs:   0,   // duration of most recent writeAuthorityCache() call
};

export function getAuthorityTelemetry() {
  return { ...telemetry };
}

function logHit(source: 'primary' | 'dr', envelope: AuthorityCacheEnvelope) {
  const ageMs = Date.now() - new Date(envelope.builtAt).getTime();
  const ageSec = Math.ceil(ageMs / 1000);
  console.log(
    `[Authority] HIT  | ${AUTHORITY_KEY} | source=${source} | ${envelope.matchCount} matches` +
    ` | live=${envelope.liveCount} | built ${ageSec}s ago | ttl=${envelope.ttlTier}`,
  );
}

function logMiss() {
  console.log(`[Authority] MISS | ${AUTHORITY_KEY} | cold rebuild started`);
}

function logSet(envelope: AuthorityCacheEnvelope, durationMs: number, ttlSec: number) {
  console.log(
    `[Authority] SET  | ${AUTHORITY_KEY} | ${envelope.matchCount} matches` +
    ` | live=${envelope.liveCount} | built in ${durationMs}ms | ttl=${ttlSec}s`,
  );
}

// ---------------------------------------------------------------------------
// Single-flight lock for cold rebuilds
// ---------------------------------------------------------------------------

/**
 * Module-level in-flight promise for cold rebuilds.
 * Prevents concurrent cold starts from each independently reading 104 snapshot keys.
 * Pattern mirrors match-snapshot.ts `_buildInflight`.
 */
let _rebuildInflight: Promise<CanonicalMatch[]> | null = null;

// ---------------------------------------------------------------------------
// TTL tier derivation
// ---------------------------------------------------------------------------

function deriveTtlTier(matches: CanonicalMatch[], todayUTC: string): AuthorityCacheEnvelope['ttlTier'] {
  const hasLive  = matches.some(m => m.state === 'live');
  if (hasLive) return 'live';
  const hasToday = matches.some(m => m.utcDate.startsWith(todayUTC));
  if (hasToday) return 'today';
  return 'normal';
}

function ttlSecForTier(tier: AuthorityCacheEnvelope['ttlTier']): number {
  if (tier === 'live')   return TTL_LIVE;
  if (tier === 'today')  return TTL_TODAY;
  return TTL_NORMAL;
}

// ---------------------------------------------------------------------------
// buildAllCanonicalMatches — batch merge engine
// ---------------------------------------------------------------------------

/**
 * DATA-18B: Batch-build CanonicalMatch[] from all available data layers.
 *
 * Pure in terms of side effects: no KV writes, no network calls.
 * All KV reads happen in the caller (writeAuthorityCache / cold rebuild).
 *
 * @param fdMatches   All WC matches from FD bulk feeds (upcoming + results merged
 *                    by STATE_RANK — same merge as getWCAuthorityMatchesCached but
 *                    WITHOUT overlayMatchStates since we apply liveMap here).
 * @param liveMap     Map from match ID to LiveEntry for IN_PLAY/PAUSED matches.
 *                    Empty map is valid (no live matches right now).
 * @param snapshotMap Map from match ID to MatchSnapshot. Populated by mget of
 *                    goalradar:match:{id} keys for all fdMatches.
 * @param espnIdMap   Map from match ID to ESPN event ID string. Populated by mget
 *                    of goalradar:espn:lookup:{id} keys. Only includes resolved IDs
 *                    (misses and LookupMiss sentinels are excluded by caller).
 * @param builtAt     ISO-8601 timestamp — passed in by caller for determinism.
 */
export function buildAllCanonicalMatches(
  fdMatches:   Match[],
  liveMap:     Map<number, LiveEntry>,
  snapshotMap: Map<number, MatchSnapshot>,
  espnIdMap:   Map<number, string>,
  builtAt:     string,
): CanonicalMatch[] {
  return fdMatches.map((fdMatch) => {
    // Determine which FD feed this match came from (B3 fix: explicit, not inferred).
    // fdMatches have already been merged by STATE_RANK; the effective feed is:
    //   FINISHED → came from results feed (STATE_RANK=3)
    //   otherwise → came from upcoming feed (STATE_RANK=0)
    // IN_PLAY at this point is rare (the liveMap overlays it), but if present
    // it was in the upcoming feed and the live cache is applied below.
    const fdFeed: 'scheduled' | 'results' = fdMatch.status === 'FINISHED' ? 'results' : 'scheduled';

    const snapshot    = snapshotMap.get(fdMatch.id) ?? null;
    const liveEntry   = liveMap.get(fdMatch.id) ?? null;
    const espnMatchId = espnIdMap.get(fdMatch.id);

    return buildCanonicalMatch(fdMatch, fdFeed, snapshot, liveEntry, espnMatchId, builtAt);
  });
}

// ---------------------------------------------------------------------------
// KV batch read helpers
// ---------------------------------------------------------------------------

/**
 * mget all per-match snapshot keys for a list of matches.
 * Returns a Map from match ID to MatchSnapshot for all non-null results.
 */
async function readSnapshotMap(matches: { id: number }[]): Promise<Map<number, MatchSnapshot>> {
  if (!KV_ENABLED || matches.length === 0) return new Map();
  try {
    const keys = matches.map(m => `goalradar:match:${m.id}`);
    // kv.mget expects spread args — chunk to avoid oversized Redis command.
    const CHUNK = 100;
    const resultMap = new Map<number, MatchSnapshot>();

    for (let i = 0; i < keys.length; i += CHUNK) {
      const chunkKeys  = keys.slice(i, i + CHUNK);
      const chunkIds   = matches.slice(i, i + CHUNK).map(m => m.id);
      const snaps      = await kv.mget<(MatchSnapshot | null)[]>(...chunkKeys);
      for (let j = 0; j < snaps.length; j++) {
        const snap = snaps[j];
        if (snap !== null) resultMap.set(chunkIds[j], snap);
      }
    }
    return resultMap;
  } catch (err) {
    console.error(
      `[Authority] snapshot mget error:`,
      err instanceof Error ? err.message : String(err),
    );
    return new Map(); // best-effort — proceed without snapshots
  }
}

/**
 * mget all ESPN lookup keys for a list of matches.
 * Returns a Map from match ID to ESPN event ID (string).
 * Entries where the stored value is a LookupMiss sentinel are excluded.
 */
async function readEspnIdMap(matches: Match[]): Promise<Map<number, string>> {
  if (!KV_ENABLED || matches.length === 0) return new Map();
  try {
    const keys   = matches.map(m => espnLookupKvKey(m.id));
    const chunkSize = 100;
    const resultMap = new Map<number, string>();

    for (let i = 0; i < keys.length; i += chunkSize) {
      const chunkKeys = keys.slice(i, i + chunkSize);
      const chunkIds  = matches.slice(i, i + chunkSize).map(m => m.id);
      // Stored value is either a bare string (ESPN ID) or a LookupMiss object.
      const values    = await kv.mget<(string | LookupMiss | null)[]>(...chunkKeys);
      const now = Date.now();
      for (let j = 0; j < values.length; j++) {
        const v = values[j];
        if (typeof v === 'string' && v !== '__NOT_FOUND__') {
          resultMap.set(chunkIds[j], v);
        } else if (v !== null && typeof v === 'object' && 'lastAttemptAt' in v) {
          // LookupMiss sentinel — skip (no ESPN ID resolved)
          void espnMissSuppressed(v as LookupMiss, now); // type-check only
        }
      }
    }
    return resultMap;
  } catch (err) {
    console.error(
      `[Authority] ESPN ID mget error:`,
      err instanceof Error ? err.message : String(err),
    );
    return new Map();
  }
}

// ---------------------------------------------------------------------------
// Core cold rebuild
// ---------------------------------------------------------------------------

/**
 * Run a full cold rebuild of the authority cache.
 * Reads FD feeds, snapshots, ESPN IDs, live cache — then calls buildAllCanonicalMatches().
 * Returns the freshly-built CanonicalMatch[].
 *
 * Single-flight guarded: concurrent callers share the same in-flight promise.
 */
async function coldRebuild(builtAt: string): Promise<CanonicalMatch[]> {
  // Single-flight: if a rebuild is already in progress, return its result.
  if (_rebuildInflight !== null) {
    console.log(`[Authority] COALESCE | cold rebuild already in-flight — awaiting`);
    return _rebuildInflight;
  }

  const start = Date.now();
  logMiss();
  telemetry.coldRebuilds++;

  _rebuildInflight = (async () => {
    try {
      // Read FD feeds directly from KV — bypasses the in-process withCache layer so
      // that the cold rebuild always sees the latest KV data written by refreshEndpoint,
      // even on warm Lambda instances where withCache may hold a stale (possibly empty)
      // entry for the upcoming key.
      const { getWCLiveMatches } = await import('./api');

      // DEP-0.1 (F1): while WC-2026 is served from the frozen dataset, the
      // FINISHED feed (104 matches since DEP-0 corrected its dispatch) is not
      // read, so a rebuild does not batch-read 104 snapshots every cron run.
      // Archived results come from the frozen dataset, not this cache.
      const [upcomingResult, resultsResult, liveResult] = await Promise.allSettled([
        readKVOnly<{ matches: Match[] }>('/competitions/WC/matches?status=SCHEDULED,TIMED'),
        WC_2026_HISTORICAL_AVAILABLE
          ? Promise.resolve({ matches: [] as Match[] })
          : readKVOnly<{ matches: Match[] }>('/competitions/WC/matches?status=FINISHED'),
        getWCLiveMatches(),
      ]);

      let upcoming = upcomingResult.status === 'fulfilled' ? (upcomingResult.value?.matches ?? []) : [];
      // DATA-18WC.8B: When the status-filtered upcoming feed is absent or empty
      // (post-group-stage transition — 30m TTL expired, FD API returns 0 for
      // status=SCHEDULED,TIMED), fall back to the all-matches key (12h TTL)
      // and filter client-side.  This keeps knockout fixtures flowing into the
      // authority cache while the orchestrator's status-filtered feed stabilises.
      if (upcoming.length === 0) {
        const allMatchesData = await readKVOnly<{ matches: Match[] }>('/competitions/WC/matches');
        const allMatches = allMatchesData?.matches ?? [];
        upcoming = allMatches.filter(
          m => m.status === 'SCHEDULED' || m.status === 'TIMED' ||
               m.status === 'IN_PLAY'   || m.status === 'PAUSED',
        );
        if (upcoming.length > 0) {
          console.log(
            `[Authority] UPCOMING-FALLBACK | status-filtered KV empty, using all-matches filter` +
            ` | upcomingCount=${upcoming.length} | allCount=${allMatches.length}`,
          );
        }
      }
      const results  = resultsResult.status  === 'fulfilled' ? (resultsResult.value?.matches  ?? []) : [];
      const live     = liveResult.status     === 'fulfilled' ? liveResult.value.matches     : [];

      // Merge FD feeds by STATE_RANK (mirrors getWCAuthorityMatchesCached).
      const byId = new Map<number, Match>();
      for (const m of upcoming) byId.set(m.id, m);
      for (const m of results) {
        const existing = byId.get(m.id);
        if (!existing || (STATE_RANK[m.status] ?? 0) >= (STATE_RANK[existing.status] ?? 0)) {
          byId.set(m.id, m);
        }
      }
      const fdMatches = [...byId.values()];

      // INC-WC-DATA-001: the former A2 static seed is REMOVED. WC 2026 is a
      // COMPLETED tournament — its authority cache must hold REAL provider matches
      // or stay empty (→ pages render honest "unavailable"), NEVER the synthetic
      // pre-draw roster. The seed injected static group matches (United States /
      // France / Switzerland / Japan …) which surfaced on Fixtures and group-detail
      // pages as if they were the tournament. Empty provider feeds now yield an
      // empty authority, not fabricated structure. Real data is untouched: when the
      // provider returns matches, this path is unaffected.
      if (fdMatches.length === 0) {
        console.warn('[Authority] provider feeds empty — authority left EMPTY (synthetic seed suppressed, INC-WC-DATA-001)');
      }

      // Build live map (live cache is separate — IN_PLAY/PAUSED only).
      const liveMap = new Map<number, LiveEntry>();
      for (const m of live) {
        if (m.status === 'IN_PLAY' || m.status === 'PAUSED') {
          liveMap.set(m.id, { status: m.status, minute: m.minute ?? undefined });
        }
      }

      // Batch-read snapshots + ESPN IDs from KV.
      const [snapshotMap, espnIdMap] = await Promise.all([
        readSnapshotMap(fdMatches),
        readEspnIdMap(fdMatches),
      ]);

      const matches = buildAllCanonicalMatches(fdMatches, liveMap, snapshotMap, espnIdMap, builtAt);
      telemetry.lastBuildMs = Date.now() - start;
      console.log(
        `[Authority] REBUILT | ${matches.length} matches in ${telemetry.lastBuildMs}ms` +
        ` | snapshots=${snapshotMap.size} | espnIds=${espnIdMap.size} | live=${liveMap.size}`,
      );
      return matches;
    } finally {
      _rebuildInflight = null;
    }
  })();

  return _rebuildInflight;
}

// ---------------------------------------------------------------------------
// writeAuthorityCache
// ---------------------------------------------------------------------------

/**
 * Build the full authority cache and write it to KV.
 * Called from the cron orchestrator after bulk feed refresh (DATA-18C.1+).
 *
 * Writes:
 *   goalradar:wc:authority:v1       — TTL based on live/today/normal tier
 *   goalradar:dr:wc:authority:v1    — 7-day DR copy
 *   goalradar:authority:last-write  — audit record (10-day TTL)
 *
 * @param builtAt   ISO-8601 timestamp — passed in by caller for determinism.
 * @param source    Identifies the caller (e.g. 'cron:orchestrator').
 */
export async function writeAuthorityCache(
  builtAt: string,
  source = 'unknown',
): Promise<AuthorityCacheEnvelope> {
  const writeStart = Date.now();
  const matches    = await coldRebuild(builtAt);

  const todayUTC   = builtAt.split('T')[0];
  const liveCount  = matches.filter(m => m.state === 'live').length;
  const ttlTier    = deriveTtlTier(matches, todayUTC);
  const ttlSec     = ttlSecForTier(ttlTier);

  const envelope: AuthorityCacheEnvelope = {
    version:    1,
    builtAt,
    matchCount: matches.length,
    liveCount,
    ttlTier,
    matches,
  };

  if (KV_ENABLED) {
    const record: AuthorityWriteRecord = {
      builtAt,
      matchCount: matches.length,
      liveCount,
      ttlTier,
      durationMs: 0, // filled below after write completes
      source,
    };

    await Promise.all([
      kv.set(AUTHORITY_KEY, envelope, { ex: ttlSec }).catch((err) =>
        console.error(`[Authority] WRITE error on primary key:`, err instanceof Error ? err.message : String(err)),
      ),
      kv.set(AUTHORITY_DR_KEY, envelope, { ex: DR_TTL_SEC }).catch((err) =>
        console.error(`[Authority] WRITE error on DR key:`, err instanceof Error ? err.message : String(err)),
      ),
    ]);

    record.durationMs = Date.now() - writeStart;
    kv.set(AUTHORITY_WRITE_RECORD_KEY, record, { ex: 10 * 24 * 3_600 }).catch((err) =>
      console.error(`[Authority] WRITE error on audit record:`, err instanceof Error ? err.message : String(err)),
    );
  }

  telemetry.writeCount++;
  telemetry.lastWriteMs = Date.now() - writeStart;
  logSet(envelope, telemetry.lastWriteMs, ttlSec);

  return envelope;
}

// ---------------------------------------------------------------------------
// readAuthorityCache
// ---------------------------------------------------------------------------

/**
 * Read the authority cache from KV.
 * Fall-back chain: primary → DR → cold rebuild.
 *
 * Called by getWCAuthorityMatchesV2() in api.ts and directly by debug endpoints.
 *
 * @param builtAt      ISO-8601 timestamp passed through to cold rebuild if needed.
 * @param attribution  DATA-18C.6: optional caller identity for source attribution.
 */
/**
 * DATA-18WC: read-time freshness overlay.
 *
 * The cron-built authority cache can lag the per-match snapshots, which are built
 * on demand from FD per-match detail and therefore see a FINISHED transition before
 * the bulk feed / next cron run does. Without this overlay every surface
 * (schedule, standings, bracket) shows a match as still scheduled while its match
 * page already shows FULL TIME — the exact Group-F desync reported.
 *
 * This promotes — forward-only — any match whose kickoff has passed but the cache
 * still calls 'scheduled'/'live', using the per-match snapshot (→ finished + score
 * + events) and the live cache (→ live). Bounded: only past-kickoff non-final
 * matches are probed (one mget + one live read), so the hot read path stays cheap.
 */
async function overlayFreshState(matches: CanonicalMatch[], builtAt: string): Promise<CanonicalMatch[]> {
  if (!KV_ENABLED) return matches;
  const nowMs = new Date(builtAt).getTime();
  const candidates = matches.filter(
    (m) => (m.state === 'scheduled' || m.state === 'live') && new Date(m.utcDate).getTime() <= nowMs,
  );
  if (candidates.length === 0) return matches;

  const { getWCLiveMatches } = await import('./api');
  const [snapshotMap, liveResult] = await Promise.all([
    readSnapshotMap(candidates),
    getWCLiveMatches().catch(() => ({ matches: [] as Match[] })),
  ]);
  const liveMinute = new Map<number, number | undefined>();
  for (const m of liveResult.matches) {
    if (m.status === 'IN_PLAY' || m.status === 'PAUSED') liveMinute.set(m.id, m.minute ?? undefined);
  }

  const candidateIds = new Set(candidates.map((m) => m.id));
  let promoted = 0;
  const out = matches.map((m) => {
    if (!candidateIds.has(m.id)) return m;
    const snap = snapshotMap.get(m.id);
    if (snap && snap.match.status === 'FINISHED' && m.state !== 'finished') {
      promoted++;
      const s = snap.match.score;
      return {
        ...m,
        state:         'finished' as const,
        minute:        undefined,
        score:         (s?.fullTime?.home != null && s?.fullTime?.away != null) ? s : m.score,
        goals:         snap.match.goals         ?? m.goals,
        cards:         snap.match.bookings      ?? m.cards,
        substitutions: snap.match.substitutions ?? m.substitutions,
        lastUpdated:   new Date(Math.max(new Date(m.lastUpdated).getTime(), snap.generatedAt)).toISOString(),
      };
    }
    if (liveMinute.has(m.id) && m.state === 'scheduled') {
      promoted++;
      return { ...m, state: 'live' as const, minute: liveMinute.get(m.id) };
    }
    return m;
  });
  if (promoted > 0) {
    console.log(`[Authority] FRESH-OVERLAY | promoted ${promoted}/${candidates.length} stale match(es) via snapshot/live`);
  }
  return out;
}

export async function readAuthorityCache(
  builtAt:      string,
  attribution?: import('./authority-telemetry').AuthorityReadAttribution,
): Promise<CanonicalMatch[]> {
  const _readStart = Date.now();

  // INC-WC-DATA-001: a served envelope may still contain the former A2 static
  // seed (negative synthetic ids) persisted in KV/DR (7-day TTL). Real provider
  // matches have positive ids; drop synthetic so a poisoned / seed-only envelope
  // resolves to an EMPTY (honest "unavailable") authority instead of rendering
  // the synthetic pre-draw tournament. Also future-proofs against re-seeding.
  const realOnly = (ms: CanonicalMatch[]): CanonicalMatch[] => ms.filter((m) => m.id > 0);

  // 2026-12-03 (INC KV suspension): page-safe reads honour the KV breaker.
  if (KV_ENABLED && !kvBreakerOpen()) {
    // ── 1. Primary key ────────────────────────────────────────────────────
    try {
      const envelope = await kv.get<AuthorityCacheEnvelope>(AUTHORITY_KEY);
      if (envelope !== null && envelope.version === 1 && Array.isArray(envelope.matches)) {
        telemetry.hits++;
        logHit('primary', envelope);
        recordAuthorityRead('primary', Date.now() - _readStart, builtAt, attribution); // fire-and-forget
        return overlayFreshState(realOnly(envelope.matches), builtAt);
      }
    } catch (err) {
      console.error(
        `[Authority] primary read error:`,
        err instanceof Error ? err.message : String(err),
      );
      tripKvBreaker(err);
    }

    // ── 2. DR key ─────────────────────────────────────────────────────────
    if (!kvBreakerOpen()) try {
      const drEnvelope = await kv.get<AuthorityCacheEnvelope>(AUTHORITY_DR_KEY);
      if (drEnvelope !== null && drEnvelope.version === 1 && Array.isArray(drEnvelope.matches)) {
        // WC-LIVE-STATE: if the DR cache has live matches and is older than
        // DR_LIVE_STALE_MAX_MS, fall through to cold rebuild. Returning stale
        // 'live' state would cause the hub to show finished matches as LIVE
        // during orchestrator cron gaps.
        if (drEnvelope.liveCount > 0) {
          const drAgeMs = Date.now() - new Date(drEnvelope.builtAt).getTime();
          if (drAgeMs > DR_LIVE_STALE_MAX_MS) {
            console.warn(
              `[Authority] DR stale for live tier | age=${Math.ceil(drAgeMs / 1000)}s | liveCount=${drEnvelope.liveCount}` +
              ` | forcing cold rebuild to avoid stale live-state`,
            );
            // fall through to cold rebuild
          } else {
            telemetry.drHits++;
            logHit('dr', drEnvelope);
            recordAuthorityRead('dr', Date.now() - _readStart, builtAt, attribution); // fire-and-forget
            return overlayFreshState(realOnly(drEnvelope.matches), builtAt);
          }
        } else {
          telemetry.drHits++;
          logHit('dr', drEnvelope);
          recordAuthorityRead('dr', Date.now() - _readStart, builtAt, attribution); // fire-and-forget
          return overlayFreshState(realOnly(drEnvelope.matches), builtAt);
        }
      }
    } catch (err) {
      console.error(
        `[Authority] DR read error:`,
        err instanceof Error ? err.message : String(err),
      );
      tripKvBreaker(err);
    }
  }

  // ── 3. Cold rebuild ────────────────────────────────────────────────────
  const matches = realOnly(await coldRebuild(builtAt));
  recordAuthorityRead('cold', Date.now() - _readStart, builtAt, attribution); // fire-and-forget

  // Write-back: cache the cold-rebuild result to primary KV so subsequent
  // reads within the TTL window are served from primary instead of triggering
  // another cold rebuild (thundering-herd guard for orchestrator-down scenarios).
  if (KV_ENABLED && !kvBreakerOpen()) {
    const todayUTC = builtAt.split('T')[0];
    const liveCount = matches.filter(m => m.state === 'live').length;
    const ttlTier   = deriveTtlTier(matches, todayUTC);
    const ttlSec    = ttlSecForTier(ttlTier);
    const envelope: AuthorityCacheEnvelope = {
      version: 1, builtAt, matchCount: matches.length, liveCount, ttlTier, matches,
    };
    // Fire-and-forget — do not block the return value.
    kv.set(AUTHORITY_KEY, envelope, { ex: ttlSec }).catch((err) =>
      console.error('[Authority] write-back error after cold rebuild:', err instanceof Error ? err.message : String(err)),
    );
    console.log(
      `[Authority] WRITE-BACK | ${AUTHORITY_KEY} | ${matches.length} matches | ttl=${ttlSec}s | live=${liveCount}`,
    );
  }

  return matches;
}

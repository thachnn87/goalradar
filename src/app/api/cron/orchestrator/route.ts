/**
 * GET /api/cron/orchestrator
 *
 * Single orchestrator that replaces three separate cron jobs:
 *   /api/refresh/wc-fixtures   (deprecated)
 *   /api/refresh/standings     (deprecated)
 *   /api/cron/prewarm-worldcup (deprecated)
 *
 * All provider tasks run sequentially — never concurrent — so the global
 * football-data.org rate limiter (7 s / request) is never burst-triggered.
 *
 * Auth: Authorization: Bearer <CRON_SECRET>
 * Schedule: configured externally (GitHub Actions orchestrator-cron.yml; optional
 * UptimeRobot monitor; a query-string secret is accepted only while the owner sets
 * CRON_ALLOW_QUERY_SECRET=true — see ADR-011). See docs/ORCHESTRATOR_DURABILITY.md.
 *
 * ORCH-001 durability:
 *   - explicit maxDuration (300 s) + an internal run budget that stops STARTING
 *     work early enough to record results and respond before the platform limit;
 *   - an ownership-aware KV run lock (fail-closed) prevents overlapping runs;
 *   - every task reports OK / SKIPPED / FAILED / DEGRADED with a stable reason;
 *   - the run reports an overall outcome derived from task results
 *     (SUCCESS / PARTIAL / FAILED / SKIPPED), independent of the HTTP status.
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  refreshEndpoint,
  refreshLiveMatches,
  extractTeamIdsFromStandings,
  isAuthorizedExternalRequest,
  savePrewarmRecord,
  type RefreshResult,
  type PrewarmRecord,
} from '@/lib/refresh';
import { prewarmWorldCup, type WorldCupPrewarmResult } from '@/lib/prewarm/worldcup';
import { readRateSafeFromKV, isRateSafeModeActive, getRateSafeState, readEndpointBlocksFromKV } from '@/lib/rate-safe';
import { resultsWindow } from '@/lib/match-feed-policy';
import { COMPETITIONS } from '@/lib/types';
import { revalidateWCPaths, type RevalidationRecord } from '@/lib/revalidation';
import { recordCronRun }                             from '@/lib/cron-recorder';
import { enterProviderDeadline }                     from '@/lib/provider-deadline';
import { writeAuthorityCache, type AuthorityCacheEnvelope } from '@/lib/authority-cache';
import { WC_2026_HISTORICAL_AVAILABLE }               from '@/lib/wc-frozen';
import {
  acquireRunLock,
  verifyRunLock,
  releaseRunLock,
  type RunLock,
  type VerifyResult,
} from '@/lib/cron-run-lock';
import {
  RunBudget,
  runIsolatedTask,
  skippedTask,
  refreshOutcomeFields,
  deriveRunOutcome,
  unsatisfiedCritical,
  toPrewarmTaskResult,
  type TaskClass,
  type TaskOutcome,
  type TaskReason,
  type RunOutcome,
} from '@/lib/orchestrator-tasks';
import { cronEnvironmentGate } from '@/lib/env-guard';

export const dynamic = 'force-dynamic';

// ── ORCH-001: runtime limit ──────────────────────────────────────────────────
// 300 s is the maximum on Vercel Hobby (Fluid compute) and the default on Pro;
// it is also the value already deployed by other routes in this project. It is
// a CEILING the platform enforces (504 FUNCTION_INVOCATION_TIMEOUT), not a
// guarantee that a scheduler calls this route. Must stay a literal (Next.js
// reads it statically) and equal ORCHESTRATOR_LIMITS.maxDurationSec.
export const maxDuration = 300;

/**
 * Run-time limits (exported so tests can assert the invariants).
 *   lockTtlSec            > maxDurationSec, so a live run never loses its lock;
 *                           a killed run's lock self-expires ≤ 60 s after the kill.
 *   finaliseReserveMs     time kept back for recording + response.
 *   criticalReserveMs     min time left to START a critical provider task
 *                           (7 s limiter slot + 10 s fetch timeout + margin).
 *   nonCriticalReserveMs  min time left to START a non-critical provider task —
 *                           also keeps room for the post phases below.
 *   seedReserveMs         min time left to start WC seeding (≤ 6 provider calls).
 *   kvPhaseReserveMs      min time left to start a KV/ISR-only phase.
 */
export const ORCHESTRATOR_LIMITS = {
  maxDurationSec:       300,
  lockTtlSec:           360,
  finaliseReserveMs:    20_000,
  criticalReserveMs:    20_000,
  nonCriticalReserveMs: 80_000,
  seedReserveMs:        45_000,
  kvPhaseReserveMs:     10_000,
} as const;

const RUN_LOCK_JOB = 'orchestrator';

/** WC data tasks whose success triggers ISR revalidation (DATA-9). */
const WC_DATA_TASK_LABELS: ReadonlySet<string> = new Set([
  'wc-all-matches', 'wc-upcoming', 'wc-finished', 'wc-recent', 'standings-wc',
]);

// SWR timing constants — must stay in sync with SWR.* in src/lib/kv-cache.ts.
// Duplicated here to keep the orchestrator self-contained and avoid
// importing the full kv-cache module (which pulls in @vercel/kv at build time).
const WC_FRESH        = 21_600; // 6 h   — SWR.WC.fresh
const WC_STALE        = 43_200; // 12 h  — SWR.WC.stale
const FIXTURES_FRESH  =    900; // 15 min — SWR.FIXTURES.fresh
const FIXTURES_STALE  =  1_800; // 30 min — SWR.FIXTURES.stale
const STANDINGS_FRESH =  3_600; // 1 h   — SWR.STANDINGS.fresh
const STANDINGS_STALE =  7_200; // 2 h   — SWR.STANDINGS.stale

// ── PERF-6 Phase 3: minimum refresh intervals (skip-if-fresh guard) ──────────
// refreshEndpoint() checks KV entry age before calling the provider.  If the
// data is younger than MIN_* seconds the task is logged as SKIP-FRESH and no
// provider call is made.  This eliminates redundant fetches when the cron fires
// more often than the underlying data changes.
//
//   WC fixtures  → skip if < 30 min old  (spec: max every 30 min)
//   Standings    → skip if < 30 min old  (spec: max every 30 min)
//   Today matches → skip if < 55 s old   (near-real-time; freshSec=60)
//   Live matches → NOT throttled (live data must always refresh)
const WC_MIN_INTERVAL_SEC        = 1_800; // 30 min
const STANDINGS_MIN_INTERVAL_SEC = 1_800; // 30 min
const TODAY_MIN_INTERVAL_SEC     =    55; // ~1 min

// DEP-0 A1: today's cross-competition feed. The scheduler cadence is 15 min
// (.github/workflows/orchestrator-cron.yml), so the previous 120 s KV TTL left
// the key missing for ~13 of every 15 minutes. KV TTL now spans the cadence
// plus two missed runs (3 × 15 min); "fresh" equals one cadence. A 26 h DR copy
// is written by refreshEndpoint (match-feed-policy.ts drTtlSec('today')).
export const TODAY_FEED_CADENCE_SEC = 900;                         // */15 cron
export const TODAY_FRESH_SEC        = TODAY_FEED_CADENCE_SEC;      // 15 min
export const TODAY_STALE_SEC        = TODAY_FEED_CADENCE_SEC * 3;  // 45 min KV TTL

// ── Phase 4: Team detail constants ──────────────────────────────────────────
// Team detail data (name, crest, venue, coach) rarely changes — 6 h TTL is safe.
// Rate math: football-data.org ≤10 req/min (7 s/req enforced by rate limiter).
// TEAM_MAX_CALLS_PER_RUN × 7 s = 175 s. ORCH-001: the run budget additionally
// stops team calls early when the remaining time is needed for post phases.
// Cold start: up to ~168 teams queued; warms fully across several cron runs.
const TEAM_FRESH             =  6 * 3_600; // 6 h
const TEAM_STALE             = 24 * 3_600; // 24 h — KV TTL
const TEAM_MIN_INTERVAL_SEC  =  6 * 3_600; // 6 h — skip if refreshed within 6 h
const TEAM_MAX_CALLS_PER_RUN =         25; // max provider calls per run (cold-start guard)

const CALLER = 'cron/orchestrator';

// ---------------------------------------------------------------------------
// Task list
// ---------------------------------------------------------------------------

type OrchestratorTask = {
  label:    string;
  /** ORCH-001: critical = league standings, current fixtures/results, live. */
  critical: boolean;
  run:      () => Promise<RefreshResult>;
  /** Batch 1: when set, the task is recorded as SKIPPED with this reason and never run. */
  skip?:    TaskReason;
};

/**
 * Batch 1: run scope.
 *   full — every phase (scheduled every 15 min).
 *   live — only today + live feeds (frequent; ?scope=live). No team, seed,
 *          authority or revalidation phases.
 */
export type OrchestratorScope = 'full' | 'live';

// Batch 1: league fixture/result feeds (DEP-2). Readers: getUpcomingMatchesCached
// / getRecentMatchesCached (api.ts) — keys must match exactly.
const LEAGUE_UPCOMING_FRESH        =  6 * 3_600; // 6 h
const LEAGUE_UPCOMING_STALE        = 24 * 3_600; // KV TTL; 7 d DR (match-feed-policy)
const LEAGUE_UPCOMING_MIN_INTERVAL =  6 * 3_600;
const LEAGUE_RECENT_FRESH          =      3_600; // 1 h
const LEAGUE_RECENT_STALE          = 26 * 3_600; // date-scoped key; 26 h DR
const LEAGUE_RECENT_MIN_INTERVAL   =      3_600;

/**
 * Builds the ordered list of tasks for one orchestrator run.
 * Date-scoped endpoints are computed fresh on each invocation.
 *
 * Task order (P1-STANDINGS-ISO — live league standings isolation):
 *   Phase A — LIVE LEAGUE STANDINGS (6: PL, PD, BL1, SA, FL1, CL)   ← FIRST   [critical]
 *   Phase B — Cross-competition today + live (2)                              [critical]
 *   Phase C — WC live provider tasks (4 fixtures + WC standings)              [non-critical]
 *   Phase D — Team enrichment (in the GET handler, after this list)           [non-critical]
 *
 * Rationale: the GLOBAL rate-safe latch (rate-safe.ts) is tripped by any
 * provider 403/429/timeout and then skips every *subsequent* task in the run.
 * Running the six live league standings FIRST guarantees a WC or team provider
 * failure — which happens in Phase C/D — can never rob the leagues of their
 * refresh opportunity in the same run. This does NOT change rate-safe behavior,
 * task definitions, provider calls, or failover — only execution order.
 *
 * ORCH-001 classification: WC-2026 is ARCHIVED and public WC surfaces are served
 * from the frozen dataset (wc-frozen gate), so the Phase C WC provider tasks are
 * non-critical. Exported so orchestrator-order tests can assert the invariants.
 *
 * DEP-0.1 (F4): date-scoped keys (today, WC recent window) are derived INSIDE
 * each task, from one reading of `clock` taken when the task runs, and that
 * same instant is handed to refreshEndpoint (which pins the provider query to
 * the key's dates). A run that starts before UTC midnight and reaches the task
 * after it refreshes the new day's key — never yesterday's payload under
 * today's key, and no spurious window_mismatch failure. `clock` is injected
 * (no global mutable clock); production passes Date.now.
 */
export function buildTasks(clock: () => number = Date.now, scope: OrchestratorScope = 'full'): OrchestratorTask[] {
  const day = (ms: number) => new Date(ms).toISOString().split('T')[0];
  const leagues = COMPETITIONS.filter(({ code }) => code !== 'WC');
  const wcArchivedSkip = WC_2026_HISTORICAL_AVAILABLE ? { skip: 'wc_archived_frozen' as const } : {};

  // Batch 1: per-league upcoming fixtures and recent results (previously no
  // cron writer → league fixtures/results pages were empty in production).
  const leagueFeedTasks: OrchestratorTask[] = leagues.flatMap(({ code }) => [
    {
      label:    `upcoming-${code.toLowerCase()}`,
      critical: true,
      run:      () => refreshEndpoint(
        `/competitions/${code}/matches?status=SCHEDULED,TIMED`,
        LEAGUE_UPCOMING_FRESH,
        LEAGUE_UPCOMING_STALE,
        { minIntervalSec: LEAGUE_UPCOMING_MIN_INTERVAL, caller: CALLER },
      ),
    },
    {
      label:    `recent-${code.toLowerCase()}`,
      critical: true,
      run:      () => {
        const nowMs = clock();
        const w = resultsWindow(nowMs);
        return refreshEndpoint(
          `/competitions/${code}/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`,
          LEAGUE_RECENT_FRESH,
          LEAGUE_RECENT_STALE,
          { minIntervalSec: LEAGUE_RECENT_MIN_INTERVAL, caller: CALLER, nowMs },
        );
      },
    },
  ]);

  // Shared standings task definition — identical shape for league and WC codes.
  // PERF-6: standings skip if already refreshed within 30 min.
  const standingsTask = (code: string, critical: boolean): OrchestratorTask => ({
    label: `standings-${code.toLowerCase()}`,
    critical,
    run:   () => refreshEndpoint(
      `/competitions/${code}/standings`,
      STANDINGS_FRESH,
      STANDINGS_STALE,
      { minIntervalSec: STANDINGS_MIN_INTERVAL_SEC, caller: CALLER },
    ),
  });

  const todayAndLive = (): OrchestratorTask[] => [
    {
      label:    'today-matches',
      critical: true,
      run:      () => {
        const nowMs = clock();
        const today = day(nowMs);
        return refreshEndpoint(
          `/matches?dateFrom=${today}&dateTo=${today}`,
          TODAY_FRESH_SEC,
          TODAY_STALE_SEC,
          { minIntervalSec: TODAY_MIN_INTERVAL_SEC, caller: CALLER, nowMs },
        );
      },
    },
    { label: 'live-matches', critical: true, run: refreshLiveMatches },
  ];

  if (scope === 'live') return todayAndLive();

  return [
    // ── Phase A: LIVE LEAGUE STANDINGS (PL, PD, BL1, SA, FL1, CL) ──────────────
    // Runs first. Since Batch 1 a 403/timeout blocks only its own endpoint and
    // only a 429 trips the global latch; the ordering remains a cheap safeguard.
    ...leagues.map(({ code }) => standingsTask(code, true)),

    // ── Phase B: Cross-competition today + live (also the whole scope=live run) ─
    // DEP-0 A1: today fresh = one cadence, KV TTL 45 min, 26 h DR. Live writes
    // goalradar:live:matches (Batch 1: 30-min TTL; readers judge fetchedAt).
    ...todayAndLive(),

    // ── Phase B2 (Batch 1): league upcoming fixtures + recent results ─────────
    // Recovery 2026-11-30: CRITICAL. Fixtures and Results are P0 pages, so a run
    // that did not refresh them must not report SUCCESS. Each task still runs in
    // isolation (one league failing never stops another) and keeps its
    // skip-if-fresh guard and last-known-good DR copy.
    ...leagueFeedTasks,

    // ── Phase C: WC live provider tasks ───────────────────────────────────────
    // Frozen WC pages are served independently of these (wc-frozen gate), so a WC
    // provider failure here is non-fatal to public WC surfaces AND — thanks to the
    // Phase-A ordering above — cannot starve the live league standings.
    // PERF-6: minIntervalSec guards prevent re-fetching data still inside the
    // 30-min freshness window even though the cron fires more often.
    // Rebuild (2026-11-28): while WC-2026 is archived, NO public page or required
    // pipeline reads these feeds (pages, bracket VM and round pages all read the
    // frozen dataset; only authenticated diagnostics do), so they are not
    // requested: ~5 provider calls × 7 s of the 300 s budget go to league data.
    // Removing the frozen dataset re-enables them automatically.
    {
      label:    'wc-all-matches',
      critical: false,
      ...wcArchivedSkip,
      run:      () => refreshEndpoint('/competitions/WC/matches', WC_FRESH, WC_STALE,
        { minIntervalSec: WC_MIN_INTERVAL_SEC, caller: CALLER }),
    },
    {
      label:    'wc-upcoming',
      critical: false,
      ...wcArchivedSkip,
      run:      () => refreshEndpoint(
        '/competitions/WC/matches?status=SCHEDULED,TIMED',
        FIXTURES_FRESH,
        FIXTURES_STALE,
        { minIntervalSec: WC_MIN_INTERVAL_SEC, caller: CALLER },
      ),
    },
    {
      label:    'wc-finished',
      critical: false,
      ...wcArchivedSkip,
      // DATA-16D: use WC_STALE (12 h) as KV TTL — finished results never change,
      // so a long stale window prevents the "No results" gap when the cron is delayed.
      // freshSec stays at FIXTURES_FRESH (15 min) so the SWR trigger still fires on reads.
      run:      () => refreshEndpoint(
        '/competitions/WC/matches?status=FINISHED',
        FIXTURES_FRESH,
        WC_STALE,
        { minIntervalSec: WC_MIN_INTERVAL_SEC, caller: CALLER },
      ),
    },
    {
      label:    'wc-recent',
      critical: false,
      ...wcArchivedSkip,
      run:      () => {
        const nowMs = clock();
        return refreshEndpoint(
          `/competitions/WC/matches?dateFrom=${day(nowMs - 30 * 86_400_000)}&dateTo=${day(nowMs)}`,
          FIXTURES_FRESH,
          FIXTURES_STALE,
          { minIntervalSec: WC_MIN_INTERVAL_SEC, caller: CALLER, nowMs },
        );
      },
    },
    // Batch 1: WC standings while archived — no consumer (archive pages use the
    // frozen dataset) and football-data answers 403 for WC standings on this
    // plan (api.ts getStandingsCached note). Never requested while archived.
    WC_2026_HISTORICAL_AVAILABLE
      ? { ...standingsTask('WC', false), skip: 'wc_archived_frozen' as const }
      : standingsTask('WC', false),
  ];
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

function outcomeHeaders(outcome: RunOutcome): HeadersInit {
  return { 'x-goalradar-outcome': outcome };
}

export async function GET(req: NextRequest) {
  if (!isAuthorizedExternalRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Batch 6: Preview isolation — no scheduled work on a Preview deployment unless
  // explicitly enabled, and never against a KV database not marked "preview".
  const envGate = await cronEnvironmentGate();
  if (!envGate.ok) {
    return NextResponse.json(
      { job: 'orchestrator', outcome: 'SKIPPED', reason: envGate.reason, timestamp: new Date().toISOString() },
      { status: 200, headers: { 'x-goalradar-outcome': 'SKIPPED' } },
    );
  }

  // Capture auth method for the run record
  const triggeredBy: PrewarmRecord['triggeredBy'] =
    req.headers.get('authorization')?.startsWith('Bearer ') ? 'header'
    : new URL(req.url).searchParams.has('secret')            ? 'queryparam'
    : 'unknown';
  const triggerSource =
    triggeredBy === 'header'       ? 'github-actions' as const
    : triggeredBy === 'queryparam' ? 'queryparam' as const
    : 'unknown' as const;

  // ── ORCH-001: run lock (fail-closed) ──────────────────────────────────────
  const acq = await acquireRunLock(RUN_LOCK_JOB, ORCHESTRATOR_LIMITS.lockTtlSec);

  if (acq.status === 'held') {
    // Another run is in progress — a duplicate trigger is expected (GitHub
    // schedule + UptimeRobot + manual). Not an error; nothing is recorded so the
    // active run's records are not overwritten.
    return NextResponse.json({
      job:       'orchestrator',
      outcome:   'SKIPPED',
      reason:    'lock_held',
      lock:      { key: acq.key, holder: acq.holder },
      timestamp: new Date().toISOString(),
    }, { status: 200, headers: outcomeHeaders('SKIPPED') });
  }

  if (acq.status === 'unavailable') {
    // Lock state cannot be verified → do NOT run (no second concurrency
    // guarantee exists on this platform). 503 so schedulers surface it.
    await recordCronRun('orchestrator', 0, 'error', triggerSource, { outcome: 'SKIPPED' });
    return NextResponse.json({
      job:       'orchestrator',
      outcome:   'SKIPPED',
      reason:    'lock_unavailable',
      lock:      { key: acq.key, cause: acq.reason, ...(acq.error ? { error: acq.error } : {}) },
      timestamp: new Date().toISOString(),
    }, { status: 503, headers: outcomeHeaders('SKIPPED') });
  }

  const lock = acq.lock;
  // Batch 1: ?scope=live runs only the today + live feeds (frequent schedule).
  const scope: OrchestratorScope = new URL(req.url).searchParams.get('scope') === 'live' ? 'live' : 'full';
  try {
    return await runOrchestrator(lock, triggeredBy, triggerSource, scope);
  } catch (err) {
    // Defensive: runOrchestrator isolates every task, so reaching here means an
    // unexpected bug in the orchestration code itself.
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Cron] orchestrator: unexpected exception', msg);
    await recordCronRun('orchestrator', Date.now() - lock.acquiredAt, 'error', triggerSource,
      { outcome: 'FAILED', runId: lock.runId });
    return NextResponse.json({
      job: 'orchestrator', runId: lock.runId, outcome: 'FAILED', reason: 'exception', error: msg,
      timestamp: new Date().toISOString(),
    }, { status: 500, headers: outcomeHeaders('FAILED') });
  } finally {
    await releaseRunLock(lock);
  }
}

async function runOrchestrator(
  lock:          RunLock,
  triggeredBy:   PrewarmRecord['triggeredBy'],
  triggerSource: 'github-actions' | 'queryparam' | 'unknown',
  scope:         OrchestratorScope = 'full',
): Promise<NextResponse> {
  const jobName = scope === 'live' ? 'orchestrator-live' : 'orchestrator';
  const L       = ORCHESTRATOR_LIMITS;
  const budget  = new RunBudget(L.maxDurationSec * 1_000, L.finaliseReserveMs);
  const started = budget.startedAt;
  // DEP-0 B1: provider retries (Retry-After sleeps) in this run must finish
  // before the run's safe deadline — never sleep past maxDuration.
  enterProviderDeadline(budget.deadline);
  console.log(`[Cron] orchestrator started | runId=${lock.runId} | scope=${scope}`);

  // ── RATE-SAFE MODE: sync in-process flag from KV before any provider calls ─
  // This picks up 429/403 events that fired in OTHER serverless instances since
  // the last time this process ran.  Zero-I/O checks within the run use the
  // synced in-process flag — no per-task KV reads needed.
  const rateSafeState = await readRateSafeFromKV();
  if (rateSafeState) {
    const expiresIn = Math.round((rateSafeState.expiresAt - Date.now()) / 1000);
    console.warn(
      `[Cron] orchestrator: RATE-SAFE mode active | reason=${rateSafeState.reason}` +
      ` | expiresIn=${expiresIn}s | provider refresh tasks will be skipped (live-matches exempt)`,
    );
  }

  // Batch 1: endpoint blocks (403 / timeout) recorded by other instances.
  const blocked = await readEndpointBlocksFromKV();
  if (blocked > 0) console.warn(`[Cron] orchestrator: ${blocked} endpoint(s) blocked — only those are skipped`);

  const tasks = buildTasks(Date.now, scope);
  const refreshResults: RefreshResult[] = [];
  const outcomes:       TaskOutcome[]   = [];

  // ── Phases A–C: one isolated task at a time ─────────────────────────────────
  for (const task of tasks) {
    const cls: TaskClass = task.critical ? 'critical' : 'non-critical';
    const reserve        = task.critical ? L.criticalReserveMs : L.nonCriticalReserveMs;
    if (task.skip) {
      outcomes.push(skippedTask(task.label, cls, task.skip));
      continue;
    }
    console.log(`[QUEUE] orchestrator | running ${task.label}`);
    const o = await runIsolatedTask(task.label, cls, budget, reserve, async () => {
      const result = await task.run();
      refreshResults.push(result);
      return refreshOutcomeFields(result);
    });
    outcomes.push(o);
  }

  // ── Lock ownership check before the long non-critical phases ────────────────
  let lockState: VerifyResult = await verifyRunLock(lock);

  // ── Phase D: Team data (non-critical) ───────────────────────────────────────
  // Extract team IDs from standings KV entries written above, then refresh
  // stale team detail records.  minIntervalSec=6h keeps provider calls sparse;
  // TEAM_MAX_CALLS_PER_RUN and the run budget bound wall-time.
  if (scope === 'live') {
    // Batch 1: team enrichment belongs to the full run only.
  } else if (lockState !== 'owned') {
    outcomes.push(skippedTask('team-enrichment', 'non-critical', 'lock_lost'));
  } else {
    let teamIds: number[] = [];
    try {
      teamIds = await extractTeamIdsFromStandings();
    } catch (err) {
      outcomes.push({
        label: 'team-enrichment', class: 'non-critical', status: 'FAILED', reason: 'exception',
        elapsedMs: 0, error: err instanceof Error ? err.message : String(err),
      });
    }
    console.log(`[Cron] orchestrator: Phase 4 teams | ids=${teamIds.length}`);
    let teamProviderCalls = 0;
    for (let i = 0; i < teamIds.length; i++) {
      const deferred = teamIds.length - i;
      if (teamProviderCalls >= TEAM_MAX_CALLS_PER_RUN) {
        console.log(`[Cron] orchestrator: Phase 4 cap reached (${TEAM_MAX_CALLS_PER_RUN} provider calls)`);
        outcomes.push({ ...skippedTask('team-enrichment-deferred', 'non-critical', 'cap_reached'),
          error: `${deferred} team(s) deferred to next run` });
        break;
      }
      if (!budget.canStart(L.nonCriticalReserveMs)) {
        console.log(`[Cron] orchestrator: Phase 4 stopped — run budget (${budget.remainingMs()}ms left)`);
        outcomes.push({ ...skippedTask('team-enrichment-deferred', 'non-critical', 'time_budget'),
          error: `${deferred} team(s) deferred to next run` });
        break;
      }
      const id    = teamIds[i];
      const label = `team-${id}`;
      console.log(`[QUEUE] orchestrator | running ${label}`);
      const o = await runIsolatedTask(label, 'non-critical', budget, L.nonCriticalReserveMs, async () => {
        const result = await refreshEndpoint(
          `/teams/${id}`,
          TEAM_FRESH,
          TEAM_STALE,
          { minIntervalSec: TEAM_MIN_INTERVAL_SEC, caller: CALLER },
        );
        refreshResults.push(result);
        return refreshOutcomeFields(result);
      });
      outcomes.push(o);
      if (o.status !== 'SKIPPED') teamProviderCalls++;
    }
  }

  const ok      = refreshResults.filter((r) => r.status === 'ok').length;
  const skipped = refreshResults.filter((r) => r.status === 'skipped').length;
  const failed  = refreshResults.filter((r) => r.status === 'error').length;
  const elapsed = Date.now() - started;

  console.log(`[Cron] orchestrator tasks done | ok=${ok} skipped=${skipped} failed=${failed} total=${outcomes.length} | ${elapsed}ms`);

  // Post phases write shared state (snapshots, authority cache, ISR) — re-check
  // ownership so a run whose lock expired never overwrites a newer run's work.
  if (lockState === 'owned') lockState = await verifyRunLock(lock);
  const owned = lockState === 'owned';

  // ── PERF-3: Seed WC match KV entries from bulk data (non-critical) ─────────
  let seedResult: WorldCupPrewarmResult | null = null;
  const seedTask = scope === 'live'
    ? skippedTask('wc-seed', 'non-critical', 'out_of_scope')
    : WC_2026_HISTORICAL_AVAILABLE
    // Archived WC-2026: match pages read the frozen dataset; seeding per-match
    // snapshots from the provider would only spend budget (and 403s on Free).
    ? skippedTask('wc-seed', 'non-critical', 'wc_archived_frozen')
    : !owned
    ? skippedTask('wc-seed', 'non-critical', 'lock_lost')
    : await runIsolatedTask('wc-seed', 'non-critical', budget, L.seedReserveMs, async () => {
        console.log('[Cron] orchestrator: starting WC match seeding (PERF-3)');
        const r = await prewarmWorldCup();
        seedResult = r;
        console.log(
          `[Cron] orchestrator: WC seeding done | ` +
          `seededDetail=${r.seededMatchDetail} seededSnap=${r.seededSnapshots} ` +
          `coverage=${r.coveragePercent}% | ${r.durationMs}ms`,
        );
        if (r.errors.length > 0) {
          return { status: 'DEGRADED', reason: 'partial_errors', error: `${r.errors.length} seed error(s)` };
        }
        if (r.rateSafeMode && r.fetchCalls === 0 && r.seededSnapshots === 0 && r.seededMatchDetail === 0) {
          return { status: 'SKIPPED', reason: 'rate_safe' };
        }
        return { status: 'OK' };
      });
  outcomes.push(seedTask);
  const seed = seedResult as WorldCupPrewarmResult | null;

  // ── DATA-18C: Authority cache write (non-critical) ──────────────────────────
  // Default ON — disable by setting AUTHORITY_CACHE_ENABLED=false in Vercel dashboard.
  let authorityResult: AuthorityCacheEnvelope | null = null;
  const authorityTask =
    scope === 'live'
      ? skippedTask('authority-cache', 'non-critical', 'out_of_scope')
    : process.env.AUTHORITY_CACHE_ENABLED === 'false'
      ? skippedTask('authority-cache', 'non-critical', 'disabled_by_config')
    : !owned
      ? skippedTask('authority-cache', 'non-critical', 'lock_lost')
    : await runIsolatedTask('authority-cache', 'non-critical', budget, L.kvPhaseReserveMs, async () => {
        console.log('[Cron] orchestrator: writing authority cache (DATA-18C)');
        authorityResult = await writeAuthorityCache(new Date().toISOString(), 'cron:orchestrator');
        console.log(
          `[Cron] orchestrator: authority cache written | matchCount=${authorityResult.matchCount}` +
          ` liveCount=${authorityResult.liveCount} ttlTier=${authorityResult.ttlTier}`,
        );
        return { status: 'OK' };
      });
  outcomes.push(authorityTask);
  if (authorityTask.status === 'FAILED') {
    console.error('[Cron] authority cache write failed:', authorityTask.error);
  }
  const authority = authorityResult as AuthorityCacheEnvelope | null;

  // ── DATA-9: On-demand ISR revalidation (non-critical) ───────────────────────
  // Trigger only when at least one WC data task (fixtures or standings) succeeded.
  // Never triggered if all WC tasks failed — stale HTML beats incorrect HTML.
  // DEP-0.2B: never triggered while WC-2026 is archived. Every path in
  // WC_DATA_PATHS (88 pages) shows a finished tournament whose data no longer
  // changes, so an invalidation only forces an identical ISR regeneration.
  let revalidationRecord: RevalidationRecord | null = null;
  const wcTasksOk = outcomes.some((t) => t.status === 'OK' && WC_DATA_TASK_LABELS.has(t.label));
  const revalidationTask =
    scope === 'live'
      ? skippedTask('revalidation', 'non-critical', 'out_of_scope')
    : WC_2026_HISTORICAL_AVAILABLE
      ? skippedTask('revalidation', 'non-critical', 'wc_archived_frozen')
    : !wcTasksOk
      ? skippedTask('revalidation', 'non-critical', 'no_wc_task_succeeded')
    : !owned
      ? skippedTask('revalidation', 'non-critical', 'lock_lost')
    : await runIsolatedTask('revalidation', 'non-critical', budget, L.kvPhaseReserveMs, async () => {
        revalidationRecord = await revalidateWCPaths('orchestrator', triggeredBy ?? 'unknown');
        console.log(
          `[ISR] orchestrator: revalidated ${revalidationRecord.revalidated} WC paths | success=${revalidationRecord.success}`,
        );
        return revalidationRecord.success
          ? { status: 'OK' }
          : { status: 'DEGRADED', reason: 'partial_errors', ...(revalidationRecord.error ? { error: revalidationRecord.error } : {}) };
      });
  outcomes.push(revalidationTask);
  const revalidation = revalidationRecord as RevalidationRecord | null;

  // ── ORCH-001: overall outcome from task results ─────────────────────────────
  const outcome       = deriveRunOutcome(outcomes);
  const notRefreshed  = unsatisfiedCritical(outcomes);
  const totalElapsed  = Date.now() - started;
  console.log(
    `[Cron] orchestrator done | outcome=${outcome} | runId=${lock.runId} | total=${totalElapsed}ms` +
    (notRefreshed.length ? ` | criticalNotRefreshed=${notRefreshed.join(',')}` : ''),
  );

  if (owned) {
    // Standard cron recorder — powers /api/debug/cron-status. 'ok' only on SUCCESS.
    await recordCronRun(jobName, totalElapsed, outcome === 'SUCCESS' ? 'ok' : 'error', triggerSource,
      { outcome, runId: lock.runId });

    // Persist run record — backward-compatible with /api/debug/prewarm-status.
    // Full runs only: a live-scope run must not overwrite the full run's record.
    if (scope === 'full') savePrewarmRecord({
      timestamp:   new Date().toISOString(),
      elapsedMs:   totalElapsed,
      ok,
      failed,
      total:       outcomes.length,
      results:     outcomes.map(toPrewarmTaskResult),
      triggeredBy,
      seededMatches:   seed?.seededMatchDetail ?? 0,
      seededStandings: ok > 0,
      seededGroups:    ok > 0,
      seededResults:   ok > 0,
      coveragePercent: seed?.coveragePercent ?? 0,
      seedErrors:      seed?.errors ?? [],
      seedDurationMs:  seed?.durationMs ?? 0,
      priorityMatches: seed?.priorityMatches ?? 0,
      runId:   lock.runId,
      outcome,
    });
  } else {
    console.warn(`[Cron] orchestrator: lock ${lockState} — run records NOT written (a newer run owns them)`);
  }

  return NextResponse.json({
    job:      jobName,
    scope,
    runId:    lock.runId,
    outcome,
    criticalNotRefreshed: notRefreshed,
    ok,
    skipped,
    failed,
    total:    outcomes.length,
    elapsed:  `${elapsed}ms`,
    budget: {
      maxDurationSec: L.maxDurationSec,
      elapsedMs:      budget.elapsedMs(),
      remainingMs:    budget.remainingMs(),
    },
    lock: { key: lock.key, ttlSec: lock.ttlSec, ownership: lockState },
    rateSafeMode: isRateSafeModeActive()
      ? { active: true, ...getRateSafeState() }
      : { active: false },
    tasks:   outcomes,
    results: refreshResults,
    // PERF-3 + RATE-SAFE
    seed: seed ? {
      seededMatchDetail: seed.seededMatchDetail,
      seededSnapshots:   seed.seededSnapshots,
      skippedFresh:      seed.skippedFresh,
      skippedLive:       seed.skippedLive,
      totalWCMatches:    seed.totalWCMatches,
      coveragePercent:   seed.coveragePercent,
      priorityMatches:   seed.priorityMatches,
      priorityRefreshed: seed.priorityRefreshed,
      fetchCalls:        seed.fetchCalls,
      durationMs:        seed.durationMs,
      rateSafeMode:      seed.rateSafeMode,
      tierBreakdown:     seed.tierBreakdown,
      errors:            seed.errors,
    } : null,
    timestamp: new Date().toISOString(),
    // DATA-18C authority cache
    authorityCache: authority ? {
      matchCount: authority.matchCount,
      liveCount:  authority.liveCount,
      ttlTier:    authority.ttlTier,
      builtAt:    authority.builtAt,
    } : authorityTask.status === 'SKIPPED'
      ? { skipped: authorityTask.reason === 'disabled_by_config' ? 'AUTHORITY_CACHE_ENABLED=false' : authorityTask.reason }
      : { error: authorityTask.error ?? 'write failed' },
    // DATA-9
    revalidation: revalidation ? {
      success:     revalidation.success,
      revalidated: revalidation.revalidated,
      paths:       revalidation.paths,
      ...(revalidation.error ? { error: revalidation.error } : {}),
    } : revalidationTask.status === 'SKIPPED'
      ? { skipped: true, reason: revalidationTask.reason === 'no_wc_task_succeeded' ? 'no WC tasks succeeded' : revalidationTask.reason }
      : { error: revalidationTask.error ?? 'revalidation failed' },
  }, { status: 200, headers: outcomeHeaders(outcome) });
}

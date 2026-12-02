/**
 * GET /api/cron/repair-enrichment
 *
 * DATA-16 Objective 4: daily repair job.
 *
 * Scans all finished WC 2026 matches. For each match where score > 0 and
 * goals.length === 0, invalidates the snapshot so the next page load triggers
 * a fresh enrichment attempt.
 *
 * Match list is read dynamically from the FINISHED feed KV key so this job
 * stays current as the tournament progresses without manual ID list updates.
 * (DATA-18D: migrated from hardcoded array — was missing 537397 and future matches)
 *
 * Schedule: run daily via an external cron scheduler or Vercel Cron.
 * Add to your cron configuration:
 *   Path: /api/cron/repair-enrichment
 *   Schedule: 0 4 * * *  (04:00 UTC daily — outside peak hours)
 *
 * Auth: CRON_SECRET (Authorization: Bearer header only) or NODE_ENV=development
 *
 * NOTE: vercel.json is not modified per project constraint. Wire the cron
 *       schedule manually in Vercel dashboard or external scheduler.
 *
 * ORCH-001 durability: explicit maxDuration, ownership-aware KV run lock
 * (fail-closed), per-match failure reporting and an overall outcome
 * (SUCCESS / PARTIAL / FAILED / SKIPPED). See docs/ORCHESTRATOR_DURABILITY.md.
 */

import { NextRequest, NextResponse }             from 'next/server';
import { kv }                                   from '@vercel/kv';
import { espnEventKvKey }                       from '@/lib/espn-id-map';
import { invalidateMatchSnapshot }              from '@/lib/match-snapshot';
import type { MatchSnapshot }                   from '@/lib/match-snapshot';
import type { Match }                           from '@/lib/types';
import { recordCronRun, detectTriggerSource }   from '@/lib/cron-recorder';
import { acquireRunLock, releaseRunLock, type RunLock } from '@/lib/cron-run-lock';
import type { RunOutcome }                      from '@/lib/orchestrator-tasks';
import { WC_2026_HISTORICAL_AVAILABLE }         from '@/lib/wc-frozen';
import { cronEnvironmentGate } from '@/lib/env-guard';
import { isAuthorizedFor } from '@/lib/endpoint-auth';

export const dynamic = 'force-dynamic';

// ── ORCH-001: runtime limit ──────────────────────────────────────────────────
// Workload is KV-only (1 feed read + ≤104 snapshot reads + invalidations of the
// degraded ones), typically 5–15 s. 60 s matches the scheduler's curl
// --max-time 60 and is within every Vercel plan's limit. Must stay a literal.
export const maxDuration = 60;

export const REPAIR_ENRICHMENT_LIMITS = {
  maxDurationSec: 60,
  lockTtlSec:     120, // > maxDuration: a live run never loses its lock
} as const;

const RUN_LOCK_JOB      = 'repair-enrichment';
const FINISHED_FEED_KEY = 'goalradar:/competitions/WC/matches?status=FINISHED';

interface KVEntry<T> {
  data:       T;
  fetchedAt:  number;
  freshUntil: number;
}

function isAuthorized(req: NextRequest): boolean {
  if (process.env.NODE_ENV === 'development') return true;
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get('authorization');
  if (auth === `Bearer ${secret}`) return true;
  // Query-string secrets only under the CRON_ALLOW_QUERY_SECRET opt-in (ADR-011).
  return isAuthorizedFor(req, 'cron');
}

function respond(body: Record<string, unknown>, outcome: RunOutcome, status = 200): NextResponse {
  return NextResponse.json({ outcome, ...body }, { status, headers: { 'x-goalradar-outcome': outcome } });
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Batch 6: Preview isolation — no scheduled work on a Preview deployment unless
  // explicitly enabled, and never against a KV database not marked "preview".
  const envGate = await cronEnvironmentGate();
  if (!envGate.ok) {
    return NextResponse.json(
      { job: 'repair-enrichment', outcome: 'SKIPPED', reason: envGate.reason, timestamp: new Date().toISOString() },
      { status: 200, headers: { 'x-goalradar-outcome': 'SKIPPED' } },
    );
  }

  const _start        = Date.now();
  const triggerSource = detectTriggerSource(req);

  const kvEnabled =
    typeof process.env.KV_REST_API_URL   === 'string' && process.env.KV_REST_API_URL   !== '' &&
    typeof process.env.KV_REST_API_TOKEN === 'string' && process.env.KV_REST_API_TOKEN !== '';

  if (!kvEnabled) {
    await recordCronRun('repair-enrichment', Date.now() - _start, 'error', triggerSource, { outcome: 'FAILED' });
    return respond({ error: 'KV not configured' }, 'FAILED', 503);
  }

  // ── DEP-0.1 (F1): archived tournament → nothing to repair ─────────────────
  // While WC-2026 is served from the frozen dataset, archived match pages do
  // not use enrichment snapshots, so the job does no KV reads and invalidates
  // nothing. (Before DEP-0 the FINISHED feed was an empty 30-day window, so
  // the job already checked 0 matches; since DEP-0 it holds all 104.)
  if (WC_2026_HISTORICAL_AVAILABLE) {
    await recordCronRun('repair-enrichment', Date.now() - _start, 'ok', triggerSource, { outcome: 'SUCCESS' });
    return respond({ reason: 'wc_archived_frozen', checked: 0, repaired: 0 }, 'SUCCESS', 200);
  }

  // ── ORCH-001: run lock (fail-closed) ──────────────────────────────────────
  const acq = await acquireRunLock(RUN_LOCK_JOB, REPAIR_ENRICHMENT_LIMITS.lockTtlSec);
  if (acq.status === 'held') {
    return respond({ reason: 'lock_held', lock: { key: acq.key, holder: acq.holder } }, 'SKIPPED', 200);
  }
  if (acq.status === 'unavailable') {
    await recordCronRun('repair-enrichment', Date.now() - _start, 'error', triggerSource, { outcome: 'SKIPPED' });
    return respond({
      reason: 'lock_unavailable',
      lock:   { key: acq.key, cause: acq.reason, ...(acq.error ? { error: acq.error } : {}) },
    }, 'SKIPPED', 503);
  }

  const lock = acq.lock;
  try {
    return await runRepair(lock, _start, triggerSource);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[RepairEnrichment] unexpected exception', msg);
    await recordCronRun('repair-enrichment', Date.now() - _start, 'error', triggerSource,
      { outcome: 'FAILED', runId: lock.runId });
    return respond({ runId: lock.runId, reason: 'exception', error: msg }, 'FAILED', 500);
  } finally {
    await releaseRunLock(lock);
  }
}

async function runRepair(
  lock:          RunLock,
  _start:        number,
  triggerSource: ReturnType<typeof detectTriggerSource>,
): Promise<NextResponse> {
  const runId = lock.runId;

  // ── Read finished match IDs from dynamic KV feed ─────────────────────────
  const feedEntry = await kv.get<KVEntry<{ matches: Match[] }>>(FINISHED_FEED_KEY);
  if (!feedEntry) {
    await recordCronRun('repair-enrichment', Date.now() - _start, 'error', triggerSource, { outcome: 'FAILED', runId });
    return respond({
      runId,
      reason:  'feed_missing',
      error:   'FINISHED feed not in KV — cannot determine which matches to repair',
      kvKey:   FINISHED_FEED_KEY,
      hint:    'Run the WC orchestrator cron to populate the feed',
    }, 'FAILED', 503);
  }

  const finishedMatches = (feedEntry.data?.matches ?? []).filter((m) => m.status === 'FINISHED');
  const WC_FINISHED_IDS = finishedMatches.map((m) => m.id);

  // Identify degraded matches: score > 0 but goals.length === 0
  const snapshots = await Promise.allSettled(
    WC_FINISHED_IDS.map((id) => kv.get<MatchSnapshot>(`goalradar:match:${id}`)),
  );

  const degraded: number[] = [];
  const missing:  number[] = [];

  for (let i = 0; i < WC_FINISHED_IDS.length; i++) {
    const id  = WC_FINISHED_IDS[i];
    const res = snapshots[i];

    if (res.status === 'rejected' || !res.value) {
      missing.push(id);
      continue;
    }

    const match  = res.value.match;
    const ftH    = match.score?.fullTime?.home ?? 0;
    const ftA    = match.score?.fullTime?.away ?? 0;
    const goals  = match.goals?.length ?? 0;

    if (ftH + ftA > 0 && goals === 0) {
      degraded.push(id);
    }
  }

  const toRepair = [...degraded, ...missing];

  if (!toRepair.length) {
    await recordCronRun('repair-enrichment', Date.now() - _start, 'ok', triggerSource, { outcome: 'SUCCESS', runId });
    return respond({
      runId,
      repairedAt: new Date().toISOString(),
      checked:    WC_FINISHED_IDS.length,
      repaired:   0,
      degraded:   0,
      missing:    0,
      message:    'All finished WC matches are enriched.',
    }, 'SUCCESS');
  }

  // Invalidate snapshot + event cache for each degraded match.
  // invalidateMatchSnapshot already clears both keys (DATA-14B).
  // Also clear the ESPN event cache directly as a belt-and-suspenders measure.
  const repairResults = await Promise.allSettled(
    toRepair.map(async (id) => {
      await invalidateMatchSnapshot(String(id));
      // belt-and-suspenders: event cache clear (no-op if already gone)
      await kv.del(espnEventKvKey(String(id)));
      return id;
    }),
  );

  // ORCH-001: report the ACTUAL ids — index against toRepair, not the filtered array.
  const succeeded: number[] = [];
  const failed:    Array<{ id: number; error: string }> = [];
  repairResults.forEach((r, i) => {
    if (r.status === 'fulfilled') succeeded.push(r.value);
    else failed.push({ id: toRepair[i], error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
  });

  const outcome: RunOutcome =
    failed.length === 0       ? 'SUCCESS'
    : succeeded.length === 0  ? 'FAILED'
    : 'PARTIAL';

  console.log(
    `[RepairEnrichment] outcome=${outcome} runId=${runId} repaired=${succeeded.length} failed=${failed.length}` +
    ` degraded=${degraded.length} missing=${missing.length}`,
    { succeeded, failed },
  );

  await recordCronRun('repair-enrichment', Date.now() - _start, outcome === 'SUCCESS' ? 'ok' : 'error', triggerSource,
    { outcome, runId });

  return respond({
    runId,
    repairedAt:  new Date().toISOString(),
    checked:     WC_FINISHED_IDS.length,
    feedAgeHours: Math.round((Date.now() - feedEntry.fetchedAt) / 3_600_000 * 10) / 10,
    repaired:    succeeded.length,
    degraded:    degraded.length,
    missing:     missing.length,
    succeeded,
    failed:      failed.map((f) => f.id),
    failures:    failed,
    message:     `Invalidated ${succeeded.length} degraded match(es). Next page load will re-enrich.`,
  }, outcome);
}

/**
 * src/lib/cron-run-lock.ts
 *
 * ORCH-001 — ownership-aware, TTL-bounded run lock for cron route handlers.
 *
 * Why a new helper (and not the existing KV locks):
 *   The SWR / snapshot coalescing locks in kv-cache.ts and match-snapshot.ts are
 *   anonymous (`SET key '1' NX EX`) and are never released explicitly — they only
 *   expire. A cron run lock must additionally (a) identify its owner, (b) be
 *   released as soon as the run ends, and (c) never let one run release or
 *   overwrite another run's lock. This module adds exactly that on top of the
 *   SAME primitive (Upstash/Vercel KV `SET NX EX`) — no second lock system.
 *
 * Model
 *   acquire  : SET <key> <runId> NX EX <ttl>      (1 command, atomic)
 *   verify   : GET <key> === runId                (1 command, phase boundaries only)
 *   release  : EVAL compare-and-delete            (1 command, atomic; never a bare DEL)
 *   stale    : the TTL expires — no manual cleanup, no "force" path
 *
 * Failure policy: FAIL-CLOSED. When lock state cannot be verified (KV missing
 * or erroring) acquire returns 'unavailable' and the caller must NOT run. See
 * docs/ORCHESTRATOR_DURABILITY.md for the justification.
 */

import { kv } from '@vercel/kv';
import { randomUUID } from 'crypto';

export const RUN_LOCK_PREFIX = 'goalradar:lock:cron:';

/**
 * Atomic compare-and-delete. Deletes KEYS[1] only when its value equals
 * ARGV[1] (the caller's runId). Returns 1 when deleted, 0 otherwise.
 */
export const RELEASE_IF_OWNER_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

export interface RunLock {
  job:        string;
  key:        string;
  runId:      string;
  ttlSec:     number;
  acquiredAt: number; // epoch ms
}

export type AcquireResult =
  | { status: 'acquired';    lock: RunLock }
  | { status: 'held';        key: string; holder: string | null }
  | { status: 'unavailable'; key: string; reason: 'kv_not_configured' | 'kv_error'; error?: string };

export type VerifyResult  = 'owned' | 'lost' | 'unknown';
export type ReleaseResult = 'released' | 'not_owner' | 'error';

function kvConfigured(): boolean {
  // Evaluated per call (not at module load) so tests and env changes are honoured.
  const url   = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  return typeof url === 'string' && url !== '' && typeof token === 'string' && token !== '';
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function runLockKey(job: string): string {
  return `${RUN_LOCK_PREFIX}${job}`;
}

/** Unique, non-JSON run identifier: `<job>.<epochMs>.<uuid>`. */
export function newRunId(job: string, now: number = Date.now()): string {
  return `${job}.${now}.${randomUUID()}`;
}

/**
 * Try to acquire the run lock for `job`.
 *
 * - 'acquired'    → caller owns the lock and must release it in a `finally`.
 * - 'held'        → another run owns it; caller must skip (holder is best-effort).
 * - 'unavailable' → lock state cannot be verified; caller must NOT run (fail-closed).
 */
export async function acquireRunLock(
  job:    string,
  ttlSec: number,
  runId:  string = newRunId(job),
): Promise<AcquireResult> {
  const key = runLockKey(job);
  if (!kvConfigured()) {
    console.error(`[RunLock] UNAVAILABLE job=${job} | KV not configured — failing closed`);
    return { status: 'unavailable', key, reason: 'kv_not_configured' };
  }

  let res: unknown;
  try {
    res = await kv.set(key, runId, { nx: true, ex: ttlSec });
  } catch (err) {
    console.error(`[RunLock] UNAVAILABLE job=${job} | SET NX failed: ${errMsg(err)} — failing closed`);
    return { status: 'unavailable', key, reason: 'kv_error', error: errMsg(err) };
  }

  if (res === 'OK') {
    const lock: RunLock = { job, key, runId, ttlSec, acquiredAt: Date.now() };
    console.log(`[RunLock] ACQUIRED job=${job} runId=${runId} ttl=${ttlSec}s`);
    return { status: 'acquired', lock };
  }

  // NX rejected → someone else holds it. One best-effort read for observability
  // (only on contention, so it does not add a command to normal runs).
  let holder: string | null = null;
  try {
    const v = await kv.get<unknown>(key);
    holder = v == null ? null : String(v);
  } catch {
    holder = null;
  }
  console.warn(`[RunLock] HELD job=${job} | holder=${holder ?? 'unknown'} — skipping duplicate run`);
  return { status: 'held', key, holder };
}

/**
 * Confirm this run still owns its lock (e.g. TTL did not expire and a newer run
 * did not take over). Call only at phase boundaries — one GET per call.
 */
export async function verifyRunLock(lock: RunLock): Promise<VerifyResult> {
  try {
    const v = await kv.get<unknown>(lock.key);
    if (v != null && String(v) === lock.runId) return 'owned';
    console.warn(`[RunLock] LOST job=${lock.job} runId=${lock.runId} | current=${v == null ? 'none' : String(v)}`);
    return 'lost';
  } catch (err) {
    console.error(`[RunLock] VERIFY-FAILED job=${lock.job} runId=${lock.runId}: ${errMsg(err)}`);
    return 'unknown';
  }
}

/**
 * Release the lock only if this run still owns it (atomic compare-and-delete).
 * Never throws. On 'error' the TTL is the recovery mechanism.
 */
export async function releaseRunLock(lock: RunLock): Promise<ReleaseResult> {
  try {
    const deleted = await kv.eval(RELEASE_IF_OWNER_SCRIPT, [lock.key], [lock.runId]);
    if (Number(deleted) === 1) {
      console.log(`[RunLock] RELEASED job=${lock.job} runId=${lock.runId}`);
      return 'released';
    }
    console.warn(`[RunLock] NOT-OWNER job=${lock.job} runId=${lock.runId} | lock expired or taken over — left untouched`);
    return 'not_owner';
  } catch (err) {
    console.error(`[RunLock] RELEASE-FAILED job=${lock.job} runId=${lock.runId}: ${errMsg(err)} | will expire in ≤${lock.ttlSec}s`);
    return 'error';
  }
}

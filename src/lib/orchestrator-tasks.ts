/**
 * src/lib/orchestrator-tasks.ts
 *
 * ORCH-001 — task-level result model, run outcome derivation and run time
 * budget for cron orchestration. Pure module: no KV, no provider, no Next.js.
 *
 * Task status
 *   OK        task did its job (refreshed / wrote / revalidated)
 *   SKIPPED   task intentionally did not run (reason says why)
 *   FAILED    task ran and did not achieve its job (reason says why)
 *   DEGRADED  task ran and partially achieved its job
 *
 * Run outcome (derived from task results — never from the HTTP status code)
 *   SKIPPED   the run itself did not execute (lock held / lock unavailable)
 *   FAILED    at least one CRITICAL task FAILED
 *   PARTIAL   no critical task FAILED, but at least one critical task was not
 *             refreshed (rate-safe / time budget / lock lost / degraded) or at
 *             least one NON-CRITICAL task FAILED or DEGRADED
 *   SUCCESS   every critical task is OK or SKIPPED(fresh) and no non-critical
 *             task FAILED or DEGRADED
 */

import type { RefreshReason, RefreshResult, PrewarmTaskResult } from './refresh';

export type TaskStatus = 'OK' | 'SKIPPED' | 'FAILED' | 'DEGRADED';
export type TaskClass  = 'critical' | 'non-critical';
export type RunOutcome = 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'SKIPPED';

export type TaskReason =
  | RefreshReason
  | 'time_budget'          // skipped: not enough run time left to start safely
  | 'cap_reached'          // skipped: per-run provider call cap reached
  | 'lock_lost'            // skipped: this run no longer owns the run lock
  | 'disabled_by_config'   // skipped: feature flag off
  | 'no_wc_task_succeeded' // skipped: revalidation precondition not met
  | 'wc_archived_frozen'   // skipped: WC-2026 is archived — pages serve the frozen dataset (DEP-0.2B)
  | 'out_of_scope'         // skipped: not part of this run's scope (Batch 1: ?scope=live)
  | 'partial_errors';      // degraded: task completed with some errors

export interface TaskOutcome {
  label:     string;
  class:     TaskClass;
  status:    TaskStatus;
  reason?:   TaskReason;
  elapsedMs: number;
  error?:    string;
}

// ---------------------------------------------------------------------------
// Conversions
// ---------------------------------------------------------------------------

export type TaskResultFields = Omit<TaskOutcome, 'label' | 'class' | 'elapsedMs'>;

/** Status / reason / error fields for a RefreshResult (refresh.ts). */
export function refreshOutcomeFields(r: RefreshResult): TaskResultFields {
  const status: TaskStatus =
    r.status === 'ok'        ? 'OK'
    : r.status === 'skipped' ? 'SKIPPED'
    : 'FAILED';
  return {
    status,
    ...(r.reason ? { reason: r.reason } : status === 'FAILED' ? { reason: 'exception' as const } : {}),
    ...(r.error !== undefined && status !== 'SKIPPED' ? { error: r.error } : {}),
  };
}

/** Convert a RefreshResult (refresh.ts) into a TaskOutcome. */
export function fromRefreshResult(
  label:     string,
  cls:       TaskClass,
  r:         RefreshResult,
  elapsedMs: number,
): TaskOutcome {
  return { label, class: cls, elapsedMs, ...refreshOutcomeFields(r) };
}

/** Legacy 3-value status used by PrewarmRecord.results (/api/debug/prewarm-status). */
export function toLegacyStatus(s: TaskStatus): PrewarmTaskResult['status'] {
  return s === 'OK' ? 'ok' : s === 'SKIPPED' ? 'skip' : 'fail';
}

/** Legacy-compatible PrewarmTaskResult with ORCH-001 fields added. */
export function toPrewarmTaskResult(t: TaskOutcome): PrewarmTaskResult {
  return {
    label:      t.label,
    status:     toLegacyStatus(t.status),
    elapsedMs:  t.elapsedMs,
    ...(t.error !== undefined ? { error: t.error } : {}),
    taskStatus: t.status,
    critical:   t.class === 'critical',
    ...(t.reason ? { reason: t.reason } : {}),
  };
}

// ---------------------------------------------------------------------------
// Outcome derivation
// ---------------------------------------------------------------------------

/** A critical task counts as satisfied when its data is current. */
export function isCriticalSatisfied(t: TaskOutcome): boolean {
  return t.status === 'OK' || (t.status === 'SKIPPED' && t.reason === 'fresh');
}

export function deriveRunOutcome(tasks: readonly TaskOutcome[]): RunOutcome {
  const critical    = tasks.filter((t) => t.class === 'critical');
  const nonCritical = tasks.filter((t) => t.class === 'non-critical');

  if (critical.some((t) => t.status === 'FAILED')) return 'FAILED';
  if (critical.some((t) => !isCriticalSatisfied(t))) return 'PARTIAL';
  if (nonCritical.some((t) => t.status === 'FAILED' || t.status === 'DEGRADED')) return 'PARTIAL';
  return 'SUCCESS';
}

/** Labels of critical tasks whose data was NOT refreshed this run. */
export function unsatisfiedCritical(tasks: readonly TaskOutcome[]): string[] {
  return tasks.filter((t) => t.class === 'critical' && !isCriticalSatisfied(t)).map((t) => t.label);
}

// ---------------------------------------------------------------------------
// Run budget
// ---------------------------------------------------------------------------

/**
 * Wall-clock budget for one run. `deadlineMs` is when the run must stop
 * STARTING work so it can finish recording and respond before maxDuration.
 * A task may start only when at least `reserveMs` remains before the deadline.
 */
export class RunBudget {
  readonly startedAt: number;
  readonly deadline:  number;
  private readonly now: () => number;

  constructor(totalMs: number, finaliseReserveMs: number, now: () => number = Date.now) {
    this.now       = now;
    this.startedAt = now();
    this.deadline  = this.startedAt + totalMs - finaliseReserveMs;
  }

  elapsedMs(): number   { return this.now() - this.startedAt; }
  remainingMs(): number { return this.deadline - this.now(); }
  canStart(reserveMs: number): boolean { return this.remainingMs() >= reserveMs; }
}

/**
 * Run one task with budget gating and exception isolation.
 * - Not enough budget → SKIPPED(time_budget); fn is never called.
 * - fn throws        → FAILED(exception); the run continues.
 */
export async function runIsolatedTask(
  label:     string,
  cls:       TaskClass,
  budget:    RunBudget,
  reserveMs: number,
  fn:        () => Promise<TaskResultFields>,
  now:       () => number = Date.now,
): Promise<TaskOutcome> {
  if (!budget.canStart(reserveMs)) {
    return { label, class: cls, status: 'SKIPPED', reason: 'time_budget', elapsedMs: 0 };
  }
  const t0 = now();
  try {
    const r = await fn();
    return { label, class: cls, elapsedMs: now() - t0, ...r };
  } catch (err) {
    return {
      label, class: cls, status: 'FAILED', reason: 'exception',
      elapsedMs: now() - t0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function skippedTask(label: string, cls: TaskClass, reason: TaskReason): TaskOutcome {
  return { label, class: cls, status: 'SKIPPED', reason, elapsedMs: 0 };
}

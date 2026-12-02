/**
 * ORCH-001 — task result model, outcome derivation and run budget
 * (src/lib/orchestrator-tasks.ts). Pure module — no IO.
 */
import {
  deriveRunOutcome,
  unsatisfiedCritical,
  refreshOutcomeFields,
  toLegacyStatus,
  toPrewarmTaskResult,
  RunBudget,
  runIsolatedTask,
  type TaskOutcome,
} from '@/lib/orchestrator-tasks';

const t = (label: string, cls: 'critical' | 'non-critical', status: TaskOutcome['status'], reason?: TaskOutcome['reason']): TaskOutcome =>
  ({ label, class: cls, status, elapsedMs: 1, ...(reason ? { reason } : {}) });

describe('ORCH-001 overall outcome', () => {
  test('SUCCESS: all critical OK or fresh, non-critical OK/SKIPPED', () => {
    expect(deriveRunOutcome([
      t('standings-pl', 'critical', 'OK'),
      t('standings-pd', 'critical', 'SKIPPED', 'fresh'),
      t('team-1', 'non-critical', 'SKIPPED', 'fresh'),
      t('revalidation', 'non-critical', 'SKIPPED', 'no_wc_task_succeeded'),
    ])).toBe('SUCCESS');
  });

  test('PARTIAL: non-critical failure does not fail the run when critical succeeded', () => {
    expect(deriveRunOutcome([
      t('standings-pl', 'critical', 'OK'),
      t('team-9', 'non-critical', 'FAILED', 'provider_timeout'),
    ])).toBe('PARTIAL');
    expect(deriveRunOutcome([
      t('standings-pl', 'critical', 'OK'),
      t('wc-seed', 'non-critical', 'DEGRADED', 'partial_errors'),
    ])).toBe('PARTIAL');
  });

  test('PARTIAL: critical not refreshed because rate-safe / budget held it back', () => {
    const tasks = [
      t('standings-pl', 'critical', 'SKIPPED', 'rate_safe'),
      t('live-matches', 'critical', 'OK'),
      t('standings-cl', 'critical', 'SKIPPED', 'time_budget'),
    ];
    expect(deriveRunOutcome(tasks)).toBe('PARTIAL');
    expect(unsatisfiedCritical(tasks)).toEqual(['standings-pl', 'standings-cl']);
  });

  test('FAILED: any critical task failed (a 200 response is not success)', () => {
    expect(deriveRunOutcome([
      t('standings-pl', 'critical', 'OK'),
      t('standings-pd', 'critical', 'FAILED', 'provider_http_error'),
    ])).toBe('FAILED');
  });
});

describe('ORCH-001 RefreshResult → task fields', () => {
  const base = { endpoint: '/x', fetchedAt: '', freshUntil: '' };
  test('ok / skipped(fresh) / skipped(rate_safe) / error(reason) are mapped faithfully', () => {
    expect(refreshOutcomeFields({ ...base, status: 'ok' })).toEqual({ status: 'OK' });
    expect(refreshOutcomeFields({ ...base, status: 'skipped', reason: 'fresh' })).toEqual({ status: 'SKIPPED', reason: 'fresh' });
    expect(refreshOutcomeFields({ ...base, status: 'skipped', reason: 'rate_safe', error: 'rate-safe mode active' }))
      .toEqual({ status: 'SKIPPED', reason: 'rate_safe' });
    expect(refreshOutcomeFields({ ...base, status: 'error', reason: 'provider_rate_limited', error: 'x' }))
      .toEqual({ status: 'FAILED', reason: 'provider_rate_limited', error: 'x' });
  });
  test('error without reason gets the stable fallback reason "exception"', () => {
    expect(refreshOutcomeFields({ ...base, status: 'error', error: 'boom' })).toEqual({ status: 'FAILED', reason: 'exception', error: 'boom' });
  });
  test('legacy status mapping stays within ok|skip|fail', () => {
    expect(toLegacyStatus('OK')).toBe('ok');
    expect(toLegacyStatus('SKIPPED')).toBe('skip');
    expect(toLegacyStatus('FAILED')).toBe('fail');
    expect(toLegacyStatus('DEGRADED')).toBe('fail');
    expect(toPrewarmTaskResult(t('standings-pl', 'critical', 'SKIPPED', 'fresh')))
      .toEqual({ label: 'standings-pl', status: 'skip', elapsedMs: 1, taskStatus: 'SKIPPED', critical: true, reason: 'fresh' });
  });
});

describe('ORCH-001 run budget and isolation', () => {
  test('budget stops STARTING work once the reserve no longer fits', () => {
    let now = 0;
    const b = new RunBudget(300_000, 20_000, () => now);
    expect(b.remainingMs()).toBe(280_000);
    expect(b.canStart(80_000)).toBe(true);
    now = 200_001;
    expect(b.canStart(80_000)).toBe(false);
    expect(b.canStart(20_000)).toBe(true);
    now = 260_001;
    expect(b.canStart(20_000)).toBe(false);
  });

  test('task is not started when budget is exhausted → SKIPPED(time_budget)', async () => {
    let now = 0;
    const b = new RunBudget(300_000, 20_000, () => now);
    now = 279_000;
    const fn = jest.fn(async () => ({ status: 'OK' as const }));
    const r = await runIsolatedTask('team-1', 'non-critical', b, 80_000, fn, () => now);
    expect(fn).not.toHaveBeenCalled();
    expect(r).toMatchObject({ status: 'SKIPPED', reason: 'time_budget' });
  });

  test('a throwing task is isolated → FAILED(exception) with the error message', async () => {
    const b = new RunBudget(300_000, 20_000);
    const r = await runIsolatedTask('standings-pl', 'critical', b, 20_000, async () => { throw new Error('kaboom'); });
    expect(r).toMatchObject({ label: 'standings-pl', class: 'critical', status: 'FAILED', reason: 'exception', error: 'kaboom' });
  });
});

/**
 * DEP-0 Batch B — bounded provider retries (B1), semantic cron outcome gate
 * (B2) and run-lock ownership/expiry invariants (B3).
 *
 * No network (fetch stubbed), no real sleeps beyond 0 ms, no production KV.
 * NOTE: the lock tests use the in-memory fake KV. They prove the CALLER's
 * ownership logic, not that Upstash executes the Lua script identically —
 * that still needs an isolated preview-KV integration test (see
 * docs/ORCHESTRATOR_DURABILITY.md §Remaining gates).
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@/lib/rate-limiter', () => ({ footballDataLimiter: { acquire: jest.fn(async () => undefined) } }));
jest.mock('@/lib/match-perf-tracker', () => ({ recordRetry: jest.fn() }));
jest.mock('@/lib/rate-safe', () => ({
  ...jest.requireActual('@/lib/rate-safe'),
  enableRateSafeMode: jest.fn(),
  isRateSafeModeActive: jest.fn(() => false),
}));
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});

import {
  parseRetryAfterMs, retryDecision, runWithProviderDeadline, enterProviderDeadline,
  currentProviderDeadline, MAX_RETRY_WAIT_MS, RETRY_ATTEMPT_RESERVE_MS,
} from '@/lib/provider-deadline';
import { FootballDataProvider } from '@/lib/providers/football-data';
import { enableRateSafeMode } from '@/lib/rate-safe';
import { ApiUnavailableError } from '@/lib/errors';
import { RunBudget } from '@/lib/orchestrator-tasks';
import { acquireRunLock, verifyRunLock, releaseRunLock, RELEASE_IF_OWNER_SCRIPT } from '@/lib/cron-run-lock';
import { kv } from '@vercel/kv';
import type { FakeKv } from './helpers/fake-kv';

const { evaluate } = require('../../../scripts/cron-outcome-gate.cjs') as {
  evaluate: (code: string | number, body: string) => { pass: boolean; level: string; message: string };
};
const { ORCHESTRATOR_LIMITS } =
  require('@/app/api/cron/orchestrator/route') as typeof import('@/app/api/cron/orchestrator/route');

const NOW = Date.parse('2026-11-25T12:00:00Z');

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

// ─── B1 ──────────────────────────────────────────────────────────────────────
describe('B1 — Retry-After parsing', () => {
  test.each([
    ['120', 120_000],
    ['0', 0],
    ['  30 ', 30_000],
    ['99999999', 99_999_999_000],
  ])('delta-seconds %p → %p ms', (raw, ms) => expect(parseRetryAfterMs(raw, NOW)).toBe(ms));

  test('HTTP-date in the future / past', () => {
    expect(parseRetryAfterMs('Wed, 25 Nov 2026 12:00:45 GMT', NOW)).toBe(45_000);
    expect(parseRetryAfterMs('Wed, 25 Nov 2026 11:00:00 GMT', NOW)).toBe(0);
  });

  test.each([null, undefined, '', 'soon', '-5', '1.5'])('invalid %p → provider-safe default 60 s', (raw) => {
    expect(parseRetryAfterMs(raw as string | null | undefined, NOW)).toBe(60_000);
  });
});

describe('B1 — retry decision', () => {
  test('waits above the hard cap are never slept, with or without a deadline', () => {
    expect(retryDecision(MAX_RETRY_WAIT_MS + 1, NOW, null)).toEqual({ retry: false, waitMs: MAX_RETRY_WAIT_MS + 1, reason: 'wait_exceeds_cap' });
    expect(retryDecision(3_600_000, NOW, NOW + 10 * 3_600_000).retry).toBe(false);
  });
  test('retry must finish (wait + attempt reserve) before the deadline', () => {
    const deadline = NOW + 30_000 + RETRY_ATTEMPT_RESERVE_MS;
    expect(retryDecision(30_000, NOW, deadline).retry).toBe(true);
    expect(retryDecision(30_001, NOW, deadline)).toMatchObject({ retry: false, reason: 'exceeds_deadline' });
  });
  test('zero remaining budget → no retry even for a 0 ms wait', () => {
    expect(retryDecision(0, NOW, NOW)).toMatchObject({ retry: false, reason: 'exceeds_deadline' });
  });
  test('no deadline (page render) → bounded only by the cap', () => {
    expect(retryDecision(5_000, NOW, null)).toEqual({ retry: true, waitMs: 5_000 });
  });
  test('deadline is scoped per async context', async () => {
    expect(currentProviderDeadline()).toBeNull();
    await runWithProviderDeadline(123, async () => {
      await Promise.resolve();
      expect(currentProviderDeadline()).toBe(123);
    });
    expect(currentProviderDeadline()).toBeNull();
  });
  test('orchestrator deadline: any retry started under it ends before maxDuration and before lock expiry', () => {
    const L = ORCHESTRATOR_LIMITS;
    const b = new RunBudget(L.maxDurationSec * 1000, L.finaliseReserveMs, () => NOW);
    const latestEnd = b.deadline; // retryDecision guarantees now + wait + reserve ≤ deadline
    expect(latestEnd).toBeLessThan(NOW + L.maxDurationSec * 1000);
    expect(NOW + L.maxDurationSec * 1000).toBeLessThan(NOW + L.lockTtlSec * 1000);
  });
});

describe('B1 — football-data adapter honours the cap and deadline', () => {
  const ok = () => new Response(JSON.stringify({ standings: [] }), { status: 200 });
  const r429 = (retryAfter: string) => new Response('slow down', { status: 429, headers: { 'retry-after': retryAfter } });

  test('Retry-After 3600 → no sleep, immediate rate_limit, rate-safe still opened for the window', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(r429('3600'));
    const t0 = Date.now();
    await expect(new FootballDataProvider().getStandings('PL')).rejects.toMatchObject({ reason: 'rate_limit' });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(enableRateSafeMode).toHaveBeenCalledWith('rate_limit', 3_600_000);
  });

  test('Retry-After 0 with budget left → one retry that succeeds', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(r429('0')).mockResolvedValueOnce(ok());
    await expect(runWithProviderDeadline(Date.now() + 120_000, () => new FootballDataProvider().getStandings('PL')))
      .resolves.toEqual({ standings: [] });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  test('deadline already too close → no retry', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(r429('0'));
    await expect(runWithProviderDeadline(Date.now() + 5_000, () => new FootballDataProvider().getStandings('PL')))
      .rejects.toBeInstanceOf(ApiUnavailableError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('5xx retry is also refused past the deadline', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('boom', { status: 503 }));
    await expect(runWithProviderDeadline(Date.now() + 1_000, () => new FootballDataProvider().getStandings('PL')))
      .rejects.toMatchObject({ reason: 'http' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('enterProviderDeadline applies to the rest of the current async context', async () => {
    await runWithProviderDeadline(0, async () => {
      enterProviderDeadline(42);
      await Promise.resolve();
      expect(currentProviderDeadline()).toBe(42);
    });
  });
});

// ─── B2 ──────────────────────────────────────────────────────────────────────
describe('B2 — cron outcome gate', () => {
  const body = (o: Record<string, unknown>) => JSON.stringify({ job: 'orchestrator', runId: 'orchestrator.1.x', ...o });

  test('SUCCESS passes', () => expect(evaluate(200, body({ outcome: 'SUCCESS', criticalNotRefreshed: [] })).pass).toBe(true));
  test('PARTIAL with only non-critical failures passes with a warning', () => {
    const r = evaluate(200, body({ outcome: 'PARTIAL', criticalNotRefreshed: [], tasks: [{ label: 'wc-upcoming', status: 'FAILED', reason: 'provider_timeout' }] }));
    expect(r).toMatchObject({ pass: true, level: 'warning' });
    expect(r.message).toContain('wc-upcoming(provider_timeout)');
    expect(r.message).toContain('orchestrator.1.x');
  });
  test('PARTIAL with critical data not refreshed fails', () => {
    const r = evaluate(200, body({ outcome: 'PARTIAL', criticalNotRefreshed: ['standings-pl', 'today-matches'] }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('standings-pl, today-matches');
  });
  test('HTTP 200 + FAILED fails', () => expect(evaluate(200, body({ outcome: 'FAILED' })).pass).toBe(false));
  test('SKIPPED lock_held passes; SKIPPED lock_unavailable (503) fails', () => {
    expect(evaluate(200, body({ outcome: 'SKIPPED', reason: 'lock_held' })).pass).toBe(true);
    expect(evaluate(503, body({ outcome: 'SKIPPED', reason: 'lock_unavailable' })).pass).toBe(false);
  });
  test.each([
    [500, body({ outcome: 'FAILED', reason: 'exception' })],
    [401, JSON.stringify({ error: 'Unauthorized' })],
    ['000', ''],
    [200, '<html>gateway timeout</html>'],
    [200, body({ outcome: 'SOMETHING_NEW' })],
    [200, body({ outcome: 'SKIPPED', reason: 'lock_unavailable' })],
  ])('HTTP %p with unexpected body fails', (code, b) => expect(evaluate(code, b).pass).toBe(false));
});

// ─── B3 ──────────────────────────────────────────────────────────────────────
describe('B3 — run-lock ownership and expiry (fake KV; caller logic only)', () => {
  const fake = kv as unknown as FakeKv;
  let clock = NOW;
  beforeEach(() => {
    fake.reset();
    clock = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    process.env.KV_REST_API_URL = 'https://fake-kv.test';
    process.env.KV_REST_API_TOKEN = 'fake-token';
  });

  test('release script is a pure compare-and-delete on KEYS[1]/ARGV[1] (no bare DEL path)', () => {
    const s = RELEASE_IF_OWNER_SCRIPT.replace(/\s+/g, ' ');
    expect(s).toMatch(/redis\.call\(\s*["']get["']\s*,\s*KEYS\[1\]\s*\)\s*==\s*ARGV\[1\]/i);
    expect(s).toMatch(/redis\.call\(\s*["']del["']\s*,\s*KEYS\[1\]\s*\)/i);
    expect(s).toMatch(/return 0/);
  });

  test('a run that outlived its TTL sees "lost", cannot release the new owner, and the new owner keeps the lock', async () => {
    const a = await acquireRunLock('orchestrator', 360);
    if (a.status !== 'acquired') throw new Error('expected acquire');
    clock += 361_000;
    expect(await verifyRunLock(a.lock)).toBe('lost');
    const b = await acquireRunLock('orchestrator', 360);
    if (b.status !== 'acquired') throw new Error('expected second acquire');
    expect(await releaseRunLock(a.lock)).toBe('not_owner');
    expect(await verifyRunLock(b.lock)).toBe('owned');
    expect(await releaseRunLock(b.lock)).toBe('released');
  });

  test('Upstash may return the script result as a string — "1" still counts as released', async () => {
    const a = await acquireRunLock('orchestrator', 360);
    if (a.status !== 'acquired') throw new Error('expected acquire');
    fake.eval.mockImplementationOnce(async () => '1');
    expect(await releaseRunLock(a.lock)).toBe('released');
  });
});

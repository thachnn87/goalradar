/**
 * DEP-0.1 F4 (UTC-midnight key race) + F6 (extreme Retry-After).
 *
 * F4: the orchestrator derives date-scoped keys inside each task from an
 *     injected clock read at execution time, and refreshEndpoint pins the
 *     provider query to the key's own dates. No global mutable clock: the
 *     clock is a parameter; Date.now is never mocked in the F4 tests.
 * F6: a non-finite Retry-After never becomes an immediate retry.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
jest.mock('@/lib/providers/manager', () => ({
  providerManager: {
    getStandings: jest.fn(), getFixtures: jest.fn(), getResults: jest.fn(),
    getAllMatches: jest.fn(), getLiveMatches: jest.fn(), getTodayMatches: jest.fn(),
    getTeam: jest.fn(),
  },
}));
jest.mock('@/lib/rate-safe', () => ({
  ...jest.requireActual('@/lib/rate-safe'),
  isRateSafeModeActive: jest.fn(() => false),
  logRateSafeSkip: jest.fn(),
}));

process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';

import type { FakeKv } from './helpers/fake-kv';
import type { Match } from '@/lib/types';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { providerManager } = require('@/lib/providers/manager');
const refreshMod = require('@/lib/refresh') as typeof import('@/lib/refresh');
const { buildTasks } = require('@/app/api/cron/orchestrator/route') as typeof import('@/app/api/cron/orchestrator/route');
const {
  parseRetryAfterMs, retryDecision, MAX_RETRY_WAIT_MS, RETRY_ATTEMPT_RESERVE_MS,
} = require('@/lib/provider-deadline') as typeof import('@/lib/provider-deadline');

const pm = providerManager as Record<string, jest.Mock>;
const BEFORE_MIDNIGHT = Date.parse('2026-11-25T23:59:59.900Z');
const AFTER_MIDNIGHT  = Date.parse('2026-11-26T00:00:00.100Z');
const KEY_25 = '/matches?dateFrom=2026-11-25&dateTo=2026-11-25';
const KEY_26 = '/matches?dateFrom=2026-11-26&dateTo=2026-11-26';
const m = (id: number, day: string) => ({ id, utcDate: `${day}T20:00:00Z`, status: 'TIMED', lastUpdated: `${day}T10:00:00Z` }) as Match;

beforeEach(() => {
  kv.reset();
  Object.values(pm).forEach((f) => f.mockReset());
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

// ─────────────────────────────────────────────────────────────────────────────
describe('F4 — date keys are derived at task execution time (injected clock)', () => {
  const task = (tasks: ReturnType<typeof buildTasks>, label: string) => tasks.find((t) => t.label === label)!;

  test('building the task list does not read the clock', () => {
    const clock = jest.fn(() => BEFORE_MIDNIGHT);
    buildTasks(clock);
    expect(clock).not.toHaveBeenCalled();
  });

  test('run built before midnight, task executed after it → refreshes the NEW day, same instant passed down', async () => {
    let now = BEFORE_MIDNIGHT;
    const tasks = buildTasks(() => now);
    const spy = jest.spyOn(refreshMod, 'refreshEndpoint').mockResolvedValue({ endpoint: '', status: 'ok', fetchedAt: '', freshUntil: '' });
    now = AFTER_MIDNIGHT; // the run crosses UTC midnight before this task starts
    await task(tasks, 'today-matches').run();
    expect(spy).toHaveBeenCalledWith(KEY_26, expect.any(Number), expect.any(Number),
      expect.objectContaining({ nowMs: AFTER_MIDNIGHT }));
    await task(tasks, 'wc-recent').run();
    expect(spy).toHaveBeenLastCalledWith('/competitions/WC/matches?dateFrom=2026-10-27&dateTo=2026-11-26',
      expect.any(Number), expect.any(Number), expect.objectContaining({ nowMs: AFTER_MIDNIGHT }));
  });

  test('end to end: key date == fetch date == stored date; no window_mismatch failure', async () => {
    pm.getTodayMatches.mockImplementation(async (date: string) => ({ matches: [m(1, date)] }));
    let now = BEFORE_MIDNIGHT;
    const tasks = buildTasks(() => now);
    now = AFTER_MIDNIGHT;
    const r = await task(tasks, 'today-matches').run() as { status: string; reason?: string };
    expect(r.status).toBe('ok');
    expect(pm.getTodayMatches).toHaveBeenCalledWith('2026-11-26');
    const stored = kv.peek(`goalradar:${KEY_26}`) as { data: { matches: Match[] } };
    expect(stored.data.matches[0].utcDate.startsWith('2026-11-26')).toBe(true);
    expect(kv.peek(`goalradar:${KEY_25}`)).toBeNull(); // nothing written under yesterday's key
  });

  test('refreshEndpoint pins the provider query to the key date (recent window too)', async () => {
    pm.getTodayMatches.mockResolvedValue({ matches: [m(1, '2026-11-25')] });
    await refreshMod.refreshEndpoint(KEY_25, 900, 2700, { nowMs: BEFORE_MIDNIGHT });
    expect(pm.getTodayMatches).toHaveBeenCalledWith('2026-11-25');

    pm.getResults.mockResolvedValue({ matches: [] });
    await refreshMod.refreshEndpoint('/competitions/PL/matches?dateFrom=2026-10-26&dateTo=2026-11-25', 900, 2700, { nowMs: BEFORE_MIDNIGHT });
    expect(pm.getResults).toHaveBeenCalledWith('PL', { dateFrom: '2026-10-26', dateTo: '2026-11-25' });
  });

  test("a key for another day than the caller's instant is still refused — no provider call, no write", async () => {
    const r = await refreshMod.refreshEndpoint(KEY_25, 900, 2700, { nowMs: AFTER_MIDNIGHT });
    expect(r).toMatchObject({ status: 'error', reason: 'window_mismatch' });
    expect(pm.getTodayMatches).not.toHaveBeenCalled();
    expect(kv.peek(`goalradar:${KEY_25}`)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('F6 — extreme Retry-After values', () => {
  const NOW = Date.parse('2026-11-25T12:00:00Z');
  const DEADLINE = NOW + 280_000;

  test('a numeric header too long for a double parses to Infinity (not 0, not NaN)', () => {
    const huge = '9'.repeat(400);
    expect(parseRetryAfterMs(huge, NOW)).toBe(Number.POSITIVE_INFINITY);
    expect(parseRetryAfterMs('1' + '0'.repeat(320), NOW)).toBe(Number.POSITIVE_INFINITY);
  });

  test('large but finite numeric values keep their size and exceed the cap', () => {
    expect(parseRetryAfterMs('99999999999', NOW)).toBe(99_999_999_999_000);
    expect(retryDecision(parseRetryAfterMs('99999999999', NOW), NOW, null)).toMatchObject({ retry: false, reason: 'wait_exceeds_cap' });
  });

  test('non-finite waits are treated as exceeding the cap — never an immediate retry', () => {
    for (const w of [Number.POSITIVE_INFINITY, Number.NaN, parseRetryAfterMs('9'.repeat(400), NOW)]) {
      for (const deadline of [null, DEADLINE]) {
        const d = retryDecision(w, NOW, deadline);
        expect(d.retry).toBe(false);
        expect(d).toMatchObject({ reason: 'wait_exceeds_cap' });
      }
    }
  });

  test('extreme HTTP-dates: far future exceeds the cap; past → 0; unparseable → 60 s default', () => {
    expect(retryDecision(parseRetryAfterMs('Fri, 31 Dec 9999 23:59:59 GMT', NOW), NOW, null))
      .toMatchObject({ retry: false, reason: 'wait_exceeds_cap' });
    expect(parseRetryAfterMs('Thu, 01 Jan 1970 00:00:00 GMT', NOW)).toBe(0);
    expect(parseRetryAfterMs('Mon, 99 Foo 99999999 99:99:99 GMT', NOW)).toBe(60_000);
  });

  test('60 s cap and 20 s run-budget margin are preserved', () => {
    expect(MAX_RETRY_WAIT_MS).toBe(60_000);
    expect(RETRY_ATTEMPT_RESERVE_MS).toBe(20_000);
    expect(retryDecision(60_000, NOW, null)).toEqual({ retry: true, waitMs: 60_000 });
    expect(retryDecision(60_001, NOW, null)).toMatchObject({ retry: false, reason: 'wait_exceeds_cap' });
    expect(retryDecision(30_000, NOW, NOW + 50_000)).toEqual({ retry: true, waitMs: 30_000 });
    expect(retryDecision(30_001, NOW, NOW + 50_000)).toMatchObject({ retry: false, reason: 'exceeds_deadline' });
    expect(retryDecision(-5_000, NOW, null)).toEqual({ retry: true, waitMs: 0 }); // finite negative still clamps to 0
  });
});

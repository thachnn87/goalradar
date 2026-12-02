/**
 * Batch 1 — scheduled ingestion: endpoint-level failure isolation, the global
 * 429 latch, payload validation, KV failure, skip-if-fresh, live TTL and the
 * orchestrator task list (league feeds, scope=live, archived WC standings).
 *
 * Real provider manager + football-data adapter + rate-safe + refresh, with
 * global fetch stubbed and the in-memory fake KV. No network, no production KV.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@/lib/rate-limiter', () => ({ footballDataLimiter: { acquire: jest.fn(async () => undefined) } }));
jest.mock('@/lib/match-perf-tracker', () => ({ recordRetry: jest.fn(), recordSnapshotFetch: jest.fn() }));
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});

process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';
process.env.FOOTBALL_API_KEY  = 'test-fd-key'; // test-only value; fetch is stubbed

import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const rateSafe = require('@/lib/rate-safe') as typeof import('@/lib/rate-safe');
const { refreshEndpoint, refreshLiveMatches } = require('@/lib/refresh') as typeof import('@/lib/refresh');
const policy = require('@/lib/match-feed-policy') as typeof import('@/lib/match-feed-policy');
const { buildTasks } = require('@/app/api/cron/orchestrator/route') as typeof import('@/app/api/cron/orchestrator/route');

const STANDINGS_OK = {
  season: { startDate: '2026-08-14' },
  competition: { name: 'Premier League', emblem: '' },
  standings: [{ type: 'TOTAL', table: [{ position: 1, team: { id: 57, name: 'Arsenal' }, points: 30 }] }],
};
const match = (id: number, status = 'TIMED') => ({ id, utcDate: '2026-11-28T15:00:00Z', status,
  homeTeam: { id: 1, name: 'A' }, awayTeam: { id: 2, name: 'B' }, competition: { code: 'PL' }, score: { fullTime: { home: null, away: null } } });

type Responder = (url: string) => Response | Promise<Response>;
let respond: Responder;
let fetchSpy: jest.SpyInstance;
const urlsFetched = () => fetchSpy.mock.calls.map((c) => String(c[0]));
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

beforeEach(() => {
  kv.reset();
  rateSafe.clearEndpointBlocks();
  rateSafe.disableRateSafeMode();
  respond = () => json({ errors: 'unexpected request' }, 500);
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input) => respond(String(input)));
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('endpoint families', () => {
  test('date values never split a family; different feeds never share one', () => {
    const a = rateSafe.endpointFamily('/competitions/PL/matches?dateFrom=2026-10-27&dateTo=2026-11-26');
    const b = rateSafe.endpointFamily('/competitions/PL/matches?dateTo=2026-11-27&dateFrom=2026-10-28');
    expect(a).toBe(b);
    expect(rateSafe.endpointFamily('/matches?status=IN_PLAY,PAUSED'))
      .not.toBe(rateSafe.endpointFamily('/matches?dateFrom=2026-11-26&dateTo=2026-11-26'));
    expect(rateSafe.endpointFamily('/competitions/WC/standings')).not.toBe(rateSafe.endpointFamily('/competitions/PL/standings'));
  });
});

describe('403 isolation', () => {
  test('a 403 blocks only its endpoint; other endpoints still refresh; no global latch; never retried', async () => {
    respond = (url) => url.includes('/competitions/WC/standings')
      ? json({ message: 'restricted resource' }, 403)
      : json(STANDINGS_OK);

    const wc1 = await refreshEndpoint('/competitions/WC/standings', 3600, 7200);
    expect(wc1).toMatchObject({ status: 'error', reason: 'provider_forbidden' });
    expect(rateSafe.isRateSafeModeActive()).toBe(false);

    const pl = await refreshEndpoint('/competitions/PL/standings', 3600, 7200);
    expect(pl.status).toBe('ok');
    expect(kv.peek('goalradar:/competitions/PL/standings')).toMatchObject({ data: STANDINGS_OK });

    const wc2 = await refreshEndpoint('/competitions/WC/standings', 3600, 7200);
    expect(wc2).toMatchObject({ status: 'skipped', reason: 'endpoint_blocked' });
    expect(urlsFetched().filter((u) => u.includes('/competitions/WC/standings'))).toHaveLength(1); // no retry
  });

  test('blocks are persisted to KV and picked up by another instance', async () => {
    respond = () => json({}, 403);
    await refreshEndpoint('/competitions/WC/standings', 3600, 7200);
    await new Promise((r) => setImmediate(r)); // fire-and-forget KV write
    expect(kv.peek(rateSafe.ENDPOINT_BLOCKS_KV_KEY)).toEqual(
      expect.objectContaining({ '/competitions/WC/standings': expect.objectContaining({ reason: 'forbidden' }) }),
    );
    rateSafe.clearEndpointBlocks(); // simulate a fresh instance
    expect(rateSafe.getEndpointBlock('/competitions/WC/standings')).toBeNull();
    expect(await rateSafe.readEndpointBlocksFromKV()).toBe(1);
    expect(rateSafe.getEndpointBlock('/competitions/WC/standings')).toMatchObject({ reason: 'forbidden' });
  });

  test('a blocked live endpoint is skipped without a request', async () => {
    rateSafe.blockEndpoint('/matches?status=IN_PLAY,PAUSED', 'forbidden', 60_000);
    const r = await refreshLiveMatches();
    expect(r).toMatchObject({ status: 'skipped', reason: 'endpoint_blocked' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('timeout isolation', () => {
  test('an exhausted timeout blocks only that endpoint', async () => {
    respond = (url) => {
      if (url.includes('/competitions/SA/standings')) throw new DOMException('aborted', 'AbortError');
      return json(STANDINGS_OK);
    };
    const sa = await refreshEndpoint('/competitions/SA/standings', 3600, 7200);
    expect(sa).toMatchObject({ status: 'error', reason: 'provider_timeout' });
    expect(rateSafe.getEndpointBlock('/competitions/SA/standings')).toMatchObject({ reason: 'timeout' });
    expect(rateSafe.isRateSafeModeActive()).toBe(false);
    expect((await refreshEndpoint('/competitions/PD/standings', 3600, 7200)).status).toBe('ok');
  }, 15_000);
});

describe('429 — the rate limit is per key, so the latch stays global', () => {
  test('429 honours Retry-After, opens the global latch, later endpoints skip without a request', async () => {
    respond = () => json({ message: 'Too many requests' }, 429, { 'retry-after': '0' });
    const r = await refreshEndpoint('/competitions/BL1/standings', 3600, 7200);
    expect(r).toMatchObject({ status: 'error', reason: 'provider_rate_limited' });
    expect(rateSafe.isRateSafeModeActive()).toBe(true);
    const before = fetchSpy.mock.calls.length;
    const next = await refreshEndpoint('/competitions/FL1/standings', 3600, 7200);
    expect(next).toMatchObject({ status: 'skipped', reason: 'rate_safe' });
    expect(fetchSpy.mock.calls.length).toBe(before);
  });
});

describe('payload validation, KV failure, freshness', () => {
  const UPCOMING = '/competitions/PL/matches?status=SCHEDULED,TIMED';

  test('malformed league payload is never written (MAIN/DR kept)', async () => {
    kv.seed(`goalradar:${UPCOMING}`, { data: { matches: [match(1)] }, fetchedAt: Date.now() - 10 * 3600_000 });
    respond = () => json({ unexpected: true });
    const r = await refreshEndpoint(UPCOMING, 3600, 7200);
    expect(r).toMatchObject({ status: 'error', reason: 'invalid_payload' });
    expect(kv.peek(`goalradar:${UPCOMING}`)).toMatchObject({ data: { matches: [expect.objectContaining({ id: 1 })] } });
  });

  test('valid league payload → MAIN + 7-day DR last-known-good', async () => {
    respond = () => json({ matches: [match(5)], resultSet: { count: 1 } });
    const r = await refreshEndpoint(UPCOMING, 3600, 7200);
    expect(r.status).toBe('ok');
    await new Promise((res) => setImmediate(res));
    expect(kv.peek(`goalradar:dr:${UPCOMING}`)).toMatchObject({ data: { matches: [expect.objectContaining({ id: 5 })] } });
    const drCall = kv.set.mock.calls.find((c) => c[0] === `goalradar:dr:${UPCOMING}`);
    expect(drCall?.[2]).toEqual({ ex: policy.drTtlSec('upcoming') });
  });

  test('KV write failure is reported, not thrown', async () => {
    respond = () => json({ matches: [match(5)], resultSet: { count: 1 } });
    kv.failNext('set');
    const r = await refreshEndpoint(UPCOMING, 3600, 7200);
    expect(r).toMatchObject({ status: 'error', reason: 'kv_write_failed' });
  });

  test('skip-if-fresh: a young entry is not re-fetched', async () => {
    kv.seed(`goalradar:${UPCOMING}`, { data: { matches: [match(1)] }, fetchedAt: Date.now() - 60_000, freshUntil: Date.now() });
    const r = await refreshEndpoint(UPCOMING, 3600, 7200, { minIntervalSec: 6 * 3600 });
    expect(r).toMatchObject({ status: 'skipped', reason: 'fresh' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('live list: written with the long TTL (not 30 s); malformed live payload not written', async () => {
    respond = () => json({ matches: [match(9, 'IN_PLAY')] });
    expect((await refreshLiveMatches()).status).toBe('ok');
    const liveCall = kv.set.mock.calls.find((c) => c[0] === 'goalradar:live:matches');
    expect(liveCall?.[2]).toEqual({ ex: policy.LIVE_FEED_KV_TTL_SEC });

    kv.reset();
    respond = () => json({ matches: 'nope' });
    expect(await refreshLiveMatches()).toMatchObject({ status: 'error', reason: 'invalid_payload' });
    expect(kv.peek('goalradar:live:matches')).toBeNull();
  });
});

describe('orchestrator task list', () => {
  const NOW = Date.parse('2026-11-26T12:00:00Z');
  const clock = () => NOW;

  test('full scope: league upcoming + recent for the six leagues, keyed exactly like the page readers', () => {
    const labels = buildTasks(clock).map((t) => t.label);
    for (const c of ['pl', 'pd', 'bl1', 'sa', 'fl1', 'cl']) {
      expect(labels).toContain(`upcoming-${c}`);
      expect(labels).toContain(`recent-${c}`);
    }
    expect(labels.slice(0, 6)).toEqual(['standings-pl', 'standings-pd', 'standings-bl1', 'standings-sa', 'standings-fl1', 'standings-cl']);
  });

  test('league feed tasks write the reader keys', async () => {
    respond = () => json({ matches: [], resultSet: { count: 0 } });
    const tasks = buildTasks(clock).filter((t) => t.label === 'upcoming-pl' || t.label === 'recent-pl');
    const results = [];
    for (const t of tasks) results.push(await t.run());
    const w = policy.resultsWindow(NOW);
    expect(results.map((r) => r.endpoint)).toEqual([
      '/competitions/PL/matches?status=SCHEDULED,TIMED',
      `/competitions/PL/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`,
    ]);
  });

  test('recovery 2026-11-30: every data feed a P0 page reads is critical; WC tasks are not', () => {
    const tasks = buildTasks(clock);
    const critical = tasks.filter((t) => t.critical).map((t) => t.label).sort();
    const expected = ['today-matches', 'live-matches'];
    for (const c of ['pl', 'pd', 'bl1', 'sa', 'fl1', 'cl']) expected.push(`standings-${c}`, `upcoming-${c}`, `recent-${c}`);
    expect(critical).toEqual(expected.sort());
    expect(tasks.filter((t) => t.label.includes('wc')).every((t) => !t.critical)).toBe(true);
  });

  test('scope=live: only today + live', () => {
    expect(buildTasks(clock, 'live').map((t) => t.label)).toEqual(['today-matches', 'live-matches']);
  });

  test('archived WC: standings-wc is declared skipped (never requested)', () => {
    const wc = buildTasks(clock).find((t) => t.label === 'standings-wc');
    expect(wc?.skip).toBe('wc_archived_frozen');
  });
});

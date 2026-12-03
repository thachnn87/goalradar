/**
 * INC 2026-12-03 — KV read amplification (Upstash Free quota exhausted:
 * 664K commands / 28 GB on 2026-12-02). Regression tests for each fix.
 */
process.env.KV_REST_API_URL = 'https://kv.example.test';
process.env.KV_REST_API_TOKEN = 'test-token';

const mget = jest.fn();
const get = jest.fn();
jest.mock('@vercel/kv', () => ({ kv: { mget: (...a: unknown[]) => mget(...a), get: (...a: unknown[]) => get(...a), set: jest.fn() } }));

import type { Match } from '@/lib/types';
import {
  overlayMatchStates, isOverlayCandidate, _resetOverlayCache,
  OVERLAY_CACHE_TTL_MS, OVERLAY_LOOKBACK_MS,
} from '@/lib/match-state-overlay';
import { kvBreakerOpen, tripKvBreaker, _resetKvBreaker, KV_BREAKER_OPEN_MS } from '@/lib/kv-breaker';
import { readKVOnly, readKVOnlyWithMeta } from '@/lib/kv-cache';
import { invalidMatchDayParams, MATCH_DAY_PARAM_MAX_DAYS } from '@/lib/filters';
import robots from '@/app/robots';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const m = (id: number, status: string, kickoff: number): Match => ({
  id, status, utcDate: new Date(kickoff).toISOString(), minute: null, lastUpdated: null,
  homeTeam: { id: 1, name: 'A', shortName: 'A', tla: 'AAA', crest: '' },
  awayTeam: { id: 2, name: 'B', shortName: 'B', tla: 'BBB', crest: '' },
  score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
} as unknown as Match);

beforeEach(() => { mget.mockReset(); get.mockReset(); _resetOverlayCache(); _resetKvBreaker(); });

describe('overlayMatchStates — only matches that can have advanced are read', () => {
  test('finished and far-future matches cause NO kv read', async () => {
    const list = [m(1, 'FINISHED', NOW - 86_400_000), m(2, 'TIMED', NOW + 2 * 86_400_000), m(3, 'SCHEDULED', NOW - 10 * 3_600_000)];
    const out = await overlayMatchStates(list, NOW);
    expect(mget).not.toHaveBeenCalled();
    expect(out).toEqual(list);
  });

  test('candidates: in play, or not finished with kick-off in [now-4h, now+15min]', () => {
    expect(isOverlayCandidate(m(1, 'IN_PLAY', NOW - 9 * 3_600_000), NOW)).toBe(true);
    expect(isOverlayCandidate(m(2, 'TIMED', NOW - 60_000), NOW)).toBe(true);
    expect(isOverlayCandidate(m(3, 'TIMED', NOW + 10 * 60_000), NOW)).toBe(true);
    expect(isOverlayCandidate(m(4, 'TIMED', NOW + 20 * 60_000), NOW)).toBe(false);
    expect(isOverlayCandidate(m(5, 'TIMED', NOW - OVERLAY_LOOKBACK_MS - 1), NOW)).toBe(false);
    expect(isOverlayCandidate(m(6, 'FINISHED', NOW - 60_000), NOW)).toBe(false);
  });

  test('one mget for candidates only, then served from the in-process cache within the TTL', async () => {
    mget.mockResolvedValue([{ match: { ...m(2, 'IN_PLAY', NOW - 60_000), minute: 12 } }]);
    const list = [m(1, 'FINISHED', NOW - 86_400_000), m(2, 'TIMED', NOW - 60_000)];
    const a = await overlayMatchStates(list, NOW);
    expect(mget).toHaveBeenCalledTimes(1);
    expect(mget.mock.calls[0]).toEqual(['goalradar:match:2']);
    expect(a[1].status).toBe('IN_PLAY');
    await overlayMatchStates(list, NOW + 1_000);
    expect(mget).toHaveBeenCalledTimes(1); // cached
    await overlayMatchStates(list, NOW + OVERLAY_CACHE_TTL_MS + 1);
    expect(mget).toHaveBeenCalledTimes(2); // expired → re-read
  });

  test('a KV error opens the breaker and returns the list unchanged; no further reads while open', async () => {
    mget.mockRejectedValue(new Error('ERR This database has reached current Fixed plan limits'));
    const list = [m(2, 'TIMED', NOW - 60_000)];
    expect(await overlayMatchStates(list, NOW)).toEqual(list);
    expect(kvBreakerOpen(NOW)).toBe(true);
    await overlayMatchStates(list, NOW + 1);
    expect(mget).toHaveBeenCalledTimes(1);
  });
});

describe('KV breaker — page-safe reads stop hammering a failing database', () => {
  test('readKVOnly error trips the breaker; subsequent reads return null without a KV call', async () => {
    get.mockRejectedValue(new Error('ERR This database has reached current Fixed plan limits'));
    expect(await readKVOnly('/competitions/PL/standings')).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
    expect(await readKVOnly('/competitions/PD/standings')).toBeNull();
    expect(await readKVOnlyWithMeta('/competitions/SA/standings')).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  test('breaker closes after the window', () => {
    tripKvBreaker(new Error('x'), NOW);
    expect(kvBreakerOpen(NOW + KV_BREAKER_OPEN_MS - 1)).toBe(true);
    expect(kvBreakerOpen(NOW + KV_BREAKER_OPEN_MS)).toBe(false);
  });

  test('healthy reads still fall back to the disaster-recovery copy', async () => {
    get.mockResolvedValueOnce(null).mockResolvedValueOnce({ data: { ok: 1 }, fetchedAt: NOW });
    expect(await readKVOnly('/competitions/PL/standings')).toEqual({ ok: 1 });
    expect(get.mock.calls.map((c) => c[0])).toEqual(['goalradar:/competitions/PL/standings', 'goalradar:dr:/competitions/PL/standings']);
  });
});

describe('match-day query params are bounded (404 before any data load)', () => {
  const today = '2026-12-03';
  test.each([
    [{}, false],
    [{ date: '2026-12-04' }, false],
    [{ date: '2026-11-03' }, false],
    [{ date: '2026-11-02' }, true],                 // > 30 days back
    [{ date: '2028-01-07' }, true],                 // far future
    [{ date: '2026-13-01' }, true],                 // invalid
    [{ date: 'yesterday' }, true],
    [{ date: ['2026-12-04', '2026-12-05'] }, true], // repeated param
    [{ competition: 'PL' }, false],
    [{ competition: 'all' }, false],
    [{ competition: '<script>' }, true],
    [{ status: 'finished' }, false],
    [{ status: 'everything' }, true],
    [{ team: 'Manchester City' }, false],
    [{ team: 'x'.repeat(41) }, true],
    [{ team: 'a/b' }, true],
  ])('%j → invalid=%s', (sp, invalid) => {
    expect(invalidMatchDayParams(sp as Record<string, string>, today)).toBe(invalid);
  });
  test('window is 30 days', () => expect(MATCH_DAY_PARAM_MAX_DAYS).toBe(30));
});

describe('robots.txt keeps canonical pages crawlable and blocks the parameter space', () => {
  test('disallows only the query-string variants', () => {
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    const dis = ([] as string[]).concat(rules.disallow ?? []);
    for (const p of ['/fixtures?', '/results?', '/live?', '/standings?']) expect(dis).toContain(p);
    for (const p of ['/fixtures', '/results', '/live', '/standings', '/']) expect(dis).not.toContain(p);
    expect(rules.allow).toBe('/');
  });
});

describe('shared CDN cache for on-demand match-day pages (INC-2026-12-03)', () => {
  test('Vercel-CDN-Cache-Control is set for /fixtures, /results, /live, /standings only', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { nextConfig } = require('../../../next.config');
    const rules: { source: string; headers: { key: string; value: string }[] }[] = await nextConfig.headers();
    const cdn = rules.filter((r) => r.headers.some((h) => h.key === 'Vercel-CDN-Cache-Control')
      && ['/fixtures', '/results', '/live', '/standings'].includes(r.source));
    expect(cdn.map((r) => r.source).sort()).toEqual(['/fixtures', '/live', '/results', '/standings']);
    for (const r of cdn) {
      const v = r.headers.find((h) => h.key === 'Vercel-CDN-Cache-Control')!.value;
      expect(v).toMatch(/max-age=120/);
      expect(v).toMatch(/stale-while-revalidate=600/);
    }
    // never on the browser Cache-Control of these pages
    expect(cdn.every((r) => !r.headers.some((h) => h.key === 'Cache-Control'))).toBe(true);
  });

  test('match and team detail pages get a 300 s edge cache (WP2), nothing else new', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { nextConfig } = require('../../../next.config');
    const rules: { source: string; headers: { key: string; value: string }[] }[] = await nextConfig.headers();
    const all = rules.filter((r) => r.headers.some((h) => h.key === 'Vercel-CDN-Cache-Control')).map((r) => r.source).sort();
    expect(all).toEqual(['/fixtures', '/live', '/match/:id', '/results', '/sitemap.xml', '/sitemap/:file', '/sitemap/:id*.xml', '/standings', '/teams/:slug']);
    for (const src of ['/match/:id', '/teams/:slug']) {
      const r = rules.find((x) => x.source === src)!;
      expect(r.headers.find((h) => h.key === 'Vercel-CDN-Cache-Control')!.value).toBe('max-age=300, stale-while-revalidate=600');
      expect(r.headers.some((h) => h.key === 'Cache-Control')).toBe(false);
    }
  });
});

describe('bounded cache keys — unknown query keys collapse to the clean URL (308)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { nonCanonicalQuery } = require('@/lib/filters');
  const F = ['date', 'competition', 'status', 'team'];
  test.each([
    [{}, null],
    [{ date: '2026-12-04', competition: 'PL' }, null],
    [{ utm_source: 'x' }, ''],
    [{ fbclid: 'abc', competition: 'PL' }, '?competition=PL'],
    [{ cdn: 't1', date: '2026-12-04', status: 'finished' }, '?date=2026-12-04&status=finished'],
    [{ competition: ['PL', 'PD'] }, '?competition=PL'],
    // WP3: case, ordering and empty values are canonicalised too
    [{ competition: 'pl' }, '?competition=PL'],
    [{ competition: 'ALL' }, '?competition=all'],
    [{ competition: 'PL', date: '2026-12-04' }, '?date=2026-12-04&competition=PL'],
    [{ date: '2026-12-04', team: '' }, '?date=2026-12-04'],
    [{ competition: '' }, ''],
    [{ competition: 'zz' }, null], // invalid → page 404s directly, no recase hop
  ])('%j → %s', (sp, expected) => {
    expect(nonCanonicalQuery(sp, F)).toBe(expected);
  });

  test('competition codes are a closed set (unknown 2–5 char codes → invalid)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { invalidMatchDayParams } = require('@/lib/filters');
    expect(invalidMatchDayParams({ competition: 'ZZ' }, '2026-12-03')).toBe(true);
    expect(invalidMatchDayParams({ competition: 'BL1' }, '2026-12-03')).toBe(false);
    expect(invalidMatchDayParams({ competition: 'WC' }, '2026-12-03')).toBe(false);
  });

  test('withParams emits keys in the canonical order, so in-app links never 308', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { withParams } = require('@/components/ui/FilterBar');
    const href: string = withParams('/fixtures', { competition: 'PL', status: 'live', team: 'Arsenal', date: '2026-12-04' });
    expect(href).toBe('/fixtures?date=2026-12-04&competition=PL&status=live&team=Arsenal');
    const sp = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(nonCanonicalQuery(sp, F)).toBeNull();
  });
});

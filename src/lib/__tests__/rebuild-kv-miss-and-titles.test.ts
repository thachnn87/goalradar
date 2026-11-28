/**
 * Rebuild (2026-11-28) — two production defects found by running the app
 * end-to-end on the local fixture harness:
 *
 * 1. A KV miss in a page reader was stored in the in-memory L1 cache (up to
 *    1 h for standings/teams), so a page stayed "temporarily unavailable" long
 *    after the next ingest had written the data. A miss must never be pinned.
 * 2. 175 of 366 prerendered pages rendered "… | GoalRadar | GoalRadar" because
 *    page titles carried the suffix that the root layout template adds again.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
process.env.KV_REST_API_URL = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';

import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const api = require('@/lib/api') as typeof import('@/lib/api');
const { pageTitle } = require('@/lib/site') as typeof import('@/lib/site');

const NOW = Date.now();
const today = new Date(NOW).toISOString().slice(0, 10);
const from = new Date(NOW - 30 * 86_400_000).toISOString().slice(0, 10);
const entry = (data: unknown) => ({ data, fetchedAt: NOW, freshUntil: NOW + 600_000 });
const team = { id: 57, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS', crest: '' };

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  kv.reset();
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => { throw new Error('no network'); });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled(); // page readers never call a provider
  jest.restoreAllMocks();
});

describe('a KV miss is not pinned in the L1 cache', () => {
  test('standings: unavailable on miss, available on the very next call once KV has data', async () => {
    expect((await api.getStandingsCached('BL1')).standings).toEqual([]);
    kv.seed('goalradar:/competitions/BL1/standings', entry({ competition: { name: 'Bundesliga', emblem: '' }, standings: [{ type: 'TOTAL', stage: 'REGULAR_SEASON', group: null, table: [{ position: 1, team }] }] }));
    expect((await api.getStandingsCached('BL1')).standings).toHaveLength(1);
  });

  test('league upcoming and recent feeds', async () => {
    expect((await api.getUpcomingMatchesCached('SA')).matches).toEqual([]);
    expect((await api.getRecentMatchesCached('SA')).matches).toEqual([]);
    const match = { id: 1, utcDate: new Date(NOW + 86_400_000).toISOString(), status: 'TIMED', homeTeam: team, awayTeam: team, score: { fullTime: { home: null, away: null } } };
    kv.seed('goalradar:/competitions/SA/matches?status=SCHEDULED,TIMED', entry({ matches: [match], resultSet: { count: 1 } }));
    kv.seed(`goalradar:/competitions/SA/matches?dateFrom=${from}&dateTo=${today}`, entry({ matches: [{ ...match, id: 2, status: 'FINISHED' }] }));
    expect((await api.getUpcomingMatchesCached('SA')).matches).toHaveLength(1);
    expect((await api.getRecentMatchesCached('SA')).matches).toHaveLength(1);
  });

  test("today's cross-competition feed", async () => {
    const now = new Date(NOW);
    expect((await api.getTodayMatchesCachedWithMeta(now)).tier).toBe('miss');
    kv.seed(`goalradar:/matches?dateFrom=${today}&dateTo=${today}`, entry({ matches: [] }));
    expect((await api.getTodayMatchesCachedWithMeta(now)).tier).toBe('main');
  });

  test('team detail and head-to-head', async () => {
    expect(await api.getTeamCached('4242')).toBeNull();
    expect(await api.getHeadToHeadCached('4242')).toBeNull();
    kv.seed('goalradar:/teams/4242', entry({ ...team, id: 4242 }));
    kv.seed('goalradar:/matches/4242/head2head', entry({ resultSet: { count: 0 }, matches: [] }));
    expect((await api.getTeamCached('4242'))?.id).toBe(4242);
    expect(await api.getHeadToHeadCached('4242')).not.toBeNull();
  });

  test('a hit is still cached (one KV read for repeated calls)', async () => {
    kv.seed('goalradar:/competitions/FL1/standings', entry({ competition: { name: 'Ligue 1', emblem: '' }, standings: [{ type: 'TOTAL', stage: 'REGULAR_SEASON', group: null, table: [] }] }));
    await api.getStandingsCached('FL1');
    const reads = kv.get.mock.calls.length;
    await api.getStandingsCached('FL1');
    expect(kv.get.mock.calls.length).toBe(reads);
  });
});

describe('page titles carry the brand suffix exactly once', () => {
  test('pageTitle strips one trailing suffix and is idempotent', () => {
    expect(pageTitle('Premier League Table | GoalRadar')).toBe('Premier League Table');
    expect(pageTitle('Premier League Table')).toBe('Premier League Table');
    expect(pageTitle(pageTitle('A | B | GoalRadar'))).toBe('A | B');
  });

  test('no page-level metadata title literal includes the suffix the layout template adds', () => {
    const files = execSync('git ls-files src', { encoding: 'utf8' }).split('\n')
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('__tests__'));
    const offenders: string[] = [];
    const re = /title:\s*(['"`])((?:(?!\1)[^\\\n]|\\.)*?)\| GoalRadar\1/g;
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(re)) {
        // allowed inside openGraph / twitter objects (no template there)
        let depth = 0; let key = '';
        for (let i = m.index! - 1; i >= 0; i--) {
          if (src[i] === '}') depth++;
          else if (src[i] === '{') { if (depth === 0) { key = (src.slice(Math.max(0, i - 40), i).match(/([A-Za-z_$][\w$]*)\s*:\s*$/) ?? [])[1] ?? ''; break; } depth--; }
        }
        if (key !== 'openGraph' && key !== 'twitter') offenders.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('the root layout still defines the single suffix template', () => {
    expect(readFileSync('src/app/layout.tsx', 'utf8')).toMatch(/template:\s*"%s \| GoalRadar"/);
  });
});

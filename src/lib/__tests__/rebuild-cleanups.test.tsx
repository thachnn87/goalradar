/**
 * Rebuild cleanups (2026-11-28):
 *  B. The legacy direct-HTTP layer in api.ts is gone; the provider adapter is
 *     the only place in application code that talks to football-data.org.
 *  C. League tables show when GoalRadar last refreshed them and flag stale data.
 * (A — archived WC provider tasks skipped — is covered in orchestrator-route.test.ts.)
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
import { renderToStaticMarkup } from 'react-dom/server';
import type { FakeKv } from './helpers/fake-kv';
import type { LeagueView } from '@/lib/league-view';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const api = require('@/lib/api') as typeof import('@/lib/api');
const { LEAGUES } = require('@/lib/leagues') as typeof import('@/lib/leagues');
const LeagueStandings = (require('@/components/ui/LeagueStandings') as typeof import('@/components/ui/LeagueStandings')).default;
const { STANDINGS_STALE_AFTER_MS } = require('@/components/ui/LeagueStandings') as typeof import('@/components/ui/LeagueStandings');

const NOW = Date.UTC(2026, 10, 28, 15, 0, 0);
const team = { id: 57, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS', crest: '' };
const table = { stage: 'REGULAR_SEASON', type: 'TOTAL', group: null, table: [{ position: 1, team, playedGames: 1, form: null, won: 1, draw: 0, lost: 0, points: 3, goalsFor: 2, goalsAgainst: 0, goalDifference: 2 }] };

function view(fetchedAt: number | null | undefined): LeagueView {
  return {
    league: LEAGUES[0], payload: { standings: [table], competition: { name: 'Premier League', emblem: '' }, fetchedAt },
    state: { status: 'AVAILABLE', reason: 'ok', lastUpdated: null }, tables: [table], season: null, emblem: '',
    upcoming: [], results: [], today: '2026-11-28', nowMs: NOW,
  } as LeagueView;
}
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('B — single provider egress point', () => {
  test('only the football-data provider adapter contains the API URL; api.ts makes no fetch', () => {
    const files = execSync('git ls-files src', { encoding: 'utf8' }).split('\n')
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('__tests__'));
    const withUrl = files.filter((f) => readFileSync(f, 'utf8').includes('api.football-data.org'));
    expect(withUrl).toEqual(['src/lib/providers/football-data.ts']);
    const apiSrc = readFileSync('src/lib/api.ts', 'utf8');
    expect(apiSrc).not.toMatch(/\bfetch\(/);
    expect(apiSrc).not.toMatch(/function (fetchFromAPI|fetchWithKV|fetchDirect)\b|(fetchFromAPI|fetchWithKV|fetchDirect)(<[^>]*>)?\(/);
  });
});

describe('C — league table freshness', () => {
  test('fresh table: "Updated <time> UTC", not flagged', () => {
    const h = text(renderToStaticMarkup(LeagueStandings({ view: view(NOW - 20 * 60_000) })));
    expect(h).toMatch(/Updated 28 Nov, 14:40 UTC/);
    expect(h).not.toMatch(/out of date/);
    expect(h).toMatch(/Data: football-data\.org/);
  });

  test('table older than the threshold is flagged "data may be out of date"', () => {
    const h = text(renderToStaticMarkup(LeagueStandings({ view: view(NOW - STANDINGS_STALE_AFTER_MS - 60_000) })));
    expect(h).toMatch(/data may be out of date/);
  });

  test('unknown refresh time is stated honestly', () => {
    expect(text(renderToStaticMarkup(LeagueStandings({ view: view(null) })))).toMatch(/Update time not available/);
  });

  test('the standings reader carries the stored fetchedAt from KV', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    kv.reset();
    kv.seed('goalradar:/competitions/SA/standings', { data: { competition: { name: 'Serie A', emblem: '' }, standings: [table] }, fetchedAt: NOW - 5_000, freshUntil: NOW + 60_000 });
    expect((await api.getStandingsCached('SA')).fetchedAt).toBe(NOW - 5_000);
  });
});

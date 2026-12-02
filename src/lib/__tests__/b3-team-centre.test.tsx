/**
 * Batch 3B — Team Centre: identity (stored record or league-table fallback),
 * competition context, fixtures/results from league feeds with home/away and
 * results, metadata/canonical, redirects, unavailable state, KV-only path.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';
process.env.FOOTBALL_API_KEY  = 'test-fd-key'; // test-only; fetch is spied

import { renderToStaticMarkup } from 'react-dom/server';
import type { Match, StandingEntry, TeamDetail } from '@/lib/types';
import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const tc = require('@/lib/team-centre') as typeof import('@/lib/team-centre');
const { LEAGUES } = require('@/lib/leagues') as typeof import('@/lib/leagues');
const { invalidate } = require('@/lib/cache') as typeof import('@/lib/cache');
const { resultsWindow } = require('@/lib/match-feed-policy') as typeof import('@/lib/match-feed-policy');
const { TimezoneProvider } = require('@/contexts/TimezoneContext') as typeof import('@/contexts/TimezoneContext');
const TeamMatchList = (require('@/components/team/TeamMatchList') as typeof import('@/components/team/TeamMatchList')).default;
const page = require('@/app/teams/[slug]/page') as typeof import('@/app/teams/[slug]/page');

const NOW = Date.now();
const day = (d: number) => new Date(NOW + d * 86_400_000).toISOString();
const t = (id: number, name: string) => ({ id, name, shortName: name.replace(' FC', ''), tla: name.slice(0, 3).toUpperCase(), crest: `https://crests.football-data.org/${id}.png` });
const ARS = t(57, 'Arsenal FC'), CHE = t(61, 'Chelsea FC'), LIV = t(64, 'Liverpool FC'), MCI = t(65, 'Manchester City FC'), AVL = t(58, 'Aston Villa FC'), BAY = t(5, 'FC Bayern München');
function m(id: number, home: typeof ARS, away: typeof ARS, utcDate: string, status: Match['status'], ft: [number | null, number | null] = [null, null], code = 'PL'): Match {
  const [h, a] = ft;
  const winner = h == null || a == null ? null : h > a ? 'HOME_TEAM' : h < a ? 'AWAY_TEAM' : 'DRAW';
  return { id, utcDate, status, matchday: 13, stage: 'REGULAR_SEASON', group: null, lastUpdated: utcDate,
    competition: { id: 1, code, name: code === 'PL' ? 'Premier League' : 'UEFA Champions League', emblem: '' } as Match['competition'],
    homeTeam: home, awayTeam: away,
    score: { winner, duration: 'REGULAR', fullTime: { home: h, away: a }, halfTime: { home: null, away: null } } as Match['score'] };
}
const row = (position: number, team: typeof ARS, points: number): StandingEntry => ({
  position, team, playedGames: 12, form: 'W,W,D,L,W', won: 8, draw: 2, lost: 2, points, goalsFor: 24, goalsAgainst: 10, goalDifference: 14,
});
const TEAM_ARS: TeamDetail = {
  ...ARS, address: null, website: 'http://www.arsenal.com', founded: 1886, clubColors: 'Red / White', venue: 'Emirates Stadium',
  area: { id: 2072, name: 'England', code: 'ENG', flag: null },
  runningCompetitions: [{ id: 2021, name: 'Premier League', code: 'PL', type: 'LEAGUE', emblem: '' }, { id: 2001, name: 'UEFA Champions League', code: 'CL', type: 'CUP', emblem: '' }],
  coach: { id: 1, firstName: 'Mikel', lastName: 'Arteta', nationality: 'Spain' },
};

const w = resultsWindow(NOW);
function resetL1() {
  for (const l of LEAGUES) {
    invalidate(`/competitions/${l.code}/standings`);
    invalidate(`/competitions/${l.code}/matches?status=SCHEDULED,TIMED`);
    invalidate(`/competitions/${l.code}/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`);
  }
  for (const id of [57, 61, 64, 999]) invalidate(`/teams/${id}`);
}
function seedLeague() {
  kv.seed('goalradar:/competitions/PL/standings', { data: { season: { startDate: '2026-08-14' }, competition: { name: 'Premier League', emblem: '' },
    standings: [{ type: 'TOTAL', stage: 'REGULAR_SEASON', group: null, table: [row(1, MCI, 31), row(2, ARS, 29), row(3, LIV, 27), row(4, CHE, 21), row(5, AVL, 20)] }] }, fetchedAt: NOW });
  kv.seed('goalradar:/competitions/PL/matches?status=SCHEDULED,TIMED', { data: { matches: [m(10, ARS, CHE, day(2), 'TIMED'), m(11, LIV, ARS, day(9), 'SCHEDULED')], resultSet: { count: 2 } }, fetchedAt: NOW - 60_000 });
  kv.seed(`goalradar:/competitions/PL/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`, { data: { matches: [m(20, CHE, ARS, day(-7), 'FINISHED', [0, 2]), m(21, ARS, LIV, day(-3), 'FINISHED', [1, 1])] }, fetchedAt: NOW - 60_000 });
  kv.seed('goalradar:/competitions/CL/matches?status=SCHEDULED,TIMED', { data: { matches: [m(30, BAY, ARS, day(5), 'TIMED', [null, null], 'CL')], resultSet: { count: 1 } }, fetchedAt: NOW - 60_000 });
}
const html = (el: React.ReactElement) => renderToStaticMarkup(<TimezoneProvider>{el}</TimezoneProvider>);

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  kv.reset();
  resetL1();
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => { throw new Error('no network'); });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(kv.get.mock.calls.map((c) => String(c[0])).some((k) => /\/teams\/\d+\/matches/.test(k))).toBe(false);
  jest.restoreAllMocks();
});

describe('identity and competition context (pure)', () => {
  test('stored record → official metadata only where present', () => {
    const i = tc.identityFromTeam({ ...TEAM_ARS, website: 'javascript:alert(1)', clubColors: '  ' });
    expect(i).toMatchObject({ name: 'Arsenal FC', country: 'England', founded: 1886, venue: 'Emirates Stadium', coach: 'Mikel Arteta', website: null, clubColors: null, source: 'team' });
  });

  test('table row → minimal identity, no invented metadata', () => {
    expect(tc.identityFromStanding(row(2, ARS, 29))).toMatchObject({ name: 'Arsenal FC', country: null, founded: null, venue: null, coach: null, source: 'standings' });
  });

  test('standing with neighbours (two either side, clamped at the table edges)', () => {
    const payload = { standings: [{ type: 'TOTAL', stage: 'R', group: null, table: [row(1, MCI, 31), row(2, ARS, 29), row(3, LIV, 27), row(4, CHE, 21), row(5, AVL, 20)] }], competition: { name: 'Premier League', emblem: '' } };
    const [s] = tc.standingsForTeam(57, [{ league: LEAGUES[0], payload }]);
    expect(s.row.position).toBe(2);
    expect(s.neighbours.map((n) => n.position)).toEqual([1, 2, 3, 4, 5]);
    expect(tc.standingsForTeam(999, [{ league: LEAGUES[0], payload }])).toEqual([]);
  });
});

describe('TeamMatchList rendering', () => {
  test('home/away, opponent, competition, score and result from the team perspective', () => {
    const h = html(<TeamMatchList teamId={57} nowMs={NOW} matches={[m(20, CHE, ARS, day(-7), 'FINISHED', [0, 2]), m(10, ARS, CHE, day(2), 'TIMED')]} />);
    expect(h).toContain('Away vs Chelsea FC, Premier League, 2–0, win. Match details.');
    expect(h).toContain('Home vs Chelsea FC, Premier League. Match details.');
    expect(h).toContain('/match/20-chelsea-fc-vs-arsenal-fc');
    expect(h).not.toMatch(/LIVE/);
  });
});

describe('Team Centre page (seeded KV)', () => {
  test('full page: identity, position, upcoming across PL + CL, recent results, freshness', async () => {
    seedLeague();
    kv.seed('goalradar:/teams/57', { data: TEAM_ARS, fetchedAt: NOW });
    const h = html(await page.default({ params: Promise.resolve({ slug: '57-arsenal-fc' }) }));
    expect(h).toContain('<h1');
    expect(h).toContain('Arsenal FC');
    expect(h).toContain('Mikel Arteta');
    expect(h).toContain('2nd');
    expect(h).toContain('/match/10-arsenal-fc-vs-chelsea-fc');
    expect(h).toContain('/match/30-fc-bayern-munchen-vs-arsenal-fc');
    expect(h).toContain('Away vs Chelsea FC, Premier League, 2–0, win');
    expect(h).toContain('Updated ');
    expect(h).toContain('"@type":"SportsTeam"');
  });

  test('no stored team record → identity from the league table, honest note', async () => {
    seedLeague();
    const h = html(await page.default({ params: Promise.resolve({ slug: '57-arsenal-fc' }) }));
    expect(h).toContain('Arsenal FC');
    expect(h).toContain('Club details are not available yet');
    expect(h).not.toContain('Emirates');
  });

  test('non-canonical slug → 308 to the canonical slug (no loop on the canonical one)', async () => {
    seedLeague();
    kv.seed('goalradar:/teams/57', { data: TEAM_ARS, fetchedAt: NOW });
    await expect(page.default({ params: Promise.resolve({ slug: '57' }) })).rejects.toMatchObject({ digest: expect.stringContaining('/teams/57-arsenal-fc') });
    await expect(page.default({ params: Promise.resolve({ slug: '57-arsenal' }) })).rejects.toMatchObject({ digest: expect.stringContaining('308') });
  });

  test('metadata: canonical, title with league standing; unknown team noindex', async () => {
    seedLeague();
    kv.seed('goalradar:/teams/57', { data: TEAM_ARS, fetchedAt: NOW });
    const meta = await page.generateMetadata({ params: Promise.resolve({ slug: '57-arsenal-fc' }) });
    expect(meta.alternates?.canonical).toBe('https://www.goalradar.org/teams/57-arsenal-fc');
    // Rendered <title> = this + the root template's single " | GoalRadar".
    expect(meta.title).toBe('Arsenal FC – Fixtures, Results & Premier League Standing');
    const unknown = await page.generateMetadata({ params: Promise.resolve({ slug: '999-nobody' }) });
    expect(unknown.robots).toEqual({ index: false, follow: true });
  });

  test('team in no stored record → unavailable state, no redirect', async () => {
    const h = html(await page.default({ params: Promise.resolve({ slug: '999-nobody' }) }));
    expect(h).toContain('Team information is unavailable');
  });

  test('missing league feed is reported, not shown as "no fixtures"', async () => {
    kv.seed('goalradar:/teams/57', { data: TEAM_ARS, fetchedAt: NOW });
    const h = html(await page.default({ params: Promise.resolve({ slug: '57-arsenal-fc' }) }));
    expect(h).toContain('fixtures are temporarily unavailable');
  });
});

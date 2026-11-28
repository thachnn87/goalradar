/**
 * Batch 3A — Match Centre: status handling, no fabricated data, freshness,
 * metadata / canonical, related content, KV-only data path.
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
import type { MatchDetail } from '@/lib/types';
import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const mc = require('@/lib/match-centre') as typeof import('@/lib/match-centre');
const { TimezoneProvider } = require('@/contexts/TimezoneContext') as typeof import('@/contexts/TimezoneContext');
const MatchHeader = (require('@/components/match/MatchHeader') as typeof import('@/components/match/MatchHeader')).default;
const MatchEvents = (require('@/components/match/MatchEvents') as typeof import('@/components/match/MatchEvents')).default;
const MatchInfoCard = (require('@/components/match/MatchInfoCard') as typeof import('@/components/match/MatchInfoCard')).default;
const MatchRelated = (require('@/components/match/MatchRelated') as typeof import('@/components/match/MatchRelated')).default;
const page = require('@/app/match/[id]/page') as typeof import('@/app/match/[id]/page');
const { invalidate } = require('@/lib/cache') as typeof import('@/lib/cache');
const { resultsWindow } = require('@/lib/match-feed-policy') as typeof import('@/lib/match-feed-policy');

const NOW = Date.now();
const iso = (offsetMin: number) => new Date(NOW + offsetMin * 60_000).toISOString();
const ARS = { id: 57, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS', crest: 'https://crests.football-data.org/57.png' };
const CHE = { id: 61, name: 'Chelsea FC', shortName: 'Chelsea', tla: 'CHE', crest: 'https://crests.football-data.org/61.png' };

function md(over: Partial<MatchDetail> = {}): MatchDetail {
  return {
    id: 501, utcDate: iso(60), status: 'TIMED', matchday: 13, stage: 'REGULAR_SEASON', group: null, lastUpdated: iso(-1),
    competition: { id: 2021, code: 'PL', name: 'Premier League', emblem: 'https://crests.football-data.org/PL.png' } as MatchDetail['competition'],
    homeTeam: ARS, awayTeam: CHE,
    score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
    goals: [], bookings: [], substitutions: [], lineups: null, venue: null, referees: [],
    ...over,
  } as MatchDetail;
}
const html = (el: React.ReactElement) => renderToStaticMarkup(<TimezoneProvider>{el}</TimezoneProvider>);

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  kv.reset();
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => { throw new Error('no network'); });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

describe('status handling (header)', () => {
  test('scheduled: no score, kick-off time, "Scheduled"', () => {
    const h = html(<MatchHeader match={md()} stale={false} />);
    expect(h).toContain('Scheduled');
    expect(h).toContain('>vs<');
    expect(h).toContain('UTC');
    expect(h).not.toMatch(/LIVE/);
  });

  test('in play: "In play", minute, delayed-score notice, never "LIVE"', () => {
    const h = html(<MatchHeader match={md({ status: 'IN_PLAY', minute: 67, score: { winner: null, duration: 'REGULAR', fullTime: { home: 1, away: 0 }, halfTime: { home: 0, away: 0 } } })} stale={false} />);
    expect(h).toContain('In play · 67&#x27;');
    expect(h).toContain('Scores may be delayed');
    expect(h).toMatch(/1<span[^>]*>–<\/span>0/);
    expect(h).not.toMatch(/LIVE/);
  });

  test('paused → Half-time', () => {
    const h = html(<MatchHeader match={md({ status: 'PAUSED', score: { winner: null, duration: 'REGULAR', fullTime: { home: 0, away: 0 }, halfTime: { home: 0, away: 0 } } })} stale={false} />);
    expect(h).toContain('Half-time');
  });

  test('stale in-play record is flagged', () => {
    const h = html(<MatchHeader match={md({ status: 'IN_PLAY', score: { winner: null, duration: 'REGULAR', fullTime: { home: 2, away: 2 }, halfTime: { home: 1, away: 1 } } })} stale />);
    expect(h).toContain('Last update is old');
  });

  test('finished with extra time and penalties', () => {
    const m = md({ status: 'FINISHED', score: { winner: 'HOME_TEAM', duration: 'PENALTY_SHOOTOUT', fullTime: { home: 1, away: 1 }, halfTime: { home: 0, away: 1 }, penalties: { home: 4, away: 3 } } as MatchDetail['score'] });
    const h = html(<MatchHeader match={m} stale={false} />);
    expect(h).toContain('Full time');
    expect(h).toContain('Penalties 4–3');
    expect(h).toContain('Half-time 0–1');
  });

  test.each(['POSTPONED', 'CANCELLED', 'SUSPENDED'] as const)('%s: label, no score', (status) => {
    const h = html(<MatchHeader match={md({ status, score: { winner: null, duration: 'REGULAR', fullTime: { home: 1, away: 0 }, halfTime: { home: null, away: null } } })} stale={false} />);
    expect(h).toContain(mc.phaseLabel(mc.matchPhase(status)));
    expect(mc.scoreline(md({ status })).show).toBe(false);
  });

  test('missing score in play → no invented 0–0', () => {
    expect(mc.scoreline(md({ status: 'IN_PLAY' }))).toEqual({ show: false, home: null, away: null, notes: [] });
    expect(html(<MatchHeader match={md({ status: 'IN_PLAY' })} stale={false} />)).toContain('>vs<');
  });

  test('TBD teams are not linked and are labelled honestly', () => {
    const h = html(<MatchHeader match={md({ homeTeam: { id: 0, name: '', shortName: '', tla: '', crest: '' } })} stale={false} />);
    expect(h).toContain('To be decided');
    expect(h).not.toContain('href="/teams/0');
  });
});

describe('events and information — only stored data', () => {
  const full = md({
    status: 'FINISHED',
    score: { winner: 'HOME_TEAM', duration: 'REGULAR', fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 0 } },
    goals: [
      { minute: 90, injuryTime: 3, type: 'REGULAR', team: CHE, scorer: { id: 1, name: 'Palmer' }, assist: null },
      { minute: 12, injuryTime: null, type: 'PENALTY', team: ARS, scorer: { id: 2, name: 'Saka' }, assist: null },
      { minute: 55, injuryTime: null, type: 'OWN', team: CHE, scorer: { id: 3, name: 'Colwill' }, assist: null },
    ],
    bookings: [{ minute: 40, team: CHE, player: { id: 4, name: 'Caicedo' }, card: 'YELLOW' }],
    substitutions: [{ minute: 70, team: ARS, playerOut: { id: 5, name: 'Odegaard' }, playerIn: { id: 6, name: 'Havertz' } }],
    venue: 'Emirates Stadium',
    referees: [{ id: 9, name: 'Michael Oliver', type: 'REFEREE', nationality: 'England' }],
  });

  test('timeline in match order with injury time and team attribution', () => {
    const t = mc.buildTimeline(full);
    expect(t.map((e) => [mc.minuteLabel(e.minute, e.injuryTime), e.kind, e.side])).toEqual([
      ["12'", 'penalty_goal', 'home'], ["40'", 'yellow', 'away'], ["55'", 'own_goal', 'away'],
      ["70'", 'sub', 'home'], ["90+3'", 'goal', 'away'],
    ]);
    const h = html(<MatchEvents match={full} />);
    expect(h).toContain('Goal (penalty)');
    expect(h).toContain('Own goal');
    expect(h).toContain('Off: Odegaard');
    expect(h).toContain('90+3&#x27;');
  });

  test('no events stored → no timeline, explained in the info card; no fabricated venue/referee', () => {
    const bare = md({ status: 'FINISHED', score: { winner: 'DRAW', duration: 'REGULAR', fullTime: { home: 0, away: 0 }, halfTime: { home: 0, away: 0 } } });
    expect(html(<MatchEvents match={bare} />)).toBe('');
    const info = html(<MatchInfoCard match={bare} />);
    expect(info).toContain('Not available for this match from our data provider: line-ups, match statistics, match events.');
    expect(info).not.toContain('Venue');
    expect(info).not.toContain('Referee');
  });

  test('present fields are shown', () => {
    const info = html(<MatchInfoCard match={full} />);
    expect(info).toContain('Emirates Stadium');
    expect(info).toContain('Michael Oliver (England)');
    expect(info).toContain('Matchday 13');
  });

  test('scheduled match: no "not available" note (nothing has happened yet)', () => {
    expect(mc.unavailableDetails(md())).toEqual([]);
  });
});

describe('metadata, canonical, data path', () => {
  const today = new Date(NOW).toISOString().slice(0, 10);
  const seedToday = (m: MatchDetail) =>
    kv.seed(`goalradar:/matches?dateFrom=${today}&dateTo=${today}`, { data: { matches: [m] }, fetchedAt: NOW, freshUntil: NOW });

  beforeEach(() => invalidate(`/matches?dateFrom=${today}&dateTo=${today}#meta`));

  test('metadata copy never says LIVE / real time', () => {
    const live = page.matchMetaCopy(md({ status: 'IN_PLAY' }));
    // Rendered <title> = this + the root template's single " | GoalRadar".
    expect(live.title).toBe('Arsenal FC vs Chelsea FC – In play | Premier League');
    expect(`${live.title} ${live.description}`).not.toMatch(/LIVE|real time/i);
    expect(page.matchMetaCopy(md({ status: 'FINISHED', score: { winner: 'AWAY_TEAM', duration: 'REGULAR', fullTime: { home: 0, away: 2 }, halfTime: { home: 0, away: 1 } } })).title)
      .toBe('Arsenal FC 0–2 Chelsea FC – Match Result | Premier League');
  });

  test('generateMetadata: canonical slug URL from stored data; unknown match is noindex', async () => {
    seedToday(md({ id: 777 }));
    const meta = await page.generateMetadata({ params: Promise.resolve({ id: '777' }) });
    expect(meta.alternates?.canonical).toBe('https://www.goalradar.org/match/777-arsenal-fc-vs-chelsea-fc');
    expect(meta.robots).toEqual({ index: true, follow: true });
    const missing = await page.generateMetadata({ params: Promise.resolve({ id: '424242' }) });
    expect(missing.robots).toEqual({ index: false, follow: true });
  });

  test('bare numeric URL redirects to the canonical slug; unknown id → 404', async () => {
    seedToday(md({ id: 778 }));
    await expect(page.default({ params: Promise.resolve({ id: '778' }) })).rejects.toMatchObject({ digest: expect.stringContaining('/match/778-arsenal-fc-vs-chelsea-fc') });
    await expect(page.default({ params: Promise.resolve({ id: '424243' }) })).rejects.toMatchObject({ digest: expect.stringContaining('404') });
  });

  test('related content: both teams\' table rows and other fixtures from stored feeds only', async () => {
    const w = resultsWindow(NOW);
    invalidate('/competitions/PL/matches?status=SCHEDULED,TIMED');
    invalidate(`/competitions/PL/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`);
    kv.seed('goalradar:/competitions/PL/standings', { data: { season: { startDate: '2026-08-14' }, competition: { name: 'Premier League', emblem: '' },
      standings: [{ type: 'TOTAL', stage: 'REGULAR_SEASON', group: null, table: [
        { position: 1, team: ARS, playedGames: 12, form: null, won: 9, draw: 2, lost: 1, points: 29, goalsFor: 25, goalsAgainst: 8, goalDifference: 17 },
        { position: 4, team: CHE, playedGames: 12, form: null, won: 6, draw: 3, lost: 3, points: 21, goalsFor: 20, goalsAgainst: 14, goalDifference: 6 },
      ] }] }, fetchedAt: NOW });
    kv.seed('goalradar:/competitions/PL/matches?status=SCHEDULED,TIMED', { data: { matches: [
      md({ id: 900, utcDate: iso(60 * 24 * 4), homeTeam: CHE, awayTeam: { id: 64, name: 'Liverpool FC', shortName: 'Liverpool', tla: 'LIV', crest: '' } }),
    ], resultSet: { count: 1 } }, fetchedAt: NOW });
    const el = await MatchRelated({ match: md(), nowMs: NOW });
    const h = html(el);
    expect(h).toContain('Premier League table');
    expect(h).toMatch(/29<\/td>/);
    expect(h).toContain('/match/900-chelsea-fc-vs-liverpool-fc');
    expect(h).toContain('href="/teams/61-chelsea-fc"');
  });
});

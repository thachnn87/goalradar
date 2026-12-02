/**
 * PRODUCT-002 component checks rendered to static markup (no DOM library).
 * Covers: accessible status text, delayed/stale labelling, long names,
 * missing logos, honest empty-state copy and standings rendering.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { TimezoneProvider } from '@/contexts/TimezoneContext';
import MatchRow from '@/components/ui/MatchRow';
import { matchStatusSpeech } from '@/components/ui/MatchStatus';
import TeamCrest from '@/components/ui/TeamCrest';
import StateMessage, { standingsStateCopy } from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';
import StandingsTable from '@/components/StandingsTable';
import type { Match } from '@/lib/types';

const NOW = Date.parse('2026-11-25T16:00:00Z');

function mk(p: Partial<Match> = {}): Match {
  return {
    id: 501, utcDate: '2026-11-25T15:00:00Z', status: 'SCHEDULED', matchday: 1, stage: 'REGULAR_SEASON', group: null,
    lastUpdated: '2026-11-25T15:55:00Z',
    competition: { id: 2021, name: 'Premier League', code: 'PL', type: 'LEAGUE', emblem: '', area: { id: 1, name: 'England', code: 'ENG', flag: null } },
    homeTeam: { id: 1, name: 'Wolverhampton Wanderers Football Club Extended', shortName: '', tla: 'WOL', crest: '' },
    awayTeam: { id: 2, name: 'Brighton & Hove Albion FC', shortName: 'Brighton Hove', tla: 'BHA', crest: 'https://crests.football-data.org/397.png' },
    score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
    ...p,
  };
}

const render = (el: React.ReactElement) => renderToStaticMarkup(<TimezoneProvider>{el}</TimezoneProvider>);

describe('MatchRow', () => {
  test('in-play match says "In play" + delayed notice, never "Live"', () => {
    const html = render(<ul><MatchRow match={mk({ status: 'IN_PLAY', minute: 67, score: { winner: null, duration: 'REGULAR', fullTime: { home: 1, away: 0 }, halfTime: { home: 1, away: 0 } } })} nowMs={NOW} /></ul>);
    expect(html).toContain('67th minute');
    expect(html).toContain('Score may be delayed');
    expect(html).not.toMatch(/>\s*LIVE\s*</);
  });
  test('stale in-play match is flagged', () => {
    const html = render(<ul><MatchRow match={mk({ status: 'IN_PLAY', lastUpdated: '2026-11-25T15:00:00Z' })} nowMs={NOW} /></ul>);
    expect(html).toContain('Last update is old');
  });
  test('long names are kept intact (truncated by CSS, full name in title) and link to match page', () => {
    const html = render(<ul><MatchRow match={mk()} nowMs={NOW} /></ul>);
    expect(html).toContain('title="Wolverhampton Wanderers Football Club Extended"');
    expect(html).toContain('href="/match/501-wolverhampton-wanderers-football-club-extended-vs-brighton-hove-albion-fc"');
    expect(html).toContain('Kick-off 15:00 UTC');
  });
  test('missing crest falls back to initials; https crest renders an image', () => {
    expect(renderToStaticMarkup(<TeamCrest name="Real Madrid CF" />)).toContain('>RM<');
    expect(renderToStaticMarkup(<TeamCrest name="X" src="http://insecure/x.png" />)).not.toContain('<img');
    expect(renderToStaticMarkup(<TeamCrest name="X" src="https://ok/x.png" />)).toContain('<img');
  });
  test('status speech for disrupted matches', () => {
    expect(matchStatusSpeech(mk({ status: 'POSTPONED' }))).toBe('Postponed.');
    expect(matchStatusSpeech(mk({ status: 'FINISHED', score: { winner: 'HOME_TEAM', duration: 'PENALTY_SHOOTOUT', fullTime: { home: 1, away: 1 }, halfTime: { home: 0, away: 0 } } }))).toBe('Full time after penalties.');
  });
});

describe('honest states', () => {
  test('unavailable standings copy never claims off-season', () => {
    const c = standingsStateCopy({ status: 'UNAVAILABLE', reason: 'no_data', lastUpdated: null }, 'La Liga');
    expect(c.title).not.toMatch(/off[- ]?season/i);
    expect(c.body).not.toMatch(/season has concluded/i);
    expect(c.body).toContain('not an off-season');
    expect(c.title).toContain('temporarily unavailable');
  });
  test('StateMessage renders role=status and actions', () => {
    const html = renderToStaticMarkup(<StateMessage title="No matches" actions={[{ href: '/results', label: 'Recent results' }]} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('href="/results"');
  });
  test('FreshnessNote never invents a timestamp', () => {
    expect(renderToStaticMarkup(<FreshnessNote state={{ status: 'AVAILABLE', lastUpdated: null }} />)).toContain('Update time not available');
    expect(renderToStaticMarkup(<FreshnessNote state={{ status: 'AVAILABLE', lastUpdated: '2026-11-25T15:55:00.000Z' }} />)).toContain('15:55 UTC');
  });
});

describe('StandingsTable', () => {
  const row = (pos: number, name: string) => ({
    position: pos, team: { id: pos, name, shortName: name, tla: 'T', crest: '' }, playedGames: 10, form: 'W,D,L',
    won: 5, draw: 3, lost: 2, points: 18, goalsFor: 15, goalsAgainst: 10, goalDifference: 5,
  });
  test('compact + limit renders only N rows with signed GD and team links', () => {
    const html = renderToStaticMarkup(<StandingsTable table={[1, 2, 3, 4, 5, 6].map((i) => row(i, `Team ${i}`))} compact limit={5} caption="PL top five" />);
    expect((html.match(/<tr/g) ?? []).length).toBe(6); // header + 5
    expect(html).toContain('+5');
    expect(html).toContain('href="/teams/1-team-1"');
    expect(html).not.toContain('Form');
  });
  test('full table exposes form with accessible label', () => {
    const html = renderToStaticMarkup(<StandingsTable table={[row(1, 'A')]} />);
    expect(html).toContain('Recent form: Win, Draw, Loss');
  });
});

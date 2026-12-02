import { deriveMatchDisplay } from '@/lib/match-display';

const base = {
  id: 1, utcDate: '2026-12-02T12:00:00Z', status: 'FINISHED', matchday: 1, stage: 'REGULAR_SEASON', group: null,
  lastUpdated: '2026-12-02T14:00:00Z', minute: null,
  homeTeam: { id: 1, name: 'A', shortName: 'A', tla: 'AAA', crest: '' },
  awayTeam: { id: 2, name: 'B', shortName: 'B', tla: 'BBB', crest: '' },
};

function d(home: unknown, away: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return deriveMatchDisplay({ ...base, score: { winner: null, duration: 'REGULAR', fullTime: { home, away }, halfTime: { home: null, away: null } } } as any);
}

describe('deriveMatchDisplay score guard', () => {
  test('valid scores pass through', () => {
    const r = d(2, 0);
    expect([r.homeScore, r.awayScore]).toEqual([2, 0]);
  });
  test('negative, fractional or non-numeric scores are never rendered', () => {
    expect([d(-1, 3).homeScore, d(-1, 3).awayScore]).toEqual([null, 3]);
    expect(d(1.5, 0).homeScore).toBeNull();
    expect(d('2', 0).homeScore).toBeNull();
    expect(d(0, -2).awayScore).toBeNull();
  });
});

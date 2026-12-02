import { competitionOptions, parseCompetitionParam, applyCompetitionFilter, hasAnyParam } from '../filters';
import type { Match } from '../types';

const m = (code: string, name: string, id: number) =>
  ({ id, utcDate: '2026-11-25T15:00:00Z', competition: { code, name } } as unknown as Match);

describe('match-day filters', () => {
  test('options: All, the six tracked leagues, then other competitions present in data (A–Z)', () => {
    const opts = competitionOptions([m('PPL', 'Primeira Liga', 1), m('DED', 'Eredivisie', 2), m('PL', 'Premier League', 3)]);
    expect(opts.map((o) => o.value)).toEqual(['all', 'PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'DED', 'PPL']);
  });
  test('competition param is normalised and validated', () => {
    expect(parseCompetitionParam('pl')).toBe('PL');
    expect(parseCompetitionParam(['bl1'])).toBe('BL1');
    expect(parseCompetitionParam('<script>')).toBe('all');
    expect(parseCompetitionParam(undefined)).toBe('all');
  });
  test('filtering and noindex detection', () => {
    const ms = [m('PL', 'PL', 1), m('PD', 'PD', 2)];
    expect(applyCompetitionFilter(ms, 'PD').map((x) => x.id)).toEqual([2]);
    expect(applyCompetitionFilter(ms, 'all')).toHaveLength(2);
    expect(hasAnyParam({})).toBe(false);
    expect(hasAnyParam({ date: '2026-11-24' })).toBe(true);
    expect(hasAnyParam({ date: undefined, team: '' })).toBe(false);
  });
});

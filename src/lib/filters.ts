/**
 * Competition filter options for match-day pages: "All", the tracked leagues,
 * then any other competition present in the data (real data only).
 */
import type { Match } from './types';
import { LEAGUES } from './leagues';

export interface CompetitionOption { value: string; label: string }

export function competitionOptions(matches: readonly Match[]): CompetitionOption[] {
  const present = new Map<string, string>();
  for (const m of matches) if (m.competition?.code) present.set(m.competition.code, m.competition.name);
  const tracked = LEAGUES.map((l) => ({ value: l.code, label: l.shortName }));
  const others = [...present.entries()]
    .filter(([code]) => !LEAGUES.some((l) => l.code === code))
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
  return [{ value: 'all', label: 'All' }, ...tracked, ...others];
}

export function parseCompetitionParam(raw: string | string[] | undefined): string {
  const v = (Array.isArray(raw) ? raw[0] : raw)?.toUpperCase();
  return v && /^[A-Z0-9]{2,5}$/.test(v) ? v : 'all';
}

export function applyCompetitionFilter(matches: readonly Match[], code: string): Match[] {
  return code === 'all' ? [...matches] : matches.filter((m) => m.competition?.code === code);
}

/** Any query param present → page variant is noindex,follow (canonical is the bare path). */
export function hasAnyParam(sp: Record<string, string | string[] | undefined>): boolean {
  return Object.values(sp).some((v) => (Array.isArray(v) ? v.length > 0 : !!v));
}

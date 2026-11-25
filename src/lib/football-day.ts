/**
 * Pure helpers for match-day views (fixtures, results, live board).
 * No I/O — safe for unit tests and client components.
 *
 * Match days are UTC calendar days (the cache keys and provider feeds are
 * UTC-based). Kickoff times are converted to the viewer's timezone by
 * <LocalTime/> on the client.
 */

import type { Match, MatchStatus } from './types';
import { LEAGUES } from './leagues';
import { providerUpdateMs } from './data-status';

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function shiftDay(iso: string, days: number): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return isoDay(new Date(t + days * 86_400_000));
}

/**
 * Validate a ?date= param. Accepts YYYY-MM-DD within ±maxDays of today;
 * anything else returns null (caller falls back to today).
 */
export function parseDayParam(raw: string | string[] | undefined, todayIso: string, maxDays = 366): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!v || !ISO_DAY_RE.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  if (!Number.isFinite(t) || isoDay(new Date(t)) !== v) return null;
  const diff = Math.abs(t - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000;
  return diff <= maxDays ? v : null;
}

export function matchDay(m: Pick<Match, 'utcDate'>): string {
  return m.utcDate.slice(0, 10);
}

/** Human label for a day relative to today: Today / Yesterday / Tomorrow / "Sat 14 Mar". */
export function dayLabel(iso: string, todayIso: string): string {
  if (iso === todayIso) return 'Today';
  if (iso === shiftDay(todayIso, -1)) return 'Yesterday';
  if (iso === shiftDay(todayIso, 1)) return 'Tomorrow';
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  });
}

export function longDayLabel(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

/** Status precedence when the same match appears in several feeds. */
const STATUS_RANK: Record<MatchStatus, number> = {
  SCHEDULED: 0, TIMED: 1, POSTPONED: 2, SUSPENDED: 3, CANCELLED: 3,
  IN_PLAY: 4, PAUSED: 4, FINISHED: 5,
};

/**
 * Merge matches from several feeds by id. The newer provider `lastUpdated`
 * wins; on a tie (or missing timestamps) the more advanced status wins.
 */
export function mergeMatches(...lists: readonly (readonly Match[])[]): Match[] {
  const byId = new Map<number, Match>();
  for (const list of lists) {
    for (const m of list) {
      if (!m || typeof m.id !== 'number') continue;
      const prev = byId.get(m.id);
      if (!prev) { byId.set(m.id, m); continue; }
      const a = providerUpdateMs(prev);
      const b = providerUpdateMs(m);
      const newer = Number.isFinite(b) && (!Number.isFinite(a) || b > a);
      const sameTime = (Number.isFinite(a) && Number.isFinite(b) && a === b) || (!Number.isFinite(a) && !Number.isFinite(b));
      if (newer || (sameTime && STATUS_RANK[m.status] > STATUS_RANK[prev.status])) byId.set(m.id, m);
    }
  }
  return [...byId.values()];
}

export function byKickoff(a: Pick<Match, 'utcDate' | 'id'>, b: Pick<Match, 'utcDate' | 'id'>): number {
  return a.utcDate.localeCompare(b.utcDate) || a.id - b.id;
}

export type StatusBucket = 'live' | 'halftime' | 'finished' | 'upcoming' | 'disrupted';

export function statusBucket(status: MatchStatus): StatusBucket {
  switch (status) {
    case 'IN_PLAY': return 'live';
    case 'PAUSED': return 'halftime';
    case 'FINISHED': return 'finished';
    case 'SCHEDULED':
    case 'TIMED': return 'upcoming';
    default: return 'disrupted'; // POSTPONED / SUSPENDED / CANCELLED
  }
}

export function bucketMatches(matches: readonly Match[]): Record<StatusBucket, Match[]> {
  const out: Record<StatusBucket, Match[]> = { live: [], halftime: [], finished: [], upcoming: [], disrupted: [] };
  for (const m of [...matches].sort(byKickoff)) out[statusBucket(m.status)].push(m);
  return out;
}

export const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'In play' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'finished', label: 'Finished' },
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number]['value'];

export function parseStatusFilter(raw: string | string[] | undefined): StatusFilter {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return STATUS_FILTERS.some((f) => f.value === v) ? (v as StatusFilter) : 'all';
}

export function applyStatusFilter(matches: readonly Match[], f: StatusFilter): Match[] {
  if (f === 'all') return [...matches];
  if (f === 'live') return matches.filter((m) => m.status === 'IN_PLAY' || m.status === 'PAUSED');
  return matches.filter((m) => statusBucket(m.status) === f);
}

/** Case-insensitive team filter over name / shortName / tla. */
export function applyTeamFilter(matches: readonly Match[], q: string | undefined): Match[] {
  const needle = (q ?? '').trim().toLowerCase();
  if (!needle) return [...matches];
  const hit = (t: Match['homeTeam']) =>
    [t?.name, t?.shortName, t?.tla].some((s) => s && s.toLowerCase().includes(needle));
  return matches.filter((m) => hit(m.homeTeam) || hit(m.awayTeam));
}

export interface CompetitionGroup {
  code: string;
  name: string;
  emblem: string;
  matches: Match[];
}

/** Group by competition; tracked leagues first (registry order), then A–Z. */
export function groupByCompetition(matches: readonly Match[]): CompetitionGroup[] {
  const groups = new Map<string, CompetitionGroup>();
  for (const m of [...matches].sort(byKickoff)) {
    const code = m.competition?.code ?? 'OTHER';
    let g = groups.get(code);
    if (!g) {
      g = { code, name: m.competition?.name ?? 'Other', emblem: m.competition?.emblem ?? '', matches: [] };
      groups.set(code, g);
    }
    g.matches.push(m);
  }
  const order = (code: string) => {
    const i = LEAGUES.findIndex((l) => l.code === code);
    return i === -1 ? LEAGUES.length : i;
  };
  return [...groups.values()].sort((a, b) => order(a.code) - order(b.code) || a.name.localeCompare(b.name));
}

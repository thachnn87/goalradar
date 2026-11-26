/**
 * Batch 3B — Team Centre view model.
 *
 * Identity: the stored team record (`/teams/{id}`, orchestrator team phase).
 * When it is missing, the team's own row in a stored league table supplies a
 * minimal identity (name, crest) — the official metadata fields are then
 * simply absent. Nothing is inferred.
 *
 * Competition context and fixtures come from the stored league standings and
 * league feeds (Batch 1). KV reads only, through shared L1-cached readers.
 */
import type { StandingEntry, TeamDetail } from './types';
import type { League } from './leagues';
import { LEAGUES } from './leagues';
import type { StandingsPayload } from './data-status';
import { getTeamCached } from './api';
import { getAllLeagueStandings } from './football-view';
import { getTeamMatchLists, type TeamMatchLists } from './team-view';

export interface TeamIdentity {
  id: number;
  name: string;
  shortName: string | null;
  tla: string | null;
  crest: string | null;
  country: string | null;
  founded: number | null;
  venue: string | null;
  website: string | null;
  clubColors: string | null;
  coach: string | null;
  /** 'team' = full stored record; 'standings' = minimal identity from a league table row. */
  source: 'team' | 'standings';
}

const nonEmpty = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null);

export function identityFromTeam(t: TeamDetail): TeamIdentity {
  const coach = t.coach ? nonEmpty([t.coach.firstName, t.coach.lastName].filter(Boolean).join(' ')) : null;
  return {
    id: t.id, name: t.name, shortName: nonEmpty(t.shortName), tla: nonEmpty(t.tla), crest: nonEmpty(t.crest),
    country: nonEmpty(t.area?.name), founded: t.founded ?? null, venue: nonEmpty(t.venue),
    website: t.website && /^https?:\/\//.test(t.website) ? t.website : null,
    clubColors: nonEmpty(t.clubColors), coach, source: 'team',
  };
}

export function identityFromStanding(row: StandingEntry): TeamIdentity {
  return {
    id: row.team.id, name: row.team.name, shortName: nonEmpty(row.team.shortName), tla: nonEmpty(row.team.tla),
    crest: nonEmpty(row.team.crest), country: null, founded: null, venue: null, website: null, clubColors: null,
    coach: null, source: 'standings',
  };
}

export interface TeamStanding {
  league: League;
  competitionName: string;
  row: StandingEntry;
  tableSize: number;
  /** Up to two places either side (including the team), for context. */
  neighbours: StandingEntry[];
}

/** Pure: the team's row in every stored league TOTAL table that contains it. */
export function standingsForTeam(
  teamId: number,
  payloads: ReadonlyArray<{ league: League; payload: StandingsPayload | null }>,
): TeamStanding[] {
  const out: TeamStanding[] = [];
  for (const { league, payload } of payloads) {
    const table = payload?.standings?.find((s) => s.type === 'TOTAL')?.table ?? [];
    const idx = table.findIndex((r) => r.team?.id === teamId);
    if (idx < 0) continue;
    const from = Math.max(0, Math.min(idx - 2, table.length - 5));
    out.push({
      league, competitionName: payload?.competition?.name || league.name, row: table[idx],
      tableSize: table.length, neighbours: table.slice(from, from + 5),
    });
  }
  return out;
}

export interface TeamCentreData {
  identity: TeamIdentity;
  standings: TeamStanding[];
  matches: TeamMatchLists;
}

/** KV only. null = the team is in no stored record at all. */
export async function getTeamCentre(id: number, now: Date = new Date()): Promise<TeamCentreData | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [team, tables] = await Promise.all([
    getTeamCached(String(id)).catch(() => null),
    getAllLeagueStandings(),
  ]);
  const standings = standingsForTeam(id, tables);
  const identity = team ? identityFromTeam(team) : standings[0] ? identityFromStanding(standings[0].row) : null;
  if (!identity) return null;
  const expected = new Set<string>(standings.map((s) => s.league.code));
  for (const c of team?.runningCompetitions ?? []) {
    if (LEAGUES.some((l) => l.code === c.code)) expected.add(c.code);
  }
  const matches = await getTeamMatchLists(id, [...expected], now);
  return { identity, standings, matches };
}

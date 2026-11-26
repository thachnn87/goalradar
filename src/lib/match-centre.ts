/**
 * Batch 3 — Match Centre view model (pure; no IO).
 *
 * One place decides what the match page may show. Every field comes from the
 * stored match record (football-data.org shape, B1 data contract). Missing
 * data is omitted — never filled in: no invented score, venue, referee,
 * events, line-ups or statistics.
 */
import type { MatchDetail, MatchStatus } from './types';
import { resolveLiveMatchState, providerUpdateMs } from './data-status';

export type MatchPhase =
  | 'scheduled' | 'in_play' | 'half_time' | 'finished' | 'postponed' | 'suspended' | 'cancelled' | 'awarded';

export function matchPhase(status: MatchStatus | string): MatchPhase {
  switch (status) {
    case 'IN_PLAY': return 'in_play';
    case 'PAUSED': return 'half_time';
    case 'FINISHED': return 'finished';
    case 'POSTPONED': return 'postponed';
    case 'SUSPENDED': return 'suspended';
    case 'CANCELLED': return 'cancelled';
    case 'AWARDED': return 'awarded';
    default: return 'scheduled'; // SCHEDULED, TIMED, unknown
  }
}

/** Status text. In-progress is "In play" / "Half-time" — never "Live" (data contract rule 3). */
export function phaseLabel(phase: MatchPhase): string {
  return {
    scheduled: 'Scheduled', in_play: 'In play', half_time: 'Half-time', finished: 'Full time',
    postponed: 'Postponed', suspended: 'Suspended', cancelled: 'Cancelled', awarded: 'Awarded',
  }[phase];
}

export function isInProgressPhase(p: MatchPhase): boolean {
  return p === 'in_play' || p === 'half_time';
}

export interface Scoreline {
  /** Show a score at all (in progress / finished / awarded with a stored score). */
  show: boolean;
  home: number | null;
  away: number | null;
  /** Extra line: "After extra time", "Penalties 4–3", "Half-time 1–0". */
  notes: string[];
}

export function scoreline(m: MatchDetail): Scoreline {
  const phase = matchPhase(m.status);
  const ft = m.score?.fullTime;
  const home = ft?.home ?? null;
  const away = ft?.away ?? null;
  const eligible = isInProgressPhase(phase) || phase === 'finished' || phase === 'awarded';
  const show = eligible && home !== null && away !== null;
  const notes: string[] = [];
  if (show && phase === 'finished') {
    if (m.score?.duration === 'EXTRA_TIME') notes.push('After extra time');
    const pens = (m.score as { penalties?: { home: number | null; away: number | null } } | undefined)?.penalties;
    if (m.score?.duration === 'PENALTY_SHOOTOUT') {
      notes.push(pens?.home != null && pens?.away != null ? `Penalties ${pens.home}–${pens.away}` : 'Decided on penalties');
    }
  }
  const ht = m.score?.halfTime;
  if (show && (phase === 'finished' || phase === 'in_play') && ht?.home != null && ht?.away != null) {
    notes.push(`Half-time ${ht.home}–${ht.away}`);
  }
  return { show, home: show ? home : null, away: show ? away : null, notes };
}

export function minuteLabel(minute: number | null | undefined, injuryTime?: number | null): string {
  if (minute == null) return '';
  return injuryTime ? `${minute}+${injuryTime}'` : `${minute}'`;
}

export type TimelineKind = 'goal' | 'own_goal' | 'penalty_goal' | 'yellow' | 'second_yellow' | 'red' | 'sub';

export interface TimelineEvent {
  kind: TimelineKind;
  minute: number;
  injuryTime: number | null;
  /** Side the event belongs to (team that benefits for an own goal is NOT used: the scorer's team is). */
  side: 'home' | 'away' | null;
  primary: string;
  secondary: string | null;
  label: string;
}

function sideOfTeam(m: MatchDetail, teamId: number | undefined): 'home' | 'away' | null {
  if (teamId == null) return null;
  if (teamId === m.homeTeam?.id) return 'home';
  if (teamId === m.awayTeam?.id) return 'away';
  return null;
}

/** Goals, cards and substitutions that exist in the stored record, in match order. */
export function buildTimeline(m: MatchDetail): TimelineEvent[] {
  const ev: TimelineEvent[] = [];
  for (const g of m.goals ?? []) {
    if (typeof g?.minute !== 'number' || !g.scorer?.name) continue;
    const t = String(g.type ?? '').toUpperCase();
    const kind: TimelineKind = t.includes('OWN') ? 'own_goal' : t === 'PENALTY' ? 'penalty_goal' : 'goal';
    ev.push({
      kind, minute: g.minute, injuryTime: g.injuryTime ?? null, side: sideOfTeam(m, g.team?.id),
      primary: g.scorer.name,
      secondary: g.assist?.name ? `Assist: ${g.assist.name}` : null,
      label: kind === 'own_goal' ? 'Own goal' : kind === 'penalty_goal' ? 'Goal (penalty)' : 'Goal',
    });
  }
  for (const b of m.bookings ?? []) {
    if (typeof b?.minute !== 'number' || !b.player?.name) continue;
    const kind: TimelineKind = b.card === 'RED' ? 'red' : b.card === 'YELLOW_RED' ? 'second_yellow' : 'yellow';
    ev.push({
      kind, minute: b.minute, injuryTime: null, side: sideOfTeam(m, b.team?.id), primary: b.player.name, secondary: null,
      label: kind === 'red' ? 'Red card' : kind === 'second_yellow' ? 'Second yellow card' : 'Yellow card',
    });
  }
  for (const s of m.substitutions ?? []) {
    if (typeof s?.minute !== 'number' || !s.playerIn?.name) continue;
    ev.push({
      kind: 'sub', minute: s.minute, injuryTime: null, side: sideOfTeam(m, s.team?.id),
      primary: s.playerIn.name, secondary: s.playerOut?.name ? `Off: ${s.playerOut.name}` : null, label: 'Substitution',
    });
  }
  const order: Record<TimelineKind, number> = { goal: 0, own_goal: 0, penalty_goal: 0, red: 1, second_yellow: 1, yellow: 2, sub: 3 };
  return ev.sort((a, b) => a.minute - b.minute || (a.injuryTime ?? 0) - (b.injuryTime ?? 0) || order[a.kind] - order[b.kind]);
}

const STAGE_LABELS: Record<string, string> = {
  REGULAR_SEASON: 'Regular season', GROUP_STAGE: 'Group stage', LEAGUE_STAGE: 'League phase',
  PLAYOFFS: 'Play-offs', LAST_32: 'Round of 32', LAST_16: 'Round of 16', ROUND_OF_16: 'Round of 16',
  QUARTER_FINALS: 'Quarter-finals', SEMI_FINALS: 'Semi-finals', THIRD_PLACE: 'Third-place play-off', FINAL: 'Final',
};

export function stageLabel(stage: string | null | undefined): string | null {
  if (!stage) return null;
  return STAGE_LABELS[stage] ?? stage.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export interface InfoRow { label: string; value: string }

/** Only fields present in the stored record. Kick-off time is rendered separately (timezone-aware). */
export function matchInfoRows(m: MatchDetail): InfoRow[] {
  const rows: InfoRow[] = [];
  if (m.competition?.name) rows.push({ label: 'Competition', value: m.competition.name });
  const stage = stageLabel(m.stage);
  const round = [stage && stage !== 'Regular season' ? stage : null, m.matchday ? `Matchday ${m.matchday}` : null]
    .filter(Boolean).join(' · ');
  if (round) rows.push({ label: 'Round', value: round });
  if (m.group) rows.push({ label: 'Group', value: m.group.replace(/^GROUP_/, 'Group ') });
  if (m.venue) rows.push({ label: 'Venue', value: m.venue });
  const ref = (m.referees ?? []).find((r) => r?.type === 'REFEREE') ?? (m.referees ?? [])[0];
  if (ref?.name) rows.push({ label: 'Referee', value: ref.nationality ? `${ref.name} (${ref.nationality})` : ref.name });
  rows.push({ label: 'Status', value: phaseLabel(matchPhase(m.status)) });
  return rows;
}

export interface MatchFreshness {
  /** Provider's own last update of this record (ISO), when known. */
  providerUpdatedAt: string | null;
  /** In progress and the record is older than the live staleness window. */
  stale: boolean;
}

export function matchFreshness(m: MatchDetail, nowMs: number): MatchFreshness {
  const live = resolveLiveMatchState(m, nowMs);
  const ms = providerUpdateMs(m);
  return {
    providerUpdatedAt: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
    stale: live.status === 'STALE',
  };
}

/** Which unsupported detail blocks to explain (only once the match has started). */
export function unavailableDetails(m: MatchDetail): string[] {
  const phase = matchPhase(m.status);
  if (!(isInProgressPhase(phase) || phase === 'finished')) return [];
  const out: string[] = [];
  if (!m.lineups) out.push('line-ups');
  out.push('match statistics'); // not part of the stored football-data record
  if (buildTimeline(m).length === 0) out.push('match events');
  return out;
}

/** schema.org eventStatus for the JSON-LD. */
export function schemaEventStatus(phase: MatchPhase): string {
  switch (phase) {
    case 'postponed': return 'https://schema.org/EventPostponed';
    case 'cancelled': return 'https://schema.org/EventCancelled';
    default: return 'https://schema.org/EventScheduled';
  }
}

/**
 * Request-time clock for Server Components. Rendering on the server once per
 * request (ISR) is the intended point to read the clock; kept in one helper so
 * components stay free of direct impure calls.
 */
export function requestTimeMs(): number {
  return Date.now();
}

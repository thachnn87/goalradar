import Link from 'next/link';
import type { MatchDetail } from '@/lib/types';
import { teamPath } from '@/lib/url';
import { leagueByCode, leaguePath } from '@/lib/leagues';
import TeamCrest from '@/components/ui/TeamCrest';
import LocalTime from '@/components/LocalTime';
import { matchPhase, phaseLabel, isInProgressPhase, scoreline, minuteLabel, type MatchPhase } from '@/lib/match-centre';

function formatUtc(utcDate: string): string {
  return new Date(utcDate).toLocaleString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  }) + ' UTC';
}

function TeamBlock({ team, side, href }: { team: MatchDetail['homeTeam']; side: 'home' | 'away'; href: string | null }) {
  const name = team?.name || 'To be decided';
  const inner = (
    <>
      <TeamCrest src={team?.crest} name={name} size={56} className="h-12 w-12 sm:h-14 sm:w-14" />
      <span className="text-sm sm:text-base font-semibold text-gr-text text-center leading-tight break-words">{name}</span>
      <span className="sr-only">({side === 'home' ? 'home team' : 'away team'})</span>
    </>
  );
  return href ? (
    <Link href={href} className="gr-focus flex flex-col items-center gap-2 rounded-gr-sm p-1 hover:bg-gr-surface-2">
      {inner}
    </Link>
  ) : (
    <div className="flex flex-col items-center gap-2 p-1">{inner}</div>
  );
}

const PHASE_TONE: Record<MatchPhase, string> = {
  scheduled: 'text-gr-info', in_play: 'text-gr-live', half_time: 'text-gr-live', finished: 'text-gr-muted',
  postponed: 'text-gr-warn', suspended: 'text-gr-warn', cancelled: 'text-gr-subtle', awarded: 'text-gr-muted',
};

/** Default team link: the football-data team page (league namespace). */
function defaultTeamHref(team: MatchDetail['homeTeam']): string | null {
  return typeof team?.id === 'number' && team.id > 0 && team.name ? teamPath(team.id, team.name) : null;
}

/**
 * Score hero. Server component; the only client piece is the local kick-off time.
 *
 * Batch 4 options (default behaviour unchanged):
 *   teamHref        — resolve team links for another id namespace (e.g. WC-2026
 *                     FIFA ids → /world-cup-2026/teams/{slug}); null = no link.
 *   competitionHref — link for the competition line when it is not an MVP league.
 *   contextLabel    — extra context after the competition (e.g. "Round of 16").
 */
export default function MatchHeader({
  match,
  stale,
  teamHref = defaultTeamHref,
  competitionHref,
  contextLabel,
}: {
  match: MatchDetail;
  stale: boolean;
  teamHref?: (team: MatchDetail['homeTeam']) => string | null;
  competitionHref?: string | null;
  contextLabel?: string | null;
}) {
  const phase = matchPhase(match.status);
  const score = scoreline(match);
  const league = leagueByCode(match.competition?.code ?? '');
  const compHref = league ? leaguePath(league) : competitionHref ?? null;
  const inProgress = isInProgressPhase(phase);
  const clock = phase === 'in_play' && match.minute != null ? minuteLabel(match.minute) : null;
  const homeName = match.homeTeam?.name || 'To be decided';
  const awayName = match.awayTeam?.name || 'To be decided';

  return (
    <header className="gr-card p-4 sm:p-6 space-y-4" aria-labelledby="match-title">
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-gr-muted">
        {match.competition?.emblem && (
          <TeamCrest src={match.competition.emblem} name={match.competition.name} size={18} />
        )}
        {compHref ? (
          <Link href={compHref} className="gr-focus font-medium hover:text-gr-text rounded px-0.5">
            {match.competition?.name}
          </Link>
        ) : (
          <span className="font-medium">{match.competition?.name}</span>
        )}
        {match.matchday ? <span aria-hidden="true">·</span> : null}
        {match.matchday ? <span>Matchday {match.matchday}</span> : null}
        {contextLabel ? <span aria-hidden="true">·</span> : null}
        {contextLabel ? <span>{contextLabel}</span> : null}
      </div>

      <h1 id="match-title" className="sr-only">
        {homeName} vs {awayName}
        {score.show ? `, ${score.home}–${score.away}` : ''} — {phaseLabel(phase)}
      </h1>

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-6">
        <TeamBlock team={match.homeTeam} side="home" href={teamHref(match.homeTeam)} />
        <div className="flex min-w-[6.5rem] flex-col items-center gap-1 text-center" aria-live={inProgress ? 'polite' : undefined}>
          {score.show ? (
            <span className="text-4xl sm:text-5xl font-black tabular-nums text-gr-text" aria-hidden="true">
              {score.home}<span className="px-1 text-gr-subtle">–</span>{score.away}
            </span>
          ) : (
            <span className="text-2xl font-bold text-gr-subtle" aria-hidden="true">vs</span>
          )}
          <span className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wide ${PHASE_TONE[phase]}`}>
            {inProgress && <span className="h-1.5 w-1.5 rounded-full bg-gr-live motion-safe:animate-pulse" aria-hidden="true" />}
            {phaseLabel(phase)}{clock ? ` · ${clock}` : ''}
          </span>
          {inProgress && (
            <span className={`text-[11px] ${stale ? 'text-gr-warn' : 'text-gr-subtle'}`}>
              {stale ? 'Last update is old — score may have changed' : 'Scores may be delayed'}
            </span>
          )}
          {score.notes.map((n) => (
            <span key={n} className="text-[11px] text-gr-muted">{n}</span>
          ))}
        </div>
        <TeamBlock team={match.awayTeam} side="away" href={teamHref(match.awayTeam)} />
      </div>

      <div className="flex flex-col items-center gap-0.5 text-xs text-gr-muted">
        <time dateTime={match.utcDate}>{formatUtc(match.utcDate)}</time>
        <LocalTime utcDate={match.utcDate} />
        {match.venue && <span>{match.venue}</span>}
      </div>
    </header>
  );
}

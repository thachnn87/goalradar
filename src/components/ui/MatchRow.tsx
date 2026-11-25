import Link from 'next/link';
import type { Match } from '@/lib/types';
import { deriveMatchDisplay } from '@/lib/match-display';
import { matchPath } from '@/lib/url';
import { resolveLiveMatchState } from '@/lib/data-status';
import TeamCrest from './TeamCrest';
import MatchStatus from './MatchStatus';

function TeamLine({ name, crest, score, strong }: { name: string; crest: string; score: number | null; strong: boolean }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <TeamCrest src={crest} name={name} size={18} />
      <span className={`truncate text-sm ${strong ? 'font-semibold text-gr-text' : 'text-gr-muted'}`} title={name}>
        {name}
      </span>
      <span className={`ml-auto pl-2 w-6 text-right text-sm tabular-nums ${strong ? 'font-bold text-gr-text' : 'text-gr-muted'}`}>
        {score ?? ''}
      </span>
    </div>
  );
}

/**
 * One match as a dense, fully-clickable scoreboard row.
 * `showCompetition` adds the competition name (for mixed lists).
 */
export default function MatchRow({
  match,
  showCompetition = false,
  showDate = false,
  nowMs,
  lastKnown = false,
}: {
  match: Match;
  showCompetition?: boolean;
  showDate?: boolean;
  /** Render time (ms) — used to flag stale in-play data. */
  nowMs: number;
  /** DEP-0.1: in-progress record from data too old (or unconfirmed) to present as current. */
  lastKnown?: boolean;
}) {
  const d = deriveMatchDisplay(match);
  const home = match.homeTeam?.shortName || match.homeTeam?.name || 'TBD';
  const away = match.awayTeam?.shortName || match.awayTeam?.name || 'TBD';
  const live = resolveLiveMatchState(match, nowMs);
  const href = matchPath(match.id, match.homeTeam?.name, match.awayTeam?.name);

  return (
    <li>
      <Link
        href={href}
        className="gr-focus grid grid-cols-[3.75rem_1fr] items-center gap-3 px-3 py-2.5 hover:bg-gr-surface-2 transition-colors rounded-gr-sm"
        aria-label={`${match.homeTeam?.name ?? 'TBD'} versus ${match.awayTeam?.name ?? 'TBD'}${d.showScore ? `, ${lastKnown ? 'last known score ' : ''}${d.homeScore ?? 0}–${d.awayScore ?? 0}` : ''}. Match details.`}
      >
        <span className="flex flex-col items-center text-center">
          {showDate && <span className="text-[10px] text-gr-subtle mb-0.5">{d.displayDate}</span>}
          <MatchStatus match={match} stale={live.status === 'STALE'} lastKnown={lastKnown} />
        </span>
        <span className="min-w-0 space-y-1">
          {showCompetition && (
            <span className="block text-[11px] text-gr-subtle truncate">{match.competition?.name}</span>
          )}
          <TeamLine name={home} crest={match.homeTeam?.crest ?? ''} score={d.homeScore} strong={d.winner !== 'away'} />
          <TeamLine name={away} crest={match.awayTeam?.crest ?? ''} score={d.awayScore} strong={d.winner !== 'home'} />
        </span>
      </Link>
    </li>
  );
}

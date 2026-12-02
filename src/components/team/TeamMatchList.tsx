import Link from 'next/link';
import type { Match } from '@/lib/types';
import { matchPath } from '@/lib/url';
import { leagueByCode } from '@/lib/leagues';
import { deriveMatchDisplay } from '@/lib/match-display';
import { resolveLiveMatchState } from '@/lib/data-status';
import { sideOf, resultFor } from '@/lib/team-view';
import TeamCrest from '@/components/ui/TeamCrest';
import MatchStatus from '@/components/ui/MatchStatus';

const RESULT_STYLE = {
  W: 'bg-gr-accent/15 text-gr-accent',
  D: 'bg-gr-surface-2 text-gr-muted',
  L: 'bg-gr-warn/15 text-gr-warn',
} as const;
const RESULT_WORD = { W: 'Win', D: 'Draw', L: 'Loss' } as const;

/**
 * A team's matches from its own perspective: date/status, Home/Away, opponent,
 * competition and — for finished matches with a stored score — the result.
 *
 * Batch 4 (optional, default unchanged): `contextLabel` replaces the
 * competition line (e.g. the WC stage); shoot-outs are marked "pens".
 */
export default function TeamMatchList({
  matches, teamId, nowMs, contextLabel,
}: { matches: Match[]; teamId: number; nowMs: number; contextLabel?: (m: Match) => string }) {
  return (
    <ul className="gr-card divide-y divide-gr-border p-1">
      {matches.map((m) => {
        const side = sideOf(m, teamId);
        const opp = side === 'home' ? m.awayTeam : m.homeTeam;
        const oppName = opp?.name || 'To be decided';
        const d = deriveMatchDisplay(m);
        const res = resultFor(m, teamId);
        const own = side === 'home' ? d.homeScore : d.awayScore;
        const their = side === 'home' ? d.awayScore : d.homeScore;
        const comp = contextLabel?.(m) ?? leagueByCode(m.competition?.code ?? '')?.shortName ?? m.competition?.name ?? '';
        const pens = d.showScore && m.score?.duration === 'PENALTY_SHOOTOUT';
        const live = resolveLiveMatchState(m, nowMs);
        const label = `${side === 'home' ? 'Home' : 'Away'} vs ${oppName}, ${comp}${d.showScore && own != null && their != null ? `, ${own}–${their}${pens ? ' after penalties' : ''}` : ''}${res ? `, ${RESULT_WORD[res].toLowerCase()}` : ''}. Match details.`;
        return (
          <li key={m.id}>
            <Link
              href={matchPath(m.id, m.homeTeam?.name, m.awayTeam?.name)}
              aria-label={label}
              className="gr-focus grid grid-cols-[3.75rem_auto_1fr_auto] items-center gap-3 rounded-gr-sm px-3 py-2.5 hover:bg-gr-surface-2"
            >
              <span className="flex flex-col items-center text-center">
                <span className="mb-0.5 text-[10px] text-gr-subtle">{d.displayDate}</span>
                <MatchStatus match={m} stale={live.status === 'STALE'} />
              </span>
              <span
                aria-hidden="true"
                title={side === 'home' ? 'Home' : 'Away'}
                className="w-6 rounded bg-gr-surface-2 text-center text-[11px] font-bold text-gr-muted"
              >
                {side === 'home' ? 'H' : 'A'}
              </span>
              <span className="min-w-0" aria-hidden="true">
                <span className="flex items-center gap-2">
                  <TeamCrest src={opp?.crest} name={oppName} size={18} />
                  <span className="truncate text-sm font-medium text-gr-text">{oppName}</span>
                </span>
                <span className="block truncate text-[11px] text-gr-subtle">{comp}</span>
              </span>
              <span className="flex items-center gap-2" aria-hidden="true">
                {d.showScore && own != null && their != null && (
                  <span className="text-sm font-bold tabular-nums text-gr-text">
                    {own}–{their}{pens && <span className="ml-1 text-[10px] font-medium text-gr-subtle">pens</span>}
                  </span>
                )}
                {res && (
                  <span className={`inline-flex h-6 w-6 items-center justify-center rounded text-xs font-bold ${RESULT_STYLE[res]}`}>{res}</span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

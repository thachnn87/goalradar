import Link from 'next/link';
import type { League } from '@/lib/leagues';
import { leaguePath } from '@/lib/leagues';
import type { StandingEntry } from '@/lib/types';
import TeamCrest from './TeamCrest';

/** Competition card. Shows the current leader only when a real table exists. */
export default function LeagueCard({
  league,
  emblem,
  leader,
  teamCount,
}: {
  league: League;
  emblem?: string;
  leader?: StandingEntry | null;
  teamCount?: number | null;
}) {
  return (
    <Link
      href={leaguePath(league)}
      className="gr-focus gr-card group flex min-w-0 items-center gap-3 p-3 sm:p-4 hover:border-gr-border-strong hover:bg-gr-surface-2/50 transition-colors"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-gr-sm bg-gr-surface-2">
        {emblem ? <TeamCrest src={emblem} name={league.name} size={28} /> : <span aria-hidden="true" className="text-xl">{league.flag}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-gr-text group-hover:text-gr-accent">{league.name}</span>
        <span className="block truncate text-xs text-gr-subtle">
          {league.region}
          {teamCount ? ` · ${teamCount} teams` : ''}
          {leader ? ` · Leader: ${leader.team.shortName || leader.team.name} (${leader.points} pts)` : ''}
        </span>
      </span>
      <span aria-hidden="true" className="text-gr-subtle group-hover:text-gr-accent">→</span>
    </Link>
  );
}

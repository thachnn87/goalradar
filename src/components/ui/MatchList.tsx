import Link from 'next/link';
import type { Match } from '@/lib/types';
import { groupByCompetition } from '@/lib/football-day';
import { leagueByCode, leaguePath } from '@/lib/leagues';
import MatchRow from './MatchRow';
import TeamCrest from './TeamCrest';

/** Flat list of match rows inside a card. */
export function MatchRows({
  matches, nowMs, showCompetition = false, showDate = false, lastKnownIds,
}: { matches: Match[]; nowMs: number; showCompetition?: boolean; showDate?: boolean; lastKnownIds?: ReadonlySet<number> }) {
  return (
    <ul className="gr-card divide-y divide-gr-border p-1">
      {matches.map((m) => (
        <MatchRow key={m.id} match={m} nowMs={nowMs} showCompetition={showCompetition} showDate={showDate} lastKnown={lastKnownIds?.has(m.id)} />
      ))}
    </ul>
  );
}

/** Matches grouped under competition headers (tracked leagues first). */
export default function MatchListByCompetition({
  matches, nowMs, showDate = false, headingLevel = 3, lastKnownIds,
}: { matches: Match[]; nowMs: number; showDate?: boolean; headingLevel?: 2 | 3; lastKnownIds?: ReadonlySet<number> }) {
  const groups = groupByCompetition(matches);
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className="space-y-4">
      {groups.map((g) => {
        const league = leagueByCode(g.code);
        return (
          <section key={g.code} aria-label={g.name} className="gr-card overflow-hidden">
            <header className="flex items-center gap-2 px-3 py-2 border-b border-gr-border bg-gr-surface-2/50">
              <TeamCrest src={g.emblem} name={g.name} size={18} />
              <H className="text-sm font-semibold text-gr-text truncate">{g.name}</H>
              <span className="text-xs text-gr-subtle">{g.matches.length}</span>
              {league && (
                <Link href={leaguePath(league)} className="gr-focus ml-auto text-xs font-medium text-gr-accent hover:text-gr-accent-strong rounded">
                  {league.shortName} →
                </Link>
              )}
            </header>
            <ul className="divide-y divide-gr-border p-1">
              {g.matches.map((m) => <MatchRow key={m.id} match={m} nowMs={nowMs} showDate={showDate} lastKnown={lastKnownIds?.has(m.id)} />)}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

import Link from 'next/link';
import type { StandingEntry } from '@/lib/types';
import { teamPath } from '@/lib/url';
import TeamCrest from '@/components/ui/TeamCrest';

/**
 * League table (PRODUCT-002 design system).
 *
 * - `compact`: #, club, P, GD, Pts — for previews and narrow cards.
 * - full: adds W, D, L, GF, GA and recent form; low-priority columns hide on
 *   small screens instead of forcing horizontal scroll for the core columns.
 *
 * Qualification / relegation zones are intentionally NOT drawn: they differ
 * per competition and season and are not part of the provider payload we
 * cache. See DESIGN_SYSTEM.md §Standings.
 */

function FormPills({ form }: { form: string | null }) {
  if (!form) return <span className="text-gr-subtle">–</span>;
  const results = form.split(/[,\s]+/).filter(Boolean).slice(-5);
  const tone: Record<string, string> = {
    W: 'bg-gr-accent/20 text-gr-accent',
    D: 'bg-gr-surface-2 text-gr-muted',
    L: 'bg-gr-live/15 text-gr-live',
  };
  const word: Record<string, string> = { W: 'Win', D: 'Draw', L: 'Loss' };
  return (
    <span className="inline-flex gap-0.5" aria-label={`Recent form: ${results.map((r) => word[r] ?? r).join(', ')}`}>
      {results.map((r, i) => (
        <span key={i} aria-hidden="true" className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold ${tone[r] ?? 'text-gr-subtle'}`}>
          {r}
        </span>
      ))}
    </span>
  );
}

export default function StandingsTable({
  table,
  compact = false,
  limit,
  caption,
  highlightTeamId,
}: {
  table: StandingEntry[];
  compact?: boolean;
  limit?: number;
  caption?: string;
  highlightTeamId?: number;
}) {
  const rows = typeof limit === 'number' ? table.slice(0, limit) : table;
  const hasForm = !compact && rows.some((r) => r.form);
  const th = 'px-2 py-2 text-center font-medium';
  const td = 'px-2 py-2 text-center tabular-nums';
  const wide = 'hidden sm:table-cell';

  return (
    <div className="gr-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="text-[11px] uppercase tracking-wider text-gr-subtle border-b border-gr-border">
              <th scope="col" className="px-3 py-2 text-left w-8"><abbr title="Position" className="no-underline">#</abbr></th>
              <th scope="col" className="px-2 py-2 text-left">Club</th>
              <th scope="col" className={th}><abbr title="Played" className="no-underline">P</abbr></th>
              {!compact && <th scope="col" className={`${th} ${wide}`}><abbr title="Won" className="no-underline">W</abbr></th>}
              {!compact && <th scope="col" className={`${th} ${wide}`}><abbr title="Drawn" className="no-underline">D</abbr></th>}
              {!compact && <th scope="col" className={`${th} ${wide}`}><abbr title="Lost" className="no-underline">L</abbr></th>}
              {!compact && <th scope="col" className={`${th} hidden md:table-cell`}><abbr title="Goals for" className="no-underline">GF</abbr></th>}
              {!compact && <th scope="col" className={`${th} hidden md:table-cell`}><abbr title="Goals against" className="no-underline">GA</abbr></th>}
              <th scope="col" className={th}><abbr title="Goal difference" className="no-underline">GD</abbr></th>
              <th scope="col" className={`${th} text-gr-text`}><abbr title="Points" className="no-underline">Pts</abbr></th>
              {hasForm && <th scope="col" className={`${th} hidden lg:table-cell`}>Form</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gr-border">
            {rows.map((e) => {
              const name = e.team?.shortName || e.team?.name || 'Unknown';
              const hl = highlightTeamId != null && e.team?.id === highlightTeamId;
              return (
                <tr key={`${e.position}-${e.team?.id}`} className={hl ? 'bg-gr-accent/10' : 'hover:bg-gr-surface-2/60'}>
                  <td className="px-3 py-2 text-left tabular-nums text-gr-muted">{e.position}</td>
                  <td className="px-2 py-2 max-w-0 w-full">
                    {e.team?.id ? (
                      <Link href={teamPath(e.team.id, e.team.name)} className="gr-focus flex items-center gap-2 min-w-0 rounded hover:text-gr-accent">
                        <TeamCrest src={e.team.crest} name={e.team.name ?? name} size={18} />
                        <span className="truncate font-medium text-gr-text" title={e.team.name}>{name}</span>
                      </Link>
                    ) : (
                      <span className="truncate">{name}</span>
                    )}
                  </td>
                  <td className={`${td} text-gr-muted`}>{e.playedGames}</td>
                  {!compact && <td className={`${td} ${wide} text-gr-muted`}>{e.won}</td>}
                  {!compact && <td className={`${td} ${wide} text-gr-muted`}>{e.draw}</td>}
                  {!compact && <td className={`${td} ${wide} text-gr-muted`}>{e.lost}</td>}
                  {!compact && <td className={`${td} hidden md:table-cell text-gr-muted`}>{e.goalsFor}</td>}
                  {!compact && <td className={`${td} hidden md:table-cell text-gr-muted`}>{e.goalsAgainst}</td>}
                  <td className={`${td} text-gr-muted`}>{e.goalDifference > 0 ? `+${e.goalDifference}` : e.goalDifference}</td>
                  <td className={`${td} font-bold text-gr-text`}>{e.points}</td>
                  {hasForm && <td className={`${td} hidden lg:table-cell`}><FormPills form={e.form} /></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

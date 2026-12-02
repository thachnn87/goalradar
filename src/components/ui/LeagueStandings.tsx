import Link from 'next/link';
import type { LeagueView } from '@/lib/league-view';
import { tableLabel } from '@/lib/league-view';
import { leaguePath } from '@/lib/leagues';
import StandingsTable from '@/components/StandingsTable';
import StateMessage, { standingsStateCopy } from './StateMessage';
import FreshnessNote from './FreshnessNote';

/** A table older than this is labelled "data may be out of date". */
export const STANDINGS_STALE_AFTER_MS = 3 * 3_600_000;

/**
 * Standings block for a league: honest state handling + one table per TOTAL
 * table (league phase or groups). `limit` makes a compact preview.
 */
export default function LeagueStandings({ view, limit }: { view: LeagueView; limit?: number }) {
  const { league, state, tables } = view;
  const copy = standingsStateCopy(state, league.name);

  if (state.status === 'UNAVAILABLE' || tables.length === 0) {
    return (
      <StateMessage tone="warn" title={copy.title} body={copy.body}
        actions={[{ href: leaguePath(league, 'results'), label: `${league.shortName} results` }, { href: leaguePath(league, 'fixtures'), label: `${league.shortName} fixtures` }]} />
    );
  }

  const shown = limit ? tables.slice(0, 1) : tables;
  return (
    <div className="space-y-4">
      {(state.status === 'ARCHIVED' || state.status === 'UPCOMING') && (
        <p role="status" className="text-sm text-gr-warn">{copy.title}. {copy.body}</p>
      )}
      {shown.map((t, i) => {
        const label = tableLabel(t, tables.length);
        return (
          <div key={`${t.stage}-${t.group ?? i}`} className="space-y-2">
            {label && !limit && <h3 className="text-sm font-semibold capitalize text-gr-text">{label}</h3>}
            <StandingsTable
              table={t.table}
              compact={!!limit}
              limit={limit}
              caption={`${league.name}${label ? ` ${label}` : ''} standings${view.season ? `, season ${view.season}` : ''}`}
            />
          </div>
        );
      })}
      {limit ? (
        <Link href={leaguePath(league, 'standings')} className="gr-focus inline-block rounded text-sm font-medium text-gr-accent hover:text-gr-accent-strong">
          Full {league.shortName} table →
        </Link>
      ) : (
        // Rebuild 2026-11-28: show when GoalRadar last refreshed this table and
        // flag it once it is older than three orchestrator cycles' worth (3 h).
        <FreshnessNote state={state} fetchedAt={view.payload?.fetchedAt ?? null} staleAfterMs={STANDINGS_STALE_AFTER_MS} nowMs={view.nowMs} />
      )}
    </div>
  );
}

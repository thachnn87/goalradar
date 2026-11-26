import Link from 'next/link';
import type { MatchDetail, StandingEntry } from '@/lib/types';
import { getStandingsCached } from '@/lib/api';
import { getTeamMatchLists } from '@/lib/team-view';
import { leagueByCode, leaguePath } from '@/lib/leagues';
import { teamPath } from '@/lib/url';
import Section from '@/components/ui/Section';
import { MatchRows } from '@/components/ui/MatchList';
import TeamCrest from '@/components/ui/TeamCrest';

function StandingsRows({ rows, highlight }: { rows: StandingEntry[]; highlight: Set<number> }) {
  return (
    <div className="gr-card overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">League position of both teams</caption>
        <thead>
          <tr className="text-xs text-gr-subtle">
            <th scope="col" className="px-3 py-2 text-left font-medium">#</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">Team</th>
            <th scope="col" className="px-2 py-2 text-right font-medium"><abbr title="Played">P</abbr></th>
            <th scope="col" className="px-2 py-2 text-right font-medium"><abbr title="Goal difference">GD</abbr></th>
            <th scope="col" className="px-3 py-2 text-right font-medium"><abbr title="Points">Pts</abbr></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gr-border">
          {rows.map((r) => (
            <tr key={r.team.id} className={highlight.has(r.team.id) ? 'text-gr-text' : 'text-gr-muted'}>
              <td className="px-3 py-2 tabular-nums">{r.position}</td>
              <td className="px-3 py-2">
                <Link href={teamPath(r.team.id, r.team.name)} className="gr-focus inline-flex items-center gap-2 rounded hover:text-gr-text">
                  <TeamCrest src={r.team.crest} name={r.team.name} size={16} />
                  <span className="truncate">{r.team.shortName || r.team.name}</span>
                </Link>
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{r.playedGames}</td>
              <td className="px-2 py-2 text-right tabular-nums">{r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}</td>
              <td className="px-3 py-2 text-right font-semibold tabular-nums">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Related content for a match: both teams' league positions and their other
 * fixtures/results. KV reads only, through the shared L1-cached league readers
 * (the two teams share one set of feed reads — no N+1). Sections without
 * stored data are omitted; nothing is inferred.
 */
export default async function MatchRelated({ match, nowMs }: { match: MatchDetail; nowMs: number }) {
  const league = leagueByCode(match.competition?.code ?? '');
  const homeId = match.homeTeam?.id ?? 0;
  const awayId = match.awayTeam?.id ?? 0;
  const teams = [
    { id: homeId, name: match.homeTeam?.name },
    { id: awayId, name: match.awayTeam?.name },
  ].filter((t): t is { id: number; name: string } => t.id > 0 && !!t.name);

  const [standings, ...lists] = await Promise.all([
    league ? getStandingsCached(league.code).catch(() => null) : Promise.resolve(null),
    ...teams.map((t) => getTeamMatchLists(t.id, league ? [league.code] : [], new Date(nowMs))),
  ]);

  const table = standings?.standings?.find((s) => s.type === 'TOTAL')?.table ?? [];
  const ids = new Set(teams.map((t) => t.id));
  const standingRows = table.filter((r) => ids.has(r.team.id)).sort((a, b) => a.position - b.position);

  const blocks = teams.map((t, i) => ({
    team: t,
    next: lists[i].upcoming.filter((m) => m.id !== match.id).slice(0, 3),
    last: lists[i].recent.filter((m) => m.id !== match.id).slice(0, 3),
  }));

  return (
    <>
      {league && standingRows.length > 0 && (
        <Section id="match-standings" title={`${league.shortName} table`} href={leaguePath(league, 'standings')} hrefLabel="Full table">
          <StandingsRows rows={standingRows} highlight={ids} />
        </Section>
      )}

      {blocks.map(({ team, next, last }) => (next.length > 0 || last.length > 0) && (
        <Section key={team.id} id={`team-${team.id}-matches`} title={team.name} href={teamPath(team.id, team.name)} hrefLabel="Team page">
          <div className="grid gap-4 sm:grid-cols-2">
            {next.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gr-subtle">Next fixtures</h3>
                <MatchRows matches={next} nowMs={nowMs} showDate showCompetition />
              </div>
            )}
            {last.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gr-subtle">Recent results</h3>
                <MatchRows matches={last} nowMs={nowMs} showDate showCompetition />
              </div>
            )}
          </div>
        </Section>
      ))}

      {league && (
        <nav aria-label="More from this competition" className="flex flex-wrap gap-2 text-sm">
          {(['fixtures', 'results', 'standings'] as const).map((tab) => (
            <Link key={tab} href={leaguePath(league, tab)} className="gr-focus rounded-full border border-gr-border px-3 py-1 text-gr-muted hover:border-gr-border-strong hover:text-gr-text capitalize">
              {league.shortName} {tab}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}

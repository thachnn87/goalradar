import Link from 'next/link';
import { getLeagueView } from '@/lib/league-view';
import { leagueMetadata } from '@/lib/league-meta';
import { leaguePath } from '@/lib/leagues';
import { teamPath } from '@/lib/url';
import Breadcrumb from '@/components/Breadcrumb';
import StateMessage from '@/components/ui/StateMessage';
import TeamCrest from '@/components/ui/TeamCrest';

export const revalidate = 300;
type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P) {
  return leagueMetadata((await params).slug, 'teams');
}

/** Clubs are taken from the current table — the only reliable team list we cache. */
export default async function LeagueTeamsPage({ params }: P) {
  const v = await getLeagueView((await params).slug);
  const { league } = v;
  const rows = v.tables.flatMap((t) => t.table)
    .filter((r, i, a) => r.team?.id && a.findIndex((x) => x.team.id === r.team.id) === i)
    .sort((a, b) => a.team.name.localeCompare(b.team.name));

  return (
    <div className="space-y-5">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues', href: '/leagues' }, { label: league.name, href: leaguePath(league) }, { label: 'Clubs' }]} />
      <h1 className="text-xl font-bold text-gr-text">{league.name} clubs</h1>
      {rows.length ? (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => (
            <li key={r.team.id}>
              <Link href={teamPath(r.team.id, r.team.name)} className="gr-focus gr-card flex items-center gap-3 p-3 hover:border-gr-border-strong hover:bg-gr-surface-2/50">
                <TeamCrest src={r.team.crest} name={r.team.name} size={28} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-gr-text">{r.team.name}</span>
                  <span className="block text-xs text-gr-subtle">{ordinal(r.position)} · {r.points} pts · {r.playedGames} played</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <StateMessage title={`${league.name} club list isn't available right now`}
          body="The club list comes from the current table, which we couldn't load. Please check back shortly." />
      )}
    </div>
  );
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

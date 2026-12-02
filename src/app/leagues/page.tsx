import type { Metadata } from 'next';
import Link from 'next/link';
import { getAllLeagueStandings } from '@/lib/football-view';
import { totalTable } from '@/lib/data-status';
import { leaguePath } from '@/lib/leagues';
import Breadcrumb from '@/components/Breadcrumb';
import { PageHeader } from '@/components/ui/Section';
import LeagueCard from '@/components/ui/LeagueCard';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

export const revalidate = 600;

const TITLE = 'Football Leagues — Premier League, La Liga, Bundesliga & More';
const DESCRIPTION =
  'Tables, fixtures, results and clubs for the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the UEFA Champions League.';

export const metadata: Metadata = {
  title: pageTitle(TITLE),
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_ORIGIN}/leagues` },
  openGraph: { title: `${TITLE} | GoalRadar`, description: DESCRIPTION, type: 'website', url: `${SITE_ORIGIN}/leagues` },
};

export default async function LeaguesPage() {
  const all = await getAllLeagueStandings();
  return (
    <div className="space-y-6">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues' }]} />
      <PageHeader title="Leagues" subtitle="The competitions GoalRadar follows every week." />
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {all.map(({ league, payload }) => {
          const t = totalTable(payload?.standings);
          return (
            <li key={league.code} className="space-y-2">
              <LeagueCard league={league} emblem={payload?.competition?.emblem}
                leader={t?.table[0] && t.table[0].playedGames > 0 ? t.table[0] : null}
                teamCount={league.type === 'LEAGUE' && t ? t.table.length : null} />
              <nav aria-label={`${league.name} sections`} className="flex gap-3 px-1 text-sm">
                <Link className="gr-focus rounded text-gr-muted hover:text-gr-accent" href={leaguePath(league, 'standings')}>Table</Link>
                <Link className="gr-focus rounded text-gr-muted hover:text-gr-accent" href={leaguePath(league, 'fixtures')}>Fixtures</Link>
                <Link className="gr-focus rounded text-gr-muted hover:text-gr-accent" href={leaguePath(league, 'results')}>Results</Link>
                <Link className="gr-focus rounded text-gr-muted hover:text-gr-accent" href={leaguePath(league, 'teams')}>Clubs</Link>
              </nav>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-gr-muted">
        Looking for the 2026 World Cup? It&apos;s in our <Link href="/world-cup-2026" className="gr-focus rounded text-gr-accent hover:text-gr-accent-strong">World Cup 2026 archive</Link>.
      </p>
    </div>
  );
}

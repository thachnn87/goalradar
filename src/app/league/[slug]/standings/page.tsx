import { getLeagueView } from '@/lib/league-view';
import { leagueMetadata } from '@/lib/league-meta';
import { leaguePath } from '@/lib/leagues';
import Breadcrumb from '@/components/Breadcrumb';
import LeagueStandings from '@/components/ui/LeagueStandings';

export const revalidate = 300;
type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P) {
  return leagueMetadata((await params).slug, 'standings');
}

export default async function LeagueStandingsPage({ params }: P) {
  const v = await getLeagueView((await params).slug);
  const { league } = v;
  return (
    <div className="space-y-5">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues', href: '/leagues' }, { label: league.name, href: leaguePath(league) }, { label: 'Table' }]} />
      <h1 className="text-xl font-bold text-gr-text">{league.name} table{v.season ? ` ${v.season}` : ''}</h1>
      <LeagueStandings view={v} />
      <p className="text-xs text-gr-subtle">
        Qualification and relegation places are not marked: they vary by competition and season and are not part of the data we receive.
      </p>
    </div>
  );
}

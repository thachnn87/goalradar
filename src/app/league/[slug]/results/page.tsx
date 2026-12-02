import { getLeagueView } from '@/lib/league-view';
import { leagueMetadata } from '@/lib/league-meta';
import { leaguePath } from '@/lib/leagues';
import { matchDay, dayLabel, longDayLabel } from '@/lib/football-day';
import { resolveMatchListState } from '@/lib/data-status';
import Breadcrumb from '@/components/Breadcrumb';
import Section from '@/components/ui/Section';
import { MatchRows } from '@/components/ui/MatchList';
import StateMessage from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';

export const revalidate = 300;
type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P) {
  return leagueMetadata((await params).slug, 'results');
}

export default async function LeagueResultsPage({ params }: P) {
  const v = await getLeagueView((await params).slug);
  const { league } = v;
  const nowMs = Date.now();
  const days = [...new Set(v.results.map(matchDay))].sort().reverse();

  return (
    <div className="space-y-5">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues', href: '/leagues' }, { label: league.name, href: leaguePath(league) }, { label: 'Results' }]} />
      <h1 className="text-xl font-bold text-gr-text">{league.name} results</h1>
      {days.length ? (
        <>
          {days.map((d) => (
            <Section key={d} id={`r-${d}`} title={`${dayLabel(d, v.today)} · ${longDayLabel(d)}`}>
              <MatchRows matches={v.results.filter((m) => matchDay(m) === d)} nowMs={nowMs} />
            </Section>
          ))}
          <FreshnessNote state={resolveMatchListState(v.results)} />
        </>
      ) : (
        <StateMessage title={`${league.name} results aren't available right now`}
          body="We couldn't load recent results. Please check back shortly."
          actions={[{ href: leaguePath(league, 'fixtures'), label: 'Fixtures' }, { href: leaguePath(league, 'standings'), label: 'Table' }]} />
      )}
    </div>
  );
}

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
  return leagueMetadata((await params).slug, 'fixtures');
}

const MAX_DAYS = 21;

export default async function LeagueFixturesPage({ params }: P) {
  const v = await getLeagueView((await params).slug);
  const { league } = v;
  const nowMs = Date.now();
  const days = [...new Set(v.upcoming.map(matchDay))].sort().slice(0, MAX_DAYS);

  return (
    <div className="space-y-5">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues', href: '/leagues' }, { label: league.name, href: leaguePath(league) }, { label: 'Fixtures' }]} />
      <h1 className="text-xl font-bold text-gr-text">{league.name} fixtures</h1>
      {days.length ? (
        <>
          {days.map((d) => (
            <Section key={d} id={`f-${d}`} title={`${dayLabel(d, v.today)} · ${longDayLabel(d)}`}>
              <MatchRows matches={v.upcoming.filter((m) => matchDay(m) === d)} nowMs={nowMs} />
            </Section>
          ))}
          <p className="text-xs text-gr-subtle">Match days follow UTC. Kick-off times show UTC and your local time.</p>
          <FreshnessNote state={resolveMatchListState(v.upcoming)} />
        </>
      ) : (
        <StateMessage title={`${league.name} fixtures aren't available right now`}
          body="We couldn't load the upcoming schedule. This is a data issue on our side, not a break in the season."
          actions={[{ href: leaguePath(league, 'results'), label: 'Latest results' }, { href: leaguePath(league, 'standings'), label: 'Table' }]} />
      )}
    </div>
  );
}

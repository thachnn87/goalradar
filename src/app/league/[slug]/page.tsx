import Link from 'next/link';
import { getLeagueView } from '@/lib/league-view';
import { leagueMetadata } from '@/lib/league-meta';
import { leaguePath } from '@/lib/leagues';
import { teamPath } from '@/lib/url';
import Breadcrumb from '@/components/Breadcrumb';
import Section from '@/components/ui/Section';
import { MatchRows } from '@/components/ui/MatchList';
import StateMessage from '@/components/ui/StateMessage';
import LeagueStandings from '@/components/ui/LeagueStandings';
import TeamCrest from '@/components/ui/TeamCrest';
import { SITE_ORIGIN } from '@/lib/site';

export const revalidate = 300;
type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P) {
  return leagueMetadata((await params).slug, 'overview');
}

export default async function LeagueOverview({ params }: P) {
  const { slug } = await params;
  const v = await getLeagueView(slug);
  const { league } = v;
  const nowMs = Date.now();
  const teams = v.tables.flatMap((t) => t.table.map((r) => r.team)).filter((t, i, a) => t?.id && a.findIndex((x) => x.id === t.id) === i);

  const ld = {
    '@context': 'https://schema.org',
    '@type': 'SportsOrganization',
    name: league.name,
    sport: 'Association football',
    url: `${SITE_ORIGIN}${leaguePath(league)}`,
    ...(v.emblem ? { logo: v.emblem } : {}),
  };

  return (
    <div className="space-y-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues', href: '/leagues' }, { label: league.name }]} />
      <h1 className="sr-only">{league.name} overview</h1>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Section id="ov-table" title="Table" href={leaguePath(league, 'standings')} hrefLabel="Full table">
          <LeagueStandings view={v} limit={6} />
        </Section>

        <div className="space-y-8">
          <Section id="ov-next" title="Upcoming" href={leaguePath(league, 'fixtures')} hrefLabel="All fixtures">
            {v.upcoming.length ? <MatchRows matches={v.upcoming.slice(0, 5)} nowMs={nowMs} showDate /> : (
              <StateMessage compact title="Upcoming fixtures aren't available right now" body="Please check back shortly." />
            )}
          </Section>
          <Section id="ov-last" title="Latest results" href={leaguePath(league, 'results')} hrefLabel="All results">
            {v.results.length ? <MatchRows matches={v.results.slice(0, 5)} nowMs={nowMs} showDate /> : (
              <StateMessage compact title="Recent results aren't available right now" body="Please check back shortly." />
            )}
          </Section>
        </div>
      </div>

      {teams.length > 0 && (
        <Section id="ov-teams" title={`Clubs (${teams.length})`} href={leaguePath(league, 'teams')} hrefLabel="All clubs">
          <ul className="flex flex-wrap gap-2">
            {teams.map((t) => (
              <li key={t.id}>
                <Link href={teamPath(t.id, t.name)} className="gr-focus inline-flex items-center gap-2 rounded-full border border-gr-border bg-gr-surface px-3 py-1.5 text-sm text-gr-muted hover:text-gr-text hover:border-gr-border-strong">
                  <TeamCrest src={t.crest} name={t.name} size={16} />
                  {t.shortName || t.name}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

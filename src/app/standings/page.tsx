/**
 * Standings hub — PRODUCT-002 UX-004.
 *
 * - No longer defaults to the World Cup and never shows "Off Season" for
 *   missing data (DATA_DISPLAY_CONTRACT.md).
 * - Legacy ?competition=CODE URLs 308 to the canonical league table
 *   (/league/{slug}/standings); ?competition=WC keeps going to the archive.
 */
import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';
import { nonCanonicalQuery } from '@/lib/filters';
import { legacyCompetitionDestination, LEAGUES } from '@/lib/leagues';
import { getLeagueView } from '@/lib/league-view';
import Breadcrumb from '@/components/Breadcrumb';
import Section, { PageHeader } from '@/components/ui/Section';
import LeagueStandings from '@/components/ui/LeagueStandings';
import { leaguePath } from '@/lib/leagues';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

export const revalidate = 600;

const TITLE = 'Football League Tables — Standings for Europe’s Top Leagues';
const DESCRIPTION =
  'Current league tables for the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League — points, goal difference and form.';

export const metadata: Metadata = {
  title: pageTitle(TITLE),
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_ORIGIN}/standings` },
  openGraph: { title: `${TITLE} | GoalRadar`, description: DESCRIPTION, type: 'website', url: `${SITE_ORIGIN}/standings` },
};

export default async function StandingsPage({
  searchParams,
}: {
  searchParams: Promise<{ competition?: string | string[] }>;
}) {
  const sp = (await searchParams) as Record<string, string | string[] | undefined>;
  // 2026-12-03 (bounded cache keys): unknown keys / repeated values → 308 to the clean URL.
  const clean = nonCanonicalQuery(sp, ['competition']);
  if (clean !== null) permanentRedirect(`/standings${clean}`);
  const competition = sp.competition;
  const code = Array.isArray(competition) ? competition[0] : competition;
  if (code) {
    const dest = legacyCompetitionDestination(code, 'standings');
    // Unrecognised codes used to render a duplicate of /standings; collapse them.
    permanentRedirect(dest ?? '/standings');
  }

  const views = await Promise.all(LEAGUES.map((l) => getLeagueView(l.slug)));

  return (
    <div className="space-y-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Standings' }]} />
      <PageHeader title="League tables" subtitle="Top of the table in every league we follow. Open a league for the full standings." />
      <div className="grid gap-8 lg:grid-cols-2">
        {views.map((v) => (
          <Section key={v.league.code} id={`st-${v.league.code}`} title={v.league.name}
            href={leaguePath(v.league, 'standings')} hrefLabel="Full table">
            <LeagueStandings view={v} limit={6} />
          </Section>
        ))}
      </div>
    </div>
  );
}

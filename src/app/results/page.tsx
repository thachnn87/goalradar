/**
 * Results — PRODUCT-002 UX-003.
 * Default view: finished matches from the last 7 days, newest day first.
 * ?date= narrows to one day; ?competition= filters. Page-safe data only.
 */
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import { getMatchPool } from '@/lib/football-view';
import { isoDay, matchDay, parseDayParam, shiftDay, dayLabel, longDayLabel } from '@/lib/football-day';
import { competitionOptions, parseCompetitionParam, applyCompetitionFilter, hasAnyParam, invalidMatchDayParams, nonCanonicalQuery } from '@/lib/filters';
import { resolveMatchListState } from '@/lib/data-status';
import Breadcrumb from '@/components/Breadcrumb';
import Section, { PageHeader } from '@/components/ui/Section';
import DateNav from '@/components/ui/DateNav';
import FilterBar, { withParams } from '@/components/ui/FilterBar';
import MatchListByCompetition from '@/components/ui/MatchList';
import StateMessage from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

export const revalidate = 300;

type SP = Promise<Record<string, string | string[] | undefined>>;

const TITLE = 'Football Results — Latest Scores From Top Leagues';
const DESCRIPTION =
  'Recent football results and full-time scores from the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League, grouped by day and competition.';

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const sp = await searchParams;
  return {
    title: pageTitle(TITLE),
    description: DESCRIPTION,
    alternates: { canonical: `${SITE_ORIGIN}/results` },
    robots: hasAnyParam(sp) ? { index: false, follow: false } : undefined,
    openGraph: { title: `${TITLE} | GoalRadar`, description: DESCRIPTION, type: 'website', url: `${SITE_ORIGIN}/results` },
  };
}

const RECENT_DAYS = 7;

export default async function ResultsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const competition = parseCompetitionParam(sp.competition);
  if (competition === 'WC') permanentRedirect('/world-cup-2026-results');

  const now = new Date();
  const nowMs = now.getTime();
  const today = isoDay(now);
  // 2026-12-03: bounded params — reject before any data load (no KV reads).
  const clean = nonCanonicalQuery(sp, ['date', 'competition']);
  if (clean !== null) permanentRedirect(`/results${clean}`);
  if (invalidMatchDayParams(sp, today)) notFound();
  const date = parseDayParam(sp.date, today);

  const pool = await getMatchPool(now);
  const finished = pool.matches.filter((m) => m.status === 'FINISHED');
  const scoped = date
    ? finished.filter((m) => matchDay(m) === date)
    : finished.filter((m) => matchDay(m) >= shiftDay(today, -(RECENT_DAYS - 1)) && matchDay(m) <= today);
  const shown = applyCompetitionFilter(scoped, competition);

  const days = [...new Set(shown.map(matchDay))].sort().reverse();
  const keepComp = competition === 'all' ? undefined : competition;
  const options = competitionOptions(scoped).map((o) => ({
    ...o, href: withParams('/results', { date: date ?? undefined, competition: o.value === 'all' ? undefined : o.value }),
  }));

  return (
    <div className="space-y-5">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Results' }]} />
      <PageHeader title={date ? `Results — ${dayLabel(date, today)}` : 'Latest results'}
        subtitle={date ? longDayLabel(date) : `Full-time scores from the last ${RECENT_DAYS} days`} />
      <DateNav base="/results" selected={date ?? today} today={today} extraParams={{ competition: keepComp }} />
      <FilterBar label="Filter by competition" options={options} selected={competition} />

      {days.length > 0 ? (
        <>
          {days.map((d) => (
            <Section key={d} id={`d-${d}`} title={`${dayLabel(d, today)} · ${longDayLabel(d)}`}>
              <MatchListByCompetition matches={shown.filter((m) => matchDay(m) === d)} nowMs={nowMs} />
            </Section>
          ))}
          <FreshnessNote state={resolveMatchListState(shown)} fetchedAt={pool.recentFetchedAt} staleAfterMs={6 * 3_600_000} nowMs={now.getTime()} />
        </>
      ) : (
        <StateMessage
          title={date ? 'No results found for this date' : 'Recent results are not available right now'}
          body={date
            ? 'We could not find finished matches for this date in the competitions we track. If you expected results, the data may still be updating.'
            : 'We could not load recent results. This is a data issue on our side; please check back shortly.'}
          actions={[{ href: '/fixtures', label: "Today's fixtures" }, { href: '/standings', label: 'League tables' }]}
        />
      )}
    </div>
  );
}

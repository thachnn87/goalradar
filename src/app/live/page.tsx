/**
 * Live Scores — PRODUCT-002 UX-003.
 *
 * Data path is unchanged from the previous /live page: getLiveMatchesCached
 * (live-cache, 30 s KV key, provider coalescing) plus today's page-safe feed.
 * Client refresh uses the existing LiveRefresher (router.refresh on the
 * RUNTIME_POLL_INTERVAL), which re-reads the cache — it never calls a provider
 * directly. In-progress matches are labelled "In play" with a delay notice.
 */
import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';

import { getLiveBoardFeed, getTodayFeed } from '@/lib/football-view';
import { mergeMatches, bucketMatches, isoDay, matchDay } from '@/lib/football-day';
import { competitionOptions, parseCompetitionParam, applyCompetitionFilter, hasAnyParam } from '@/lib/filters';
import { resolveMatchListState } from '@/lib/data-status';
import Breadcrumb from '@/components/Breadcrumb';
import LiveRefresher from '@/components/LiveRefresher';
import SnapshotPrewarmHints from '@/components/SnapshotPrewarmHints';
import { PageHeader } from '@/components/ui/Section';
import Section from '@/components/ui/Section';
import FilterBar, { withParams } from '@/components/ui/FilterBar';
import MatchListByCompetition from '@/components/ui/MatchList';
import StateMessage from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';

export const revalidate = 30;

type SP = Promise<Record<string, string | string[] | undefined>>;

const TITLE = 'Live Football Scores Today';
const DESCRIPTION =
  'Football scores from matches in play today across the Premier League, La Liga, Bundesliga, Serie A, Ligue 1, the Champions League and more — with half-time and full-time results.';

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const sp = await searchParams;
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: 'https://goalradar.org/live' },
    robots: hasAnyParam(sp) ? { index: false, follow: true } : undefined,
    openGraph: { title: `${TITLE} | GoalRadar`, description: DESCRIPTION, type: 'website', url: 'https://goalradar.org/live' },
  };
}

export default async function LivePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const competition = parseCompetitionParam(sp.competition);
  if (competition === 'WC') permanentRedirect('/world-cup-2026-results');

  const now = new Date();
  const nowMs = now.getTime();
  const today = isoDay(now);

  const [{ matches: liveFeed, error }, todayFeed] = await Promise.all([getLiveBoardFeed(), getTodayFeed()]);
  const all = mergeMatches(todayFeed, liveFeed).filter(
    (m) => matchDay(m) === today || m.status === 'IN_PLAY' || m.status === 'PAUSED',
  );
  const shown = applyCompetitionFilter(all, competition);
  const b = bucketMatches(shown);
  const inProgress = [...b.live, ...b.halftime];
  const state = resolveMatchListState(shown);

  const options = competitionOptions(all).map((o) => ({
    ...o, href: withParams('/live', { competition: o.value === 'all' ? undefined : o.value }),
  }));

  return (
    <div className="space-y-6">
      <SnapshotPrewarmHints ids={inProgress.slice(0, 10).map((m) => m.id)} />
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Live Scores' }]} />
      <PageHeader title="Live scores" subtitle="Matches in play today, plus half-time, full-time and upcoming kick-offs.">
        <LiveRefresher />
      </PageHeader>
      <FilterBar label="Filter by competition" options={options} selected={competition} />

      {error && all.length === 0 ? (
        <StateMessage tone="error" title="Live scores are temporarily unavailable"
          body="We couldn't load match data right now. Please try again in a moment."
          actions={[{ href: '/fixtures', label: "Today's fixtures" }, { href: '/results', label: 'Recent results' }]} />
      ) : (
        <>
          <Section id="inplay-h" title={`In play${inProgress.length ? ` (${inProgress.length})` : ''}`}>
            {b.live.length > 0 ? (
              <MatchListByCompetition matches={b.live} nowMs={nowMs} />
            ) : (
              <StateMessage compact title="No matches in play right now"
                body={b.upcoming.length ? 'The next kick-offs are listed below.' : undefined}
                actions={[{ href: '/fixtures?date=' + today, label: "Today's fixtures" }]} />
            )}
          </Section>

          {b.halftime.length > 0 && (
            <Section id="ht-h" title={`Half-time (${b.halftime.length})`}>
              <MatchListByCompetition matches={b.halftime} nowMs={nowMs} />
            </Section>
          )}

          {b.upcoming.length > 0 && (
            <Section id="up-h" title={`Still to come today (${b.upcoming.length})`} href="/fixtures" hrefLabel="All fixtures">
              <MatchListByCompetition matches={b.upcoming} nowMs={nowMs} />
            </Section>
          )}

          {b.finished.length > 0 && (
            <Section id="ft-h" title={`Finished today (${b.finished.length})`} href="/results" hrefLabel="More results">
              <MatchListByCompetition matches={b.finished} nowMs={nowMs} />
            </Section>
          )}

          {b.disrupted.length > 0 && (
            <Section id="dis-h" title="Postponed, suspended or cancelled">
              <MatchListByCompetition matches={b.disrupted} nowMs={nowMs} />
            </Section>
          )}

          <FreshnessNote state={state} delayedNotice />
        </>
      )}
    </div>
  );
}

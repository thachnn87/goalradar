/**
 * Live Scores — PRODUCT-002 UX-003.
 *
 * Data path is unchanged from the previous /live page: getLiveMatchesCached
 * (live-cache, 30 s KV key, provider coalescing) plus today's page-safe feed.
 * Client refresh uses the existing LiveRefresher (router.refresh on the
 * RUNTIME_POLL_INTERVAL), which re-reads the cache — it never calls a provider
 * directly. In-progress matches are labelled "In play" with a delay notice.
 *
 * DEP-0.1 (F2/F3): a fresh (≤ 60 s) live feed is authoritative for which
 * matches are in play; without one, today's feed may vouch only while it is
 * ≤ 45 min old. Other in-progress records are listed as "Last known".
 */
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import { getLiveBoardFeed, getTodayFeedWithState } from '@/lib/football-view';
import { mergeMatches, bucketMatches, isoDay, matchDay } from '@/lib/football-day';
import { competitionOptions, parseCompetitionParam, applyCompetitionFilter, hasAnyParam, invalidMatchDayParams, nonCanonicalQuery } from '@/lib/filters';
import { authoritativeLiveIds, lastKnownInPlayIds, resolveTodayListState } from '@/lib/match-freshness';
import Breadcrumb from '@/components/Breadcrumb';
import LiveRefresher from '@/components/LiveRefresher';
import SnapshotPrewarmHints from '@/components/SnapshotPrewarmHints';
import { PageHeader } from '@/components/ui/Section';
import Section from '@/components/ui/Section';
import FilterBar, { withParams } from '@/components/ui/FilterBar';
import MatchListByCompetition from '@/components/ui/MatchList';
import StateMessage from '@/components/ui/StateMessage';
import TodayFeedNotice from '@/components/ui/TodayFeedNotice';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

export const revalidate = 60; // 2026-12-03: data changes only on ingest; provider scores are delayed (INC KV read amplification)

type SP = Promise<Record<string, string | string[] | undefined>>;

const TITLE = 'Live Football Scores Today';
const DESCRIPTION =
  'Football scores from matches in play today across the Premier League, La Liga, Bundesliga, Serie A, Ligue 1, the Champions League and more — with half-time and full-time results.';

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const sp = await searchParams;
  return {
    title: pageTitle(TITLE),
    description: DESCRIPTION,
    alternates: { canonical: `${SITE_ORIGIN}/live` },
    robots: hasAnyParam(sp) ? { index: false, follow: false } : undefined,
    openGraph: { title: `${TITLE} | GoalRadar`, description: DESCRIPTION, type: 'website', url: `${SITE_ORIGIN}/live` },
  };
}

export default async function LivePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  // 2026-12-03 (bounded cache keys): unknown keys → 308; malformed values → 404 before any data load.
  const clean = nonCanonicalQuery(sp, ['competition']);
  if (clean !== null) permanentRedirect(`/live${clean}`);
  if (invalidMatchDayParams(sp, new Date().toISOString().slice(0, 10))) notFound();
  const competition = parseCompetitionParam(sp.competition);
  if (competition === 'WC') permanentRedirect('/world-cup-2026-results');

  const now = new Date();
  const nowMs = now.getTime();
  const today = isoDay(now);

  const [{ matches: liveFeed, fetchedAt: liveFetchedAt, error }, todayFeed] = await Promise.all([getLiveBoardFeed(), getTodayFeedWithState(now)]);
  const all = mergeMatches(todayFeed.matches, liveFeed).filter(
    (m) => matchDay(m) === today || m.status === 'IN_PLAY' || m.status === 'PAUSED',
  );
  const shown = applyCompetitionFilter(all, competition);
  const liveIds = error ? null : authoritativeLiveIds({ matches: liveFeed, fetchedAt: liveFetchedAt }, nowMs);
  const lastKnownIds = lastKnownInPlayIds(shown, { today: todayFeed.state, todayInProgressIds: todayFeed.inProgressIds, liveIds });
  const b = bucketMatches(shown);
  const current = (ms: typeof shown) => ms.filter((m) => !lastKnownIds.has(m.id));
  const live = current(b.live);
  const halftime = current(b.halftime);
  const lastKnown = [...b.live, ...b.halftime].filter((m) => lastKnownIds.has(m.id));
  const inProgress = [...live, ...halftime];
  const state = resolveTodayListState(shown, todayFeed.state, lastKnownIds);
  // "Nothing in play" needs a source that can vouch: a fresh live feed or a current today feed.
  const canVouchEmpty = liveIds !== null || todayFeed.state.freshness === 'CURRENT';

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
            {live.length > 0 ? (
              <MatchListByCompetition matches={live} nowMs={nowMs} />
            ) : !canVouchEmpty ? (
              <StateMessage compact tone="warn" title="We can't confirm which matches are in play right now"
                body="Our live data isn't current. Please check back shortly."
                actions={[{ href: '/fixtures?date=' + today, label: "Today's fixtures" }]} />
            ) : (
              <StateMessage compact title="No matches in play right now"
                body={b.upcoming.length ? 'The next kick-offs are listed below.' : undefined}
                actions={[{ href: '/fixtures?date=' + today, label: "Today's fixtures" }]} />
            )}
          </Section>

          {halftime.length > 0 && (
            <Section id="ht-h" title={`Half-time (${halftime.length})`}>
              <MatchListByCompetition matches={halftime} nowMs={nowMs} />
            </Section>
          )}

          {lastKnown.length > 0 && (
            <Section id="lk-h" title={`Last known — awaiting update (${lastKnown.length})`}>
              <MatchListByCompetition matches={lastKnown} nowMs={nowMs} lastKnownIds={lastKnownIds} />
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

          <TodayFeedNotice state={state} />
        </>
      )}
    </div>
  );
}

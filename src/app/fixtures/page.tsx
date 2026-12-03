/**
 * Fixtures — PRODUCT-002 UX-003. Replaces /schedule (301 in next.config.ts).
 *
 * Date navigation (yesterday / today / tomorrow / picker) + competition,
 * status and team filters, all URL-driven and crawlable without JS.
 * Data: existing page-safe feeds only (football-view.getMatchPool).
 */
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import { getMatchPool } from '@/lib/football-view';
import {
  isoDay, matchDay, parseDayParam, longDayLabel, dayLabel,
  parseStatusFilter, applyStatusFilter, applyTeamFilter, STATUS_FILTERS, shiftDay,
} from '@/lib/football-day';
import { competitionOptions, parseCompetitionParam, applyCompetitionFilter, hasAnyParam, invalidMatchDayParams, nonCanonicalQuery } from '@/lib/filters';
import { resolveMatchListState } from '@/lib/data-status';
import { lastKnownInPlayIds, resolveTodayListState } from '@/lib/match-freshness';
import Breadcrumb from '@/components/Breadcrumb';
import { PageHeader } from '@/components/ui/Section';
import DateNav from '@/components/ui/DateNav';
import FilterBar, { withParams } from '@/components/ui/FilterBar';
import MatchListByCompetition from '@/components/ui/MatchList';
import StateMessage from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';
import TodayFeedNotice from '@/components/ui/TodayFeedNotice';
import TimezoneSelector from '@/components/TimezoneSelector';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

export const revalidate = 300;

type SP = Promise<Record<string, string | string[] | undefined>>;

const DESCRIPTION =
  "Today's football fixtures and kick-off times for the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League. Browse yesterday, tomorrow or any date.";

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const sp = await searchParams;
  const title = "Football Fixtures Today — Kick-off Times & Schedule";
  return {
    title: pageTitle(title),
    description: DESCRIPTION,
    alternates: { canonical: `${SITE_ORIGIN}/fixtures` },
    robots: hasAnyParam(sp) ? { index: false, follow: false } : undefined,
    openGraph: { title: `${title} | GoalRadar`, description: DESCRIPTION, type: 'website', url: `${SITE_ORIGIN}/fixtures` },
  };
}

export default async function FixturesPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const competition = parseCompetitionParam(sp.competition);
  if (competition === 'WC') permanentRedirect('/world-cup-2026-schedule');

  const now = new Date();
  const nowMs = now.getTime();
  const today = isoDay(now);
  // 2026-12-03: bounded params — reject before any data load (no KV reads).
  const clean = nonCanonicalQuery(sp, ['date', 'competition', 'status', 'team']);
  if (clean !== null) permanentRedirect(`/fixtures${clean}`);
  if (invalidMatchDayParams(sp, today)) notFound();
  const date = parseDayParam(sp.date, today) ?? today;
  const status = parseStatusFilter(sp.status);
  const team = (Array.isArray(sp.team) ? sp.team[0] : sp.team)?.slice(0, 40) ?? '';

  const pool = await getMatchPool(now);
  const dayMatches = pool.matches.filter((m) => matchDay(m) === date);
  // DEP-0.1 (F2): in-progress records from a today feed older than 45 min (or of
  // unknown age) are shown as "Last known", not "In play", and are not counted
  // by the In play filter.
  const lastKnownIds = lastKnownInPlayIds(dayMatches, { today: pool.today, todayInProgressIds: pool.todayInProgressIds, liveIds: null });
  const statusFiltered = applyStatusFilter(applyCompetitionFilter(dayMatches, competition), status)
    .filter((m) => status !== 'live' || !lastKnownIds.has(m.id));
  const filtered = applyTeamFilter(statusFiltered, team);
  const todayState = date === today ? resolveTodayListState(dayMatches, pool.today, lastKnownIds) : null;

  const inWindow = date === today || (date >= pool.windowStart && (pool.windowEnd ? date <= pool.windowEnd : date <= today));
  const state = resolveMatchListState(dayMatches, { inWindow: inWindow || dayMatches.length > 0 });
  const keep = { competition: competition === 'all' ? undefined : competition, status: status === 'all' ? undefined : status, team: team || undefined };
  const dateParam = date === today ? undefined : date;

  const compOptions = competitionOptions(dayMatches).map((o) => ({
    ...o, href: withParams('/fixtures', { ...keep, date: dateParam, competition: o.value === 'all' ? undefined : o.value }),
  }));
  const statusOptions = STATUS_FILTERS.map((o) => ({
    value: o.value, label: o.label, href: withParams('/fixtures', { ...keep, date: dateParam, status: o.value === 'all' ? undefined : o.value }),
  }));

  const heading = date === today ? "Today's fixtures" : `Fixtures — ${dayLabel(date, today)}`;

  return (
    <div className="space-y-5">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Fixtures' }]} />
      <PageHeader title={heading} subtitle={longDayLabel(date)} />
      <DateNav base="/fixtures" selected={date} today={today} extraParams={keep} />
      <div className="space-y-2">
        <FilterBar label="Filter by competition" options={compOptions} selected={competition} />
        <FilterBar label="Filter by match status" options={statusOptions} selected={status} />
      </div>
      <form action="/fixtures" method="get" className="flex flex-wrap items-center gap-2" role="search">
        {dateParam && <input type="hidden" name="date" value={dateParam} />}
        {keep.competition && <input type="hidden" name="competition" value={keep.competition} />}
        {keep.status && <input type="hidden" name="status" value={keep.status} />}
        <label htmlFor="team-q" className="text-sm text-gr-muted">Team</label>
        <input id="team-q" name="team" defaultValue={team} placeholder="e.g. Arsenal" maxLength={40}
          className="gr-focus w-44 rounded-gr-sm border border-gr-border bg-gr-surface px-2 py-1 text-sm text-gr-text placeholder:text-gr-subtle" />
        <button type="submit" className="gr-focus rounded-gr-sm border border-gr-border bg-gr-surface-2 px-2.5 py-1 text-sm font-medium text-gr-text">Filter</button>
        <span className="ml-auto"><TimezoneSelector /></span>
      </form>

      {filtered.length > 0 ? (
        <>
          <MatchListByCompetition matches={filtered} nowMs={nowMs} headingLevel={2} lastKnownIds={lastKnownIds} />
          <p className="text-xs text-gr-subtle">Match days follow UTC. Kick-off times show UTC and your local time.</p>
          {todayState ? <TodayFeedNotice state={todayState} /> : (
            // Batch 1: last successful update of the league feeds (refreshed every 6 h / 1 h).
            <FreshnessNote state={state} nowMs={nowMs}
              fetchedAt={date > today ? pool.upcomingFetchedAt : pool.recentFetchedAt}
              staleAfterMs={date > today ? 18 * 3_600_000 : 6 * 3_600_000} />
          )}
        </>
      ) : dayMatches.length > 0 ? (
        <StateMessage title="No matches match these filters"
          actions={[{ href: withParams('/fixtures', { date: dateParam }), label: 'Clear filters' }]} />
      ) : state.reason === 'outside_window' ? (
        <StateMessage title="We don't hold fixture data for this date"
          body="GoalRadar keeps recent results and the upcoming schedule we receive from our data provider. This date is outside that window."
          actions={[{ href: '/fixtures', label: "Today's fixtures" }, { href: '/results', label: 'Recent results' }]} />
      ) : todayState?.status === 'EMPTY_VALID' ? (
        <StateMessage title="No matches today"
          body="There are no matches today in the competitions we track."
          actions={[{ href: withParams('/fixtures', { date: shiftDay(today, 1) }), label: "Tomorrow's fixtures" }, { href: '/results', label: 'Recent results' }]} />
      ) : (
        <StateMessage title={`No matches found for ${date === today ? 'today' : longDayLabel(date)}`}
          body="We couldn't find matches for this date in the competitions we track. If you expected games, the data may still be updating."
          actions={[
            { href: withParams('/fixtures', { date: undefined }), label: "Today's fixtures" },
            { href: '/results', label: 'Recent results' },
          ]} />
      )}
    </div>
  );
}

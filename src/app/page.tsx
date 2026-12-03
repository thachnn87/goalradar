/**
 * Homepage — PRODUCT-002 UX-002 (league-first daily dashboard).
 *
 * Every number and list on this page comes from existing page-safe reads
 * (KV only; no provider calls during render). Sections without real data
 * render an honest message and a next step — never invented counts.
 * Spec: docs/product/PAGE_SPECIFICATIONS.md §Homepage
 */
import type { Metadata } from 'next';
import Link from 'next/link';

import { getMatchPool, getAllLeagueStandings } from '@/lib/football-view';
import { getHomeLive } from '@/lib/home-live';
import { matchDay, isoDay, byKickoff, groupByCompetition } from '@/lib/football-day';
import { leaguePath } from '@/lib/leagues';
import { resolveStandingsState, totalTable, seasonLabel, readSeason } from '@/lib/data-status';
import { lastKnownInPlayIds, resolveTodayListState } from '@/lib/match-freshness';
import Section from '@/components/ui/Section';
import MatchListByCompetition, { MatchRows } from '@/components/ui/MatchList';
import StateMessage, { standingsStateCopy } from '@/components/ui/StateMessage';
import TodayFeedNotice from '@/components/ui/TodayFeedNotice';
import LeagueCard from '@/components/ui/LeagueCard';
import StandingsSwitcher from '@/components/ui/StandingsSwitcher';
import StandingsTable from '@/components/StandingsTable';
import { SITE_ORIGIN } from '@/lib/site';

export const revalidate = 120; // 2026-12-03: data changes only on ingest (≥ 15 min); halves KV reads (INC KV read amplification)

const BASE_URL = SITE_ORIGIN;
const TITLE = 'GoalRadar — Live Scores, Fixtures, Results & League Tables';
const DESCRIPTION =
  "Follow today's football in one place: live scores, fixtures, results and league tables for the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: BASE_URL },
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', url: BASE_URL, siteName: 'GoalRadar' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

function Stat({ value, label }: { value: number | null; label: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-gr-subtle">{label}</dt>
      <dd className="text-2xl font-black tabular-nums text-gr-text">{value ?? '—'}</dd>
    </div>
  );
}

export default async function HomePage() {
  const now = new Date();
  const nowMs = now.getTime();
  const today = isoDay(now);

  const [pool, tables] = await Promise.all([getMatchPool(now), getAllLeagueStandings()]);
  const todayMatches = pool.matches.filter((m) => matchDay(m) === today);
  // DEP-0: cached live fallback with known ages (src/lib/home-live.ts) — KV only.
  const homeLive = await getHomeLive(now);
  const live = homeLive.matches;
  const liveKnown = homeLive.status !== 'UNAVAILABLE';
  const asOf = homeLive.asOfMs
    ? new Date(homeLive.asOfMs).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'
    : null;
  const liveIds = new Set(live.map((m) => m.id));
  const todayRest = todayMatches.filter((m) => !liveIds.has(m.id));

  const latestResults = pool.matches
    .filter((m) => m.status === 'FINISHED')
    .sort((a, b) => byKickoff(b, a))
    .slice(0, 8);
  const upcoming = pool.matches
    .filter((m) => (m.status === 'SCHEDULED' || m.status === 'TIMED') && Date.parse(m.utcDate) > nowMs)
    .sort(byKickoff)
    .slice(0, 8);

  // DEP-0.1 (F2/F3): in-progress rows in "Today's matches" that neither a fresh
  // live key nor a ≤ 45-min today feed can vouch for are shown as "Last known".
  const lastKnownIds = lastKnownInPlayIds(todayMatches, {
    today: pool.today, todayInProgressIds: pool.todayInProgressIds, liveIds: homeLive.liveIds,
  });
  const todayState = resolveTodayListState(todayMatches, pool.today, lastKnownIds);
  const todayCompetitions = groupByCompetition(todayMatches).length;
  const hasToday = todayMatches.length > 0;
  const emptyValid = todayState.status === 'EMPTY_VALID';

  const standingsTabs = tables.map(({ league, payload }) => {
    const state = resolveStandingsState(payload, today);
    const table = totalTable(payload?.standings);
    const season = seasonLabel(readSeason(payload));
    const copy = standingsStateCopy(state, league.name);
    return {
      key: league.code,
      label: league.shortName,
      panel: table && state.status !== 'UNAVAILABLE' ? (
        <div className="space-y-2">
          {state.status === 'ARCHIVED' && <p className="text-xs text-gr-warn">{copy.title} — final table shown.</p>}
          <StandingsTable table={table.table} compact limit={5} caption={`${league.name} top five${season ? `, season ${season}` : ''}`} />
          <Link href={leaguePath(league, 'standings')} className="gr-focus inline-block rounded text-sm font-medium text-gr-accent hover:text-gr-accent-strong">
            Full {league.shortName} table →
          </Link>
        </div>
      ) : (
        <StateMessage compact tone="warn" title={copy.title} body={copy.body} actions={[{ href: leaguePath(league), label: `${league.shortName} overview` }]} />
      ),
    };
  });

  const websiteLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'GoalRadar',
    alternateName: 'GoalRadar — The Football Companion',
    url: BASE_URL,
    description: DESCRIPTION,
  };

  return (
    <div className="space-y-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }} />

      {/* B. Overview */}
      <section aria-labelledby="home-h" className="gr-card p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-gr-accent">The Football Companion</p>
        <h1 id="home-h" className="mt-2 text-3xl sm:text-4xl font-black tracking-tight text-gr-text">Football, all in one place.</h1>
        <p className="mt-2 max-w-xl text-gr-muted">Follow today&apos;s matches, track your leagues and never miss a result.</p>
        <dl className="mt-6 grid grid-cols-3 gap-4 max-w-md">
          <Stat value={liveKnown ? live.length : null} label="In play now" />
          <Stat value={hasToday ? todayMatches.length : emptyValid ? 0 : null} label="Matches today" />
          <Stat value={hasToday ? todayCompetitions : emptyValid ? 0 : null} label="Competitions today" />
        </dl>
        {!hasToday && !emptyValid && (
          <p className="mt-3 text-xs text-gr-subtle">Today&apos;s match data isn&apos;t available right now, so counts are not shown.</p>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/fixtures" className="gr-focus rounded-gr-sm bg-gr-accent px-4 py-2 text-sm font-semibold text-gr-accent-fg hover:bg-gr-accent-strong">Today&apos;s fixtures</Link>
          <Link href="/live" className="gr-focus rounded-gr-sm border border-gr-border px-4 py-2 text-sm font-semibold text-gr-text hover:border-gr-border-strong">Live scores</Link>
          <Link href="/standings" className="gr-focus rounded-gr-sm border border-gr-border px-4 py-2 text-sm font-semibold text-gr-text hover:border-gr-border-strong">League tables</Link>
        </div>
      </section>

      {/* C. Live now */}
      {live.length > 0 && (
        <Section id="live-h" title="In play now" href="/live" hrefLabel="All live scores"
          aside={<span className="inline-flex items-center gap-1 text-xs font-semibold text-gr-live"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-gr-live motion-safe:animate-pulse" />{live.length}</span>}>
          <MatchRows matches={live} nowMs={nowMs} showCompetition />
          {homeLive.status === 'STALE' ? (
            <p role="status" className="text-xs text-gr-warn">Last update {asOf} — these scores may be out of date. Check the live page for the latest.</p>
          ) : (
            <p className="text-xs text-gr-subtle">Scores may be delayed{asOf ? ` · updated ${asOf}` : ''}.</p>
          )}
        </Section>
      )}

      {/* D. Today's matches */}
      <Section id="today-h" title="Today's matches" href="/fixtures" hrefLabel="All fixtures">
        {todayRest.length > 0 ? (
          <>
            <MatchListByCompetition matches={todayRest} nowMs={nowMs} lastKnownIds={lastKnownIds} />
            <TodayFeedNotice state={todayState} />
          </>
        ) : hasToday ? (
          <StateMessage compact title="All of today's matches are in play" actions={[{ href: '/live', label: 'Live scores' }]} />
        ) : emptyValid ? (
          <StateMessage compact title="No matches today"
            body="There are no matches today in the competitions we track."
            actions={[{ href: '/fixtures', label: 'Browse fixtures by date' }, { href: '/results', label: 'Recent results' }]} />
        ) : (
          <StateMessage
            title="No matches found for today"
            body="We couldn't find any matches for today in our data. If you expected games, the data may still be updating."
            actions={[{ href: '/fixtures', label: 'Browse fixtures by date' }, { href: '/results', label: 'Recent results' }]}
          />
        )}
      </Section>

      {/* E. Popular leagues */}
      <Section id="leagues-h" title="Popular leagues" href="/leagues" hrefLabel="All leagues">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map(({ league, payload }) => {
            const t = totalTable(payload?.standings);
            return (
              <LeagueCard
                key={league.code}
                league={league}
                emblem={payload?.competition?.emblem}
                leader={t?.table[0] && t.table[0].playedGames > 0 ? t.table[0] : null}
                teamCount={league.type === 'LEAGUE' && t ? t.table.length : null}
              />
            );
          })}
        </div>
      </Section>

      {/* F. Featured standings */}
      <Section id="standings-h" title="League tables" href="/standings" hrefLabel="All tables">
        <StandingsSwitcher tabs={standingsTabs} />
      </Section>

      <div className="grid gap-10 lg:grid-cols-2">
        {/* G. Latest results */}
        <Section id="results-h" title="Latest results" href="/results" hrefLabel="All results">
          {latestResults.length > 0 ? (
            <MatchRows matches={latestResults} nowMs={nowMs} showCompetition showDate />
          ) : (
            <StateMessage compact title="Recent results aren't available right now" body="Please check back shortly." actions={[{ href: '/results', label: 'Results page' }]} />
          )}
        </Section>

        {/* H. Upcoming fixtures */}
        <Section id="upcoming-h" title="Coming up" href="/fixtures" hrefLabel="Full schedule">
          {upcoming.length > 0 ? (
            <MatchRows matches={upcoming} nowMs={nowMs} showCompetition showDate />
          ) : (
            <StateMessage compact title="Upcoming fixtures aren't available right now" body="Please check back shortly." actions={[{ href: '/fixtures', label: 'Fixtures page' }]} />
          )}
        </Section>
      </div>

      {/* J. World Cup 2026 archive — deliberately small and last */}
      <section aria-labelledby="wc-h" className="gr-card flex flex-col gap-3 border-gr-archive/30 p-5 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-gr-archive">Archive</p>
          <h2 id="wc-h" className="mt-1 text-lg font-bold text-gr-text">FIFA World Cup 2026</h2>
          <p className="mt-1 text-sm text-gr-muted">Spain won the tournament, beating Argentina 1–0 in the final. Browse all 104 results, the groups and the knockout bracket.</p>
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto sm:shrink-0">
          <Link href="/world-cup-2026" className="gr-focus rounded-gr-sm border border-gr-archive/40 px-3 py-2 text-sm font-semibold text-gr-text hover:border-gr-archive">Tournament archive</Link>
          <Link href="/world-cup-2026-results" className="gr-focus rounded-gr-sm px-3 py-2 text-sm font-medium text-gr-muted hover:text-gr-text">Results</Link>
          <Link href="/world-cup-2026-bracket" className="gr-focus rounded-gr-sm px-3 py-2 text-sm font-medium text-gr-muted hover:text-gr-text">Bracket</Link>
        </div>
      </section>
    </div>
  );
}

import type { Metadata } from 'next';
import { leagueBySlug, leaguePath, type LeagueTab } from './leagues';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

const BASE_URL = SITE_ORIGIN;

const COPY: Record<LeagueTab, { title: (n: string) => string; desc: (n: string) => string }> = {
  overview:  { title: (n) => `${n} — Table, Fixtures & Results`, desc: (n) => `${n} hub: the current table, upcoming fixtures, latest results and every club in the competition.` },
  standings: { title: (n) => `${n} Table — Standings & Points`, desc: (n) => `The ${n} table with played, won, drawn, lost, goals, goal difference, points and recent form for every club.` },
  fixtures:  { title: (n) => `${n} Fixtures — Upcoming Matches & Kick-off Times`, desc: (n) => `Upcoming ${n} fixtures with dates and kick-off times in UTC and your local timezone.` },
  results:   { title: (n) => `${n} Results — Latest Scores`, desc: (n) => `Latest ${n} results and full-time scores, newest first.` },
  teams:     { title: (n) => `${n} Teams — All Clubs`, desc: (n) => `Every club in the ${n}, with links to each team's fixtures, results and form.` },
};

export function leagueMetadata(slug: string, tab: LeagueTab): Metadata {
  const league = leagueBySlug(slug);
  if (!league) return {};
  const title = COPY[tab].title(league.name);
  const description = COPY[tab].desc(league.name);
  const url = `${BASE_URL}${leaguePath(league, tab)}`;
  return {
    title: pageTitle(title),
    description,
    keywords: league.searchKeywords,
    alternates: { canonical: url },
    openGraph: { title: `${title} | GoalRadar`, description, type: 'website', url },
    twitter: { card: 'summary_large_image', title: `${title} | GoalRadar`, description },
  };
}

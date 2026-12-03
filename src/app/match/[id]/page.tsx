/**
 * /match/[id] — Match Centre (Batch 3 rebuild).
 *
 * URL: /match/{id} (308 → slug) or /match/{id}-{home}-vs-{away}. The numeric
 * prefix is a football-data.org match id. Archived WC-2026 ids render the
 * frozen record (FrozenMatchDetail, unchanged).
 *
 * Data: getOrBuildMatchSnapshot — KV only (stored detail → stored league /
 * today / live feeds → WC authority). No provider call during render
 * (ADR-012). Only data present in the stored record is shown; missing fields
 * are omitted or explained, never invented.
 */
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { NotFoundError } from '@/lib/api';
import { getOrBuildMatchSnapshot, type MatchSnapshot } from '@/lib/match-snapshot';
import { deriveMatchPageState } from '@/lib/match-page-state';
import { matchPath, extractMatchId, teamPath } from '@/lib/url';
import { leagueByCode, leaguePath } from '@/lib/leagues';
import {
  matchPhase, phaseLabel, isInProgressPhase, scoreline, matchFreshness, schemaEventStatus, requestTimeMs,
} from '@/lib/match-centre';
import type { MatchDetail } from '@/lib/types';
import Breadcrumb, { type BreadcrumbItem } from '@/components/Breadcrumb';
import Section from '@/components/ui/Section';
import StateMessage from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';
import LiveRefresher from '@/components/LiveRefresher';
import AddToCalendar from '@/components/AddToCalendar';
import AnalyticsTracker from '@/components/AnalyticsTracker';
import AdSlot from '@/components/ads/AdSlot';
import MatchHeader from '@/components/match/MatchHeader';
import MatchEvents from '@/components/match/MatchEvents';
import MatchInfoCard from '@/components/match/MatchInfoCard';
import MatchRelated from '@/components/match/MatchRelated';
import { WC_2026_HISTORICAL_AVAILABLE } from '@/lib/wc-frozen';
import FrozenMatchDetail, { isFrozenMatch, frozenMatchMetadata } from '@/components/FrozenMatchDetail';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

// 2026-12-03 (INC KV read amplification): data changes only when the orchestrator
// ingests (≥ 15 min); 300 s keeps live pages within one ingest window while
// cutting snapshot reads 5× for repeat crawler visits.
export const revalidate = 300;

const BASE_URL = SITE_ORIGIN; // canonical host unchanged in Batch 3 (owner decision pending)

type Params = { params: Promise<{ id: string }> };

function names(m: MatchDetail): { home: string; away: string } {
  return { home: m.homeTeam?.name || 'TBD', away: m.awayTeam?.name || 'TBD' };
}

function canonicalPath(m: MatchDetail): string {
  const projected = deriveMatchPageState(m) === 'PROJECTED';
  return matchPath(m.id, projected ? null : m.homeTeam?.name, projected ? null : m.awayTeam?.name);
}

/** Title + description by phase. "In play" — never "LIVE" (data contract rule 3). Exported for tests. */
export function matchMetaCopy(m: MatchDetail): { title: string; description: string } {
  const { home, away } = names(m);
  const comp = m.competition?.name || 'Football';
  const phase = matchPhase(m.status);
  const s = scoreline(m);
  if (phase === 'cancelled' || phase === 'postponed' || phase === 'suspended') {
    const word = phaseLabel(phase);
    return {
      title: `${home} vs ${away} – ${word} | ${comp}`,
      description: `${home} vs ${away} (${comp}) is ${word.toLowerCase()}. See fixtures, results and the table on GoalRadar.`,
    };
  }
  if (phase === 'finished' && s.show) {
    const winner = m.score?.winner === 'HOME_TEAM' ? `${home} won` : m.score?.winner === 'AWAY_TEAM' ? `${away} won` : 'The match ended level';
    return {
      title: `${home} ${s.home}–${s.away} ${away} – Match Result | ${comp}`,
      description: `Full time: ${home} ${s.home}–${s.away} ${away} (${comp}). ${winner}. Match facts, table and both teams' fixtures on GoalRadar.`,
    };
  }
  if (isInProgressPhase(phase)) {
    return {
      title: `${home} vs ${away} – In play | ${comp}`,
      description: `${home} vs ${away} is in play (${comp}). Follow the score on GoalRadar — scores may be delayed.`,
    };
  }
  const date = new Date(m.utcDate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const time = new Date(m.utcDate).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const md = m.matchday ? ` Matchday ${m.matchday}` : '';
  return {
    title: `${home} vs ${away} Preview | ${comp}${md}`,
    description: `${home} vs ${away} — ${date} at ${time} UTC${m.venue ? ` at ${m.venue}` : ''}. Kick-off time, table and form on GoalRadar.`,
  };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id: slug } = await params;
  const numericId = extractMatchId(slug);
  if (!numericId) return { title: 'Match not found', robots: { index: false, follow: true } };

  if (WC_2026_HISTORICAL_AVAILABLE && isFrozenMatch(Number(numericId))) {
    return frozenMatchMetadata(Number(numericId));
  }

  try {
    const { match } = await getOrBuildMatchSnapshot(numericId);
    const { title, description } = matchMetaCopy(match);
    const canonical = `${BASE_URL}${canonicalPath(match)}`;
    return {
      title: pageTitle(title),
      description,
      alternates: { canonical },
      robots: { index: true, follow: true },
      openGraph: { title, description, type: 'website', url: canonical },
      twitter: { card: 'summary_large_image', title, description },
    };
  } catch {
    // Unknown or temporarily unavailable — never index an empty shell.
    return { title: 'Match details', robots: { index: false, follow: true } };
  }
}

function MatchJsonLd({ match }: { match: MatchDetail }) {
  const { home, away } = names(match);
  const phase = matchPhase(match.status);
  const url = `${BASE_URL}${canonicalPath(match)}`;
  const team = (t: MatchDetail['homeTeam']) =>
    t?.id && t.name
      ? { '@type': 'SportsTeam', name: t.name, url: `${BASE_URL}${teamPath(t.id, t.name)}`, ...(t.crest ? { logo: t.crest } : {}) }
      : { '@type': 'SportsTeam', name: t?.name || 'TBD' };
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: `${home} vs ${away}`,
    sport: 'Association Football',
    startDate: match.utcDate,
    eventStatus: schemaEventStatus(phase),
    url,
    homeTeam: team(match.homeTeam),
    awayTeam: team(match.awayTeam),
    competitor: [team(match.homeTeam), team(match.awayTeam)],
    ...(match.venue ? { location: { '@type': 'Place', name: match.venue } } : {}),
    ...(match.competition?.name ? { superEvent: { '@type': 'SportsEvent', name: match.competition.name } } : {}),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}

function breadcrumb(m: MatchDetail): BreadcrumbItem[] {
  const league = leagueByCode(m.competition?.code ?? '');
  const { home, away } = names(m);
  return [
    { label: 'Home', href: '/' },
    league
      ? { label: league.shortName, href: leaguePath(league) }
      : { label: 'Fixtures', href: '/fixtures' },
    { label: `${home} vs ${away}` },
  ];
}

function Unavailable({ invalid = false }: { invalid?: boolean }) {
  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-10">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Match' }]} />
      <StateMessage
        tone={invalid ? 'neutral' : 'warn'}
        title={invalid ? 'Match not found' : 'Match details are temporarily unavailable'}
        body={invalid
          ? 'This match link is not valid.'
          : "We don't have stored data for this match right now. It may appear after our next data update."}
        actions={[{ href: '/fixtures', label: 'Fixtures' }, { href: '/results', label: 'Results' }]}
      />
    </div>
  );
}

export default async function MatchCentrePage({ params }: Params) {
  const { id: slug } = await params;
  const numericId = extractMatchId(slug);

  if (numericId && WC_2026_HISTORICAL_AVAILABLE && isFrozenMatch(Number(numericId))) {
    return <FrozenMatchDetail id={Number(numericId)} />;
  }
  if (!numericId) return <Unavailable invalid />;

  let snapshot: MatchSnapshot | null = null;
  let missing = false;
  try {
    snapshot = await getOrBuildMatchSnapshot(numericId);
  } catch (err) {
    if (err instanceof NotFoundError || (err as Error)?.name === 'NotFoundError') missing = true;
    else console.error(`[MatchCentre] id=${numericId} unavailable: ${err instanceof Error ? err.message : String(err)}`);
  }

  // redirect() throws NEXT_REDIRECT — keep it outside the try block.
  if (snapshot && slug === numericId) redirect(canonicalPath(snapshot.match));
  if (missing) notFound();
  if (!snapshot) return <Unavailable />;

  const match = snapshot.match;
  const nowMs = requestTimeMs();
  const phase = matchPhase(match.status);
  const fresh = matchFreshness(match, nowMs);
  const inProgress = isInProgressPhase(phase);
  const { home, away } = names(match);

  return (
    <>
      <MatchJsonLd match={match} />
      <AnalyticsTracker event={{ type: 'match_view', matchId: match.id, homeTeam: home, awayTeam: away, competition: match.competition?.name ?? '', status: match.status }} />
      <div className="mx-auto max-w-3xl space-y-6 pb-10">
        <Breadcrumb items={breadcrumb(match)} />

        <MatchHeader match={match} stale={fresh.stale} />

        <div className="flex flex-wrap items-center gap-3">
          <FreshnessNote
            state={{ status: fresh.stale ? 'STALE' : inProgress ? 'DELAYED' : 'AVAILABLE', lastUpdated: fresh.providerUpdatedAt }}
          />
          {inProgress && <span className="ml-auto"><LiveRefresher /></span>}
          {phase === 'scheduled' && (
            <span className="ml-auto">
              <AddToCalendar matchId={match.id} utcDate={match.utcDate} homeTeam={home} awayTeam={away}
                competition={match.competition?.name ?? ''} {...(match.venue ? { venue: match.venue } : {})} />
            </span>
          )}
        </div>

        {(phase === 'postponed' || phase === 'cancelled' || phase === 'suspended') && (
          <StateMessage compact tone="warn" title={`This match is ${phaseLabel(phase).toLowerCase()}`}
            body="A new date, if any, will appear here once our data provider publishes it." />
        )}

        <Section id="match-events" title="Match events">
          {/* MatchEvents renders nothing when no events are stored; the info card explains why. */}
          <MatchEvents match={match} />
        </Section>

        <Section id="match-info" title="Match information">
          <MatchInfoCard match={match} />
        </Section>

        <AdSlot slotId="match-mid" />

        <MatchRelated match={match} nowMs={nowMs} />

        <p className="text-xs text-gr-subtle">
          Looking for another match? <Link href="/fixtures" className="gr-focus text-gr-accent hover:text-gr-accent-strong rounded">Browse fixtures</Link>
          {' '}or <Link href="/results" className="gr-focus text-gr-accent hover:text-gr-accent-strong rounded">recent results</Link>.
        </p>
      </div>
    </>
  );
}

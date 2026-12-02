/**
 * FrozenMatchDetail — real WC-2026 match page from the frozen FIFA dataset.
 * EPIC-WC-FROZEN-DATA-001 Phase 2C.
 *
 * Rendered by /match/[id] when the frozen gate is active AND the id belongs to
 * the frozen WC-2026 dataset. Serves the authoritative factual record (teams,
 * final score, penalties, stage, group, venue, date, winner) — no KV snapshot,
 * no provider, no synthetic data, no fabricated events/lineups. If frozen data
 * for the id is absent, the caller falls through to its normal path.
 */

import Link from 'next/link';
import { frozenMatchById, frozenMatchDetail, frozenTeamHref } from '@/lib/wc-frozen-view';
import Breadcrumb from '@/components/Breadcrumb';
import Section from '@/components/ui/Section';
import MatchHeader from '@/components/match/MatchHeader';
import { matchPath } from '@/lib/url';
import type { Metadata } from 'next';
import { SITE_ORIGIN, pageTitle } from '@/lib/site';

const BASE_URL = SITE_ORIGIN;

const STAGE_LABEL: Record<string, string> = {
  GROUP_STAGE: 'Group Stage',
  LAST_32: 'Round of 32',
  LAST_16: 'Round of 16',
  QUARTER_FINALS: 'Quarter-final',
  SEMI_FINALS: 'Semi-final',
  THIRD_PLACE: 'Third-place play-off',
  FINAL: 'Final',
};

/** True when this numeric id is a frozen WC-2026 match. */
export function isFrozenMatch(id: number): boolean {
  return !!frozenMatchById(id);
}

export function frozenMatchMetadata(id: number): Metadata {
  const m = frozenMatchById(id);
  if (!m) return {};
  const canonical = `${BASE_URL}${matchPath(Number(m.idMatch), m.home.name, m.away.name)}`;
  const title = `${m.home.name} ${m.homeScore}–${m.awayScore} ${m.away.name} — Match Result | FIFA World Cup 2026 | GoalRadar`;
  const stage = STAGE_LABEL[m.stage] ?? m.stage;
  const description = `${m.home.name} ${m.homeScore}–${m.awayScore} ${m.away.name} — FIFA World Cup 2026 ${stage}${m.group ? ` (Group ${m.group})` : ''}. Final result, venue and details.`;
  return {
    // The root layout template appends " | GoalRadar"; pageTitle() strips the
    // copy in `title` so the document title carries the suffix once.
    title: pageTitle(title), description,
    alternates: { canonical },
    openGraph: { title, description, type: 'website', url: canonical },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default function FrozenMatchDetail({ id }: { id: number }) {
  const m = frozenMatchById(id)!; // caller guarantees presence via isFrozenMatch
  const detail = frozenMatchDetail(id)!;
  const stage = STAGE_LABEL[m.stage] ?? m.stage;
  const context = stage + (m.group ? ` · Group ${m.group}` : '');
  const hs = m.homeScore, as = m.awayScore;
  const pens = m.homePenalty != null && m.awayPenalty != null
    ? ` (pens ${m.homePenalty}–${m.awayPenalty})` : '';
  const winner = m.winner === m.home.idTeam ? m.home.name : m.winner === m.away.idTeam ? m.away.name : null;
  const kickoff = new Date(m.dateUtc).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  });
  const teamUrl = (idTeam: string) => {
    const href = frozenTeamHref(Number(idTeam));
    return href ? { url: `${BASE_URL}${href}` } : {};
  };

  // Batch 4: eventStatus must be a schema.org EventStatusType (EventCompleted is
  // not one); a finished event keeps EventScheduled. BreadcrumbList comes from the
  // shared <Breadcrumb> component only (the manual copy here was a duplicate).
  const jsonLdEvent = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: `${m.home.name} vs ${m.away.name}`,
    sport: 'Association football',
    startDate: m.dateUtc,
    eventStatus: 'https://schema.org/EventScheduled',
    url: `${BASE_URL}${matchPath(Number(m.idMatch), m.home.name, m.away.name)}`,
    location: m.venue ? {
      '@type': 'Place', name: m.venue.name,
      address: { '@type': 'PostalAddress', addressLocality: m.venue.city, addressCountry: m.venue.country },
    } : undefined,
    homeTeam: { '@type': 'SportsTeam', name: m.home.name, ...teamUrl(m.home.idTeam) },
    awayTeam: { '@type': 'SportsTeam', name: m.away.name, ...teamUrl(m.away.idTeam) },
    superEvent: { '@type': 'SportsEvent', name: 'FIFA World Cup 2026', url: `${BASE_URL}/world-cup-2026` },
    organizer: { '@type': 'Organization', name: 'FIFA', url: 'https://www.fifa.com' },
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdEvent) }} />

      <div className="mx-auto max-w-3xl space-y-6 pb-10">
        <Breadcrumb items={[
          { label: 'Home', href: '/' },
          { label: 'World Cup 2026', href: '/world-cup-2026' },
          { label: `${m.home.name} vs ${m.away.name}` },
        ]} />

        {/* Shared Match Centre hero (Batch 3) fed by the frozen record; team links
            resolve to the WC archive team pages (FIFA id namespace). */}
        <MatchHeader
          match={detail}
          stale={false}
          teamHref={(t) => frozenTeamHref(t?.id)}
          competitionHref="/world-cup-2026"
          contextLabel={context}
        />

        <Section id="match-info" title="Match information">
          <div className="gr-card p-4 space-y-3">
            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
              <dt className="text-gr-subtle">Competition</dt><dd className="text-gr-text">FIFA World Cup 2026</dd>
              <dt className="text-gr-subtle">Stage</dt><dd className="text-gr-text">{stage}{m.group ? ` — Group ${m.group}` : ''}</dd>
              <dt className="text-gr-subtle">Kick-off</dt><dd className="text-gr-text"><time dateTime={m.dateUtc}>{kickoff} UTC</time></dd>
              {m.venue && (<><dt className="text-gr-subtle">Venue</dt><dd className="text-gr-text">{m.venue.name}, {m.venue.city} ({m.venue.country})</dd></>)}
              <dt className="text-gr-subtle">Result</dt><dd className="text-gr-text">{m.home.name} {hs}–{as} {m.away.name}{pens}</dd>
              {winner && (<><dt className="text-gr-subtle">Winner</dt><dd className="font-semibold text-gr-text">{winner}</dd></>)}
            </dl>
            <p className="text-xs text-gr-subtle">
              Archived FIFA World Cup 2026 record. Goal scorers, cards, line-ups and statistics are not part of this record.
            </p>
          </div>
        </Section>

        <nav aria-label="More from the World Cup 2026" className="flex flex-wrap gap-2 text-sm">
          {m.group && (
            <Link href={`/world-cup-2026/group-${m.group.toLowerCase()}`} className="gr-focus rounded-full border border-gr-border px-3 py-1 text-gr-muted hover:border-gr-border-strong hover:text-gr-text">Group {m.group}</Link>
          )}
          <Link href="/world-cup-2026/bracket" className="gr-focus rounded-full border border-gr-border px-3 py-1 text-gr-muted hover:border-gr-border-strong hover:text-gr-text">Knockout bracket</Link>
          <Link href="/world-cup-2026/results" className="gr-focus rounded-full border border-gr-border px-3 py-1 text-gr-muted hover:border-gr-border-strong hover:text-gr-text">All results</Link>
          <Link href="/world-cup-2026" className="gr-focus rounded-full border border-gr-border px-3 py-1 text-gr-muted hover:border-gr-border-strong hover:text-gr-text">World Cup 2026 hub</Link>
        </nav>
      </div>
    </>
  );
}

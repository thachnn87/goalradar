/**
 * /teams/[slug] — Team Centre (Batch 3 rebuild).
 *
 * Slug: {footballDataTeamId}-{slugified-name}; a non-canonical slug 308s to
 * the canonical one (one URL per team). /team/[id] 308s here.
 *
 * Data (KV only, ADR-012): stored team record → identity; stored league
 * tables → position/neighbours; stored league feeds → fixtures/results
 * (team-view.ts). Official metadata is shown only when stored; nothing is
 * inferred. No provider call during render.
 */
import Link from 'next/link';
import { permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import type { Metadata } from 'next';
import { slugify, teamPath, extractTeamId } from '@/lib/url';
import { leaguePath } from '@/lib/leagues';
import { getTeamCentre, type TeamCentreData, type TeamStanding } from '@/lib/team-centre';
import { requestTimeMs } from '@/lib/match-centre';
import { resultFor } from '@/lib/team-view';
import Breadcrumb from '@/components/Breadcrumb';
import Section from '@/components/ui/Section';
import StateMessage from '@/components/ui/StateMessage';
import FreshnessNote from '@/components/ui/FreshnessNote';
import TeamCrest from '@/components/ui/TeamCrest';
import TeamMatchList from '@/components/team/TeamMatchList';
import AnalyticsTracker from '@/components/AnalyticsTracker';
import AdSlot from '@/components/ads/AdSlot';
import { SITE_ORIGIN } from '@/lib/site';

export const revalidate = 300;

const BASE_URL = SITE_ORIGIN; // canonical host unchanged in Batch 3 (owner decision pending)
const FEED_STALE_AFTER_MS = 6 * 3_600_000;

type Params = { params: Promise<{ slug: string }> };

/** One KV resolution per request, shared by metadata and page. */
const loadTeam = cache(async (id: number): Promise<TeamCentreData | null> => getTeamCentre(id));

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** Exported for tests. */
export function teamMetaCopy(data: TeamCentreData): { title: string; description: string } {
  const { identity, standings } = data;
  const league = standings[0]?.competitionName;
  const pos = standings[0] ? `${ordinal(standings[0].row.position)} in the ${league}` : null;
  return {
    title: league
      ? `${identity.name} – Fixtures, Results & ${league} Standing | GoalRadar`
      : `${identity.name} – Fixtures & Results | GoalRadar`,
    description: `${identity.name} fixtures, results${pos ? ` and league position (${pos})` : ''} on GoalRadar.`,
  };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const id = Number(extractTeamId(slug));
  const data = Number.isInteger(id) && id > 0 ? await loadTeam(id) : null;
  if (!data) return { title: 'Team | GoalRadar', robots: { index: false, follow: true } };
  const { title, description } = teamMetaCopy(data);
  const canonical = `${BASE_URL}${teamPath(data.identity.id, data.identity.name)}`;
  return {
    title,
    description,
    alternates: { canonical },
    robots: { index: true, follow: true },
    openGraph: {
      title, description, type: 'website', url: canonical,
      ...(data.identity.crest ? { images: [{ url: data.identity.crest, width: 200, height: 200, alt: data.identity.name }] } : {}),
    },
    twitter: { card: 'summary', title, description },
  };
}

function TeamJsonLd({ data, canonicalUrl }: { data: TeamCentreData; canonicalUrl: string }) {
  const { identity, standings } = data;
  const json: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'SportsTeam',
    name: identity.name,
    sport: 'Association Football',
    url: canonicalUrl,
    ...(identity.shortName && identity.shortName !== identity.name ? { alternateName: identity.shortName } : {}),
    ...(identity.crest ? { logo: identity.crest } : {}),
    ...(identity.founded ? { foundingDate: String(identity.founded) } : {}),
    ...(identity.website ? { sameAs: [identity.website] } : {}),
    ...(identity.coach ? { coach: { '@type': 'Person', name: identity.coach } } : {}),
    ...(identity.venue ? { location: { '@type': 'StadiumOrArena', name: identity.venue } } : {}),
    ...(standings.length
      ? { memberOf: standings.map((s) => ({ '@type': 'SportsOrganization', name: s.competitionName, url: `${BASE_URL}${leaguePath(s.league)}` })) }
      : {}),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(json) }} />;
}

function Facts({ data }: { data: TeamCentreData }) {
  const i = data.identity;
  const facts: Array<[string, React.ReactNode]> = [];
  if (i.country) facts.push(['Country', i.country]);
  if (i.founded) facts.push(['Founded', String(i.founded)]);
  if (i.venue) facts.push(['Stadium', i.venue]);
  if (i.coach) facts.push(['Head coach', i.coach]);
  if (i.clubColors) facts.push(['Colours', i.clubColors]);
  if (i.website) {
    facts.push(['Website', (
      <a key="website" href={i.website} rel="noopener noreferrer nofollow" target="_blank" className="gr-focus rounded text-gr-accent hover:text-gr-accent-strong break-all">
        {i.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    )]);
  }
  if (facts.length === 0) {
    return <p className="text-xs text-gr-subtle">Club details are not available yet — this profile shows league data only.</p>;
  }
  return (
    <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
      {facts.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-gr-subtle">{k}</dt>
          <dd className="text-gr-text">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function StandingCard({ s, teamId }: { s: TeamStanding; teamId: number }) {
  const r = s.row;
  const form = (r.form ?? '').split(/[,\s]+/).filter((x) => /^[WDL]$/.test(x));
  return (
    <div className="gr-card p-4 space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-2xl font-black text-gr-text tabular-nums">{ordinal(r.position)}</p>
        <p className="text-sm text-gr-muted">of {s.tableSize} · {r.points} pts · {r.playedGames} played</p>
        <Link href={leaguePath(s.league, 'standings')} className="gr-focus ml-auto rounded text-sm font-medium text-gr-accent hover:text-gr-accent-strong">
          Full {s.league.shortName} table <span aria-hidden="true">→</span>
        </Link>
      </div>
      <p className="text-xs text-gr-muted tabular-nums">
        W {r.won} · D {r.draw} · L {r.lost} · Goals {r.goalsFor}–{r.goalsAgainst} ({r.goalDifference > 0 ? '+' : ''}{r.goalDifference})
      </p>
      {form.length > 0 && (
        <p className="flex items-center gap-1 text-xs text-gr-subtle">
          <span>Form</span>
          {form.map((f, i) => (
            <span key={i} className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold ${
              f === 'W' ? 'bg-gr-accent/15 text-gr-accent' : f === 'L' ? 'bg-gr-warn/15 text-gr-warn' : 'bg-gr-surface-2 text-gr-muted'}`}>{f}</span>
          ))}
        </p>
      )}
      <table className="w-full text-sm">
        <caption className="sr-only">{s.competitionName}: places around {r.team.name}</caption>
        <thead>
          <tr className="text-xs text-gr-subtle">
            <th scope="col" className="py-1 text-left font-medium">#</th>
            <th scope="col" className="py-1 text-left font-medium">Team</th>
            <th scope="col" className="py-1 text-right font-medium"><abbr title="Played">P</abbr></th>
            <th scope="col" className="py-1 text-right font-medium"><abbr title="Points">Pts</abbr></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gr-border">
          {s.neighbours.map((n) => {
            const me = n.team.id === teamId;
            return (
              <tr key={n.team.id} className={me ? 'font-semibold text-gr-text' : 'text-gr-muted'} aria-current={me ? 'true' : undefined}>
                <td className="py-1.5 tabular-nums">{n.position}</td>
                <td className="py-1.5">
                  {me ? (
                    <span className="inline-flex items-center gap-2"><TeamCrest src={n.team.crest} name={n.team.name} size={16} />{n.team.shortName || n.team.name}</span>
                  ) : (
                    <Link href={teamPath(n.team.id, n.team.name)} className="gr-focus inline-flex items-center gap-2 rounded hover:text-gr-text">
                      <TeamCrest src={n.team.crest} name={n.team.name} size={16} />{n.team.shortName || n.team.name}
                    </Link>
                  )}
                </td>
                <td className="py-1.5 text-right tabular-nums">{n.playedGames}</td>
                <td className="py-1.5 text-right tabular-nums">{n.points}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function TeamCentrePage({ params }: Params) {
  const { slug } = await params;
  const id = Number(extractTeamId(slug));
  const data = Number.isInteger(id) && id > 0 ? await loadTeam(id) : null;

  if (!data) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 pb-10">
        <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Leagues', href: '/leagues' }, { label: 'Team' }]} />
        <StateMessage tone="warn" title="Team information is unavailable"
          body="We don't have stored data for this team right now. It may appear after our next data update."
          actions={[{ href: '/leagues', label: 'Browse leagues' }, { href: '/standings', label: 'League tables' }]} />
      </div>
    );
  }

  const { identity, standings, matches } = data;
  const canonicalSlug = `${identity.id}-${slugify(identity.name)}`;
  if (slug !== canonicalSlug) permanentRedirect(`/teams/${canonicalSlug}`);
  const canonicalUrl = `${BASE_URL}/teams/${canonicalSlug}`;

  const nowMs = requestTimeMs();
  const upcoming = matches.upcoming.slice(0, 8);
  const recent = matches.recent.slice(0, 10);
  const lastFive = recent.slice(0, 5).map((m) => resultFor(m, identity.id)).filter((r): r is 'W' | 'D' | 'L' => r !== null);
  const primary = standings[0]?.league;
  const missing = matches.missingLeagues.map((l) => l.shortName).join(', ');

  return (
    <>
      <TeamJsonLd data={data} canonicalUrl={canonicalUrl} />
      <AnalyticsTracker event={{ type: 'team_view', teamId: identity.id, teamName: identity.name }} />
      <div className="mx-auto max-w-3xl space-y-6 pb-10">
        <Breadcrumb items={[
          { label: 'Home', href: '/' },
          primary ? { label: primary.shortName, href: leaguePath(primary) } : { label: 'Leagues', href: '/leagues' },
          { label: identity.name },
        ]} />

        <header className="gr-card p-4 sm:p-6 flex flex-col gap-4 sm:flex-row sm:items-start">
          <TeamCrest src={identity.crest} name={identity.name} size={72} className="h-16 w-16 sm:h-[72px] sm:w-[72px]" />
          <div className="min-w-0 flex-1 space-y-3">
            <div>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-gr-text">{identity.name}</h1>
              {standings.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-gr-muted">
                  {standings.map((s) => (
                    <Link key={s.league.code} href={leaguePath(s.league)} className="gr-focus rounded hover:text-gr-text">
                      {s.competitionName}
                    </Link>
                  ))}
                </p>
              )}
              {lastFive.length > 0 && (
                <p className="mt-2 flex items-center gap-1 text-xs text-gr-subtle" aria-label={`Last ${lastFive.length} results: ${lastFive.join(', ')}`}>
                  <span aria-hidden="true">Last {lastFive.length}:</span>
                  {lastFive.map((r, i) => (
                    <span key={i} aria-hidden="true" className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold ${
                      r === 'W' ? 'bg-gr-accent/15 text-gr-accent' : r === 'L' ? 'bg-gr-warn/15 text-gr-warn' : 'bg-gr-surface-2 text-gr-muted'}`}>{r}</span>
                  ))}
                </p>
              )}
            </div>
            <Facts data={data} />
          </div>
        </header>

        {standings.map((s) => (
          <Section key={s.league.code} id={`standing-${s.league.code}`} title={`${s.competitionName} position`}>
            <StandingCard s={s} teamId={identity.id} />
          </Section>
        ))}

        <FreshnessNote state={{ status: 'AVAILABLE', lastUpdated: null }} fetchedAt={matches.fetchedAt}
          staleAfterMs={FEED_STALE_AFTER_MS} nowMs={nowMs} />
        {missing && (
          <StateMessage compact tone="warn" title={`${missing} fixtures are temporarily unavailable`}
            body="The lists below may be incomplete until our next data update." />
        )}

        <Section id="team-upcoming" title="Upcoming fixtures">
          {upcoming.length > 0 ? (
            <TeamMatchList matches={upcoming} teamId={identity.id} nowMs={nowMs} />
          ) : (
            <StateMessage compact title="No upcoming fixtures in our data"
              body={primary ? `Check the ${primary.shortName} fixtures for the full schedule.` : undefined}
              actions={primary ? [{ href: leaguePath(primary, 'fixtures'), label: `${primary.shortName} fixtures` }] : undefined} />
          )}
        </Section>

        <AdSlot slotId="team-mid" />

        <Section id="team-recent" title="Recent results">
          {recent.length > 0 ? (
            <TeamMatchList matches={recent} teamId={identity.id} nowMs={nowMs} />
          ) : (
            <StateMessage compact title="No recent results in our data"
              body="Results from the last 30 days appear here." />
          )}
        </Section>

        {primary && (
          <nav aria-label={`More from the ${primary.shortName}`} className="flex flex-wrap gap-2 text-sm">
            {(['standings', 'fixtures', 'results', 'teams'] as const).map((tab) => (
              <Link key={tab} href={leaguePath(primary, tab)}
                className="gr-focus rounded-full border border-gr-border px-3 py-1 capitalize text-gr-muted hover:border-gr-border-strong hover:text-gr-text">
                {primary.shortName} {tab}
              </Link>
            ))}
          </nav>
        )}
      </div>
    </>
  );
}

import { Suspense } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';

// PERF-4.5
import { getStandingsCached } from '@/lib/api';
import { WC_2026_HISTORICAL_AVAILABLE } from '@/lib/wc-frozen';
import { frozenStandings } from '@/lib/wc-frozen-view';
import type { StandingTable } from '@/lib/types';
import Breadcrumb from '@/components/Breadcrumb';
import WCGroupTable from '@/components/WCGroupTable';
import WCPageNav from '@/components/WCPageNav';
import WCRelatedLinks from '@/components/WCRelatedLinks';
import { calculateQualificationStatus, type QualificationStatus } from '@/lib/wc-qualification';
import { SITE_ORIGIN } from '@/lib/site';

export const revalidate = 86400; // DEP-0.2B: WC-2026 archived — content is the frozen WC-2026@v1 record (was 3600)

const BASE_URL = SITE_ORIGIN;
const PAGE_URL = `${BASE_URL}/world-cup-2026/groups`;

export const metadata: Metadata = {
  title: 'FIFA World Cup 2026 Group Standings – All 12 Groups | GoalRadar',
  description:
    'Live FIFA World Cup 2026 group standings for all 12 groups A–L. Points tables, goals scored and qualification status updated in real time.',
  alternates: { canonical: PAGE_URL },
  openGraph: {
    title: 'FIFA World Cup 2026 Group Standings | GoalRadar',
    description: 'All 12 FIFA World Cup 2026 group tables — Groups A through L with live standings.',
    type: 'website',
    url: PAGE_URL,
  },
  twitter: { card: 'summary_large_image', title: 'World Cup 2026 Groups | GoalRadar',
    description: 'FIFA World Cup 2026 group standings — all 12 groups, live updated.' },
};

const GROUPS = ['a','b','c','d','e','f','g','h','i','j','k','l'];
function groupSlug(apiGroup: string) { return apiGroup.toLowerCase().replace(/[\s_]+/g, '-'); } // GROUP_A / "Group A" → group-a
function groupLabel(apiGroup: string) { return apiGroup.replace('GROUP_', 'Group '); }    // GROUP_A → Group A

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

function JsonLd({ groupTables }: { groupTables: StandingTable[] }) {
  const breadcrumb = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home',            item: BASE_URL },
      { '@type': 'ListItem', position: 2, name: 'World Cup 2026',  item: `${BASE_URL}/world-cup-2026` },
      { '@type': 'ListItem', position: 3, name: 'Group Standings', item: PAGE_URL },
    ],
  };

  const collection = {
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: 'FIFA World Cup 2026 Group Standings',
    description: 'Live group standing tables for all 12 FIFA World Cup 2026 groups.',
    url: PAGE_URL,
    isPartOf: { '@type': 'WebSite', name: 'GoalRadar', url: BASE_URL },
    hasPart: groupTables.map(t => ({
      '@type': 'ItemList',
      name: `FIFA World Cup 2026 ${groupLabel(t.group ?? '')}`,
      url: `${BASE_URL}/world-cup-2026/${groupSlug(t.group ?? '')}`,
    })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(collection) }} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Skeleton (B9)
// ---------------------------------------------------------------------------

function WCGroupsSkeleton() {
  return (
    <div className="space-y-4">
      {/* Tab strip skeleton */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="h-7 w-16 bg-gray-800 rounded-lg animate-pulse shrink-0" />
        ))}
      </div>
      {/* Table skeleton */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3 border-b border-gray-800/50 last:border-0">
            <div className="w-5 h-5 bg-gray-800 rounded-full animate-pulse shrink-0" />
            <div className="flex-1 h-4 bg-gray-800 rounded animate-pulse" />
            <div className="w-6 h-4 bg-gray-800 rounded animate-pulse" />
            <div className="w-6 h-4 bg-gray-800 rounded animate-pulse" />
            <div className="w-6 h-4 bg-gray-800 rounded animate-pulse" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Async body (B9) — extracted so the shell renders instantly with Suspense
// ---------------------------------------------------------------------------

async function GroupsBody() {
  let groupTables: StandingTable[] = [];
  let apiError = false;
  if (WC_2026_HISTORICAL_AVAILABLE) {
    groupTables = frozenStandings();
  } else {
    try {
      const data = await getStandingsCached('WC');
      groupTables = data.standings.filter(s => s.type === 'TOTAL');
    } catch {
      apiError = true;
    }
  }

  const matchesPlayed = groupTables.some(t => t.table.some(e => e.playedGames > 0));

  const qualMap = calculateQualificationStatus(groupTables);
  function groupQualMap(groupKey: string | null): Map<number, QualificationStatus> {
    const letter = (groupKey ?? '').replace(/^GROUP_/, '').toUpperCase();
    const out = new Map<number, QualificationStatus>();
    for (const [id, q] of qualMap) {
      if (q.group === letter) out.set(id, q.qualificationStatus);
    }
    return out;
  }

  return (
    <>
      {/* Status / legend */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-green-500 shrink-0" /> Advances to knockout stage
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-yellow-500 shrink-0" /> Possible best third-place
        </span>
        {apiError && (
          <span className="text-orange-500 ml-auto">
            Live standings temporarily unavailable — showing pre-tournament groups
          </span>
        )}
        {!apiError && !matchesPlayed && (
          <span className="text-yellow-600 ml-auto">
            Live standings updating — check back in a few minutes
          </span>
        )}
      </div>

      {groupTables.length > 0 ? (
        <>
          {/* B9: tabbed group panels — all 12 rendered SSR, CSS hidden toggles */}
          {/* WCGroupTabsClient is imported via the groups page wrapper below */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {groupTables.map(t => {
              const slug  = groupSlug(t.group ?? '');
              const label = groupLabel(t.group ?? '');
              return (
                <div key={t.group}>
                  <WCGroupTable
                    group={t.group ?? ''}
                    table={t.table}
                    href={slug ? `/world-cup-2026/${slug}` : undefined}
                    qualifications={groupQualMap(t.group ?? null)}
                  />
                  <Link
                    href={`/world-cup-2026/${slug}`}
                    className="block text-center text-xs text-gray-600 hover:text-yellow-400 transition-colors mt-1.5 py-1"
                  >
                    {label} fixtures & details →
                  </Link>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-10 text-center">
          <div className="text-4xl mb-3">📊</div>
          <p className="text-gray-300 font-semibold">Standings temporarily unavailable</p>
          <p className="text-gray-500 text-sm mt-1">
            Live standings will reappear shortly. Check back in a few minutes.
          </p>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function WCGroupsPage() {
  // Shell renders immediately; GroupsBody suspends for the API call
  const groupTablesForJsonLd: StandingTable[] = [];
  if (WC_2026_HISTORICAL_AVAILABLE) {
    groupTablesForJsonLd.push(...frozenStandings());
  } else {
    try {
      const data = await getStandingsCached('WC');
      groupTablesForJsonLd.push(...data.standings.filter(s => s.type === 'TOTAL'));
    } catch { /* JSON-LD degrades gracefully */ }
  }

  return (
    <>
      <JsonLd groupTables={groupTablesForJsonLd} />

      <div className="max-w-5xl mx-auto space-y-8 pb-12">
        <Breadcrumb items={[
          { label: 'Home', href: '/' },
          { label: 'World Cup 2026', href: '/world-cup-2026' },
          { label: 'Group Standings' },
        ]} />

        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <span className="text-2xl" aria-hidden="true">📊</span>
              <h1 className="text-2xl sm:text-3xl font-black text-white">Group Standings</h1>
            </div>
            <p className="text-gray-500 text-sm">
              FIFA World Cup 2026 · Groups A–L · 48 nations
            </p>
          </div>
          <Link href="/world-cup-2026" className="text-xs text-yellow-500 hover:text-yellow-300 transition-colors font-medium shrink-0 mt-1">
            ← WC Hub
          </Link>
        </div>

        {/* Cross-page navigation */}
        <WCPageNav />

        {/* B9: Suspense boundary — skeleton renders while GroupsBody awaits API */}
        <Suspense fallback={<WCGroupsSkeleton />}>
          <GroupsBody />
        </Suspense>

        {/* Group A–L direct links — B10: fixed text-xs, transition-colors, min 44px touch targets */}
        <section>
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-4">
            Browse Groups
          </h2>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {GROUPS.map(g => (
              <Link
                key={g}
                href={`/world-cup-2026/group-${g}`}
                className="bg-gray-900 hover:bg-yellow-500/10 border border-gray-800 hover:border-yellow-700/40 rounded-xl p-3 min-h-[44px] flex flex-col items-center justify-center text-center transition-colors group"
              >
                <span className="text-white font-black text-lg group-hover:text-yellow-400 transition-colors">
                  {g.toUpperCase()}
                </span>
                <p className="text-gray-500 text-xs mt-0.5">Group {g.toUpperCase()}</p>
              </Link>
            ))}
          </div>
        </section>

        <WCRelatedLinks links={[
          { href: '/world-cup-2026-groups',     icon: '🗂️', label: 'Group Stage Guide',   desc: 'All 12 draws with tiebreaker rules explained' },
          { href: '/world-cup-2026-standings',  icon: '📊', label: 'Live Standings',      desc: 'Points and goal difference per group' },
          { href: '/world-cup-2026-results',    icon: '🏁', label: 'WC 2026 Results',     desc: 'Full-time and live scores for every match' },
          { href: '/world-cup-2026-bracket',    icon: '🔗', label: 'Knockout Bracket',    desc: 'Round of 32 path to the Final at MetLife' },
          { href: '/world-cup-2026-schedule',   icon: '📅', label: 'Match Schedule',      desc: 'All 104 fixtures with timezone converter' },
          { href: '/world-cup-2026/teams',      icon: '👥', label: 'All 48 Teams',        desc: 'Squads and stats for every WC nation' },
        ]} />
      </div>
    </>
  );
}

/**
 * Tracked competition registry for the year-round product (PRODUCT-002).
 *
 * Codes are football-data.org competition codes — the same keys the existing
 * provider/cache layer (src/lib/api.ts, orchestrator Phase A) already uses.
 * This module adds only presentation metadata and URL slugs; it performs no
 * data access.
 *
 * World Cup 2026 is intentionally NOT in this list: it is a historical
 * archive with its own route family (/world-cup-2026*).
 */

export type LeagueType = 'LEAGUE' | 'CUP';

export interface League {
  /** football-data.org competition code (cache key segment). */
  code: string;
  /** URL slug: /league/{slug} */
  slug: string;
  name: string;
  shortName: string;
  /** Country or region shown in the UI. */
  region: string;
  type: LeagueType;
  /** Emoji flag fallback when no emblem is available. */
  flag: string;
  /** Search phrases this league's pages target (metadata keywords only). */
  searchKeywords: string[];
}

export const LEAGUES: readonly League[] = [
  { code: 'PL',  slug: 'premier-league',   name: 'Premier League',        shortName: 'Premier League',   region: 'England', type: 'LEAGUE', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', searchKeywords: ['premier league table', 'epl fixtures'] },
  { code: 'PD',  slug: 'la-liga',          name: 'La Liga',               shortName: 'La Liga',          region: 'Spain',   type: 'LEAGUE', flag: '🇪🇸', searchKeywords: ['la liga table', 'la liga fixtures'] },
  { code: 'BL1', slug: 'bundesliga',       name: 'Bundesliga',            shortName: 'Bundesliga',       region: 'Germany', type: 'LEAGUE', flag: '🇩🇪', searchKeywords: ['bundesliga table', 'bundesliga fixtures'] },
  { code: 'SA',  slug: 'serie-a',          name: 'Serie A',               shortName: 'Serie A',          region: 'Italy',   type: 'LEAGUE', flag: '🇮🇹', searchKeywords: ['serie a table', 'serie a fixtures'] },
  { code: 'FL1', slug: 'ligue-1',          name: 'Ligue 1',               shortName: 'Ligue 1',          region: 'France',  type: 'LEAGUE', flag: '🇫🇷', searchKeywords: ['ligue 1 table', 'ligue 1 fixtures'] },
  { code: 'CL',  slug: 'champions-league', name: 'UEFA Champions League', shortName: 'Champions League', region: 'Europe',  type: 'CUP',    flag: '🇪🇺', searchKeywords: ['champions league table', 'champions league fixtures'] },
] as const;

export const LEAGUE_CODES: readonly string[] = LEAGUES.map((l) => l.code);

export function leagueBySlug(slug: string): League | undefined {
  const s = slug.toLowerCase();
  return LEAGUES.find((l) => l.slug === s);
}

export function leagueByCode(code: string | null | undefined): League | undefined {
  if (!code) return undefined;
  const c = code.toUpperCase();
  return LEAGUES.find((l) => l.code === c);
}

export type LeagueTab = 'overview' | 'standings' | 'fixtures' | 'results' | 'teams';

export const LEAGUE_TABS: readonly { tab: LeagueTab; label: string }[] = [
  { tab: 'overview',  label: 'Overview' },
  { tab: 'standings', label: 'Standings' },
  { tab: 'fixtures',  label: 'Fixtures' },
  { tab: 'results',   label: 'Results' },
  { tab: 'teams',     label: 'Teams' },
];

/** Canonical path for a league page/tab. */
export function leaguePath(league: Pick<League, 'slug'>, tab: LeagueTab = 'overview'): string {
  return tab === 'overview' ? `/league/${league.slug}` : `/league/${league.slug}/${tab}`;
}

/**
 * Internal-link helper for any competition code found in match/team data:
 * tracked leagues → League Center, WC → archive, anything else → /leagues.
 * Use this instead of building /competition/{code} links (legacy route).
 */
export function competitionPath(code: string | null | undefined, tab: LeagueTab = 'overview'): string {
  return legacyCompetitionDestination(code, tab) ?? '/leagues';
}

/**
 * Map a legacy competition code (e.g. /competition/PL, /standings?competition=PL)
 * to its new canonical path. Returns null for unknown codes; WC maps to the archive.
 */
export function legacyCompetitionDestination(
  code: string | null | undefined,
  tab: LeagueTab = 'overview',
): string | null {
  if (!code) return null;
  const c = code.toUpperCase();
  if (c === 'WC') return tab === 'standings' ? '/world-cup-2026-standings' : '/world-cup-2026';
  const league = leagueByCode(c);
  return league ? leaguePath(league, tab) : null;
}

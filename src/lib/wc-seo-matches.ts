/**
 * wc-seo-matches.ts — KV-free WC-2026 match source for SEO consumers.
 * DEP-0.1 (F1).
 *
 * The `[alias]` route and sitemap/4 used to read WC matches from the dynamic
 * `/competitions/WC/matches?dateFrom…` and `…status=SCHEDULED,TIMED` KV keys.
 * DEP-0 corrected what those keys hold (recent = last 30 days of FINISHED
 * matches), so for an archived tournament they are empty and the WC aliases
 * would 404 and the WC match URLs would drop out of the sitemap.
 *
 * WC-2026 is ARCHIVED and served from the immutable `WC-2026@v1` frozen
 * dataset, so SEO consumers now read it directly: no KV, no provider, stable
 * output. The frozen JSON and manifest are only read, never modified.
 *
 * Match ids are the frozen (FIFA) ids. `/match/{id}-…` renders those through
 * FrozenMatchDetail and the WC archive pages already link to them.
 */
import { WC_2026_HISTORICAL_AVAILABLE } from './wc-frozen';
import { frozenMatches, frozenTeams } from './wc-frozen-view';
import { slugify, matchPath, predictPath } from './url';
import type { Match } from './types';

export const WC_LIVE_SCORE_SUFFIX = '-live-score';
export const WC_PREDICTION_SUFFIX = '-prediction';
export type WcAliasSuffix = typeof WC_LIVE_SCORE_SUFFIX | typeof WC_PREDICTION_SUFFIX;

/**
 * football-data.org team names whose slug differs from both the frozen FIFA
 * name and the frozen team slug. These aliases were published while the route
 * read provider data, so they keep resolving. Source: confirmed FD names in
 * docs/analysis/DATA11A_HYBRID_FEASIBILITY.md. Keyed by frozen team slug.
 */
const LEGACY_PROVIDER_SLUGS: Record<string, readonly string[]> = {
  usa: ['united-states'],
  'bosnia-and-herzegovina': ['bosnia-herzegovina'],
  'cabo-verde': ['cape-verde-islands', 'cape-verde'],
};

/** All 104 WC-2026 matches from the frozen dataset (empty if the gate is off). */
export function wcSeoMatches(): Match[] {
  return WC_2026_HISTORICAL_AVAILABLE ? frozenMatches() : [];
}

let slugIndex: Map<number, Set<string>> | null = null;

/** Every slug that identifies a frozen team: FIFA name, frozen slug, legacy provider names. */
function teamSlugs(teamId: number, name: string): Set<string> {
  if (!slugIndex) {
    slugIndex = new Map();
    for (const t of frozenTeams()) {
      const set = new Set<string>([slugify(t.name), t.slug, ...(LEGACY_PROVIDER_SLUGS[t.slug] ?? [])]);
      slugIndex.set(Number(t.idTeam), set);
    }
  }
  return slugIndex.get(teamId) ?? new Set([slugify(name)]);
}

/** Primary alias for a match (FIFA names, as the archive pages display them). */
export function wcAliasFor(m: Match, suffix: WcAliasSuffix = WC_LIVE_SCORE_SUFFIX): string | null {
  if (!m.homeTeam?.name || !m.awayTeam?.name) return null;
  return `${slugify(m.homeTeam.name)}-vs-${slugify(m.awayTeam.name)}${suffix}`;
}

export function wcAliasSuffix(alias: string): WcAliasSuffix | null {
  if (alias.endsWith(WC_LIVE_SCORE_SUFFIX)) return WC_LIVE_SCORE_SUFFIX;
  if (alias.endsWith(WC_PREDICTION_SUFFIX)) return WC_PREDICTION_SUFFIX;
  return null;
}

export interface WcAliasResolution {
  match: Match;
  suffix: WcAliasSuffix;
  /** Redirect target and canonical path. */
  target: string;
}

/**
 * Resolve `/{home}-vs-{away}-live-score|-prediction` to a frozen WC match.
 * When a pairing occurs twice (group + knockout), the earlier match wins, as before.
 * Every frozen match is FINISHED and /predict/{id} has no frozen renderer, so a
 * prediction alias redirects to the match page instead of a dead prediction URL.
 */
export function resolveWcAlias(alias: string, matches: Match[] = wcSeoMatches()): WcAliasResolution | null {
  const suffix = wcAliasSuffix(alias);
  if (!suffix) return null;
  const body = alias.slice(0, -suffix.length);
  const vs = body.indexOf('-vs-');
  if (vs <= 0) return null;
  const homeSlug = body.slice(0, vs);
  const awaySlug = body.slice(vs + 4);
  if (!awaySlug) return null;

  const match = [...matches]
    .sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate))
    .find((m) =>
      !!m.homeTeam?.name && !!m.awayTeam?.name &&
      teamSlugs(m.homeTeam.id, m.homeTeam.name).has(homeSlug) &&
      teamSlugs(m.awayTeam.id, m.awayTeam.name).has(awaySlug));
  if (!match) return null;

  const usePredict = suffix === WC_PREDICTION_SUFFIX && match.status !== 'FINISHED';
  const target = usePredict
    ? predictPath(match.id, match.homeTeam.name, match.awayTeam.name)
    : matchPath(match.id, match.homeTeam.name, match.awayTeam.name);
  return { match, suffix, target };
}

/** Static params for the alias route: one live-score alias per match; prediction aliases only for unfinished matches. */
export function wcAliasStaticParams(matches: Match[] = wcSeoMatches()): { alias: string }[] {
  const params: { alias: string }[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const aliases = [wcAliasFor(m, WC_LIVE_SCORE_SUFFIX), m.status !== 'FINISHED' ? wcAliasFor(m, WC_PREDICTION_SUFFIX) : null];
    for (const a of aliases) {
      if (a && !seen.has(a)) { seen.add(a); params.push({ alias: a }); }
    }
  }
  return params;
}

/** Fixed lastModified for archived match entries: the frozen dataset never changes. */
const ARCHIVE_LAST_MODIFIED = '2026-08-26T00:00:00Z';

export interface WcSitemapEntry {
  url: string;
  lastModified: Date;
  changeFrequency: 'weekly';
  priority: number;
}

/** sitemap/4 entries for every frozen WC match (deterministic; no KV). */
export function wcMatchSitemapEntries(baseUrl: string, matches: Match[] = wcSeoMatches()): WcSitemapEntry[] {
  return matches.map((m) => ({
    url: `${baseUrl}${matchPath(m.id, m.homeTeam?.name, m.awayTeam?.name)}`,
    lastModified: new Date(ARCHIVE_LAST_MODIFIED),
    changeFrequency: 'weekly' as const,
    priority: 0.88,
  }));
}

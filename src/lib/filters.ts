/**
 * Competition filter options for match-day pages: "All", the tracked leagues,
 * then any other competition present in the data (real data only).
 */
import type { Match } from './types';
import { LEAGUES } from './leagues';

export interface CompetitionOption { value: string; label: string }

export function competitionOptions(matches: readonly Match[]): CompetitionOption[] {
  const present = new Map<string, string>();
  for (const m of matches) if (m.competition?.code) present.set(m.competition.code, m.competition.name);
  const tracked = LEAGUES.map((l) => ({ value: l.code, label: l.shortName }));
  const others = [...present.entries()]
    .filter(([code]) => !LEAGUES.some((l) => l.code === code))
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
  return [{ value: 'all', label: 'All' }, ...tracked, ...others];
}

export function parseCompetitionParam(raw: string | string[] | undefined): string {
  const v = (Array.isArray(raw) ? raw[0] : raw)?.toUpperCase();
  return v && /^[A-Z0-9]{2,5}$/.test(v) ? v : 'all';
}

export function applyCompetitionFilter(matches: readonly Match[], code: string): Match[] {
  return code === 'all' ? [...matches] : matches.filter((m) => m.competition?.code === code);
}

/**
 * 2026-12-03 (INC KV read amplification): match-day pages accept only a bounded
 * set of query values. Anything else is rejected with 404 BEFORE any data is
 * loaded, so crawlers cannot generate unlimited distinct on-demand renders.
 *   date        YYYY-MM-DD within ±MATCH_DAY_PARAM_MAX_DAYS of today (the data window)
 *   competition 'all' or a 2–5 char code
 *   status      one of STATUS_FILTER_VALUES
 *   team        ≤ 40 chars of letters, digits, spaces, . ' -
 * Unknown keys are ignored (they do not change the render).
 */
export const MATCH_DAY_PARAM_MAX_DAYS = 30;
export const STATUS_FILTER_VALUES = ['all', 'live', 'upcoming', 'finished'] as const;
/**
 * Closed set of competition filter values (WP3, 2026-12-03). The match pool is
 * built only from football-data.org feeds; ingestion fetches WC, PL, PD, BL1,
 * SA, FL1 and CL (refresh.ts), and team feeds on the Free tier can add only the
 * provider's other Free-tier competitions. Any other code can never match a
 * stored match, so it is a 404 rather than an unbounded cache key.
 */
export const MATCH_DAY_COMPETITION_CODES = [
  'PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'WC',
  'ELC', 'DED', 'PPL', 'BSA', 'EC', 'CLI',
] as const;

/** Canonical key order for match-day query strings; each page's allow-list is a subsequence. */
export const PARAM_ORDER: readonly string[] = ['date', 'competition', 'status', 'team'];

/** Canonical spelling of a query value: competition codes upper-case, 'all' lower-case. */
function canonicalValue(key: string, v: string): string {
  if (key !== 'competition') return v;
  if (v.toLowerCase() === 'all') return 'all';
  // Only recase into a known code; anything else stays as-is and 404s directly
  // (no 308 → 404 chain).
  const up = v.toUpperCase();
  return (MATCH_DAY_COMPETITION_CODES as readonly string[]).includes(up) ? up : v;
}

export function invalidMatchDayParams(
  sp: Record<string, string | string[] | undefined>,
  todayIso: string,
): boolean {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? (v.length === 1 ? v[0] : '\u0000') : v);
  const date = one(sp.date);
  if (date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return true;
    const t = Date.parse(`${date}T00:00:00Z`);
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== date) return true;
    const diff = Math.abs(t - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000;
    if (diff > MATCH_DAY_PARAM_MAX_DAYS) return true;
  }
  const competition = one(sp.competition);
  if (competition !== undefined && competition !== 'all'
    && !(MATCH_DAY_COMPETITION_CODES as readonly string[]).includes(competition)) return true;
  const status = one(sp.status);
  if (status !== undefined && !(STATUS_FILTER_VALUES as readonly string[]).includes(status)) return true;
  const team = one(sp.team);
  if (team !== undefined && (team.length > 40 || !/^[\p{L}\p{N} .'-]*$/u.test(team))) return true;
  return false;
}

/**
 * 2026-12-03 (INC KV quota, bounded cache keys): every distinct query string is
 * a distinct shared-CDN cache key and a distinct on-demand render. Unknown keys
 * (utm_*, fbclid, cache-busters), repeated or empty values, non-canonical case
 * (competition) and non-canonical key order are therefore collapsed with a
 * permanent redirect to the same path carrying only the page's known keys.
 * Returns the canonical query string ('' or '?a=1&b=2', keys in `allowed` order)
 * when a redirect is needed, otherwise null.
 */
export function nonCanonicalQuery(
  sp: Record<string, string | string[] | undefined>,
  allowed: readonly string[],
): string | null {
  const keys = Object.keys(sp).filter((k) => sp[k] !== undefined);
  const extra = keys.some((k) => !allowed.includes(k));
  const repeated = keys.some((k) => Array.isArray(sp[k]));
  const recased = keys.some((k) => typeof sp[k] === 'string' && canonicalValue(k, sp[k] as string) !== sp[k]);
  const emptied = keys.some((k) => sp[k] === '');
  const present = keys.filter((k) => allowed.includes(k));
  const misordered = present.join('&') !== allowed.filter((k) => present.includes(k)).join('&');
  if (!extra && !repeated && !recased && !misordered && !emptied) return null;
  const params = new URLSearchParams();
  for (const k of allowed) {
    const v = sp[k];
    const one = Array.isArray(v) ? v[0] : v;
    if (one !== undefined && one !== '') params.set(k, canonicalValue(k, one));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/** Any query param present → page variant is noindex,follow (canonical is the bare path). */
export function hasAnyParam(sp: Record<string, string | string[] | undefined>): boolean {
  return Object.values(sp).some((v) => (Array.isArray(v) ? v.length > 0 : !!v));
}

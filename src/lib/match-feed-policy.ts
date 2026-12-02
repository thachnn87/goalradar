/**
 * DEP-0 — cache write policy for match-list and standings refreshes.
 *
 * Pure module (no KV, no provider, no Next.js) used by refresh.ts so every rule
 * is unit-testable. Policy is documented in docs/deployment/OPERATIONS.md
 * §Cache write policy and docs/product/DATA_DISPLAY_CONTRACT.md.
 *
 * Feed kinds (by cache key shape — keys are unchanged, see api.ts readers):
 *   today      /matches?dateFrom=D&dateTo=D                       one UTC day, all competitions
 *   recent     /competitions/{C}/matches?dateFrom=F&dateTo=T      last-30-days results window
 *   finished   /competitions/{C}/matches?status=FINISHED          all finished matches
 *   upcoming   /competitions/{C}/matches?status=SCHEDULED,TIMED   remaining fixtures
 *   standings  /competitions/{C}/standings
 */
import type { Match } from './types';

export type FeedKind = 'today' | 'recent' | 'finished' | 'upcoming' | 'all' | 'standings' | 'other';

export interface FeedInfo {
  kind: FeedKind;
  competition?: string;
  dateFrom?: string;
  dateTo?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function classifyEndpoint(endpoint: string): FeedInfo {
  const std = /^\/competitions\/([^/?]+)\/standings$/.exec(endpoint);
  if (std) return { kind: 'standings', competition: std[1] };

  const comp = /^\/competitions\/([^/?]+)\/matches(?:\?(.*))?$/.exec(endpoint);
  if (comp) {
    const competition = comp[1];
    const q = new URLSearchParams(comp[2] ?? '');
    const status = q.get('status');
    const dateFrom = q.get('dateFrom') ?? undefined;
    const dateTo = q.get('dateTo') ?? undefined;
    if (status === 'SCHEDULED,TIMED') return { kind: 'upcoming', competition };
    if (status === 'FINISHED') return { kind: 'finished', competition };
    if (dateFrom && dateTo && DAY.test(dateFrom) && DAY.test(dateTo)) return { kind: 'recent', competition, dateFrom, dateTo };
    if (!comp[2]) return { kind: 'all', competition };
    return { kind: 'other', competition };
  }

  const today = /^\/matches\?dateFrom=(\d{4}-\d{2}-\d{2})&dateTo=(\d{4}-\d{2}-\d{2})$/.exec(endpoint);
  if (today && today[1] === today[2]) return { kind: 'today', dateFrom: today[1], dateTo: today[2] };
  return { kind: 'other' };
}

/** The window providerManager.getResults() queries — mirrors both adapters. */
export function resultsWindow(nowMs: number): { dateFrom: string; dateTo: string } {
  return {
    dateFrom: new Date(nowMs - 30 * 86_400_000).toISOString().slice(0, 10),
    dateTo: new Date(nowMs).toISOString().slice(0, 10),
  };
}

/** Minimal structural validation of a match-list payload. */
export function isValidMatchList(data: unknown): data is { matches: Match[] } {
  const ms = (data as { matches?: unknown } | null | undefined)?.matches;
  if (!Array.isArray(ms)) return false;
  return ms.every((m) => {
    const o = m as Partial<Match> | null;
    return !!o && typeof o.id === 'number' && typeof o.utcDate === 'string' && typeof o.status === 'string';
  });
}

/**
 * Results feeds contain completed matches only. SCHEDULED, TIMED, IN_PLAY,
 * PAUSED, POSTPONED, SUSPENDED and CANCELLED are removed (football-data's
 * date-window query returns every status; api-football's is already FT/AET/PEN).
 */
export function onlyFinished<T extends { matches: Match[] }>(payload: T): T {
  return { ...payload, matches: payload.matches.filter((m) => m.status === 'FINISHED') };
}

/**
 * Shrink guard for DATE-SCOPED feeds (today, recent).
 *
 * The key pins a fixed date window, so a provider answer of "no matches" after
 * the same window previously held matches contradicts what we already
 * verified for that window (matches do not disappear from a past/current
 * date's list; postponements keep the match with status POSTPONED). Such an
 * empty answer is rejected and the existing data kept. An empty answer for a
 * window that has never held matches is a valid empty result and is written.
 *
 * Not applied to `upcoming` (it legitimately becomes empty at season end).
 */
export function shouldRejectEmpty(
  kind: FeedKind,
  incoming: { matches: unknown[] },
  existing: Array<{ matches?: unknown[] } | null | undefined>,
): boolean {
  if (kind !== 'today' && kind !== 'recent') return false;
  if (incoming.matches.length > 0) return false;
  return existing.some((e) => Array.isArray(e?.matches) && e!.matches!.length > 0);
}

// ---------------------------------------------------------------------------
// Batch 1 (2026-11-26): live feed contract (ADR-012 — pages read KV only)
// ---------------------------------------------------------------------------
// The live list is written ONLY by the orchestrator (scope=live). Pages never
// fetch it, so its freshness is bounded by the scheduler cadence.
//   cadence   — target interval of the scope=live run (Vercel Pro cron, 2 min).
//   fresh     — 1.5 × cadence: the list is authoritative for "in play".
//   KV TTL    — 30 min, so pages can still show a labelled "last known" state.
// With a slower scheduler (GitHub Actions is best-effort) entries simply age
// past `fresh` and pages label them stale — never presented as current.
export const LIVE_FEED_CADENCE_SEC  = 120;
export const LIVE_FEED_FRESH_MAX_MS = LIVE_FEED_CADENCE_SEC * 1_500; // 180 s
export const LIVE_FEED_KV_TTL_SEC   = 30 * 60;

/** DR (last-known-good) retention per feed kind, seconds. null = no DR copy. */
export function drTtlSec(kind: FeedKind): number | null {
  switch (kind) {
    case 'standings': return 7 * 24 * 3_600;
    // Batch 1: league upcoming fixtures — not date-scoped, so a week-old
    // last-known-good list is still useful (labelled by its fetchedAt).
    case 'upcoming': return 7 * 24 * 3_600;
    // Date-scoped keys are only read on the day their date is "today" (UTC),
    // so a DR copy longer than a day plus margin is never read.
    case 'today':
    case 'recent': return 26 * 3_600;
    default: return null;
  }
}

/** season.startDate of a standings payload, YYYY-MM-DD, or null. */
export function seasonStart(payload: unknown): string | null {
  const s = (payload as { season?: { startDate?: unknown } } | null | undefined)?.season?.startDate;
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

export type SeasonVerdict = 'ok' | 'season_regression' | 'season_unverified';

/**
 * Never let a standings payload replace data from a NEWER season, and never
 * replace season-identified data with a payload whose season cannot be
 * identified (e.g. a fallback provider that omits it). Existing = the
 * MAIN or DR entry currently cached.
 */
export function standingsSeasonVerdict(incoming: unknown, existing: unknown[]): SeasonVerdict {
  const inStart = seasonStart(incoming);
  const known = existing.map(seasonStart).filter((s): s is string => !!s);
  if (known.length === 0) return 'ok';
  if (!inStart) return 'season_unverified';
  const newest = known.sort()[known.length - 1];
  return inStart < newest ? 'season_regression' : 'ok';
}

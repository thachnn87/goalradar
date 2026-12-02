/**
 * Batch 5 (2026-11-26) — single canonical origin for GoalRadar.
 *
 * Evidence (read-only HEAD requests to production, 2026-11-26):
 *   https://goalradar.org/<path>  → 308 → https://www.goalradar.org/<path>
 *   https://www.goalradar.org/    → 200
 * Canonicals, sitemaps and robots previously pointed at the apex, i.e. at a
 * URL that redirects. Every absolute GoalRadar URL is now built from this
 * constant (ADR-013). Changing the host is a one-line change here plus an
 * owner-verified domain configuration — never per page.
 */
export const SITE_ORIGIN = 'https://www.goalradar.org';

/** Absolute URL on the canonical origin. `path` must start with "/". */
/**
 * Page title for Next metadata. The root layout's title template appends
 * " | GoalRadar"; titles that already carry it would otherwise end
 * "| GoalRadar | GoalRadar". Strips one trailing suffix; idempotent.
 */
export function pageTitle(title: string): string {
  return title.replace(/\s*\|\s*GoalRadar\s*$/, '');
}

export function absoluteUrl(path = '/'): string {
  return `${SITE_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`;
}

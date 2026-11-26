/**
 * Google Analytics 4 event helpers.
 *
 * Safe to call from any client component — all functions guard against
 * server-side execution and missing/blocked gtag (ad-blockers, slow load).
 *
 * The GA4 script is injected in src/app/layout.tsx when the env var
 * NEXT_PUBLIC_GA_MEASUREMENT_ID is set.  This module has no side-effects
 * and never imports browser APIs at module scope.
 *
 * Custom events fired by GoalRadar:
 *   page_view        — automatic via GA4 config (send_page_view: true)
 *   match_view       — user lands on a specific match detail page
 *   team_view        — user lands on a team profile page
 *   competition_view — user views a competition (schedule, standings, overview)
 */

// Extend the global Window type so TypeScript knows about gtag.
declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gtag:      (...args: any[]) => void;
    dataLayer: unknown[];
  }
}

// ---------------------------------------------------------------------------
// Internal send helper
// ---------------------------------------------------------------------------

const SENSITIVE_KEY = /(email|e_mail|token|secret|password|passwd|auth|session|phone)/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const SENSITIVE_QUERY = /([?&])(token|secret|email|key|auth|session)=[^&#]*/gi;

/**
 * Batch 5: payloads carry ids, names and categories only. Drops any key that
 * names personal/secret data, any value that looks like an email address, and
 * strips sensitive query parameters from URLs. Exported for tests.
 */
export function sanitizeParams(params?: Record<string, string | number | boolean>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (SENSITIVE_KEY.test(k)) continue;
    if (typeof v === 'string') {
      if (EMAIL.test(v)) continue;
      out[k] = v.replace(SENSITIVE_QUERY, '$1$2=[redacted]').slice(0, 300);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function send(
  eventName: string,
  params?: Record<string, string | number | boolean>,
): void {
  if (typeof window === 'undefined') return;      // SSR / build guard: never during static generation
  // Consent gate: gtag exists only after the GA script was loaded by ConsentManager
  // for a visitor who granted analytics (Batch 5). No gtag → no event.
  if (typeof window.gtag !== 'function') return;
  window.gtag('event', eventName, sanitizeParams(params));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Re-fire a page_view (useful for client-side navigation in hybrid layouts). */
export function trackPageView(url: string, title?: string): void {
  send('page_view', {
    page_location: url,
    ...(title ? { page_title: title } : {}),
  });
}

/** Fire when a user views a specific match detail page. */
export function trackMatchView(params: {
  matchId:     number;
  homeTeam:    string;
  awayTeam:    string;
  competition: string;
  status?:     string;
}): void {
  send('match_view', {
    match_id:     params.matchId,
    home_team:    params.homeTeam,
    away_team:    params.awayTeam,
    competition:  params.competition,
    match_status: params.status ?? '',
    content_type: 'match',
  });
}

/** LIVE-2: fire when a user clicks the World Cup live banner CTA. */
export function trackLiveBannerClick(params: {
  matchId?:       number | string | null;
  destination:    string;
  liveMatchCount: number;
}): void {
  send('live_banner_click', {
    match_id:         params.matchId != null ? String(params.matchId) : '',
    destination:      params.destination,
    live_match_count: params.liveMatchCount,
  });
}

/** GEO-1: fire when a user clicks a "Your country" chip on a match page. */
export function trackCountryChipClick(params: {
  country:  string;
  matchId:  number | string;
  pageType: string;
}): void {
  send('country_chip_click', {
    country:   params.country,
    match_id:  String(params.matchId),
    page_type: params.pageType,
  });
}

/** Fire when a user views a team profile page. */
export function trackTeamView(params: {
  teamId:   number | string;
  teamName: string;
}): void {
  send('team_view', {
    team_id:      String(params.teamId),
    team_name:    params.teamName,
    content_type: 'team',
  });
}

/** Fire when a user adds a match to their calendar. */
export function trackCalendarSubscribe(params: {
  matchId:     number | string;
  homeTeam:    string;
  awayTeam:    string;
  competition: string;
  /** 'google' | 'apple' | 'outlook' */
  calendarType: string;
}): void {
  send('calendar_subscribe', {
    match_id:      String(params.matchId),
    home_team:     params.homeTeam,
    away_team:     params.awayTeam,
    competition:   params.competition,
    calendar_type: params.calendarType,
    content_type:  'match',
  });
}

/** Fire when a user views a competition (schedule, standings, or hub). */
export function trackCompetitionView(params: {
  competitionCode: string;
  competitionName: string;
  context?:        'schedule' | 'standings' | 'overview';
}): void {
  send('competition_view', {
    competition_code: params.competitionCode,
    competition_name: params.competitionName,
    view_context:     params.context ?? 'overview',
    content_type:     'competition',
  });
}

/** Batch 5: consent choice recorded (sent only when analytics was granted). */
export function trackConsentChange(params: { analytics: boolean; advertising: boolean; push: boolean }): void {
  send('consent_change', {
    consent_analytics:   params.analytics,
    consent_advertising: params.advertising,
    consent_push:        params.push,
  });
}

/** Batch 5: click on a disclosed affiliate offer. */
export function trackAffiliateClick(params: { partner: string; placement: string }): void {
  send('affiliate_click', { partner: params.partner, placement: params.placement, content_type: 'affiliate' });
}

/** Batch 5: outbound click to a broadcaster / streaming guide destination (host only, no path). */
export function trackOutboundClick(params: { url: string; placement: string }): void {
  let host = '';
  try { host = new URL(params.url).host; } catch { host = ''; }
  if (!host) return;
  send('outbound_click', { link_domain: host, placement: params.placement, content_type: 'outbound' });
}

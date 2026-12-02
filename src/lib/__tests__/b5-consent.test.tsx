/**
 * Batch 5 — consent model, script gating and consent-respecting analytics.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  allowedScripts, commercialConfigFromEnv, configuredCategories, makeConsent, needsDecision,
  parseConsent, requiresReload, CONSENT_MAX_AGE_MS, CONSENT_VERSION,
} from '@/lib/consent';
import ConsentBannerView from '@/components/consent/ConsentBannerView';
import { sanitizeParams, trackMatchView, trackConsentChange, trackOutboundClick } from '@/lib/analytics';

const ALL = commercialConfigFromEnv({
  NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-TEST000000', NEXT_PUBLIC_ADS_ENABLED: 'true',
  NEXT_PUBLIC_ADSENSE_ID: 'ca-pub-0000000000000000', NEXT_PUBLIC_ONESIGNAL_APP_ID: 'test-app',
});
const NONE = commercialConfigFromEnv({});
const NOW = Date.parse('2026-11-26T12:00:00Z');

describe('configuration', () => {
  test('missing configuration → nothing to ask, nothing to load', () => {
    expect(configuredCategories(NONE)).toEqual([]);
    expect(needsDecision(NONE, null)).toBe(false);
    expect(allowedScripts(NONE, makeConsent({ analytics: true, advertising: true, push: true }))).toEqual([]);
  });

  test('AdSense counts as configured only when ads are explicitly enabled', () => {
    expect(commercialConfigFromEnv({ NEXT_PUBLIC_ADSENSE_ID: 'ca-pub-1' }).adsenseClientId).toBeNull();
    expect(configuredCategories(ALL)).toEqual(['analytics', 'advertising', 'push']);
  });
});

describe('script gating', () => {
  test('no choice yet → no third-party script, banner required', () => {
    expect(allowedScripts(ALL, null)).toEqual([]);
    expect(needsDecision(ALL, null)).toBe(true);
  });

  test('reject → nothing loads; partial → only granted categories', () => {
    expect(allowedScripts(ALL, makeConsent({}))).toEqual([]);
    expect(allowedScripts(ALL, makeConsent({ analytics: true }))).toEqual([{ kind: 'ga', id: 'G-TEST000000' }]);
    expect(allowedScripts(ALL, makeConsent({ advertising: true })).map((s) => s.kind)).toEqual(['adsense']);
    expect(allowedScripts(ALL, makeConsent({ analytics: true, advertising: true, push: true })).map((s) => s.kind))
      .toEqual(['ga', 'adsense', 'onesignal']);
  });

  test('withdrawing a granted category requires a reload; granting more does not', () => {
    const granted = makeConsent({ analytics: true, advertising: true });
    expect(requiresReload(granted, makeConsent({ analytics: true }))).toBe(true);
    expect(requiresReload(makeConsent({}), granted)).toBe(false);
    expect(requiresReload(null, makeConsent({}))).toBe(false);
  });
});

describe('persistence', () => {
  const stored = (o: object) => JSON.stringify({ version: CONSENT_VERSION, decidedAt: new Date(NOW - 1000).toISOString(), ...o });

  test('valid record round-trips; unknown keys and non-true values are not granted', () => {
    expect(parseConsent(stored({ analytics: true, advertising: 'yes', extra: 1 }), NOW)).toMatchObject({ analytics: true, advertising: false, push: false });
  });

  test('malformed, wrong version, expired or future-dated records ask again', () => {
    expect(parseConsent('{bad', NOW)).toBeNull();
    expect(parseConsent(JSON.stringify({ version: 999, decidedAt: new Date(NOW).toISOString() }), NOW)).toBeNull();
    expect(parseConsent(JSON.stringify({ version: CONSENT_VERSION, decidedAt: new Date(NOW - CONSENT_MAX_AGE_MS - 1).toISOString(), analytics: true }), NOW)).toBeNull();
    expect(parseConsent(JSON.stringify({ version: CONSENT_VERSION, decidedAt: new Date(NOW + 3_600_000).toISOString() }), NOW)).toBeNull();
    expect(parseConsent(null, NOW)).toBeNull();
  });
});

describe('banner', () => {
  test('reject and accept are equally prominent; choices are per configured category; policy linked', () => {
    const html = renderToStaticMarkup(
      <ConsentBannerView categories={['analytics', 'advertising']} expanded selection={{ analytics: true }} />,
    );
    expect(html).toContain('Reject non-essential');
    expect(html).toContain('Accept all');
    const reject = html.match(/<button[^>]*>Reject non-essential<\/button>/)![0];
    const accept = html.match(/<button[^>]*>Accept all<\/button>/)![0];
    expect(reject.replace('Reject non-essential', '')).toBe(accept.replace('Accept all', ''));
    expect(html).toContain('name="consent-analytics"');
    expect(html).toContain('name="consent-advertising"');
    expect(html).not.toContain('name="consent-push"');
    expect(html).toContain('href="/cookie-policy"');
    expect(html).toMatch(/aria-labelledby="consent-title"/);
  });
});

describe('server HTML', () => {
  test('the root layout contains no third-party script tag (ConsentManager is the only loader)', () => {
    const layout = readFileSync(join(process.cwd(), 'src', 'app', 'layout.tsx'), 'utf8');
    expect(layout).not.toMatch(/googletagmanager|adsbygoogle|OneSignalSDK|next\/script/);
    expect(layout).toMatch(/<ConsentManager config=\{COMMERCIAL_CONFIG\} \/>/);
  });
});

describe('analytics respects consent and privacy', () => {
  const g = globalThis as unknown as { window?: { gtag?: jest.Mock } };
  afterEach(() => { delete g.window; });

  test('no window (build / static generation) → no call and no throw', () => {
    expect(() => trackMatchView({ matchId: 1, homeTeam: 'A', awayTeam: 'B', competition: 'PL' })).not.toThrow();
  });

  test('no gtag (consent not granted → script never loaded) → no event', () => {
    g.window = {};
    expect(() => trackConsentChange({ analytics: true, advertising: false, push: false })).not.toThrow();
  });

  test('with gtag: events are sent with sanitised payloads only', () => {
    const gtag = jest.fn();
    g.window = { gtag };
    trackConsentChange({ analytics: true, advertising: false, push: false });
    trackOutboundClick({ url: 'https://www.bbc.co.uk/iplayer/live?token=abc', placement: 'watch-guide' });
    trackOutboundClick({ url: 'not a url', placement: 'x' });
    expect(gtag.mock.calls).toEqual([
      ['event', 'consent_change', { consent_analytics: true, consent_advertising: false, consent_push: false }],
      ['event', 'outbound_click', { link_domain: 'www.bbc.co.uk', placement: 'watch-guide', content_type: 'outbound' }],
    ]);
  });

  test('sanitizer drops personal/secret keys and email values, redacts sensitive query params', () => {
    expect(sanitizeParams({
      email: 'a@b.com', user_token: 'x', note: 'contact me at a@b.com', page_location: 'https://x.test/p?date=2026-11-26&token=abc', id: 3,
    })).toEqual({ page_location: 'https://x.test/p?date=2026-11-26&token=[redacted]', id: 3 });
  });
});

/**
 * Batch 5 — advertising and affiliate readiness (everything stays OFF without
 * owner configuration; nothing invented; nothing third-party in server HTML).
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import AffiliateBlock from '@/components/AffiliateBlock';
import AdSlot from '@/components/ads/AdSlot';
import ConsentManager from '@/components/consent/ConsentManager';
import { classifyClick } from '@/components/consent/OutboundClickTracker';
import { commercialConfigFromEnv } from '@/lib/consent';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : sourceFiles(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe('affiliate links', () => {
  const props = { title: 'Example', description: 'd', cta: 'Go', tag: 't' };

  test('placeholder, missing or non-https URLs render nothing', () => {
    for (const url of [undefined, '#', 'javascript:alert(1)', 'http://insecure.example']) {
      expect(renderToStaticMarkup(<AffiliateBlock {...props} url={url} />)).toBe('');
    }
  });

  test('a real link is disclosed, marked and carries commercial rel attributes', () => {
    const html = renderToStaticMarkup(<AffiliateBlock {...props} url="https://partner.example/?ref=gr" />);
    expect(html).toContain('rel="sponsored nofollow noopener noreferrer"');
    expect(html).toContain('data-affiliate="true"');
    expect(html).toContain('Partner offer');
    expect(html).toContain('href="/affiliate-disclosure"');
  });

  test('no affiliate URL is invented in the code base (every usage is the "#" placeholder)', () => {
    const urls = sourceFiles(join(process.cwd(), 'src', 'app'))
      .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/<AffiliateBlock[\s\S]*?url="([^"]*)"/g)].map((m) => m[1]));
    expect(urls.length).toBeGreaterThan(0);
    expect(new Set(urls)).toEqual(new Set(['#']));
  });
});

describe('advertising', () => {
  test('ads are off without configuration (no markup, no reserved space)', () => {
    expect(renderToStaticMarkup(<AdSlot slotId="match-mid" />)).toBe('');
  });

  test('no ad slots on admin, debug or API routes', () => {
    const files = [join(process.cwd(), 'src', 'app', 'admin'), join(process.cwd(), 'src', 'app', 'api')].flatMap(sourceFiles);
    expect(files.filter((f) => /AdSlot/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  test('consent manager emits nothing in server HTML (scripts load only on the client, after consent)', () => {
    const all = commercialConfigFromEnv({ NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-TEST', NEXT_PUBLIC_ADS_ENABLED: 'true', NEXT_PUBLIC_ADSENSE_ID: 'ca-pub-1' });
    expect(renderToStaticMarkup(<ConsentManager config={all} />)).toBe('');
  });
});

describe('click classification', () => {
  const host = 'www.goalradar.org';
  test('affiliate, outbound and internal links', () => {
    expect(classifyClick({ href: 'https://partner.example/x', dataset: { affiliate: 'true', affiliatePartner: 'Example' } }, host))
      .toEqual({ type: 'affiliate', partner: 'Example' });
    expect(classifyClick({ href: 'https://www.bbc.co.uk/iplayer', dataset: {} }, host)).toEqual({ type: 'outbound', url: 'https://www.bbc.co.uk/iplayer' });
    expect(classifyClick({ href: 'https://www.goalradar.org/leagues', dataset: {} }, host)).toBeNull();
    expect(classifyClick({ href: 'mailto:privacy@example.org', dataset: {} }, host)).toBeNull();
  });
});

/**
 * Batch 5 — legal and trust pages: render, honest content, consent described,
 * owner placeholders counted (launch gate: zero), sitemap coverage.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  usePathname: () => '/privacy-policy',
}));
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;

import { renderToStaticMarkup } from 'react-dom/server';

const PAGES = ['privacy-policy', 'terms', 'cookie-policy', 'affiliate-disclosure', 'about', 'contact'] as const;
const render = (slug: string) => {
  const mod = require(`@/app/${slug}/page`);
  return { html: renderToStaticMarkup(mod.default()), meta: mod.metadata };
};
const placeholders = (html: string) => [...html.matchAll(/data-owner-placeholder="([^"]+)"/g)].map((m) => m[1]);

test.each(PAGES)('/%s renders with a www canonical and an h1', (slug) => {
  const { html, meta } = render(slug);
  expect(html).toMatch(/<h1[^>]*>/);
  expect(meta.alternates.canonical).toBe(`https://www.goalradar.org/${slug}`);
  expect(meta.robots?.index ?? true).not.toBe(false);
});

test('no unverifiable claims remain', () => {
  const all = PAGES.map((p) => render(p).html).join('\n');
  expect(all).not.toMatch(/FTC compliant/);
  expect(all).not.toMatch(/CSRF/);
  expect(all).not.toMatch(/standard contractual clauses/);
  expect(all).not.toMatch(/England and Wales/);
  expect(all).not.toMatch(/link in any email/);
  expect(all).not.toMatch(/FuboTV|NordVPN|Booking\.com/);
});

test('privacy and cookie policies describe consent-gated services and the settings control', () => {
  const privacy = render('privacy-policy').html;
  expect(privacy).toContain('only with your consent');
  expect(privacy).toContain('Google Analytics');
  expect(privacy).toContain('OneSignal');
  expect(privacy).toContain('href="/cookie-policy"');
  const cookie = render('cookie-policy').html;
  expect(cookie).toContain('GoalRadar itself sets no cookies');
  expect(cookie).toContain('gr_consent');
  expect(cookie).toContain('Cookie settings');
});

test('affiliate disclosure is honest: no active partnerships, advertising disclosed', () => {
  const html = render('affiliate-disclosure').html;
  expect(html).toContain('no active affiliate partnerships');
  expect(html).toContain('Partner offer');
  expect(html).toContain('load only after you consent to advertising');
});

test('owner-only legal facts are explicit placeholders (launch gate: must be zero)', () => {
  const found = PAGES.flatMap((p) => placeholders(render(p).html));
  expect(found.sort()).toEqual([
    'governing law and courts, confirmed with counsel',
    'operator legal name',
    'operator legal name and registered address',
    'transfer mechanism for EU/UK data, confirmed with counsel',
  ]);
});

test('sitemap/0 lists every legal page including the new cookie policy', async () => {
  const sitemap = require('@/app/sitemap');
  const urls: string[] = (await sitemap.default({ id: Promise.resolve('0') })).map((e: { url: string }) => e.url);
  for (const slug of ['privacy-policy', 'terms', 'cookie-policy', 'affiliate-disclosure']) {
    expect(urls).toContain(`https://www.goalradar.org/${slug}`);
  }
});

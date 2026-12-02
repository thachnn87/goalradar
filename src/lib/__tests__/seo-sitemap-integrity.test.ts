/**
 * SEO-AUDIT 2026-12-02 — sitemap & technical SEO integrity gates.
 *
 * Covers: sitemap index ↔ generateSitemaps() agreement, XML well-formedness of
 * the index, canonical www host on every URL, no duplicates, no internal /
 * API / admin / preview / apex URLs, protocol limits, honest <lastmod>, no
 * provider access during generation, robots.txt declaration, frozen WC match
 * titles (single " | GoalRadar" suffix) and the WC hub EventStatusType.
 */

jest.mock('@vercel/kv', () => ({ kv: { get: jest.fn(async () => null), set: jest.fn(async () => 'OK') } }));
jest.mock('@/lib/api', () => ({
  getRecentMatchesCached: jest.fn(),
  getUpcomingMatchesCached: jest.fn(),
  getStandingsCached: jest.fn(),
}));
// Any provider access during sitemap generation fails the test loudly.
jest.mock('@/lib/providers/manager', () => new Proxy({}, {
  get: () => { throw new Error('provider module touched during sitemap generation'); },
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import * as api from '@/lib/api';
import sitemap, { generateSitemaps } from '@/app/sitemap';
import robots from '@/app/robots';
import { GET as sitemapIndex } from '@/app/api/sitemap-index/route';
import { frozenMatchMetadata } from '@/components/FrozenMatchDetail';
import { frozenMatches } from '@/lib/wc-frozen-view';
import type { Match } from '@/lib/types';

const ORIGIN = 'https://www.goalradar.org';
const recent = api.getRecentMatchesCached as jest.Mock;
const upcoming = api.getUpcomingMatchesCached as jest.Mock;
const standings = api.getStandingsCached as jest.Mock;

const leagueMatch = (id: number, status: Match['status'], lastUpdated?: string): Match => ({
  id, status, utcDate: '2026-12-06T15:00:00Z', ...(lastUpdated ? { lastUpdated } : {}),
  competition: { id: 2021, name: 'Premier League', code: 'PL', type: 'LEAGUE', emblem: '', area: { id: 1, name: 'England', code: 'ENG', flag: null } },
  homeTeam: { id: 57, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS', crest: '' },
  awayTeam: { id: 61, name: 'Chelsea FC', shortName: 'Chelsea', tla: 'CHE', crest: '' },
  score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
} as unknown as Match);

beforeEach(() => {
  recent.mockResolvedValue({ matches: [leagueMatch(1001, 'FINISHED', '2026-11-30T17:00:00Z')] });
  upcoming.mockResolvedValue({ matches: [leagueMatch(1002, 'TIMED'), leagueMatch(1001, 'FINISHED', '2026-11-30T17:00:00Z')] });
  standings.mockResolvedValue({
    standings: [{ type: 'TOTAL', table: [{ team: { id: 57, name: 'Arsenal FC' } }, { team: { id: 61, name: 'Chelsea FC' } }] }],
  });
});

async function allEntries() {
  const ids = (await generateSitemaps()).map((s) => s.id);
  const out = [];
  for (const id of ids) out.push(...(await sitemap({ id })).map((e) => ({ ...e, child: id })));
  return out;
}

describe('sitemap index', () => {
  test('is well-formed XML and lists exactly the generateSitemaps() children on www', async () => {
    const res = await sitemapIndex();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/application\/xml/);
    const xml = await res.text();
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml.trim().endsWith('</sitemapindex>')).toBe(true);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const expected = (await generateSitemaps()).map((s) => `${ORIGIN}/sitemap/${s.id}.xml`);
    expect(locs).toEqual(expected);
    expect(xml.match(/<sitemap>/g)).toHaveLength(xml.match(/<\/sitemap>/g)!.length);
  });

  test('robots.txt declares only the canonical www sitemap and blocks internal paths', () => {
    const r = robots();
    expect(r.sitemap).toBe(`${ORIGIN}/sitemap.xml`);
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rule.allow).toBe('/');
    expect(rule.disallow).toEqual(expect.arrayContaining(['/admin/', '/api/']));
    expect(rule.disallow).not.toContain('/');
  });
});

describe('child sitemaps', () => {
  test('every URL is absolute https on www, unique, public and within protocol limits', async () => {
    const entries = await allEntries();
    const urls = entries.map((e) => e.url);
    expect(urls.length).toBeGreaterThan(300);
    expect(new Set(urls).size).toBe(urls.length);
    for (const u of urls) {
      expect(u.startsWith(`${ORIGIN}/`) || u === ORIGIN).toBe(true);
      expect(u).not.toMatch(/\/\/goalradar\.org|vercel\.app|localhost|127\.0\.0\.1/);
      expect(u).not.toMatch(/\/(api|admin|newsletter|debug)(\/|$)/);
      expect(u).not.toMatch(/[?#\s]/);
    }
    // Known 308 sources must never be listed (they are redirects, not pages).
    for (const redirected of ['/schedule', '/competition/', '/world-cup-2026/results', '/world-cup-2026/scores', '/team/']) {
      expect(urls.some((u) => u.replace(ORIGIN, '').startsWith(redirected) && !u.includes('/teams/'))).toBe(false);
    }
    for (const id of new Set(entries.map((e) => e.child))) {
      expect(entries.filter((e) => e.child === id).length).toBeLessThanOrEqual(50_000);
    }
  });

  test('every child with indexable content is non-empty', async () => {
    for (const { id } of await generateSitemaps()) {
      expect((await sitemap({ id })).length).toBeGreaterThan(0);
    }
  });

  test('lastmod is emitted only when backed by data (no request-time dates)', async () => {
    const before = Date.now();
    const entries = await allEntries();
    for (const e of entries) {
      if (!e.lastModified) continue;
      const t = new Date(e.lastModified).getTime();
      expect(t).toBeLessThan(before - 60_000); // never "now"
    }
    // Static sections carry no lastmod at all.
    expect(entries.filter((e) => [0, 1, 2, 3, 5].includes(e.child) && e.lastModified)).toHaveLength(0);
    // League match with provider lastUpdated keeps it; without it, none.
    const withTs = entries.find((e) => e.url.includes('/match/1001-'));
    expect(new Date(withTs!.lastModified!).toISOString()).toBe('2026-11-30T17:00:00.000Z');
    const noTs = entries.find((e) => e.url.includes('/match/1002-'));
    expect(noTs!.lastModified).toBeUndefined();
  });

  test('all 104 frozen WC-2026 matches are listed exactly once', async () => {
    const urls = (await sitemap({ id: 4 })).map((e) => e.url);
    const wc = frozenMatches();
    expect(wc).toHaveLength(104);
    for (const m of wc) expect(urls.filter((u) => u.includes(`/match/${m.id}-`))).toHaveLength(1);
  });

  test('a sitemap segment never throws when every cache read fails', async () => {
    recent.mockRejectedValue(new Error('kv down'));
    upcoming.mockRejectedValue(new Error('kv down'));
    standings.mockRejectedValue(new Error('kv down'));
    const m = await sitemap({ id: 4 });
    expect(m.length).toBeGreaterThanOrEqual(104);
    await expect(sitemap({ id: 5 })).resolves.toEqual(expect.any(Array));
  });
});

describe('page metadata defects found in Production (2026-12-02)', () => {
  test('frozen WC match title does not end with the layout suffix (no "| GoalRadar | GoalRadar")', () => {
    for (const m of frozenMatches().slice(0, 10)) {
      const meta = frozenMatchMetadata(m.id);
      expect(String(meta.title)).not.toMatch(/\|\s*GoalRadar\s*$/);
      expect(String(meta.alternates?.canonical)).toMatch(/^https:\/\/www\.goalradar\.org\/match\/\d+-/);
    }
  });

  test('WC hub emits a valid schema.org EventStatusType and one BreadcrumbList source', () => {
    const src = readFileSync(join(process.cwd(), 'src/app/world-cup-2026/page.tsx'), 'utf8');
    expect(src).not.toContain('schema.org/EventCompleted');
    expect(src).not.toMatch(/'@type':\s*'BreadcrumbList'/);
    expect(src).toContain('<Breadcrumb');
  });
});

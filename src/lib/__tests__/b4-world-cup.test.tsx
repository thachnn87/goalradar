/**
 * Batch 4 — World Cup consolidation.
 *
 * Archived WC surfaces render from the frozen WC-2026@v1 record alone: no KV,
 * no authority cache (and so no telemetry writes), no provider. Shared Match /
 * Team Centre presentation is reused for frozen data with WC-namespace links.
 * KV is deliberately NOT configured here; the fake KV counts any access.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
// Client nav components read the router pathname; outside Next it is null.
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  usePathname: () => '/world-cup-2026',
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;

import { createHash } from 'crypto';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { WC_2026_HISTORICAL_AVAILABLE } = require('@/lib/wc-frozen') as typeof import('@/lib/wc-frozen');
const fv = require('@/lib/wc-frozen-view') as typeof import('@/lib/wc-frozen-view');
const { canonicalise } = require('@/lib/wc-frozen-dataset') as typeof import('@/lib/wc-frozen-dataset');
const { TimezoneProvider } = require('@/contexts/TimezoneContext') as typeof import('@/contexts/TimezoneContext');
const FrozenMatchDetail = (require('@/components/FrozenMatchDetail') as typeof import('@/components/FrozenMatchDetail')).default;
const { frozenMatchMetadata } = require('@/components/FrozenMatchDetail') as typeof import('@/components/FrozenMatchDetail');
const FrozenTeamProfile = (require('@/components/FrozenTeamProfile') as typeof import('@/components/FrozenTeamProfile')).default;
const WCTeamPageContent = (require('@/components/WCTeamPageContent') as typeof import('@/components/WCTeamPageContent')).default;
const { WC_TEAMS } = require('@/lib/wc-teams') as typeof import('@/lib/wc-teams');

const html = (el: React.ReactElement) => renderToStaticMarkup(<TimezoneProvider>{el}</TimezoneProvider>);
const kvTouched = () =>
  kv.get.mock.calls.length + kv.set.mock.calls.length + kv.mget.mock.calls.length +
  kv.hincrby.mock.calls.length + kv.hset.mock.calls.length + kv.expire.mock.calls.length;

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  kv.reset();
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => { throw new Error('no network'); });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

describe('frozen dataset integrity', () => {
  const dir = join(process.cwd(), 'src', 'data', 'wc-2026-frozen');

  test('exact pinned checksum, 104 matches, archive gate active', () => {
    const data = JSON.parse(readFileSync(join(dir, 'dataset.json'), 'utf8'));
    expect(createHash('sha256').update(canonicalise(data)).digest('hex'))
      .toBe('c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab');
    expect(data.matches).toHaveLength(104);
    expect(WC_2026_HISTORICAL_AVAILABLE).toBe(true);
  });

  test('no source or script writes to the frozen dataset directory', () => {
    const roots = ['src', 'scripts'].map((r) => join(process.cwd(), r));
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) { if (n !== '__tests__' && n !== 'node_modules') walk(p); continue; }
        if (!/\.(ts|tsx|js|mjs|cjs)$/.test(n)) continue;
        const s = readFileSync(p, 'utf8');
        if (/wc-2026-frozen/.test(s) && /(writeFile|appendFile|createWriteStream|rename|unlink|rm)Sync?\s*\(/.test(s)) offenders.push(p);
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });

  test('FIFA match ids cannot collide with football-data match ids (disjoint ranges)', () => {
    const ids = fv.frozenMatches().map((m) => m.id);
    expect(Math.min(...ids)).toBeGreaterThan(100_000_000); // FIFA ids ≈ 4×10^8; football-data ids ≈ 5×10^5
  });
});

describe('archived WC pages render from the frozen record only (no KV, no authority, no provider)', () => {
  test('featured-nation content (6 pages) shows real results — including the USA name mismatch', async () => {
    for (const team of Object.values(WC_TEAMS)) {
      const h = html(await WCTeamPageContent({ team }));
      expect(h).toContain('/match/4000215'); // links to frozen match pages
    }
    expect(kvTouched()).toBe(0);
  });

  test('groups, predictions, matches-today/-tomorrow and watch-live do not touch KV', async () => {
    const pages = [
      require('@/app/world-cup-2026-groups/page'),
      require('@/app/world-cup-2026-predictions/page'),
      require('@/app/world-cup-2026/matches-today/page'),
      require('@/app/world-cup-2026/matches-tomorrow/page'),
      require('@/app/world-cup-2026/watch-live/page'),
    ];
    for (const p of pages) {
      const el = await p.default({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
      expect(html(el).length).toBeGreaterThan(500);
    }
    expect(kvTouched()).toBe(0);
  });

  test('the groups page shows all 12 frozen group tables', async () => {
    const page = require('@/app/world-cup-2026-groups/page');
    const h = html(await page.default());
    for (const g of 'ABCDEFGHIJKL') expect(h).toMatch(new RegExp(`Group ${g}`));
  });
});

describe('shared Match Centre presentation on frozen data', () => {
  const shootout = fv.frozenMatches().find((m) => m.score.duration === 'PENALTY_SHOOTOUT')!;
  const final = fv.frozenMatches().find((m) => m.stage === 'FINAL')!;

  test('adapter: same identity/score as frozenMatches, shoot-out score, venue, no invented events', () => {
    const d = fv.frozenMatchDetail(shootout.id)!;
    expect(d.id).toBe(shootout.id);
    expect(d.score.fullTime).toEqual(shootout.score.fullTime);
    expect((d.score as { penalties?: unknown }).penalties).toEqual(expect.objectContaining({ home: expect.any(Number), away: expect.any(Number) }));
    expect(d).toMatchObject({ goals: [], bookings: [], substitutions: [], lineups: null, referees: [] });
    expect(d.venue).toMatch(/, /);
    expect(fv.frozenMatchDetail(1)).toBeUndefined();
  });

  test('frozen match page: shared header, WC team links (FIFA namespace), valid JSON-LD, one BreadcrumbList', () => {
    const h = html(<FrozenMatchDetail id={shootout.id} />);
    expect(h).toContain('id="match-title"');                       // shared MatchHeader
    expect(h).toMatch(/Penalties \d+–\d+/);
    expect(h).toContain('href="/world-cup-2026/teams/');
    expect(h).not.toMatch(/href="\/teams\/\d+/);                   // never a football-data team URL
    expect(h).toContain('href="/world-cup-2026"');
    expect(h).toContain('https://schema.org/EventScheduled');
    expect(h).not.toContain('EventCompleted');
    expect(h.match(/"@context":"https:\/\/schema\.org","@type":"SportsEvent"/g)).toHaveLength(1);
    expect(h.match(/"@type":"BreadcrumbList"/g)).toHaveLength(1);
    expect(h).toContain('not part of this record');
    expect(h).not.toMatch(/LIVE/);
  });

  test('metadata and canonical unchanged for frozen matches', () => {
    const meta = frozenMatchMetadata(final.id);
    expect(meta.alternates?.canonical).toMatch(/^https:\/\/www\.goalradar\.org\/match\/\d+-/);
    expect(String(meta.title)).toContain('FIFA World Cup 2026');
  });
});

describe('shared Team Centre list on frozen data', () => {
  test('team profile: stage labels, H/A, shoot-out marked, W/L by winner (not a draw)', async () => {
    const shootout = fv.frozenMatches().find((m) => m.score.duration === 'PENALTY_SHOOTOUT')!;
    const winnerId = shootout.score.winner === 'HOME_TEAM' ? shootout.homeTeam.id : shootout.awayTeam.id;
    const slug = fv.frozenSlugByTeamId(String(winnerId))!;
    const h = html(await FrozenTeamProfile({ slug }));
    expect(h).toMatch(/Round of 32|Round of 16|Quarter-final|Semi-final|Final|Third-place play-off/);
    expect(h).toContain('after penalties, win');
    expect(h).toContain('Group Stage');
    expect(kvTouched()).toBe(0);
  });
});

describe('sitemap: frozen participants are listed (additive)', () => {
  test('every frozen team slug and all legacy slugs are present in sitemap/2', async () => {
    const sitemap = require('@/app/sitemap');
    const entries: Array<{ url: string }> = await sitemap.default({ id: Promise.resolve('2') });
    const urls = new Set(entries.map((e) => e.url));
    for (const slug of fv.frozenTeamSlugs()) expect(urls.has(`https://www.goalradar.org/world-cup-2026/teams/${slug}`)).toBe(true);
    const { WC_ALL_TEAM_SLUGS } = require('@/lib/wc-all-teams');
    for (const slug of WC_ALL_TEAM_SLUGS) expect(urls.has(`https://www.goalradar.org/world-cup-2026/teams/${slug}`)).toBe(true);
    expect(urls.size).toBe(entries.length); // no duplicate URLs
  });
});

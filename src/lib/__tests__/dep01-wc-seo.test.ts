/**
 * DEP-0.1 (F1) — WC SEO consumers read the frozen WC-2026@v1 dataset.
 *
 * Exercises the real consumers — the `[alias]` route (static params, metadata,
 * page redirect / 404) and sitemap/4 — with every dynamic WC cache key EMPTY,
 * which is what production holds once DEP-0's corrected dispatch writes the
 * 30-day FINISHED window for an archived tournament.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => ({ kv: { get: jest.fn(async () => null), set: jest.fn(async () => 'OK') } }));
jest.mock('@/lib/api', () => ({
  getRecentMatchesCached: jest.fn(),
  getUpcomingMatchesCached: jest.fn(),
  getStandingsCached: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  permanentRedirect: jest.fn((url: string) => { throw Object.assign(new Error('REDIRECT'), { url }); }),
  notFound: jest.fn(() => { throw new Error('NOT_FOUND'); }),
}));

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as api from '@/lib/api';
import { permanentRedirect } from 'next/navigation';
import AliasPage, { generateStaticParams, generateMetadata } from '@/app/[alias]/page';
import sitemap from '@/app/sitemap';
import { frozenMatches } from '@/lib/wc-frozen-view';
import { canonicalise } from '@/lib/wc-frozen-dataset';
import { matchPath } from '@/lib/url';
import type { Match } from '@/lib/types';

const BASE = 'https://goalradar.org';
const recent = api.getRecentMatchesCached as jest.Mock;
const upcoming = api.getUpcomingMatchesCached as jest.Mock;
const redirectMock = permanentRedirect as unknown as jest.Mock;

const league = (id: number, code: string, status: Match['status']): Match => ({
  id, status, utcDate: '2026-11-20T15:00:00Z', lastUpdated: '2026-11-20T17:00:00Z',
  competition: { id: 1, name: code, code, type: 'LEAGUE', emblem: '', area: { id: 1, name: 'X', code: 'X', flag: null } },
  homeTeam: { id: id * 10, name: `Home ${id}`, shortName: '', tla: '', crest: '' },
  awayTeam: { id: id * 10 + 1, name: `Away ${id}`, shortName: '', tla: '', crest: '' },
  score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
} as unknown as Match);

const params = (alias: string) => ({ params: Promise.resolve({ alias }) });
async function visit(alias: string): Promise<string> {
  try { await AliasPage(params(alias)); } catch (e) {
    const err = e as Error & { url?: string };
    if (err.message === 'REDIRECT') return err.url!;
    if (err.message === 'NOT_FOUND') return '404';
    throw e;
  }
  return 'rendered';
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  // Dynamic WC keys are EMPTY (post-DEP-0 production state); leagues have data.
  recent.mockImplementation(async (code: string) => ({ matches: code === 'WC' ? [] : [league(9001, code === 'PL' ? 'PL' : code, 'FINISHED')] }));
  upcoming.mockImplementation(async (code: string) => ({ matches: code === 'WC' ? [] : [] }));
  redirectMock.mockClear();
});
afterEach(() => jest.restoreAllMocks());

describe('[alias] route — frozen WC dataset', () => {
  test('representative aliases 308 to the frozen match page (opener, final)', async () => {
    expect(await visit('mexico-vs-south-africa-live-score')).toBe(matchPath(400021443, 'Mexico', 'South Africa'));
    expect(await visit('spain-vs-argentina-live-score')).toBe(matchPath(400021543, 'Spain', 'Argentina'));
  });

  test('aliases published under football-data.org team names keep resolving', async () => {
    expect(await visit('united-states-vs-paraguay-live-score')).toBe(matchPath(400021458, 'USA', 'Paraguay'));
    expect(await visit('usa-vs-paraguay-live-score')).toBe(matchPath(400021458, 'USA', 'Paraguay'));
    expect(await visit('spain-vs-cape-verde-islands-live-score')).toBe(matchPath(400021482, 'Spain', 'Cabo Verde'));
    expect(await visit('canada-vs-bosnia-herzegovina-live-score')).toBe(matchPath(400021449, 'Canada', 'Bosnia and Herzegovina'));
    expect(await visit('south-korea-vs-czechia-live-score')).not.toBe('404');
  });

  test('a prediction alias for a finished match redirects to the match page (no dead /predict URL)', async () => {
    expect(await visit('spain-vs-argentina-prediction')).toBe(matchPath(400021543, 'Spain', 'Argentina'));
  });

  test('invalid aliases return 404', async () => {
    for (const a of [
      'spain-vs-narnia-live-score',          // unknown team
      'argentina-vs-spain-live-score',       // wrong home/away order for the final… and no such fixture
      'mexico-vs-south-africa',              // no known suffix
      '-vs-spain-live-score',                // empty home
      'spain-vs--live-score',                // empty away
      'premier-league-live-score',           // no -vs-
    ]) {
      expect(await visit(a)).toBe('404');
    }
  });

  test('never reads the dynamic WC cache keys', async () => {
    await visit('spain-vs-argentina-live-score');
    await generateStaticParams();
    expect(recent).not.toHaveBeenCalled();
    expect(upcoming).not.toHaveBeenCalled();
  });

  test('generateStaticParams lists one live-score alias per frozen match; no prediction aliases (all finished)', async () => {
    const p = await generateStaticParams();
    expect(p).toHaveLength(104);
    expect(p.every((x) => x.alias.endsWith('-live-score'))).toBe(true);
    expect(p).toContainEqual({ alias: 'mexico-vs-south-africa-live-score' });
  });

  test('metadata canonical points at the frozen match URL', async () => {
    const md = await generateMetadata(params('spain-vs-argentina-live-score'));
    expect(md.alternates?.canonical).toBe(`${BASE}${matchPath(400021543, 'Spain', 'Argentina')}`);
    expect(String(md.title)).toContain('Spain vs Argentina');
    expect((await generateMetadata(params('nope-live-score'))).title).toBe('GoalRadar');
  });
});

describe('sitemap/4 — WC match URLs from the frozen dataset', () => {
  const expectedWcUrls = () => frozenMatches().map((m) => `${BASE}${matchPath(m.id, m.homeTeam.name, m.awayTeam.name)}`);

  test('all 104 WC match URLs present while the dynamic WC recent/upcoming keys are empty', async () => {
    const urls = (await sitemap({ id: 4 })).map((e) => e.url);
    for (const u of expectedWcUrls()) expect(urls).toContain(u);
    expect(urls.filter((u) => /\/match\/4000215/.test(u) || /\/match\/4000214/.test(u))).toHaveLength(104);
    // League entries from the dynamic keys still appear.
    expect(urls.some((u) => u.includes('/match/9001-'))).toBe(true);
    // WC is no longer requested from the dynamic keys at all.
    expect(recent.mock.calls.map((c) => c[0])).not.toContain('WC');
    expect(upcoming.mock.calls.map((c) => c[0])).not.toContain('WC');
  });

  test('stable output: identical WC entries across calls and when every dynamic read fails', async () => {
    const a = (await sitemap({ id: 4 })).filter((e) => e.url.includes('/match/4000'));
    recent.mockRejectedValue(new Error('kv down'));
    upcoming.mockRejectedValue(new Error('kv down'));
    const b = (await sitemap({ id: 4 })).filter((e) => e.url.includes('/match/4000'));
    expect(b).toEqual(a);
    expect(b).toHaveLength(104);
    expect(b.every((e) => e.changeFrequency === 'weekly')).toBe(true);
  });

  test('WC matches that still arrive from a dynamic key are not duplicated or re-labelled', async () => {
    const wcFromKv = { ...league(537369, 'WC', 'FINISHED') };
    recent.mockImplementation(async (code: string) => ({ matches: code === 'PL' ? [wcFromKv] : [] }));
    const urls = (await sitemap({ id: 4 })).map((e) => e.url);
    expect(urls.some((u) => u.includes('/match/537369-'))).toBe(false);
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe('WC frozen dataset integrity (unchanged by DEP-0.1)', () => {
  test('dataset checksum still matches the signed-off value and the manifest', () => {
    const raw = JSON.parse(readFileSync(join(process.cwd(), 'src/data/wc-2026-frozen/dataset.json'), 'utf8'));
    const sum = createHash('sha256').update(canonicalise(raw)).digest('hex');
    expect(sum).toBe('c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab');
    expect(raw.matches).toHaveLength(104);
  });
});

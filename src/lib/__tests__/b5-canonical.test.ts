/**
 * Batch 5 — one canonical origin (www, verified production 308 apex → www).
 * Rendered robots / sitemap index / metadata use it; no apex literal remains.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { SITE_ORIGIN, absoluteUrl } from '@/lib/site';

test('canonical origin and helper', () => {
  expect(SITE_ORIGIN).toBe('https://www.goalradar.org');
  expect(absoluteUrl('/leagues')).toBe('https://www.goalradar.org/leagues');
  expect(absoluteUrl('leagues')).toBe('https://www.goalradar.org/leagues');
});

test('robots: www host + sitemap; admin, api and newsletter disallowed', async () => {
  const robots = (await import('@/app/robots')).default();
  expect(robots.host).toBe('https://www.goalradar.org');
  expect(robots.sitemap).toBe('https://www.goalradar.org/sitemap.xml');
  const rules = Array.isArray(robots.rules) ? robots.rules : [robots.rules];
  const disallow = rules.flatMap((r) => (Array.isArray(r.disallow) ? r.disallow : [r.disallow])).filter(Boolean);
  expect(disallow).toEqual(expect.arrayContaining(['/admin/', '/api/', '/newsletter/']));
});

test('sitemap index lists every child sitemap on the www origin', async () => {
  const { GET } = await import('@/app/api/sitemap-index/route');
  const xml = await (await GET()).text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(locs).toEqual([0, 1, 2, 3, 4, 5].map((i) => `https://www.goalradar.org/sitemap/${i}.xml`));
});

test('root metadataBase and a static page canonical use the www origin', async () => {
  // layout.tsx imports global CSS (not loadable in jest) — assert its declaration.
  expect(readFileSync(join(process.cwd(), 'src', 'app', 'layout.tsx'), 'utf8')).toMatch(/metadataBase: new URL\(SITE_ORIGIN\)/);
  const leagues = await import('@/app/leagues/page');
  expect(leagues.metadata.alternates?.canonical).toBe('https://www.goalradar.org/leagues');
});

test('no apex-origin literal is left in application code (only the evidence note in site.ts)', () => {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (n !== '__tests__') walk(p); continue; }
      if (!/\.(ts|tsx)$/.test(n)) continue;
      readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (line.includes('https://goalradar.org') && !p.endsWith(join('lib', 'site.ts'))) hits.push(`${p}:${i + 1}`);
      });
    }
  };
  walk(join(process.cwd(), 'src'));
  expect(hits).toEqual([]);
});

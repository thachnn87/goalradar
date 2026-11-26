#!/usr/bin/env node
/**
 * Batch 6 — repeatable, read-only release validation against a deployment.
 *
 *   node scripts/preview-validate.mjs <baseUrl> [--expect-noindex] [--origin https://www.goalradar.org]
 *
 * GET/HEAD only; sends no credentials; never calls a provider or writes data.
 * Exit 1 if any check fails. Use against the isolated Preview (with
 * --expect-noindex) or a local `next start` instance.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const BASE = (args.find((a) => /^https?:\/\//.test(a)) || '').replace(/\/$/, '');
const EXPECT_NOINDEX = args.includes('--expect-noindex');
const ORIGIN = (args[args.indexOf('--origin') + 1] && args.includes('--origin')) ? args[args.indexOf('--origin') + 1] : 'https://www.goalradar.org';
if (!BASE) { console.error('usage: preview-validate.mjs <baseUrl> [--expect-noindex] [--origin <canonical origin>]'); process.exit(2); }

const results = [];
const ok = (name, pass, detail = '') => results.push({ name, pass, detail });

async function get(path, opts = {}) {
  const res = await fetch(BASE + path, { redirect: opts.redirect ?? 'follow', headers: opts.headers ?? {} });
  const body = opts.body === false ? '' : await res.text();
  return { status: res.status, headers: res.headers, body, location: res.headers.get('location') };
}

const THIRD_PARTY = /googletagmanager\.com|pagead2\.googlesyndication|adsbygoogle\.js|OneSignalSDK/;
const canonicalOf = (html) => (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || null;

async function page(path, { canonical = true } = {}) {
  try {
    const r = await get(path);
    ok(`200 ${path}`, r.status === 200, `status ${r.status}`);
    if (r.status !== 200) return r;
    if (canonical) {
      const c = canonicalOf(r.body);
      ok(`canonical ${path}`, !!c && c.startsWith(ORIGIN), c ?? 'missing');
    }
    ok(`no third-party script in server HTML ${path}`, !THIRD_PARTY.test(r.body));
    if (EXPECT_NOINDEX) ok(`noindex header ${path}`, /noindex/i.test(r.headers.get('x-robots-tag') || ''), r.headers.get('x-robots-tag') || 'missing');
    return r;
  } catch (e) {
    ok(`200 ${path}`, false, String(e.message || e));
    return null;
  }
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()); }));
}

const LEAGUES = ['premier-league', 'la-liga', 'bundesliga', 'serie-a', 'ligue-1', 'champions-league'];
const CORE = ['/', '/live', '/fixtures', '/results', '/standings', '/leagues'];
const LEAGUE_PAGES = LEAGUES.flatMap((s) => [`/league/${s}`, `/league/${s}/standings`, `/league/${s}/fixtures`, `/league/${s}/results`, `/league/${s}/teams`]);
const LEGAL = ['/privacy-policy', '/terms', '/cookie-policy', '/affiliate-disclosure', '/about', '/contact'];
const WC = ['/world-cup-2026', '/world-cup-2026-results', '/world-cup-2026-schedule', '/world-cup-2026-standings', '/world-cup-2026-bracket',
  '/world-cup-2026-groups', '/world-cup-2026/teams', '/world-cup-2026/bracket', '/world-cup-2026/fixtures',
  ...'abcdefghijkl'.split('').map((g) => `/world-cup-2026/group-${g}`)];

const dataset = JSON.parse(readFileSync(join(process.cwd(), 'src', 'data', 'wc-2026-frozen', 'dataset.json'), 'utf8'));
const matchIds = dataset.matches.map((m) => Number(m.idMatch));
const teamSlugs = dataset.teams.map((t) => t.slug);

const t0 = Date.now();
await pool([...CORE, ...LEAGUE_PAGES, ...LEGAL, ...WC], 6, (p) => page(p));

// All 104 frozen matches: bare id 3xx → canonical slug → 200 with a www canonical.
ok('frozen dataset has 104 matches', matchIds.length === 104, String(matchIds.length));
await pool(matchIds, 6, async (id) => {
  try {
    const r = await get(`/match/${id}`, { redirect: 'manual', body: false });
    const loc = r.location ? new URL(r.location, BASE).pathname : '';
    const redirected = r.status >= 300 && r.status < 400 && loc.startsWith(`/match/${id}-`);
    const target = redirected ? loc : `/match/${id}`;
    const f = await get(target);
    ok(`match ${id}`, (redirected || r.status === 200) && f.status === 200 && (canonicalOf(f.body) || '').startsWith(`${ORIGIN}/match/${id}-`),
      `bare ${r.status} → ${target} ${f.status}`);
  } catch (e) { ok(`match ${id}`, false, String(e.message || e)); }
});
await pool(teamSlugs.slice(0, 48), 6, (s) => page(`/world-cup-2026/teams/${s}`));

// Sitemaps and robots
try {
  const idx = await get('/sitemap.xml');
  const locs = [...idx.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  ok('sitemap index lists 6 child sitemaps on the canonical origin', locs.length === 6 && locs.every((l) => l.startsWith(ORIGIN)), `${locs.length}`);
  for (let i = 0; i < 6; i++) {
    const c = await get(`/sitemap/${i}.xml`);
    ok(`sitemap/${i}.xml`, c.status === 200 && c.body.includes('<urlset'), `status ${c.status}`);
  }
  const robots = await get('/robots.txt');
  ok('robots: sitemap on canonical origin', robots.body.includes(`Sitemap: ${ORIGIN}/sitemap.xml`));
  ok('robots: admin/api/newsletter disallowed', ['/admin/', '/api/', '/newsletter/'].every((p) => robots.body.includes(`Disallow: ${p}`)));
} catch (e) { ok('sitemaps/robots', false, String(e.message || e)); }

// Protected surfaces (no credentials sent): must not return 2xx.
for (const p of ['/admin/performance', '/admin/seo', '/api/debug/kv', '/api/debug/cron-status', '/api/analytics/summary', '/api/cron/orchestrator', '/api/revalidate']) {
  try {
    const r = await get(p, { redirect: 'manual', body: false });
    ok(`protected ${p}`, [401, 403, 404, 405].includes(r.status), `status ${r.status}`);
  } catch (e) { ok(`protected ${p}`, false, String(e.message || e)); }
}

const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ base: BASE, origin: ORIGIN, expectNoindex: EXPECT_NOINDEX, checks: results.length, failed: failed.length, seconds: Math.round((Date.now() - t0) / 1000) }));
for (const f of failed) console.log(`FAIL ${f.name} — ${f.detail}`);
process.exit(failed.length ? 1 : 0);

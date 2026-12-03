#!/usr/bin/env node
/**
 * Local end-to-end run on fixture data (see scripts/dev/local-harness.mjs).
 *
 *   node scripts/dev/e2e-local.mjs <workDir> build      # next build with the harness
 *   node scripts/dev/e2e-local.mjs <workDir> ingest [n]  # next start + n orchestrator runs (real route)
 *   node scripts/dev/e2e-local.mjs <workDir> crawl       # next start + crawl public pages + audit
 *
 * Binds 127.0.0.1 only. A throwaway CRON_SECRET is generated per process and
 * never printed. No external service is contacted. Prints a JSON summary.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [workDir, step, nArg] = process.argv.slice(2);
if (!workDir || !step) { console.error('usage: e2e-local.mjs <workDir> build|ingest|crawl [n]'); process.exit(2); }
mkdirSync(workDir, { recursive: true });
const ROOT = process.cwd();
const NEXT = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
const PORT = 3120;
const BASE = `http://127.0.0.1:${PORT}`;
const KV_FILE = resolve(workDir, 'kv.json');
const PROVIDER_LOG = resolve(workDir, 'provider-calls.jsonl');
const cronSecret = randomBytes(24).toString('hex');

const env = { ...process.env };
for (const k of Object.keys(env)) if (/^(KV_|UPSTASH_|REDIS_URL|FOOTBALL_API_KEY|API_FOOTBALL_KEY|CRON_SECRET|REVALIDATE_SECRET|ADMIN_SECRET|DEBUG_TOKEN|VERCEL)/.test(k)) delete env[k];
Object.assign(env, {
  NODE_OPTIONS: `--import=${pathToFileURL(join(ROOT, 'scripts', 'dev', 'local-harness.mjs')).href}`,
  HARNESS_KV_FILE: KV_FILE, HARNESS_PROVIDER_LOG: PROVIDER_LOG,
  CRON_SECRET: cronSecret, NEXT_TELEMETRY_DISABLED: '1',
});

const providerLines = () => (existsSync(PROVIDER_LOG) ? readFileSync(PROVIDER_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

function run(args, { capture = true } = {}) {
  return new Promise((res) => {
    const p = spawn(process.execPath, [NEXT, ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { if (capture) out += d; });
    p.stderr.on('data', (d) => { if (capture) out += d; });
    p.on('close', (code) => res({ code, out }));
  });
}

async function startServer() {
  const p = spawn(process.execPath, [NEXT, 'start', '-H', '127.0.0.1', '-p', String(PORT)], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/robots.txt`); if (r.ok) return { p, log: () => log }; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  p.kill();
  throw new Error('server did not start:\n' + log.slice(-2000));
}

const redact = (s) => s.split(cronSecret).join('[cron-secret]');

if (step === 'build') {
  env.HARNESS_KV_READONLY = '1'; // see local-harness.mjs save()
  const t0 = Date.now();
  const r = await run(['build']);
  const pages = (r.out.match(/\((\d+)\/(\d+)\)/g) ?? []).at(-1);
  console.log(JSON.stringify({ step, code: r.code, seconds: Math.round((Date.now() - t0) / 1000), pages, providerCallsTotal: providerLines().length, tail: redact(r.out).split('\n').filter((l) => /error|Error|failed|✓ Compiled|Generating static pages \(/.test(l)).slice(-8) }, null, 2));
  process.exit(r.code ?? 1);
}

if (step === 'ingest') {
  const n = Number(nArg ?? 1);
  const srv = await startServer();
  const runs = [];
  try {
    for (let i = 0; i < n; i++) {
      const before = providerLines().length;
      const t0 = Date.now();
      const r = await fetch(`${BASE}/api/cron/orchestrator`, { headers: { Authorization: `Bearer ${cronSecret}` } });
      const body = await r.json().catch(() => ({}));
      const results = body.results ?? [];
      runs.push({
        http: r.status, seconds: Math.round((Date.now() - t0) / 1000), outcome: body.outcome ?? body.status ?? null,
        ok: results.filter((x) => x.status === 'ok').length, skipped: results.filter((x) => x.status === 'skipped').length,
        failed: results.filter((x) => x.status === 'error' || x.status === 'failed').length,
        rateSafe: body.rateSafeMode ?? null, providerCalls: providerLines().length - before,
        failures: results.filter((x) => x.status !== 'ok' && x.status !== 'skipped').map((x) => `${x.endpoint ?? x.label}: ${x.error ?? x.reason ?? x.status}`).slice(0, 12),
        seed: body.seed ? { seededSnapshots: body.seed.seededSnapshots, seededMatchDetail: body.seed.seededMatchDetail, errors: (body.seed.errors ?? []).slice(0, 3) } : null,
      });
    }
  } finally { srv.p.kill(); }
  console.log(JSON.stringify({ step, runs, kvKeys: existsSync(KV_FILE) ? JSON.parse(readFileSync(KV_FILE, 'utf8')).length : 0 }, null, 2));
  process.exit(0);
}

if (step === 'crawl') {
  const srv = await startServer();
  const before = providerLines().length;
  const urls = ['/', '/live', '/fixtures', '/results', '/standings', '/leagues', '/league/premier-league', '/league/premier-league/standings', '/league/premier-league/fixtures', '/league/premier-league/results', '/league/premier-league/teams', '/match/8000080', '/match/8000091', '/match/8000092', '/team/990000', '/world-cup-2026', '/sitemap.xml', '/robots.txt', '/match/1', '/team/1'];
  const pages = [];
  try {
    for (const u of urls) {
      const r = await fetch(BASE + u, { redirect: 'manual' });
      const html = await r.text();
      const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/) ?? [])[1] ?? null;
      pages.push({
        url: u, status: r.status, bytes: html.length,
        fixtureData: (html.match(/\(fixture\)/g) ?? []).length,
        canonical,
        secretLeak: html.includes(cronSecret) || html.includes('harness-local-kv-token') || html.includes('harness-fixture-provider-key'),
        errorMarker: /Application error|Internal Server Error|digest:/.test(html),
      });
    }
  } finally { srv.p.kill(); }
  const during = providerLines().slice(before);
  console.log(JSON.stringify({ step, pages, providerCallsDuringCrawl: during.length, providerPaths: during.map((d) => `${d.status} ${d.path}`).slice(0, 10), serverErrors: redact(srv.log()).split('\n').filter((l) => /⨯|Error:|TypeError|unhandled/i.test(l)).slice(0, 10) }, null, 2));
  process.exit(0);
}
if (step === 'meter') {
  // 2026-12-03: KV read budget per request — commands and response bytes, cold then warm.
  const METER = resolve(workDir, 'kv-meter.log');
  writeFileSync(METER, '');
  env.HARNESS_KV_METER = METER;
  const read = () => readFileSync(METER, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(' '));
  const srv = await startServer();
  const day = (o) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
  const urls = (nArg ? nArg.split(',') : ['/', '/live', '/fixtures', `/fixtures?date=${day(1)}`, `/fixtures?date=${day(-1)}`, `/fixtures?date=${day(400)}`,
    '/fixtures?competition=PL', '/fixtures?status=finished', '/results', `/results?date=${day(-2)}`, '/standings', '/leagues',
    '/league/premier-league', '/league/premier-league/standings', '/league/premier-league/fixtures', '/league/premier-league/results',
    '/match/8000080', '/teams/990000', '/world-cup-2026', '/world-cup-2026/fixtures', '/sitemap.xml']);
  const rows = [];
  try {
    for (const u of urls) {
      for (const pass of ['cold', 'warm']) {
        const before = read().length;
        const r = await fetch(BASE + u, { redirect: 'manual' });
        await r.text();
        const lines = read().slice(before);
        rows.push({ url: u, pass, status: r.status, kvRequests: lines.length, kvCommands: lines.reduce((s, l) => s + Number(l[0]), 0), kvBytes: lines.reduce((s, l) => s + Number(l[1]), 0), ops: [...new Set(lines.map((l) => l[2]))].join('|').slice(0, 80) });
      }
    }
  } finally { srv.p.kill(); }
  console.log(JSON.stringify({ step, rows }, null, 2));
  process.exit(0);
}
console.error('unknown step'); process.exit(2);

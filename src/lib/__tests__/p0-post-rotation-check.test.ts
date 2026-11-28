/**
 * P0 — the owner-run post-rotation check: GET only, secrets only in the
 * Authorization header, never in URLs or output; fails on stale jobs, on an
 * accepted old secret and on query-string triggers. Network is a recorded fake
 * (Node --import preload); no real host is contacted.
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const NEW = 'new-cron-secret-sentinel-abcdefgh';
const OLD = 'old-cron-secret-sentinel-ijklmnop';

type Scenario = { oldAccepted?: boolean; stale?: boolean; queryTrigger?: boolean };

function run(env: Record<string, string>, scenario: Scenario = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gr-p0-'));
  const log = join(dir, 'requests.jsonl');
  const preload = join(dir, 'fake-fetch.mjs');
  const recent = new Date(Date.now() - 30 * 60_000).toISOString();
  const old = new Date(Date.now() - 72 * 3_600_000).toISOString();
  writeFileSync(preload, `
import { appendFileSync } from 'node:fs';
const S = ${JSON.stringify({ NEW, OLD, ...scenario, recent, old })};
globalThis.fetch = async (url, init = {}) => {
  const auth = init.headers?.Authorization ?? null;
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ url: String(url), method: init.method, auth }) + '\\n');
  const path = new URL(url).pathname;
  if (path !== '/api/debug/cron-status') return new Response('<html>', { status: 200 });
  const token = auth ? auth.replace('Bearer ', '') : null;
  if (token === S.NEW || (S.oldAccepted && token === S.OLD)) {
    const at = S.stale ? S.old : S.recent;
    const jobs = ['orchestrator', 'health-archive', 'drift-scan', 'repair-enrichment']
      .map((job) => ({ job, lastRun: at, lastSuccess: at, triggerSource: S.queryTrigger && job === 'orchestrator' ? 'queryparam' : 'github-actions' }));
    return new Response(JSON.stringify({ jobs }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('{"error":"unauthorized"}', { status: 401 });
};`);
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'CRON_SECRET' && k !== 'OLD_CRON_SECRET') childEnv[k] = v;
  const r = spawnSync(process.execPath, ['--import', `file:///${preload.replace(/\\/g, '/')}`, join(process.cwd(), 'scripts', 'post-rotation-check.mjs'), 'https://prod.example.test'],
    { env: { ...childEnv, ...env } as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 30_000 });
  let requests: Array<{ url: string; method: string; auth: string | null }> = [];
  try { requests = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* none */ }
  rmSync(dir, { recursive: true, force: true });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, requests };
}

test('rotated correctly: passes; GET only; secrets only in headers; nothing printed', () => {
  const r = run({ CRON_SECRET: NEW, OLD_CRON_SECRET: OLD });
  expect(r.status).toBe(0);
  expect(r.out).toMatch(/post-rotation check passed/);
  expect(r.requests.length).toBeGreaterThan(5);
  for (const q of r.requests) {
    expect(q.method).toBe('GET');
    expect(q.url).not.toContain(NEW);
    expect(q.url).not.toContain(OLD);
    expect(q.url).not.toMatch(/[?&](secret|token)=/);
  }
  expect(r.requests.filter((q) => q.auth === `Bearer ${NEW}`)).toHaveLength(1);
  expect(r.out).not.toContain(NEW);
  expect(r.out).not.toContain(OLD);
});

test('fails when the old secret is still accepted', () => {
  const r = run({ CRON_SECRET: NEW, OLD_CRON_SECRET: OLD }, { oldAccepted: true });
  expect(r.status).toBe(1);
  expect(r.out).toMatch(/FAIL\s+old CRON_SECRET rejected/);
});

test('fails on stale jobs and on a query-string trigger', () => {
  expect(run({ CRON_SECRET: NEW }, { stale: true }).out).toMatch(/FAIL\s+freshness orchestrator/);
  expect(run({ CRON_SECRET: NEW }, { queryTrigger: true }).out).toMatch(/FAIL\s+trigger orchestrator/);
});

test('without CRON_SECRET it fails closed and sends no Authorization header', () => {
  const r = run({});
  expect(r.status).toBe(1);
  expect(r.out).toMatch(/CRON_SECRET not set/);
  expect(r.requests.every((q) => q.auth === null)).toBe(true);
});

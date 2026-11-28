/**
 * P0 — the owner-run post-rotation check: GET only, secrets only in the
 * Authorization header, never in URLs or output; fails on stale jobs, on an
 * accepted old secret and on query-string triggers. Network is a recorded fake
 * (Node --import preload); no real host is contacted.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const NEW = 'new-cron-secret-sentinel-abcdefgh';
const OLD = 'old-cron-secret-sentinel-ijklmnop';

type Scenario = { oldAccepted?: boolean; stale?: boolean; queryTrigger?: boolean };

function makeFake(scenario: Scenario) {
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
  return { dir, log, preloadUrl: `file:///${preload.replace(/\\/g, '/')}` };
}

function baseEnv(): Record<string, string> {
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'CRON_SECRET' && k !== 'OLD_CRON_SECRET') childEnv[k] = v;
  return childEnv;
}

function collect(dir: string, log: string) {
  let requests: Array<{ url: string; method: string; auth: string | null }> = [];
  try { requests = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* none */ }
  rmSync(dir, { recursive: true, force: true });
  return requests;
}

const SCRIPT = join(process.cwd(), 'scripts', 'post-rotation-check.mjs');

function run(env: Record<string, string>, scenario: Scenario = {}, extraArgs: string[] = []) {
  const { dir, log, preloadUrl } = makeFake(scenario);
  const r = spawnSync(process.execPath, ['--import', preloadUrl, SCRIPT, 'https://prod.example.test', ...extraArgs],
    { env: { ...baseEnv(), ...env } as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 30_000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, requests: collect(dir, log) };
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

test('identical new and old values fail before any request', () => {
  const r = run({ CRON_SECRET: NEW, OLD_CRON_SECRET: NEW });
  expect(r.status).toBe(1);
  expect(r.out).toMatch(/FAIL\s+new and old CRON_SECRET differ/);
  expect(r.requests).toEqual([]);
  expect(r.out).not.toContain(NEW);
});

test('--skip-freshness: stale jobs do not fail (workflows still disabled); query triggers still do', () => {
  const r = run({ CRON_SECRET: NEW, OLD_CRON_SECRET: OLD }, { stale: true }, ['--skip-freshness']);
  expect(r.status).toBe(0);
  expect(r.out).not.toMatch(/(PASS|FAIL)\s+freshness/);
  expect(r.out).toMatch(/NOTE\s+job freshness skipped/);
  expect(run({ CRON_SECRET: NEW }, { queryTrigger: true }, ['--skip-freshness']).out).toMatch(/FAIL\s+trigger orchestrator/);
});

test('a missing OLD_CRON_SECRET is reported as unverified, not as a pass', () => {
  const r = run({ CRON_SECRET: NEW });
  expect(r.out).toMatch(/NOTE\s+OLD_CRON_SECRET not set/);
  expect(r.out).not.toMatch(/old CRON_SECRET rejected/);
});

test('public pages checked exist in this branch (and were selected to exist on main as well)', () => {
  for (const p of ['/', '/live', '/standings', '/world-cup-2026', '/about']) {
    const file = p === '/' ? 'src/app/page.tsx' : `src/app${p}/page.tsx`;
    expect(existsSync(join(process.cwd(), file))).toBe(true);
  }
});

// Windows PowerShell 5.1: the runbook's hidden-input snippet must yield the exact value in the
// child environment. Read-Host cannot be driven here, so the SecureString is built from a
// sentinel; the conversion and the script launch are the runbook's own lines.
const isWindows = process.platform === 'win32';
(isWindows ? test : test.skip)('PowerShell 5.1 runbook snippet passes the value to the script without printing it', () => {
  const { dir, log, preloadUrl } = makeFake({});
  const ps = [
    '$ErrorActionPreference = "Stop"',
    `$s = ConvertTo-SecureString '${NEW}' -AsPlainText -Force`,
    '$env:CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))',
    `$o = ConvertTo-SecureString '${OLD}' -AsPlainText -Force`,
    '$env:OLD_CRON_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($o))',
    `& node --import '${preloadUrl}' '${SCRIPT}' 'https://prod.example.test'`,
    '$code = $LASTEXITCODE',
    'Remove-Item Env:CRON_SECRET, Env:OLD_CRON_SECRET',
    '"PSVERSION=" + $PSVersionTable.PSVersion.Major + "." + $PSVersionTable.PSVersion.Minor',
    'exit $code',
  ].join('\n');
  const scriptFile = join(dir, 'runbook.ps1');
  writeFileSync(scriptFile, ps, 'utf8');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptFile],
    { env: baseEnv() as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
  const out = `${r.stdout}${r.stderr}`;
  const requests = collect(dir, log);
  expect(out).toMatch(/PSVERSION=5\.1/);
  expect(r.status).toBe(0);
  expect(out).toMatch(/post-rotation check passed/);
  expect(requests.filter((q) => q.auth === `Bearer ${NEW}`)).toHaveLength(1);
  expect(out).not.toContain(NEW);
  expect(out).not.toContain(OLD);
});

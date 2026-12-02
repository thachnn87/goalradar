/**
 * B6.2 — secrets travel only in Authorization headers, never in URLs.
 *
 * Covers: the internal Bearer fetch helper (mocked fetch), debug-to-debug
 * callers, server-side rejection of query secrets on routes outside the
 * central proxy gate, the helper shell/PowerShell scripts (fake `curl`/`sleep`
 * on PATH — no network), the Node helper scripts (fetch replaced by a
 * recorder), and the repository-wide secret-in-URL scan.
 * All secret values here are generated test sentinels.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { NextRequest } from 'next/server';
import {
  fetchInternalProtected,
  internalAuthHeaders,
  internalUrl,
  MissingInternalSecretError,
} from '@/lib/internal-fetch';

const ROOT = process.cwd();
const SENTINEL = `b62-sentinel-${'x'.repeat(8)}`; // generated test value, not a credential
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// ---------------------------------------------------------------------------
// 1. Internal Bearer fetch helper
// ---------------------------------------------------------------------------

describe('fetchInternalProtected', () => {
  test('sends the secret only in the Authorization header', async () => {
    const fetchImpl = jest.fn(async () => new Response('{}')) as unknown as typeof fetch;
    await fetchInternalProtected('https://example.test/', '/api/debug/feed-integrity', SENTINEL, { fetchImpl });
    const [url, init] = (fetchImpl as unknown as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.test/api/debug/feed-integrity');
    expect(url).not.toContain(SENTINEL);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SENTINEL}`);
  });

  test('refuses an empty secret before any network access', () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    expect(() => fetchInternalProtected('https://example.test', '/api/debug/x', '', { fetchImpl }))
      .toThrow(MissingInternalSecretError);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(() => internalAuthHeaders('')).toThrow(MissingInternalSecretError);
  });

  test('refuses a path that already carries credentials', () => {
    expect(() => internalUrl('https://example.test', '/api/debug/x?secret=abc')).toThrow(/must not be placed in the URL/);
    expect(() => internalUrl('https://example.test', '/api/debug/x?a=1&token=abc')).toThrow();
  });

  test('the error message never contains the secret', () => {
    try { internalUrl('https://example.test', `/x?secret=${SENTINEL}`); } catch (e) {
      expect(String((e as Error).message)).not.toContain(SENTINEL);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Debug-to-debug callers
// ---------------------------------------------------------------------------

describe('debug-to-debug callers', () => {
  test.each(['src/app/api/debug/reliability/route.ts', 'src/app/api/debug/worldcup-health/route.ts'])(
    '%s uses the Bearer helper and builds no credential URL',
    (file) => {
      const src = read(file);
      expect(src).toContain("from '@/lib/internal-fetch'");
      expect(src).toMatch(/fetchInternalProtected\(baseUrl, path, secret/);
      expect(src).not.toMatch(/[?&]secret=/);
      expect(src).not.toMatch(/searchParams\.get\('secret'\)/);
    },
  );
});

// ---------------------------------------------------------------------------
// 3. Server rejects query-secret authentication (routes outside the proxy gate)
// ---------------------------------------------------------------------------

describe('server rejects query-string secrets', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env = { ...saved, NODE_ENV: 'test', CRON_SECRET: SENTINEL, REVALIDATE_SECRET: SENTINEL };
    delete process.env.CRON_ALLOW_QUERY_SECRET;
  });
  afterAll(() => { process.env = saved; });

  test('POST /api/revalidate: query secret → 401, header → passes auth', async () => {
    jest.resetModules();
    jest.doMock('@/lib/revalidation', () => ({
      revalidatePaths: jest.fn(() => []), revalidateWCPaths: jest.fn(() => []), WC_DATA_PATHS: [],
    }));
    jest.doMock('@/lib/cron-recorder', () => ({ recordCronRun: jest.fn(async () => undefined), detectTriggerSource: jest.fn(() => 'unknown') }));
    const { POST } = await import('@/app/api/revalidate/route');
    const q = await POST(new NextRequest(`https://example.test/api/revalidate?secret=${SENTINEL}`, { method: 'POST', body: '{}' }));
    expect(q.status).toBe(401);
    const h = await POST(new NextRequest('https://example.test/api/revalidate', {
      method: 'POST', body: '{}', headers: { authorization: `Bearer ${SENTINEL}` },
    }));
    expect(h.status).not.toBe(401);
  });

  test('POST /api/revalidate/match/[id]: query secret → 401', async () => {
    jest.resetModules();
    jest.doMock('next/cache', () => ({ revalidatePath: jest.fn() }));
    jest.doMock('@/lib/match-snapshot', () => ({ invalidateMatchSnapshot: jest.fn(async () => undefined) }));
    const { POST } = await import('@/app/api/revalidate/match/[id]/route');
    const params = Promise.resolve({ id: '537358' });
    const q = await POST(new NextRequest(`https://example.test/api/revalidate/match/537358?secret=${SENTINEL}`, { method: 'POST' }), { params });
    expect(q.status).toBe(401);
  });

  test('no route accepts an unconditional query secret any more', () => {
    const files = spawnSync('git', ['ls-files', 'src/app'], { encoding: 'utf8', cwd: ROOT }).stdout.split('\n').filter((f) => f.endsWith('.ts'));
    const offenders = files.filter((f) => /searchParams\.get\(\s*['"](secret|token)['"]\s*\)/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  test('cron routes delegate query handling to the shared opt-in gate', () => {
    for (const f of ['drift-scan', 'health-archive', 'repair-enrichment']) {
      const src = read(`src/app/api/cron/${f}/route.ts`);
      expect(src).toContain("isAuthorizedFor(req, 'cron')");
    }
  });
});

// ---------------------------------------------------------------------------
// 3b. Query-secret compatibility path: exact opt-in, cron scope, never Preview
// ---------------------------------------------------------------------------

describe('CRON_ALLOW_QUERY_SECRET compatibility path', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { authorizeRequest } = require('@/lib/endpoint-auth') as typeof import('@/lib/endpoint-auth');
  const q = { url: `https://example.test/api/cron/drift-scan?secret=${SENTINEL}`, headers: { get: () => null } };
  const base = { CRON_SECRET: SENTINEL };

  test('disabled by default and for any value other than exactly "true"', () => {
    for (const v of [undefined, '', '1', 'TRUE', 'yes']) {
      expect(authorizeRequest(q, 'cron', { env: { ...base, CRON_ALLOW_QUERY_SECRET: v } }).ok).toBe(false);
    }
  });

  test('never honoured on Vercel Preview, even when set', () => {
    expect(authorizeRequest(q, 'cron', { env: { ...base, CRON_ALLOW_QUERY_SECRET: 'true', VERCEL_ENV: 'preview' } }).ok).toBe(false);
    expect(authorizeRequest(q, 'cron', { env: { ...base, CRON_ALLOW_QUERY_SECRET: 'true', VERCEL_ENV: 'production' } }).ok).toBe(true);
  });

  test('never extends to the debug or admin scopes', () => {
    const env = { ...base, ADMIN_SECRET: SENTINEL, CRON_ALLOW_QUERY_SECRET: 'true' };
    expect(authorizeRequest(q, 'debug', { env }).ok).toBe(false);
    expect(authorizeRequest(q, 'admin', { env }).ok).toBe(false);
  });

  test('revalidate routes and data18d2-simulation do not use the cron opt-in', () => {
    for (const f of ['src/app/api/revalidate/route.ts', 'src/app/api/revalidate/match/[id]/route.ts', 'src/app/api/debug/data18d2-simulation/route.ts']) {
      const src = read(f);
      expect(src).not.toMatch(/isAuthorizedFor\(req, 'cron'\)|CRON_ALLOW_QUERY_SECRET|searchParams\.get\('secret'\)/);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Helper shell / PowerShell scripts (fake curl + sleep on PATH; no network)
// ---------------------------------------------------------------------------

function findBash(): string | null {
  if (process.platform !== 'win32') return 'bash';
  const r = spawnSync('where', ['bash'], { encoding: 'utf8' });
  const candidates = (r.stdout ?? '').split(/\r?\n/).filter((p) => p && !/system32/i.test(p));
  return candidates[0] ?? null;
}
const BASH = findBash();
const describeBash = BASH ? describe : describe.skip;

function makeShims(): { dir: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'gr-b62-'));
  const log = join(dir, 'curl.log');
  // Fake curl: records argv and any config read from stdin (-K -); never connects.
  writeFileSync(join(dir, 'curl'), [
    '#!/bin/bash',
    'printf "ARGS %s\\n" "$*" >> "$B62_LOG"',
    'for a in "$@"; do if [ "$a" = "-K" ]; then printf "STDIN " >> "$B62_LOG"; cat >> "$B62_LOG"; fi; done',
    'echo "{}"',
    'echo "200"',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(dir, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  return { dir, log };
}

function runScript(script: string, env: Record<string, string | undefined>, args: string[] = []) {
  const { dir, log } = makeShims();
  const baseEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'CRON_SECRET') baseEnv[k] = v;
  const fullEnv: Record<string, string> = { ...baseEnv, B62_LOG: log, GOALRADAR_BASE_URL: 'http://127.0.0.1:9' };
  for (const [k, v] of Object.entries(env)) if (v !== undefined) fullEnv[k] = v;
  fullEnv.PATH = `${dir}${delimiter}${process.env.PATH ?? ''}`;
  const r = spawnSync(BASH as string, [join(ROOT, script), ...args], { cwd: dir, env: fullEnv as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
  const calls = existsSync(log) ? readFileSync(log, 'utf8') : '';
  rmSync(dir, { recursive: true, force: true });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, calls };
}

describeBash('helper shell scripts', () => {
  const needSecret = ['data10f_trace.sh', 'data11d_rollout.sh', 'data12b_sample.sh'];

  test.each(needSecret)('%s fails before any network call when CRON_SECRET is absent', (script) => {
    const r = runScript(script, {});
    expect(r.status).not.toBe(0);
    expect(r.calls).toBe('');
    expect(r.out).toMatch(/CRON_SECRET/);
  });

  test.each(needSecret)('%s sends the secret only via curl config on stdin', (script) => {
    const r = runScript(script, { CRON_SECRET: SENTINEL });
    expect(r.calls).toContain('ARGS');
    const argLines = r.calls.split('\n').filter((l) => l.startsWith('ARGS'));
    for (const l of argLines) {
      expect(l).not.toContain(SENTINEL);
      expect(l).not.toMatch(/[?&](secret|token)=/);
    }
    expect(r.calls).toContain(`header = "Authorization: Bearer ${SENTINEL}"`);
    expect(r.out).not.toContain(SENTINEL);
  });

  test('data10f_live1a.sh is a deprecated stub: exits 2, makes no network call, names replacements', () => {
    for (const env of [{ CRON_SECRET: SENTINEL }, {}]) {
      const r = runScript('data10f_live1a.sh', env);
      expect(r.status).toBe(2);
      expect(r.calls).toBe('');
      expect(r.out).toMatch(/deprecated/);
      expect(r.out).toMatch(/data10f_trace\.sh/);
      expect(r.out).not.toContain(SENTINEL);
    }
  });

  test('data10f_trace.sh fails closed before network access (explicit check)', () => {
    const r = runScript('data10f_trace.sh', { CRON_SECRET: '' });
    expect(r.status).not.toBe(0);
    expect(r.calls).toBe('');
  });
});

function findPowerShell(): string | null {
  for (const exe of ['pwsh', process.platform === 'win32' ? 'powershell' : '']) {
    if (!exe) continue;
    const r = spawnSync(exe, ['-NoProfile', '-Command', 'exit 0'], { encoding: 'utf8' });
    if (r.status === 0) return exe;
  }
  return null;
}
const PWSH = findPowerShell();
const describePs = PWSH ? describe : describe.skip;

describePs('scripts/data12b_sample.ps1', () => {
  test('fails before any request when CRON_SECRET is absent', () => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'CRON_SECRET') env[k] = v;
    env.GOALRADAR_BASE_URL = 'http://127.0.0.1:9';
    const dir = mkdtempSync(join(tmpdir(), 'gr-b62ps-'));
    try {
      const r = spawnSync(PWSH as string, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'scripts', 'data12b_sample.ps1'), '537391'],
        { cwd: dir, env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
      expect(r.status).not.toBe(0);
      expect(`${r.stdout}${r.stderr}`).toMatch(/CRON_SECRET is not set/);
      expect(existsSync(join(dir, 'data12b_output_537391.txt'))).toBe(false); // exited before the sampling loop
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('data12b_sample.ps1 sends the secret only as a header on protected calls', () => {
  const src = read('scripts/data12b_sample.ps1');
  expect(src).not.toMatch(/[?&](secret|token)=/);
  expect(src).toMatch(/\$Headers\["Authorization"\] = "Bearer \$Secret"/);
  expect(src).toMatch(/Invoke-WebRequest -Uri \$Url -Headers \$Headers/);
  expect((src.match(/-Authenticated\b/g) ?? []).length).toBe(2); // minute-trace + minute-health
});

// ---------------------------------------------------------------------------
// 5. Node helper scripts fail closed without their secret (fetch recorded)
// ---------------------------------------------------------------------------

describe('Node helper scripts', () => {
  const cases: Array<[string, string]> = [
    ['scripts/data14b_fd_matches.mjs', 'FOOTBALL_API_KEY'],
    ['scripts/data15b_resolve_check.mjs', 'FOOTBALL_API_KEY'],
    ['scripts/data15a_af_fixtures.mjs', 'API_FOOTBALL_KEY'],
    ['scripts/data18c0_audit.mjs', 'CRON_SECRET'],
    ['scripts/data14b_revalidate.mjs', 'REVALIDATE_SECRET'],
  ];
  const preload = `data:text/javascript,${encodeURIComponent(
    "globalThis.fetch=async()=>{process.stderr.write('NETWORK_ATTEMPT\\n');throw new Error('blocked');};",
  )}`;

  test.each(cases)('%s exits before any fetch when %s is absent', (script, name) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && !['FOOTBALL_API_KEY', 'API_FOOTBALL_KEY', 'CRON_SECRET', 'REVALIDATE_SECRET'].includes(k)) env[k] = v;
    }
    const r = spawnSync(process.execPath, ['--import', preload, join(ROOT, script)], { env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 30_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`Set ${name} in the environment`);
    expect(r.stderr).not.toContain('NETWORK_ATTEMPT');
  });
});

// ---------------------------------------------------------------------------
// 6. Repository-wide secret-in-URL scan
// ---------------------------------------------------------------------------

describe('scan-url-secrets', () => {
  const run = (args: string[] = []) =>
    spawnSync(process.execPath, [join(ROOT, 'scripts', 'scan-url-secrets.mjs'), ...args], { encoding: 'utf8', cwd: ROOT });

  test('tracked files contain no active secret-bearing URL', () => {
    const r = run();
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  test('detects active callers, classifies comments/tests/docs, never prints values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gr-b62scan-'));
    try {
      writeFileSync(join(dir, 'caller.ts'), `await fetch(\`\${base}/api/x?secret=\${s}\`);\n`);
      writeFileSync(join(dir, 'call.sh'), `curl -s "$BASE/api/y?token=${SENTINEL}"\n`);
      writeFileSync(join(dir, 'route.ts'), "if (url.searchParams.get('secret') === s) return true;\n");
      writeFileSync(join(dir, 'note.ts'), ' *   curl "https://x.test/api?secret=$S"\n');
      writeFileSync(join(dir, 'README.md'), 'Old usage: /api?secret=$S\n');
      const r = run([dir]);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/caller\.ts:1\tquery-credential\tactive/);
      expect(r.stderr).toMatch(/call\.sh:1\tquery-credential\tactive/);
      expect(r.stderr).toMatch(/route\.ts:1\tserver-query-read\tactive/);
      expect(r.stderr).not.toMatch(/note\.ts|README\.md/);
      expect(r.stderr).toMatch(/comment=1/);
      expect(r.stderr).toMatch(/documentation=1/);
      expect(`${r.stdout}${r.stderr}`).not.toContain(SENTINEL);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

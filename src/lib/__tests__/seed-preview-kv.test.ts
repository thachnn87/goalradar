/**
 * scripts/dev/seed-preview-kv.mjs — writes labelled fixture data only to a
 * dedicated Preview database. These tests never reach the network: the dry run
 * and every refusal path exit before any request.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT = path.join(process.cwd(), 'scripts', 'dev', 'seed-preview-kv.mjs');
const NOW = Date.now();
const kvFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seedkv-')), 'kv.json');
fs.writeFileSync(kvFile, JSON.stringify([
  ['goalradar:/competitions/PL/standings', { t: 'string', v: '{"data":{"fixture":true}}', exp: NOW + 3_600_000 }],
  ['goalradar:/matches?status=IN_PLAY,PAUSED', { t: 'string', v: '{}', exp: null }],
  ['goalradar:/competitions/PD/standings', { t: 'string', v: '{}', exp: NOW - 1000 }],      // expired → skipped
  ['goalradar:lock:orchestrator', { t: 'string', v: 'x', exp: NOW + 60_000 }],             // never written
  ['goalradar:rate-safe:state', { t: 'string', v: 'x', exp: null }],                       // never written
  ['goalradar:/cron/stats', { t: 'string', v: 'x', exp: null }],                           // never written
  ['goalradar:audit:list', { t: 'list', v: ['a'], exp: null }],                            // not a string
  ['other:key', { t: 'string', v: 'x', exp: null }],                                       // not goalradar data
]));

function run(args: string[], env: Record<string, string | undefined> = {}) {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/KV_|REDIS|PREVIEW_/.test(k)) clean[k] = v;
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  return spawnSync(process.execPath, [SCRIPT, ...args], { env: clean as NodeJS.ProcessEnv, encoding: 'utf8' as const });
}

describe('seed-preview-kv', () => {
  test('dry run lists only live goalradar data keys, with TTL ≤ 7 days, and writes nothing', () => {
    const r = run([kvFile]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('fixture data keys: 2');
    expect(r.stdout).toContain('goalradar:/competitions/PL/standings');
    expect(r.stdout).toContain('goalradar:/matches?status=IN_PLAY,PAUSED  (ttl 604800s)');
    expect(r.stdout).not.toMatch(/lock|rate-safe|cron|audit|other:key|PD\/standings/);
    expect(r.stdout).not.toContain('"fixture":true');     // values never printed
    expect(r.stdout).toContain('dry run');
  });

  test('--apply without preview credentials is refused', () => {
    const r = run([kvFile, '--apply', '--confirm-host', 'preview.example.test']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('PREVIEW_KV_REST_API_URL and PREVIEW_KV_REST_API_TOKEN must be set');
  });

  test('--apply refuses a target equal to the production variable host', () => {
    const r = run([kvFile, '--apply', '--confirm-host', 'db.example.test'], {
      PREVIEW_KV_REST_API_URL: 'https://db.example.test',
      PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token',
      KV_REST_API_URL: 'https://db.example.test',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('refusing');
    expect(r.stdout + r.stderr).not.toContain('preview-sentinel-token');
  });

  test('--apply refuses when --confirm-host does not match', () => {
    const r = run([kvFile, '--apply', '--confirm-host', 'wrong.example.test'], {
      PREVIEW_KV_REST_API_URL: 'http://127.0.0.1:9',
      PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token',
      GOALRADAR_SEED_LOOPBACK_TEST: '1',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--confirm-host must equal');
  });

  test('any https host other than the allowlisted Preview database is refused before any request (production included)', () => {
    for (const host of ['preview.example.test', 'some-prod-db-12345.upstash.io']) {
      const r = run([kvFile, '--apply', '--confirm-host', host], {
        PREVIEW_KV_REST_API_URL: `https://${host}`,
        PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token',
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('not the allowlisted Preview database');
      expect(r.stdout + r.stderr).not.toContain('preview-sentinel-token');
    }
  });

  test('plain http is refused unless it is the loopback test stand-in', () => {
    const r = run([kvFile, '--apply', '--confirm-host', 'db.example.test'], {
      PREVIEW_KV_REST_API_URL: 'http://db.example.test',
      PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token',
      GOALRADAR_SEED_LOOPBACK_TEST: '1',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('must use https');
  });

  test('loopback without the explicit test flag is refused', () => {
    const r = run([kvFile, '--apply', '--confirm-host', '127.0.0.1:9'], {
      PREVIEW_KV_REST_API_URL: 'http://127.0.0.1:9',
      PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('must use https');
  });

  test('allowlist comparison uses the normalized hostname only (scheme/port/path/query cannot affect it)', () => {
    const probe = `
      import { checkTarget, sha256Hex, isAllowlistedHost } from ${JSON.stringify('file:///' + SCRIPT.replace(/\\/g, '/'))};
      const allow = new Set([sha256Hex('example-db-1.upstash.io')]);
      const env = (url) => ({ PREVIEW_KV_REST_API_URL: url, PREVIEW_KV_REST_API_TOKEN: 't' });
      const r = (url, confirm = 'example-db-1.upstash.io') => { const x = checkTarget(env(url), confirm, allow); return x.ok ? 'ok:' + x.url : 'no:' + x.reason; };
      console.log(JSON.stringify({
        caseTrailingDot: isAllowlistedHost('Example-DB-1.UPSTASH.io.', allow),
        plain: r('https://example-db-1.upstash.io'),
        upper: r('https://EXAMPLE-DB-1.upstash.io/'),
        port443: r('https://example-db-1.upstash.io:443'),
        port8443: r('https://example-db-1.upstash.io:8443'),
        path: r('https://example-db-1.upstash.io/pipeline'),
        query: r('https://example-db-1.upstash.io/?x=1'),
        userinfo: r('https://u:p@example-db-1.upstash.io'),
        http: r('http://example-db-1.upstash.io'),
        otherHost: r('https://prod-db-2.upstash.io', 'prod-db-2.upstash.io'),
        lookalike: r('https://example-db-1.upstash.io.evil.test', 'example-db-1.upstash.io.evil.test'),
      }));`;
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
    expect(out.status).toBe(0);
    const res = JSON.parse(out.stdout);
    expect(res.caseTrailingDot).toBe(true);
    expect(res.plain).toBe('ok:https://example-db-1.upstash.io');
    expect(res.upper).toBe('ok:https://example-db-1.upstash.io');
    expect(res.port443).toBe('ok:https://example-db-1.upstash.io');
    expect(res.port8443).toMatch(/^no:.*default https port/);
    expect(res.path).toMatch(/^no:.*bare origin/);
    expect(res.query).toMatch(/^no:.*bare origin/);
    expect(res.userinfo).toMatch(/^no:.*embed credentials/);
    expect(res.http).toMatch(/^no:.*must use https/);
    expect(res.otherHost).toMatch(/^no:.*not the allowlisted/);
    expect(res.lookalike).toMatch(/^no:.*not the allowlisted/);
  });

  test('the allowlist holds exactly one pinned host hash (no plain hostname in the source)', () => {
    const src = fs.readFileSync(SCRIPT, 'utf8');
    const block = src.match(/PREVIEW_HOST_SHA256 = new Set\(\[([\s\S]*?)\]\)/);
    expect(block).not.toBeNull();
    const hashes = (block![1].match(/'([^']*)'/g) || []).map((s) => s.slice(1, -1));
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(src).not.toMatch(/[a-z0-9-]+\.upstash\.io/);
  });
});

describe('seed-preview-kv against a local stand-in database (127.0.0.1 only)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const http = require('http') as typeof import('http');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { spawn } = require('child_process') as typeof import('child_process');

  async function withServer(marker: string | null, fn: (host: string, commands: unknown[][]) => Promise<void>, dbsize = 1) {
    const commands: unknown[][] = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const parsed = JSON.parse(body || '[]');
        const batch = req.url?.endsWith('/pipeline');
        const cmds: unknown[][] = batch ? parsed : [parsed];
        commands.push(...cmds);
        const reply = cmds.map((c) => ({ result: c[0] === 'GET' && c[1] === 'goalradar:env' ? marker : c[0] === 'DBSIZE' ? dbsize : c[0] === 'TTL' ? 3600 : 'OK' }));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(batch ? reply : reply[0]));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as import('net').AddressInfo;
    try { await fn(`127.0.0.1:${port}`, commands); } finally { server.close(); }
  }

  function runAsync(args: string[], env: Record<string, string>) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/KV_|REDIS|PREVIEW_/.test(k)) clean[k] = v;
    Object.assign(clean, { GOALRADAR_SEED_LOOPBACK_TEST: '1' }, env);
    return new Promise<{ status: number | null; out: string }>((resolve) => {
      const p = spawn(process.execPath, [SCRIPT, ...args], { env: clean as NodeJS.ProcessEnv });
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { out += d; });
      p.on('close', (status) => resolve({ status, out }));
    });
  }

  test('a database without goalradar:env = "preview" is refused before any write', async () => {
    await withServer(null, async (host, commands) => {
      const r = await runAsync([kvFile, '--apply', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(1);
      expect(r.out).toContain('does not carry goalradar:env');
      expect(commands.map((c) => c[0])).toEqual(['GET']);
      expect(r.out).not.toContain('preview-sentinel-token');
    });
  });

  test('a wrong marker value (e.g. "production") is refused before any write', async () => {
    await withServer('production', async (host, commands) => {
      const r = await runAsync([kvFile, '--apply', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(1);
      expect(r.out).toContain('does not carry goalradar:env');
      expect(commands.map((c) => c[0])).toEqual(['GET']);
    });
  });

  test('a database that rejects the request (HTTP 401) is refused as unverifiable', async () => {
    const server = http.createServer((_req, res) => { res.statusCode = 401; res.end('{"error":"unauthorized"}'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as import('net').AddressInfo;
    try {
      const host = `127.0.0.1:${port}`;
      const r = await runAsync([kvFile, '--apply', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(1);
      expect(r.out).toContain('could not be verified (HTTP 401)');
      expect(r.out).not.toContain('preview-sentinel-token');
    } finally { server.close(); }
  });

  test('an unreachable database is refused as unverifiable', async () => {
    const server = http.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as import('net').AddressInfo;
    await new Promise<void>((r) => server.close(() => r()));
    const host = `127.0.0.1:${port}`;
    const r = await runAsync([kvFile, '--apply', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('could not be verified (unreachable');
    expect(r.out).not.toContain('preview-sentinel-token');
  });

  test('a marked preview database receives only the fixture keys', async () => {
    await withServer('preview', async (host, commands) => {
      const r = await runAsync([kvFile, '--apply', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(0);
      const sets = commands.filter((c) => c[0] === 'SET').map((c) => c[1]);
      expect(sets.sort()).toEqual(['goalradar:/competitions/PL/standings', 'goalradar:/matches?status=IN_PLAY,PAUSED']);
      // only GET marker, DBSIZE and SETs — never DEL/FLUSHDB/KEYS
      expect(new Set(commands.map((c) => c[0]))).toEqual(new Set(['GET', 'DBSIZE', 'SET', 'TTL']));
      expect(r.out).toContain('verify: marker preview; keys in database 1; written keys with TTL 2/2; missing 0; without expiry 0');
      expect(r.out).not.toContain('preview-sentinel-token');
    });
  });

  test('--check runs the marker and size guards and writes nothing', async () => {
    await withServer('preview', async (host, commands) => {
      const r = await runAsync([kvFile, '--check', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(0);
      expect(r.out).toContain('check passed: target is the allowlisted Preview database; marker preview; 1 existing keys (limit 1000); would write 2 keys — nothing written');
      expect(commands.map((c) => c[0])).toEqual(['GET', 'DBSIZE']);
    });
  });

  test('--check on an unmarked database is refused', async () => {
    await withServer(null, async (host, commands) => {
      const r = await runAsync([kvFile, '--check', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(1);
      expect(commands.some((c) => c[0] === 'SET')).toBe(false);
    });
  });

  test('a marked database far larger than the Preview database is refused (wrong database despite marker)', async () => {
    await withServer('preview', async (host, commands) => {
      const r = await runAsync([kvFile, '--apply', '--confirm-host', host], { PREVIEW_KV_REST_API_URL: `http://${host}`, PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token' });
      expect(r.status).toBe(1);
      expect(r.out).toContain('unexpected database size');
      expect(commands.some((c) => c[0] === 'SET')).toBe(false);
    }, 5000);
  });
});

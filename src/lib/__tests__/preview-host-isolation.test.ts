/**
 * Preview infrastructure readiness (2026-12-02) — request-level isolation.
 *
 * Unlike b63-preview-isolation (which mocks @upstash/redis), these tests run the
 * REAL @vercel/kv → @upstash/redis client and intercept global fetch, so every
 * HTTP request the app would send is checked by host. A test fails if any
 * request reaches the other environment's database or the football provider.
 * All values are generated sentinels; no network is used.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
export {}; // module scope: keeps these names separate from b63-preview-isolation.test.ts

const PROD_HOST = 'prod-db.example.test';
const PREVIEW_HOST = 'preview-db.example.test';
const PROD_TOKEN = 'prod-token-sentinel-aaaa';
const PREVIEW_TOKEN = 'preview-token-sentinel-bbbb';
const PROD_SECRET = 'prod-cron-secret-sentinel-cccc';
const PREVIEW_SECRET = 'preview-cron-secret-sentinel-dddd';

type Req = { host: string; auth: string | null; body: string };
let requests: Req[] = [];
let down: Set<string> = new Set();
/** goalradar:env value per database host (the preview database is marked by default). */
let markers: Record<string, string | null> = {};
const saved = process.env;
const savedFetch = global.fetch;

function upstashReply(url: URL, body: string): Response {
  const parsed = body ? JSON.parse(body) : [];
  const isBatch = /\/(pipeline|multi-exec)$/.test(url.pathname);
  const one = (cmd: unknown[]) => {
    const op = String(cmd[0]).toLowerCase();
    if (op === 'get' && cmd[1] === 'goalradar:env') return { result: markers[url.host] ?? null };
    return { result: op === 'set' ? 'OK' : null };
  };
  const payload = isBatch ? (parsed as unknown[][]).map(one) : one(parsed as unknown[]);
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  jest.resetModules();
  requests = [];
  down = new Set();
  markers = { [PREVIEW_HOST]: 'preview' };
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : '';
    requests.push({ host: url.host, auth: headers.get('authorization'), body });
    if (down.has(url.host)) throw new TypeError(`fetch failed (${url.host} unavailable)`);
    if (url.host === PROD_HOST || url.host === PREVIEW_HOST) return upstashReply(url, body);
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  process.env = saved;
  global.fetch = savedFetch;
  jest.restoreAllMocks();
});

function setEnv(env: Record<string, string>) {
  process.env = { NODE_ENV: 'test', PATH: saved.PATH, ...env } as NodeJS.ProcessEnv;
}

/** What Vercel hands a deployment when production values are scoped to Preview too. */
const shared = () => ({
  KV_REST_API_URL: `https://${PROD_HOST}`,
  KV_REST_API_TOKEN: PROD_TOKEN,
  KV_URL: `rediss://${PROD_HOST}`,
  REDIS_URL: `rediss://${PROD_HOST}`,
  CRON_SECRET: PROD_SECRET,
  FOOTBALL_API_KEY: 'prod-provider-key-sentinel',
  API_FOOTBALL_KEY: 'prod-af-key-sentinel',
  SLACK_WEBHOOK_URL: 'https://hooks.example.test/prod-sentinel',
});
const previewVars = () => ({
  PREVIEW_KV_REST_API_URL: `https://${PREVIEW_HOST}`,
  PREVIEW_KV_REST_API_TOKEN: PREVIEW_TOKEN,
  PREVIEW_CRON_SECRET: PREVIEW_SECRET,
});

async function boot() {
  const { register } = require('@/instrumentation') as typeof import('@/instrumentation');
  await register();
}

async function writeAndRead() {
  const { kv } = require('@vercel/kv');
  await kv.set('goalradar:/competitions/PL/standings', JSON.stringify({ fixture: true }), { ex: 60 });
  await kv.get('goalradar:/competitions/PL/standings');
}

const hosts = () => [...new Set(requests.map((r) => r.host))];
const leaked = (needle: string) => requests.some((r) => (r.auth ?? '').includes(needle) || r.body.includes(needle));

describe('Preview → never production', () => {
  test('reads and writes go to the preview database only (real client, every request checked)', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    await boot();
    await writeAndRead();
    expect(requests.length).toBeGreaterThan(0);
    expect(hosts()).toEqual([PREVIEW_HOST]);
    expect(leaked(PROD_TOKEN)).toBe(false);
  });

  test('production database unavailable → preview still works (it never depended on it)', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    down.add(PROD_HOST);
    await boot();
    await expect(writeAndRead()).resolves.toBeUndefined();
    expect(hosts()).toEqual([PREVIEW_HOST]);
  });

  test('preview database missing → KV is off, no request to any database (no fallback to production)', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared() });
    await boot();
    const { withKVCache } = require('@/lib/kv-cache') as typeof import('@/lib/kv-cache');
    await expect(withKVCache('test:key', { fresh: 60, stale: 600 }, async () => 'keyless')).resolves.toBe('keyless');
    expect(requests).toEqual([]);
  });

  test('preview database unavailable → no fallback to production', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    down.add(PREVIEW_HOST);
    await boot();
    const { withKVCache } = require('@/lib/kv-cache') as typeof import('@/lib/kv-cache');
    await expect(withKVCache('test:key2', { fresh: 60, stale: 600 }, async () => 'keyless')).resolves.toBe('keyless');
    expect(hosts().every((h) => h === PREVIEW_HOST)).toBe(true);
  }, 60_000); // the Upstash client retries an unreachable host with backoff

  test('production provider keys, cron secret and alert webhook are not visible on Preview', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    await boot();
    expect(process.env.FOOTBALL_API_KEY).toBeUndefined();
    expect(process.env.API_FOOTBALL_KEY).toBeUndefined();
    expect(process.env.SLACK_WEBHOOK_URL).toBeUndefined();
    expect(process.env.CRON_SECRET).toBe(PREVIEW_SECRET);
    expect(process.env.KV_URL).toBeUndefined();
    expect(process.env.REDIS_URL).toBeUndefined();
  });

  test('orchestrator on Preview: production secret → 401; preview secret without opt-in + marker → SKIPPED, no provider request', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    await boot();
    const { GET } = require('@/app/api/cron/orchestrator/route') as typeof import('@/app/api/cron/orchestrator/route');
    const { NextRequest } = require('next/server') as typeof import('next/server');
    const call = (secret: string) => GET(new NextRequest('https://preview.example.test/api/cron/orchestrator', { headers: { authorization: `Bearer ${secret}` } }));

    expect((await call(PROD_SECRET)).status).toBe(401);
    const res = await call(PREVIEW_SECRET);
    const body = await res.json();
    expect(body.outcome).toBe('SKIPPED');
    expect(body.reason).toBe('preview_cron_disabled');
    expect(hosts().filter((h) => h !== PREVIEW_HOST)).toEqual([]);   // no provider, no production DB
  });
});

describe('Preview database must carry goalradar:env = "preview" before any read or write', () => {
  const isWrite = (r: Req) => /"(set|del|incr|expire|hset|lpush|sadd|zadd|mset)"/i.test(r.body);

  test('production credentials pasted as PREVIEW_* (no marker) → KV switched off; only the marker read, no write', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), PREVIEW_KV_REST_API_URL: `https://${PROD_HOST}`, PREVIEW_KV_REST_API_TOKEN: PROD_TOKEN, PREVIEW_CRON_SECRET: PREVIEW_SECRET });
    await boot();
    expect(process.env.KV_REST_API_URL).toBeUndefined();
    expect(process.env.KV_REST_API_TOKEN).toBeUndefined();
    const before = requests.length;
    expect(before).toBe(1); // the marker GET itself
    const { withKVCache } = require('@/lib/kv-cache') as typeof import('@/lib/kv-cache');
    await expect(withKVCache('test:key3', { fresh: 60, stale: 600 }, async () => 'keyless')).resolves.toBe('keyless');
    expect(requests.length).toBe(before);
    expect(requests.some(isWrite)).toBe(false);
  });

  test('a new database without the marker is not used either', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    markers = { [PREVIEW_HOST]: null };
    await boot();
    expect(process.env.KV_REST_API_URL).toBeUndefined();
    expect(requests.some(isWrite)).toBe(false);
  });

  test('a wrong marker value ("production") is refused', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    markers = { [PREVIEW_HOST]: 'production' };
    await boot();
    expect(process.env.KV_REST_API_URL).toBeUndefined();
  });

  test('marker unreachable → KV off (fail closed)', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    down.add(PREVIEW_HOST);
    await boot();
    expect(process.env.KV_REST_API_URL).toBeUndefined();
  });

  test('the build config (next.config.ts) applies the same check before prerendering', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), PREVIEW_KV_REST_API_URL: `https://${PROD_HOST}`, PREVIEW_KV_REST_API_TOKEN: PROD_TOKEN });
    const config = require('../../../next.config').default as () => Promise<unknown>;
    await config();
    expect(process.env.KV_REST_API_URL).toBeUndefined();
    expect(requests.some(isWrite)).toBe(false);
  });

  test('the build config keeps a marked preview database', async () => {
    setEnv({ VERCEL_ENV: 'preview', ...shared(), ...previewVars() });
    const config = require('../../../next.config').default as () => Promise<unknown>;
    await config();
    expect(process.env.KV_REST_API_URL).toBe(`https://${PREVIEW_HOST}`);
    expect(hosts()).toEqual([PREVIEW_HOST]);
  });

  test('production never reads the marker', async () => {
    setEnv({ VERCEL_ENV: 'production', ...shared(), ...previewVars() });
    await boot();
    const config = require('../../../next.config').default as () => Promise<unknown>;
    await config();
    expect(requests).toEqual([]);
    expect(process.env.KV_REST_API_URL).toBe(`https://${PROD_HOST}`);
  });
});

describe('Production → never preview', () => {
  test('PREVIEW_* values present and the preview database down → production uses its own database only', async () => {
    setEnv({ VERCEL_ENV: 'production', ...shared(), ...previewVars() });
    down.add(PREVIEW_HOST);
    await boot();
    await expect(writeAndRead()).resolves.toBeUndefined();
    expect(hosts()).toEqual([PROD_HOST]);
    expect(leaked(PREVIEW_TOKEN)).toBe(false);
    expect(process.env.CRON_SECRET).toBe(PROD_SECRET);
  });
});

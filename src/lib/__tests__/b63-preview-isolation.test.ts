/**
 * B6.3 — Preview isolation, exercised through the real runtime paths:
 * the instrumentation hook, next.config.ts, the real `@vercel/kv` client (its
 * transport `@upstash/redis` is mocked to record which database it would
 * connect to — no network), kv-cache, endpoint auth and the commercial config.
 * All values are generated test sentinels.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
export {}; // module scope (shares sentinel names with preview-host-isolation.test.ts)

const PROD_URL = 'https://prod-db.example.test';
const PROD_TOKEN = 'prod-token-sentinel-aaaa';
const PREVIEW_URL = 'https://preview-db.example.test';
const PREVIEW_TOKEN = 'preview-token-sentinel-bbbb';
const PROD_SECRET = 'prod-cron-secret-sentinel-cccc';
const PREVIEW_SECRET = 'preview-cron-secret-sentinel-dddd';

/** The environment Vercel hands a Preview deployment today (shared scopes). */
const sharedPreviewEnv = () => ({
  VERCEL_ENV: 'preview',
  KV_REST_API_URL: PROD_URL,
  KV_REST_API_TOKEN: PROD_TOKEN,
  KV_REST_API_READ_ONLY_TOKEN: PROD_TOKEN,
  KV_URL: PROD_URL,
  REDIS_URL: PROD_URL,
  CRON_SECRET: PROD_SECRET,
  REVALIDATE_SECRET: PROD_SECRET,
  DEBUG_TOKEN: PROD_SECRET,
  FOOTBALL_API_KEY: 'prod-provider-key-sentinel',
  API_FOOTBALL_KEY: 'prod-af-key-sentinel',
  CRON_ALLOW_QUERY_SECRET: 'true',
});

const saved = process.env;
const savedFetch = global.fetch;
let redisConfigs: Array<{ url?: string; token?: string }> = [];

beforeEach(() => {
  jest.resetModules();
  redisConfigs = [];
  // The preview-database marker read (verifyPreviewMarker) — answer "preview", no network.
  global.fetch = jest.fn(async () => new Response(JSON.stringify({ result: 'preview' }), { status: 200 })) as typeof fetch;
  jest.doMock('@upstash/redis', () => ({
    Redis: class {
      constructor(cfg: { url?: string; token?: string }) { redisConfigs.push(cfg); }
      get() { return Promise.resolve(null); }
      set() { return Promise.resolve('OK'); }
    },
  }));
});
afterEach(() => { process.env = saved; global.fetch = savedFetch; });

function setEnv(env: Record<string, string>) {
  process.env = { NODE_ENV: 'test', PATH: saved.PATH, ...env } as NodeJS.ProcessEnv;
}

async function runInstrumentation() {
  const { register } = require('@/instrumentation') as typeof import('@/instrumentation');
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  await register();
  const lines = log.mock.calls.map((c) => String(c[0]));
  log.mockRestore();
  return lines;
}

describe('Preview with today\'s shared (production) variables and no PREVIEW_* values', () => {
  test('the KV client cannot be created → no connection to the production database', async () => {
    setEnv(sharedPreviewEnv());
    await runInstrumentation();
    const { kv } = require('@vercel/kv');
    expect(() => kv.get('goalradar:x')).toThrow(/Missing required environment variables/);
    expect(redisConfigs).toEqual([]);
  });

  test('page data paths fall back to their keyless fetcher; KV is never touched', async () => {
    setEnv(sharedPreviewEnv());
    await runInstrumentation();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { withKVCache } = require('@/lib/kv-cache') as typeof import('@/lib/kv-cache');
    const fetcher = jest.fn(async () => 'fresh');
    await expect(withKVCache('test:key', { fresh: 60, stale: 600 }, fetcher)).resolves.toBe('fresh');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(redisConfigs).toEqual([]);
  });

  test('the production endpoint secret is not accepted (cron + debug), query opt-in ignored', async () => {
    setEnv(sharedPreviewEnv());
    await runInstrumentation();
    const { authorizeRequest } = require('@/lib/endpoint-auth') as typeof import('@/lib/endpoint-auth');
    const bearer = { url: 'https://p.test/api/cron/orchestrator', headers: { get: (n: string) => (n === 'authorization' ? `Bearer ${PROD_SECRET}` : null) } };
    const query = { url: `https://p.test/api/cron/orchestrator?secret=${PROD_SECRET}`, headers: { get: () => null } };
    expect(authorizeRequest(bearer, 'cron')).toEqual({ ok: false, reason: 'not_configured' });
    expect(authorizeRequest(bearer, 'debug').ok).toBe(false);
    expect(authorizeRequest(query, 'cron').ok).toBe(false);
  });

  test('provider keys are removed → no production quota use', async () => {
    setEnv(sharedPreviewEnv());
    await runInstrumentation();
    expect(process.env.FOOTBALL_API_KEY).toBeUndefined();
    expect(process.env.API_FOOTBALL_KEY).toBeUndefined();
  });

  test('the startup log names the mode and never prints a value', async () => {
    setEnv(sharedPreviewEnv());
    const lines = await runInstrumentation();
    expect(lines.join('\n')).toMatch(/KV: disabled; from PREVIEW_\*: none/);
    for (const v of [PROD_URL, PROD_TOKEN, PROD_SECRET]) expect(lines.join('\n')).not.toContain(v);
  });
});

describe('Preview with a dedicated preview database and preview secrets', () => {
  const env = () => ({
    ...sharedPreviewEnv(),
    PREVIEW_KV_REST_API_URL: PREVIEW_URL,
    PREVIEW_KV_REST_API_TOKEN: PREVIEW_TOKEN,
    PREVIEW_CRON_SECRET: PREVIEW_SECRET,
    PREVIEW_CRON_ALLOW_QUERY_SECRET: 'true',
  });

  test('the KV client connects to the preview database only', async () => {
    setEnv(env());
    await runInstrumentation();
    const { kv } = require('@vercel/kv');
    await kv.get('goalradar:x');
    expect(redisConfigs.map((c) => c.url)).toEqual([PREVIEW_URL]);
    expect(JSON.stringify(redisConfigs)).not.toContain(PROD_URL);
    expect(JSON.stringify(redisConfigs)).not.toContain(PROD_TOKEN);
  });

  test('only the preview secret authenticates; the query opt-in stays off', async () => {
    setEnv(env());
    await runInstrumentation();
    const { authorizeRequest } = require('@/lib/endpoint-auth') as typeof import('@/lib/endpoint-auth');
    const withBearer = (s: string) => ({ url: 'https://p.test/api/cron/orchestrator', headers: { get: (n: string) => (n === 'authorization' ? `Bearer ${s}` : null) } });
    expect(authorizeRequest(withBearer(PREVIEW_SECRET), 'cron').ok).toBe(true);
    expect(authorizeRequest(withBearer(PROD_SECRET), 'cron').ok).toBe(false);
    expect(process.env.CRON_ALLOW_QUERY_SECRET).toBeUndefined();
    const query = { url: `https://p.test/api/cron/orchestrator?secret=${PREVIEW_SECRET}`, headers: { get: () => null } };
    expect(authorizeRequest(query, 'cron').ok).toBe(false);
  });
});

describe('Production and local runs are unchanged', () => {
  test.each([['production'], [undefined]])('VERCEL_ENV=%s keeps its own variables', async (vercelEnv) => {
    const env: Record<string, string> = { KV_REST_API_URL: PROD_URL, KV_REST_API_TOKEN: PROD_TOKEN, CRON_SECRET: PROD_SECRET };
    if (vercelEnv) env.VERCEL_ENV = vercelEnv;
    setEnv(env);
    const lines = await runInstrumentation();
    expect(lines).toEqual([]);
    const { kv } = require('@vercel/kv');
    await kv.get('goalradar:x');
    expect(redisConfigs.map((c) => c.url)).toEqual([PROD_URL]);
    expect(process.env.CRON_SECRET).toBe(PROD_SECRET);
  });
});

describe('central gate (src/proxy.ts) isolates itself, even without the instrumentation hook', () => {
  const { NextRequest } = require('next/server') as typeof import('next/server');
  const withBearer = (path: string, s: string) => new NextRequest(`https://p.test${path}`, { headers: { authorization: `Bearer ${s}` } });

  test('Preview: the production secret opens no debug/admin/ops surface (hidden as not configured)', () => {
    setEnv(sharedPreviewEnv());
    const { proxy } = require('@/proxy') as typeof import('@/proxy');
    for (const p of ['/api/debug/cron-status', '/api/cache-stats', '/api/subscribers', '/api/analytics/summary']) {
      expect(proxy(withBearer(p, PROD_SECRET)).status).toBe(404);
    }
  });

  test('Preview: only the preview secret passes', () => {
    setEnv({ ...sharedPreviewEnv(), PREVIEW_CRON_SECRET: PREVIEW_SECRET });
    const { proxy } = require('@/proxy') as typeof import('@/proxy');
    expect(proxy(withBearer('/api/debug/cron-status', PREVIEW_SECRET)).status).toBe(200);
    expect(proxy(withBearer('/api/debug/cron-status', PROD_SECRET)).status).toBe(401);
  });

  test('Production: the gate keeps accepting its own secret', () => {
    setEnv({ VERCEL_ENV: 'production', CRON_SECRET: PROD_SECRET });
    const { proxy } = require('@/proxy') as typeof import('@/proxy');
    expect(proxy(withBearer('/api/debug/cron-status', PROD_SECRET)).status).toBe(200);
  });
});

describe('build-time isolation (next.config.ts)', () => {
  test('loading the Next config on a Preview build strips shared credentials before prerendering', () => {
    setEnv(sharedPreviewEnv());
    require('../../../next.config');
    for (const n of ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'KV_URL', 'REDIS_URL', 'CRON_SECRET', 'FOOTBALL_API_KEY']) {
      expect(process.env[n]).toBeUndefined();
    }
  });

  test('a production build keeps its variables', () => {
    setEnv({ VERCEL_ENV: 'production', KV_REST_API_URL: PROD_URL, KV_REST_API_TOKEN: PROD_TOKEN });
    require('../../../next.config');
    expect(process.env.KV_REST_API_URL).toBe(PROD_URL);
  });
});

describe('commercial services on Preview', () => {
  const { commercialConfigFromEnv, configuredCategories } = require('@/lib/consent') as typeof import('@/lib/consent');
  const prodIds = {
    NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-PRODSENTINEL',
    NEXT_PUBLIC_ADS_ENABLED: 'true',
    NEXT_PUBLIC_ADSENSE_ID: 'ca-pub-0000000000000000',
    NEXT_PUBLIC_ONESIGNAL_APP_ID: 'onesignal-sentinel',
  };

  test('production ids shared with Preview load nothing there (no category to consent to)', () => {
    const cfg = commercialConfigFromEnv({ VERCEL_ENV: 'preview', ...prodIds });
    expect(cfg).toEqual({ gaMeasurementId: null, adsenseClientId: null, oneSignalAppId: null });
    expect(configuredCategories(cfg)).toEqual([]);
  });

  test('a dedicated preview analytics property is the only service Preview can enable', () => {
    const cfg = commercialConfigFromEnv({ VERCEL_ENV: 'preview', ...prodIds, NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID: 'G-TESTPROPERTY' });
    expect(cfg).toEqual({ gaMeasurementId: 'G-TESTPROPERTY', adsenseClientId: null, oneSignalAppId: null });
  });

  test('production keeps its configured services', () => {
    const cfg = commercialConfigFromEnv({ VERCEL_ENV: 'production', ...prodIds });
    expect(cfg.gaMeasurementId).toBe('G-PRODSENTINEL');
    expect(cfg.adsenseClientId).toBe('ca-pub-0000000000000000');
  });
});

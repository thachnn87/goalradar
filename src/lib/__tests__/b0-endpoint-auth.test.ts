/**
 * Batch 0 — endpoint authentication: helper, central proxy gate, cron helpers.
 * Fail-closed behaviour, header-only secrets, allowed vs denied requests.
 */
import { NextRequest } from 'next/server';
import {
  authorizeRequest,
  basicPassword,
  bearerToken,
  configuredSecrets,
  safeEqual,
  scopeForPath,
} from '@/lib/endpoint-auth';
import { proxy, config as proxyConfig } from '@/proxy';
import { isAuthorizedCronRequest, isAuthorizedExternalRequest } from '@/lib/refresh';

const ENV_KEYS = ['CRON_SECRET', 'ADMIN_SECRET', 'DEBUG_TOKEN', 'CRON_ALLOW_QUERY_SECRET'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  jest.restoreAllMocks();
});

const req = (url: string, headers: Record<string, string> = {}) =>
  new NextRequest(new URL(url, 'https://www.goalradar.org'), { headers });
const basic = (pw: string) => `Basic ${Buffer.from(`admin:${pw}`).toString('base64')}`;

describe('endpoint-auth helpers', () => {
  test('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', 'a')).toBe(false);
  });

  test('bearer and basic parsing', () => {
    expect(bearerToken('Bearer tok_123')).toBe('tok_123');
    expect(bearerToken('bearer tok')).toBe('tok');
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken(null)).toBeNull();
    expect(basicPassword(basic('pw:with:colons'))).toBe('pw:with:colons');
    expect(basicPassword('Basic !!!')).toBeNull();
  });

  test('fails closed when no secret is configured (even in development)', () => {
    const r = authorizeRequest(req('/api/debug/kv', { authorization: 'Bearer anything' }), 'debug', {
      env: { NODE_ENV: 'development' },
    });
    expect(r).toEqual({ ok: false, reason: 'not_configured' });
  });

  test('empty-string secrets count as not configured', () => {
    expect(configuredSecrets('cron', { CRON_SECRET: '' })).toEqual([]);
  });

  test('debug scope accepts any operator secret via Bearer', () => {
    const env = { CRON_SECRET: 'c-secret', DEBUG_TOKEN: 'd-token' };
    expect(authorizeRequest(req('/x', { authorization: 'Bearer c-secret' }), 'debug', { env }).ok).toBe(true);
    expect(authorizeRequest(req('/x', { authorization: 'Bearer d-token' }), 'debug', { env }).ok).toBe(true);
    expect(authorizeRequest(req('/x', { authorization: 'Bearer wrong' }), 'debug', { env })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(authorizeRequest(req('/x'), 'debug', { env })).toEqual({ ok: false, reason: 'missing' });
  });

  test('admin scope accepts ADMIN_SECRET only; Basic only when allowed', () => {
    const env = { ADMIN_SECRET: 'a-secret', CRON_SECRET: 'c-secret' };
    expect(authorizeRequest(req('/x', { authorization: 'Bearer c-secret' }), 'admin', { env }).ok).toBe(false);
    expect(authorizeRequest(req('/x', { authorization: basic('a-secret') }), 'admin', { env }).ok).toBe(false);
    expect(
      authorizeRequest(req('/x', { authorization: basic('a-secret') }), 'admin', { env, allowBasic: true }).ok,
    ).toBe(true);
  });

  test('query secrets are rejected unless the cron opt-in is set', () => {
    const env = { CRON_SECRET: 'c-secret' };
    expect(authorizeRequest(req('/api/cron/orchestrator?secret=c-secret'), 'cron', { env }).ok).toBe(false);
    expect(
      authorizeRequest(req('/api/cron/orchestrator?secret=c-secret'), 'cron', {
        env: { ...env, CRON_ALLOW_QUERY_SECRET: 'true' },
      }).ok,
    ).toBe(true);
    // the opt-in never applies to debug/admin scopes
    expect(
      authorizeRequest(req('/api/debug/kv?secret=c-secret'), 'debug', {
        env: { ...env, CRON_ALLOW_QUERY_SECRET: 'true' },
      }).ok,
    ).toBe(false);
  });

  test('scopeForPath: protected vs public', () => {
    expect(scopeForPath('/admin')).toBe('admin');
    expect(scopeForPath('/admin/performance')).toBe('admin');
    expect(scopeForPath('/api/debug/kv')).toBe('debug');
    expect(scopeForPath('/api/analytics/summary')).toBe('admin');
    expect(scopeForPath('/api/newsletter/admin')).toBe('debug');
    expect(scopeForPath('/api/subscribers')).toBe('debug');
    for (const p of ['/', '/live', '/api/live-score/1', '/api/newsletter/subscribe', '/api/cron/orchestrator', '/administrator']) {
      expect(scopeForPath(p)).toBeNull();
    }
  });
});

describe('proxy gate', () => {
  test('matcher covers every protected prefix', () => {
    expect(proxyConfig.matcher).toEqual(
      expect.arrayContaining(['/admin/:path*', '/api/debug/:path*', '/api/analytics/:path*']),
    );
  });

  test('unconfigured surface → 404 (hidden)', () => {
    const res = proxy(req('/api/debug/kv', { authorization: 'Bearer x' }));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
  });

  test('debug API: denied without / with wrong Bearer, allowed with correct Bearer', () => {
    process.env.CRON_SECRET = 'c-secret';
    expect(proxy(req('/api/debug/live-telemetry')).status).toBe(401);
    expect(proxy(req('/api/debug/live-telemetry', { authorization: 'Bearer nope' })).status).toBe(401);
    expect(proxy(req('/api/debug/live-telemetry?secret=c-secret')).status).toBe(401);
    const ok = proxy(req('/api/debug/live-telemetry', { authorization: 'Bearer c-secret' }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('x-middleware-next')).toBe('1');
  });

  test('admin page: Basic challenge, then allowed with ADMIN_SECRET', () => {
    process.env.ADMIN_SECRET = 'a-secret';
    const denied = proxy(req('/admin/performance'));
    expect(denied.status).toBe(401);
    expect(denied.headers.get('www-authenticate')).toMatch(/^Basic/);
    expect(proxy(req('/admin/performance', { authorization: basic('a-secret') })).status).toBe(200);
  });

  test('analytics summary requires ADMIN_SECRET, not CRON_SECRET', () => {
    process.env.CRON_SECRET = 'c-secret';
    process.env.ADMIN_SECRET = 'a-secret';
    expect(proxy(req('/api/analytics/summary', { authorization: 'Bearer c-secret' })).status).toBe(401);
    expect(proxy(req('/api/analytics/summary', { authorization: 'Bearer a-secret' })).status).toBe(200);
  });

  test('public paths pass through untouched', () => {
    expect(proxy(req('/live')).status).toBe(200);
    expect(proxy(req('/api/live-score/123')).status).toBe(200);
  });
});

describe('cron helpers (refresh.ts)', () => {
  test('fail closed without CRON_SECRET', () => {
    expect(isAuthorizedCronRequest('Bearer x')).toBe(false);
    expect(isAuthorizedExternalRequest(req('/api/cron/orchestrator', { authorization: 'Bearer x' }))).toBe(false);
  });

  test('header accepted; query rejected by default; opt-in honoured only for external', () => {
    process.env.CRON_SECRET = 'c-secret';
    expect(isAuthorizedCronRequest('Bearer c-secret')).toBe(true);
    expect(isAuthorizedCronRequest('Bearer wrong')).toBe(false);
    expect(isAuthorizedExternalRequest(req('/api/cron/orchestrator', { authorization: 'Bearer c-secret' }))).toBe(true);
    expect(isAuthorizedExternalRequest(req('/api/cron/orchestrator?secret=c-secret'))).toBe(false);
    process.env.CRON_ALLOW_QUERY_SECRET = 'true';
    expect(isAuthorizedExternalRequest(req('/api/cron/orchestrator?secret=c-secret'))).toBe(true);
  });
});

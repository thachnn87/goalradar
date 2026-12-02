/**
 * Batch 6 — Preview isolation guards: preview cron is off by default and can
 * only write to a KV database explicitly marked "preview".
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});

import type { FakeKv } from './helpers/fake-kv';
import { NextRequest } from 'next/server';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { cronEnvironmentGate, KV_ENV_MARKER_KEY } = require('@/lib/env-guard') as typeof import('@/lib/env-guard');

const KV = { KV_REST_API_URL: 'https://fake-kv.test', KV_REST_API_TOKEN: 'fake-token' };

describe('cronEnvironmentGate', () => {
  test('production and local runs pass without any marker', async () => {
    expect(await cronEnvironmentGate({ VERCEL_ENV: 'production', ...KV }, async () => null)).toEqual({ ok: true });
    expect(await cronEnvironmentGate({}, async () => null)).toEqual({ ok: true });
  });

  test('preview: off by default', async () => {
    const read = jest.fn(async () => 'preview');
    expect(await cronEnvironmentGate({ VERCEL_ENV: 'preview', ...KV }, read)).toEqual({ ok: false, reason: 'preview_cron_disabled' });
    expect(read).not.toHaveBeenCalled();
  });

  test('preview enabled: refuses a database that is not marked preview (e.g. production KV)', async () => {
    const env = { VERCEL_ENV: 'preview', PREVIEW_CRON_ENABLED: 'true', ...KV };
    expect(await cronEnvironmentGate(env, async () => null)).toEqual({ ok: false, reason: 'kv_not_marked_preview' });
    expect(await cronEnvironmentGate(env, async () => 'production')).toEqual({ ok: false, reason: 'kv_not_marked_preview' });
    expect(await cronEnvironmentGate(env, async () => { throw new Error('down'); })).toEqual({ ok: false, reason: 'kv_unavailable' });
    expect(await cronEnvironmentGate({ VERCEL_ENV: 'preview', PREVIEW_CRON_ENABLED: 'true' }, async () => 'preview'))
      .toEqual({ ok: false, reason: 'kv_unavailable' });
    expect(await cronEnvironmentGate(env, async () => 'preview')).toEqual({ ok: true });
  });
});

describe('cron routes on a Preview deployment', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    kv.reset();
    Object.assign(process.env, { ...KV, CRON_SECRET: 'test-cron-secret', VERCEL_ENV: 'preview' });
    delete process.env.PREVIEW_CRON_ENABLED;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env = { ...saved };
    jest.restoreAllMocks();
  });
  const req = (path: string) =>
    new NextRequest(new URL(path, 'https://preview.example.vercel.app'), { headers: { authorization: 'Bearer test-cron-secret' } });

  test('orchestrator: skipped before any lock or KV write; production KV (no marker) is never written', async () => {
    const { GET } = require('@/app/api/cron/orchestrator/route');
    const off = await GET(req('/api/cron/orchestrator'));
    expect(await off.json()).toMatchObject({ outcome: 'SKIPPED', reason: 'preview_cron_disabled' });
    expect(kv.set).not.toHaveBeenCalled();

    process.env.PREVIEW_CRON_ENABLED = 'true';
    const unmarked = await GET(req('/api/cron/orchestrator'));
    expect(await unmarked.json()).toMatchObject({ outcome: 'SKIPPED', reason: 'kv_not_marked_preview' });
    expect(kv.set).not.toHaveBeenCalled();
    expect(kv.get.mock.calls.map((c) => c[0])).toEqual([KV_ENV_MARKER_KEY]);
  });

  test('repair-enrichment is gated the same way', async () => {
    const { GET } = require('@/app/api/cron/repair-enrichment/route');
    const res = await GET(req('/api/cron/repair-enrichment'));
    expect(await res.json()).toMatchObject({ outcome: 'SKIPPED', reason: 'preview_cron_disabled' });
    expect(kv.set).not.toHaveBeenCalled();
  });

  test('every cron route imports and calls the gate', () => {
    const { readdirSync, readFileSync } = require('fs') as typeof import('fs');
    const { join } = require('path') as typeof import('path');
    const dir = join(process.cwd(), 'src', 'app', 'api', 'cron');
    for (const job of readdirSync(dir)) {
      const src = readFileSync(join(dir, job, 'route.ts'), 'utf8');
      expect(src).toMatch(/const envGate = await cronEnvironmentGate\(\);/);
    }
  });
});

describe('preview deployments are never indexable', () => {
  const load = () => {
    let cfg: { headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> } = {};
    jest.isolateModules(() => { cfg = require('../../../next.config').nextConfig; });
    return cfg;
  };
  afterEach(() => { delete process.env.VERCEL_ENV; });

  test('VERCEL_ENV=preview adds X-Robots-Tag noindex on every path; production does not', async () => {
    process.env.VERCEL_ENV = 'preview';
    const preview = await load().headers!();
    expect(preview).toContainEqual({ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] });
    process.env.VERCEL_ENV = 'production';
    const prod = await load().headers!();
    expect(prod.some((h) => h.headers.some((x) => x.key === 'X-Robots-Tag'))).toBe(false);
  });
});

/**
 * Recovery 2026-11-30 — scheduler safety net.
 *
 * GitHub disabled every scheduled workflow on 2026-11-07/08 ("disabled_inactivity":
 * 60 days without a commit on the default branch) and delivered the every-15-minutes schedule
 * only every ~6 h before that. vercel.json therefore carries one daily Vercel Cron
 * run of the orchestrator as a floor. Vercel Hobby accepts at most one run per day
 * per job; Vercel Cron authenticates with `Authorization: Bearer $CRON_SECRET`,
 * which the fail-closed cron scope accepts, and never runs on Preview deployments.
 */
import fs from 'fs';
import path from 'path';
import { scopeForPath, authorizeRequest } from '@/lib/endpoint-auth';

const cfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8')) as {
  crons?: { path: string; schedule: string }[];
};

describe('vercel.json daily safety-net cron', () => {
  test('exactly one cron: the orchestrator', () => {
    expect(cfg.crons).toHaveLength(1);
    expect(cfg.crons?.[0].path).toBe('/api/cron/orchestrator');
  });

  test('schedule is at most once per day (Vercel Hobby limit)', () => {
    const [min, hour, dom, mon, dow] = (cfg.crons?.[0].schedule ?? '').split(/\s+/);
    expect(min).toMatch(/^\d{1,2}$/);
    expect(hour).toMatch(/^\d{1,2}$/);
    expect([dom, mon, dow]).toEqual(['*', '*', '*']);
  });

  test('the orchestrator checks the cron scope, which accepts the Bearer header Vercel Cron sends', () => {
    // Cron routes authenticate in the handler (not the proxy gate).
    expect(scopeForPath('/api/cron/orchestrator')).toBeNull();
    const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/cron/orchestrator/route.ts'), 'utf8');
    expect(route).toMatch(/if \(!isAuthorizedExternalRequest\(req\)\)/);
    const env = { CRON_SECRET: 'cron-sentinel-value' };
    const ok = authorizeRequest(
      { headers: { get: (n: string) => (n === 'authorization' ? 'Bearer cron-sentinel-value' : null) }, url: 'https://example.test/api/cron/orchestrator' },
      'cron', { env },
    );
    expect(ok.ok).toBe(true);
    const anon = authorizeRequest(
      { headers: { get: () => null }, url: 'https://example.test/api/cron/orchestrator' },
      'cron', { env },
    );
    expect(anon.ok).toBe(false);
  });
});

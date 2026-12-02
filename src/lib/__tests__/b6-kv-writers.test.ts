/**
 * B6.3 preparation — inventory of every module that writes to KV.
 *
 * Preview isolation for page traffic is configuration-only (a Preview
 * deployment must have its own Upstash database). Cron writers are also
 * code-gated (`cronEnvironmentGate`). This test pins the list of writers so a
 * new write path fails CI until it is classified in
 * docs/reports/goalradar-rebaseline/B6-PREVIEW-ISOLATION-READINESS.md.
 */
import { execSync } from 'child_process';
import { readFileSync } from 'fs';

type WriterClass = 'request-path' | 'cron-gated' | 'protected-ops' | 'shared-lib';

/** path → how Preview reaches it. */
const KV_WRITERS: Record<string, WriterClass> = {
  // Page / public API request paths (isolation = dedicated Preview database)
  'src/app/sitemap.ts': 'request-path',
  'src/app/api/newsletter/subscribe/route.ts': 'request-path',
  'src/app/api/push/opt-in/route.ts': 'request-path',
  // Shared libraries reachable from pages and from cron/ops routes
  'src/lib/kv-cache.ts': 'shared-lib',
  'src/lib/match-snapshot.ts': 'shared-lib',
  'src/lib/authority-cache.ts': 'shared-lib',
  'src/lib/authority-telemetry.ts': 'shared-lib',
  'src/lib/confidence-history.ts': 'shared-lib',
  'src/lib/af-id-map.ts': 'shared-lib',
  'src/lib/espn-id-map.ts': 'shared-lib',
  'src/lib/match-identity.ts': 'shared-lib',
  'src/lib/rate-safe.ts': 'shared-lib',
  'src/lib/refresh.ts': 'shared-lib',
  'src/lib/cron-recorder.ts': 'shared-lib',
  'src/lib/revalidation.ts': 'shared-lib',
  // Scheduled ingest (preview: SKIPPED unless enabled and KV marked "preview")
  'src/app/api/cron/repair-enrichment/route.ts': 'cron-gated',
  'src/lib/cron-run-lock.ts': 'cron-gated',
  'src/lib/health-archive.ts': 'cron-gated',
  'src/lib/repair-history.ts': 'cron-gated',
  'src/lib/prewarm/worldcup.ts': 'cron-gated',
  // Protected operator routes (debug scope, Bearer only)
  'src/app/api/debug/data18c1-repair-test/route.ts': 'protected-ops',
  'src/app/api/debug/data18c2-bulk-repair/route.ts': 'protected-ops',
  'src/app/api/debug/data18d2-simulation/route.ts': 'protected-ops',
  'src/app/api/debug/integrity-repair/route.ts': 'protected-ops',
  'src/app/api/debug/kv/route.ts': 'protected-ops',
  'src/app/api/debug/purge-match-snapshot/route.ts': 'protected-ops',
};

const WRITE = /\b(kv|redis|client|pipe|p|tx|multi)\.(set|setex|setnx|mset|hset|hmset|hincrby|hdel|del|unlink|incr|incrby|decr|expire|pexpire|lpush|rpush|ltrim|lrem|sadd|srem|zadd|zrem|zremrangebyscore|eval|evalsha|getdel|getset|append|rename|xadd|publish)\(/;

test('every KV-writing module is classified for Preview isolation', () => {
  const files = execSync('git ls-files src', { encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('__tests__'))
    .filter((f) => WRITE.test(readFileSync(f, 'utf8')));
  expect(files.sort()).toEqual(Object.keys(KV_WRITERS).sort());
});

test('every cron route evaluates the Preview gate before its first KV write', () => {
  const routes = execSync('git ls-files src/app/api/cron', { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('route.ts'));
  for (const r of routes) {
    const src = readFileSync(r, 'utf8');
    const handler = src.slice(src.search(/export async function (GET|POST)/));
    const gate = handler.indexOf('cronEnvironmentGate(');
    expect(gate).toBeGreaterThan(-1);
    for (const marker of ['acquireRunLock(', 'recordCronRun(', 'kv.set(', 'kv.del(']) {
      const at = handler.indexOf(marker);
      if (at !== -1) expect(at).toBeGreaterThan(gate);
    }
  }
});

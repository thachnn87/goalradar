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
      PREVIEW_KV_REST_API_URL: 'https://preview.example.test',
      PREVIEW_KV_REST_API_TOKEN: 'preview-sentinel-token',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--confirm-host must equal');
  });
});

#!/usr/bin/env node
/**
 * Seed a DEDICATED Preview Upstash database with labelled fixture data.
 *
 * Input: the KV file written by the local harness after a fixture ingest
 *   node scripts/dev/e2e-local.mjs <workDir> build
 *   node scripts/dev/e2e-local.mjs <workDir> ingest 1
 * (teams are fictional "… (fixture)" teams; no provider is ever contacted).
 *
 * Usage (owner, on their own machine):
 *   node scripts/dev/seed-preview-kv.mjs <workDir>/kv.json                     # dry run: key names + count only
 *   node scripts/dev/seed-preview-kv.mjs <workDir>/kv.json --apply --confirm-host <preview-db-host>
 *
 * Credentials come ONLY from PREVIEW_KV_REST_API_URL / PREVIEW_KV_REST_API_TOKEN
 * in the environment (set them with a hidden prompt; never on the command line).
 * Guards: refuses to run when KV_REST_API_URL (the production variable name) is
 * set to the same host; refuses unless --confirm-host equals the URL host; only
 * goalradar data keys are written (no locks, rate-safe, cron or audit keys); every
 * key gets a TTL (≤ 7 days). Values and the token are never printed.
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const apply = args.includes('--apply');
const confirmHost = (() => { const i = args.indexOf('--confirm-host'); return i >= 0 ? args[i + 1] : undefined; })();

const MAX_TTL_SEC = 7 * 86_400;
const DATA_PREFIX = 'goalradar:/';                  // provider-shaped feeds: goalradar:/competitions/…, goalradar:/matches…
const EXTRA_DATA = [/^goalradar:dr:/, /^goalradar:live:/, /^goalradar:team:/];
const NEVER = [/lock/i, /rate-?safe/i, /cron/i, /audit/i, /prewarm/i, /endpoint-block/i, /stats?:/i];

export function selectEntries(raw, nowMs = Date.now()) {
  const out = [];
  for (const [key, e] of raw) {
    if (!e || e.t !== 'string' || typeof e.v !== 'string') continue;
    if (!(key.startsWith(DATA_PREFIX) || EXTRA_DATA.some((r) => r.test(key)))) continue;
    if (NEVER.some((r) => r.test(key))) continue;
    if (e.exp && e.exp <= nowMs) continue;
    const ttl = e.exp ? Math.min(MAX_TTL_SEC, Math.ceil((e.exp - nowMs) / 1000)) : MAX_TTL_SEC;
    out.push({ key, value: e.v, ttl });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export function checkTarget(env, confirm) {
  const url = env.PREVIEW_KV_REST_API_URL;
  const token = env.PREVIEW_KV_REST_API_TOKEN;
  if (!url || !token) return { ok: false, reason: 'PREVIEW_KV_REST_API_URL and PREVIEW_KV_REST_API_TOKEN must be set' };
  let host;
  try { host = new URL(url).host; } catch { return { ok: false, reason: 'PREVIEW_KV_REST_API_URL is not a URL' }; }
  if (env.KV_REST_API_URL) {
    try { if (new URL(env.KV_REST_API_URL).host === host) return { ok: false, reason: 'target equals KV_REST_API_URL (production variable name) — refusing' }; } catch { /* ignore */ }
  }
  if (confirm !== host) return { ok: false, reason: '--confirm-host must equal the Preview database host' };
  return { ok: true, url, token, host };
}

async function main() {
  if (!file) { console.error('usage: seed-preview-kv.mjs <kv.json> [--apply --confirm-host <host>]'); process.exit(2); }
  const entries = selectEntries(JSON.parse(readFileSync(file, 'utf8')));
  console.log(`fixture data keys: ${entries.length}`);
  for (const e of entries) console.log(`  ${e.key}  (ttl ${e.ttl}s)`);
  if (!apply) { console.log('dry run — nothing written. Add --apply --confirm-host <preview-db-host> to write.'); return; }
  const t = checkTarget(process.env, confirmHost);
  if (!t.ok) { console.error(`refused: ${t.reason}`); process.exit(1); }
  // 2026-12-02: write only into a database the owner has marked goalradar:env = "preview".
  // Production never carries the marker (no code on `main` or the branch writes it),
  // so this check also refuses the production database.
  let marker;
  try {
    const markerRes = await fetch(t.url.replace(/\/$/, ''), {
      method: 'POST',
      headers: { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(['GET', 'goalradar:env']),
      signal: AbortSignal.timeout(5000),
    });
    if (!markerRes.ok) {
      console.error(`refused: the target database could not be verified (HTTP ${markerRes.status}) — nothing written`);
      process.exit(1);
    }
    marker = (await markerRes.json())?.result;
  } catch {
    console.error('refused: the target database could not be verified (unreachable or timed out) — nothing written');
    process.exit(1);
  }
  if (marker !== 'preview') {
    console.error('refused: the target database does not carry goalradar:env = "preview" — set the marker first (guide step B3)');
    process.exit(1);
  }
  const BATCH = 50;
  for (let i = 0; i < entries.length; i += BATCH) {
    const body = entries.slice(i, i + BATCH).map((e) => ['SET', e.key, e.value, 'EX', String(e.ttl)]);
    const res = await fetch(`${t.url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST',
      headers: { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) { console.error(`write failed: HTTP ${res.status}`); process.exit(1); }
  }
  console.log(`wrote ${entries.length} fixture keys to ${t.host}`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/dev/seed-preview-kv.mjs')) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
}

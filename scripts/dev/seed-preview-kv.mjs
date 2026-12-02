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
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const apply = args.includes('--apply');
// --check: run every target guard (allowlist, marker, size) against the database and stop — zero writes.
const checkOnly = args.includes('--check');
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

// 2026-12-02: exact allowlist of the dedicated Preview database (goalradar-preview-kv,
// separate Upstash account, us-east-1), pinned as the SHA-256 of its REST hostname so
// the hostname itself is not published. Any other host, the production database
// included, is refused even if it carries the marker.
export const PREVIEW_HOST_SHA256 = new Set([
  '776779142164425c141af6fc803e9d4dd6d676403f87ce43c4fa374526083547',
]);
// A dedicated Preview database holds the fixture keys, the marker and a few runtime
// keys. A much larger database is not the Preview database (defence in depth).
export const MAX_PREEXISTING_KEYS = 1000;

export const sha256Hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const isLoopback = (hostname) => hostname === '127.0.0.1' || hostname === '[::1]' || hostname === 'localhost';

/** Deterministic hostname: WHATWG URL already lower-cases and punycodes; strip one trailing dot. */
export const normalizeHostname = (hostname) => String(hostname).toLowerCase().replace(/\.$/, '');

/** The fingerprint covers the normalized hostname only — never scheme, port, path or query. */
export function isAllowlistedHost(hostname, allowlist = PREVIEW_HOST_SHA256) {
  return allowlist.has(sha256Hex(normalizeHostname(hostname)));
}

export function checkTarget(env, confirm, allowlist = PREVIEW_HOST_SHA256) {
  const url = env.PREVIEW_KV_REST_API_URL;
  const token = env.PREVIEW_KV_REST_API_TOKEN;
  if (!url || !token) return { ok: false, reason: 'PREVIEW_KV_REST_API_URL and PREVIEW_KV_REST_API_TOKEN must be set' };
  let parsed;
  try { parsed = new URL(url); } catch { return { ok: false, reason: 'PREVIEW_KV_REST_API_URL is not a URL' }; }
  if (parsed.username || parsed.password) return { ok: false, reason: 'the Preview database URL must not embed credentials' };
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) return { ok: false, reason: 'the Preview database URL must be a bare origin (no path, query or fragment)' };
  const hostname = normalizeHostname(parsed.hostname);
  if (env.KV_REST_API_URL) {
    try { if (normalizeHostname(new URL(env.KV_REST_API_URL).hostname) === hostname) return { ok: false, reason: 'target equals KV_REST_API_URL (production variable name) — refusing' }; } catch { /* ignore */ }
  }
  // Tests run against a 127.0.0.1 stand-in; loopback can never be an Upstash database.
  const loopbackTest = env.GOALRADAR_SEED_LOOPBACK_TEST === '1' && isLoopback(parsed.hostname) && parsed.protocol === 'http:';
  let origin;
  if (loopbackTest) {
    origin = `http://${parsed.host}`;
  } else {
    if (parsed.protocol !== 'https:') return { ok: false, reason: 'the Preview database URL must use https' };
    if (parsed.port && parsed.port !== '443') return { ok: false, reason: 'the Preview database URL must use the default https port' };
    if (!isAllowlistedHost(hostname, allowlist)) return { ok: false, reason: 'target is not the allowlisted Preview database (goalradar-preview-kv) — refusing' };
    origin = `https://${hostname}`;
  }
  const expectedConfirm = loopbackTest ? parsed.host : hostname;
  if (normalizeHostname(confirm ?? '') !== expectedConfirm) return { ok: false, reason: '--confirm-host must equal the Preview database host' };
  // Requests always go to the normalized origin; nothing from the raw URL is reused.
  return { ok: true, url: origin, token, host: expectedConfirm };
}

async function main() {
  if (!file) { console.error('usage: seed-preview-kv.mjs <kv.json> [--apply --confirm-host <host>]'); process.exit(2); }
  const entries = selectEntries(JSON.parse(readFileSync(file, 'utf8')));
  console.log(`fixture data keys: ${entries.length}`);
  for (const e of entries) console.log(`  ${e.key}  (ttl ${e.ttl}s)`);
  if (!apply && !checkOnly) { console.log('dry run — nothing written. Add --apply --confirm-host <preview-db-host> to write.'); return; }
  if (apply && checkOnly) { console.error('refused: use either --check or --apply'); process.exit(2); }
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
  let size;
  try {
    const sizeRes = await fetch(t.url.replace(/\/$/, ''), {
      method: 'POST',
      headers: { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(['DBSIZE']),
      signal: AbortSignal.timeout(5000),
    });
    size = sizeRes.ok ? (await sizeRes.json())?.result : undefined;
  } catch { size = undefined; }
  if (typeof size !== 'number' || size > MAX_PREEXISTING_KEYS) {
    console.error(`refused: unexpected database size (${typeof size === 'number' ? size : 'unknown'} keys) — not the dedicated Preview database; nothing written`);
    process.exit(1);
  }
  if (checkOnly) {
    console.log(`check passed: target is the allowlisted Preview database; marker preview; ${size} existing keys (limit ${MAX_PREEXISTING_KEYS}); would write ${entries.length} keys — nothing written`);
    return;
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
    const results = await res.json().catch(() => null);
    if (!Array.isArray(results) || results.some((x) => !x || x.error !== undefined)) { console.error('write failed: the database reported an error for at least one key'); process.exit(1); }
  }
  console.log(`wrote ${entries.length} fixture keys to the allowlisted Preview database`);

  // Read-back (no writes): marker still "preview", every written key present with a TTL.
  const verifyBody = [['GET', 'goalradar:env'], ['DBSIZE'], ...entries.map((e) => ['TTL', e.key])];
  const vr = await fetch(`${t.url}/pipeline`, {
    method: 'POST',
    headers: { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(verifyBody),
    signal: AbortSignal.timeout(10000),
  });
  const vres = vr.ok ? await vr.json().catch(() => null) : null;
  if (!Array.isArray(vres) || vres.length !== verifyBody.length) { console.error('verify failed: could not read back the written keys'); process.exit(1); }
  const markerAfter = vres[0]?.result;
  const sizeAfter = vres[1]?.result;
  const ttls = vres.slice(2).map((x) => x?.result);
  const withTtl = ttls.filter((n) => typeof n === 'number' && n > 0).length;
  const missing = ttls.filter((n) => n === -2).length;
  const noExpiry = ttls.filter((n) => n === -1).length;
  console.log(`verify: marker ${markerAfter === 'preview' ? 'preview' : 'NOT preview'}; keys in database ${sizeAfter}; written keys with TTL ${withTtl}/${entries.length}; missing ${missing}; without expiry ${noExpiry}; max TTL ${Math.max(0, ...ttls.filter((n) => typeof n === 'number'))}s`);
  if (markerAfter !== 'preview' || withTtl !== entries.length) process.exit(1);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/dev/seed-preview-kv.mjs')) {
  main().catch(() => { console.error('failed: unexpected error — nothing more written (details suppressed to keep credentials out of logs)'); process.exit(1); });
}

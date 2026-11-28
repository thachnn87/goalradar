#!/usr/bin/env node
/**
 * P0 (2026-11-28) — owner-run, read-only check after rotating CRON_SECRET.
 *
 * Usage (owner's own shell; values come from the password manager into the
 * environment, never typed on the command line or pasted anywhere):
 *   node scripts/post-rotation-check.mjs [baseUrl] [--skip-freshness]
 *   (default base https://www.goalradar.org; Node.js 18 or newer)
 *
 * Environment:
 *   CRON_SECRET      new value   (required for the authenticated check)
 *   OLD_CRON_SECRET  old value   (optional; must now be rejected)
 *
 * --skip-freshness  omit scheduled-job freshness (use right after rotation,
 *                   while the GitHub workflows are still disabled)
 *
 * Only GET requests. Secrets travel only in `Authorization: Bearer` headers,
 * never in URLs, and are never printed. Exit 1 on any failed check.
 */

// Pages present both on `main` (current Production) and on the rebuild branch.
const PUBLIC_PAGES = ['/', '/live', '/standings', '/world-cup-2026', '/about'];
const PROTECTED = '/api/debug/cron-status';
const STALE_HOURS = { orchestrator: 2, 'health-archive': 2, 'drift-scan': 30, 'repair-enrichment': 30 };

function assertNoSecretInUrl(url, secrets) {
  for (const s of secrets) if (s && url.includes(s)) throw new Error('refusing to send a secret in a URL');
  if (/[?&](secret|token)=/i.test(url)) throw new Error('refusing to send a credential query parameter');
}

export async function runChecks({ base = 'https://www.goalradar.org', env = process.env, fetchImpl = globalThis.fetch, skipFreshness = false } = {}) {
  const origin = base.replace(/\/+$/, '');
  const secrets = [env.CRON_SECRET, env.OLD_CRON_SECRET].filter(Boolean);
  const results = [];
  const record = (name, ok, detail) => results.push({ name, ok, detail });

  if (typeof fetchImpl !== 'function' || typeof AbortSignal?.timeout !== 'function') {
    record('runtime', false, `Node.js 18 or newer is required (found ${process.version})`);
    return { base: origin, ok: false, results };
  }
  if (env.CRON_SECRET && env.OLD_CRON_SECRET && env.CRON_SECRET === env.OLD_CRON_SECRET) {
    record('new and old CRON_SECRET differ', false, 'the two values are identical — rotation not done or wrong value loaded');
    return { base: origin, ok: false, results };
  }

  async function get(path, bearer) {
    const url = origin + path;
    assertNoSecretInUrl(url, secrets);
    const headers = { 'Cache-Control': 'no-store' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    return fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  }

  for (const p of PUBLIC_PAGES) {
    try {
      const r = await get(p);
      record(`public ${p}`, r.status === 200, `HTTP ${r.status}`);
    } catch (e) { record(`public ${p}`, false, String(e.message)); }
  }

  try {
    const r = await get(PROTECTED);
    record('protected without credentials is rejected', r.status === 401 || r.status === 404, `HTTP ${r.status}`);
  } catch (e) { record('protected without credentials is rejected', false, String(e.message)); }

  if (!env.CRON_SECRET) {
    record('new CRON_SECRET accepted', false, 'CRON_SECRET not set in this shell — authenticated checks skipped');
  } else {
    try {
      const r = await get(PROTECTED, env.CRON_SECRET);
      record('new CRON_SECRET accepted', r.status === 200, `HTTP ${r.status}`);
      if (r.status === 200) {
        const body = await r.json().catch(() => null);
        const jobs = Array.isArray(body?.jobs) ? body.jobs : [];
        for (const [job, maxH] of Object.entries(STALE_HOURS)) {
          const j = jobs.find((x) => x?.job === job);
          if (!skipFreshness) {
            const last = j?.lastSuccess ?? null;
            const ageH = last ? (Date.now() - Date.parse(last)) / 3_600_000 : null;
            record(`freshness ${job}`, ageH !== null && ageH <= maxH, ageH === null ? 'no successful run recorded' : `${ageH.toFixed(1)} h since last success (limit ${maxH} h)`);
          }
          if (j?.triggerSource === 'queryparam') record(`trigger ${job}`, false, 'last run used a query-string secret — migrate that caller to a Bearer header');
        }
      }
    } catch (e) { record('new CRON_SECRET accepted', false, String(e.message)); }
  }

  if (env.OLD_CRON_SECRET) {
    try {
      const r = await get(PROTECTED, env.OLD_CRON_SECRET);
      record('old CRON_SECRET rejected', r.status === 401 || r.status === 404, `HTTP ${r.status}`);
    } catch (e) { record('old CRON_SECRET rejected', false, String(e.message)); }
  }

  const notes = [];
  if (!env.OLD_CRON_SECRET) notes.push('OLD_CRON_SECRET not set — rejection of the old value was not verified');
  if (skipFreshness) notes.push('job freshness skipped (--skip-freshness)');
  return { base: origin, ok: results.every((r) => r.ok), results, notes };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const args = process.argv.slice(2);
  const base = args.find((a) => !a.startsWith('--'));
  const summary = await runChecks({ base, skipFreshness: args.includes('--skip-freshness') });
  for (const r of summary.results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.detail}`);
  for (const n of summary.notes ?? []) console.log(`NOTE  ${n}`);
  console.log(summary.ok ? '✓ post-rotation check passed' : '✗ post-rotation check FAILED');
  process.exit(summary.ok ? 0 : 1);
}

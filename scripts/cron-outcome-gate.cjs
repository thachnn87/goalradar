#!/usr/bin/env node
/**
 * DEP-0 B2 — semantic gate for the orchestrator cron job.
 *
 * The GitHub job used to pass on any HTTP 200, but /api/cron/orchestrator
 * returns 200 for every completed run, including outcome FAILED. This gate
 * decides from the JSON `outcome` (ORCH-001 run outcome model,
 * src/lib/orchestrator-tasks.ts) instead.
 *
 *   HTTP | outcome  | condition                          | job
 *   200  | SUCCESS  |                                    | pass
 *   200  | PARTIAL  | criticalNotRefreshed is empty      | pass + ::warning:: (only non-critical tasks failed)
 *   200  | PARTIAL  | criticalNotRefreshed non-empty     | FAIL (league standings / today / live not refreshed)
 *   200  | FAILED   |                                    | FAIL
 *   200  | SKIPPED  | reason = lock_held                 | pass + ::notice:: (another run is active)
 *   503  | SKIPPED  | reason = lock_unavailable          | FAIL (KV unavailable / quota — nothing refreshes)
 *   any other combination, non-JSON body, missing outcome  | FAIL
 *
 * Usage: node scripts/cron-outcome-gate.cjs <httpCode> <responseFile>
 * No dependencies; runs on the GitHub-hosted runner's Node.
 */
'use strict';

const fs = require('fs');

/** Pure decision. Returns { pass, level, message }. */
function evaluate(httpCode, bodyText) {
  const code = String(httpCode);
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return { pass: false, level: 'error', message: `HTTP ${code}: response is not JSON` };
  }
  if (!body || typeof body !== 'object' || typeof body.outcome !== 'string') {
    return { pass: false, level: 'error', message: `HTTP ${code}: response has no outcome field` };
  }
  const { outcome, reason, runId } = body;
  const id = runId ? ` runId=${runId}` : '';
  const critical = Array.isArray(body.criticalNotRefreshed) ? body.criticalNotRefreshed : [];
  const failedTasks = Array.isArray(body.tasks)
    ? body.tasks.filter((t) => t && (t.status === 'FAILED' || t.status === 'DEGRADED')).map((t) => `${t.label}(${t.reason || t.status})`)
    : [];

  if (code === '200' && outcome === 'SUCCESS') {
    return { pass: true, level: 'notice', message: `SUCCESS${id}` };
  }
  if (code === '200' && outcome === 'PARTIAL') {
    if (critical.length === 0) {
      return { pass: true, level: 'warning', message: `PARTIAL${id} — non-critical tasks failed: ${failedTasks.join(', ') || 'see log'}` };
    }
    return { pass: false, level: 'error', message: `PARTIAL${id} — critical data NOT refreshed: ${critical.join(', ')}` };
  }
  if (code === '200' && outcome === 'FAILED') {
    return { pass: false, level: 'error', message: `FAILED${id} — ${failedTasks.join(', ') || reason || 'see log'}` };
  }
  if (code === '200' && outcome === 'SKIPPED' && reason === 'lock_held') {
    return { pass: true, level: 'notice', message: 'SKIPPED — another orchestrator run holds the lock' };
  }
  if (code === '503' && outcome === 'SKIPPED' && reason === 'lock_unavailable') {
    return { pass: false, level: 'error', message: 'SKIPPED — run lock unavailable (KV down or quota exhausted); nothing was refreshed' };
  }
  return { pass: false, level: 'error', message: `unexpected HTTP ${code} / outcome ${outcome}${reason ? ` / reason ${reason}` : ''}${id}` };
}

module.exports = { evaluate };

if (require.main === module) {
  const [code, file] = process.argv.slice(2);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { text = ''; }
  const r = evaluate(code, text);
  console.log(`::${r.level}::orchestrator ${r.message}`);
  process.exit(r.pass ? 0 : 1);
}

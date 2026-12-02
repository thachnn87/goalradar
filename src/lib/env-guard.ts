/**
 * Batch 6 (2026-11-26) — Preview/Production isolation guards for writers.
 *
 * Cron routes are the only provider callers and the main KV writers. On a
 * Vercel Preview deployment (VERCEL_ENV=preview) they:
 *   1. do nothing unless PREVIEW_CRON_ENABLED=true (scheduled jobs off by default);
 *   2. write only to a KV database that carries the marker
 *      `goalradar:env` = "preview" — set once by the owner in the DEDICATED
 *      preview Upstash database. A preview mistakenly configured with the
 *      production database finds no marker and refuses to write.
 * Production and local runs are unaffected (no marker needed). Fail closed.
 * See docs/reports/goalradar-rebaseline/B6-PREVIEW-ISOLATION-DESIGN.md.
 */
import { kv } from '@vercel/kv';

export const KV_ENV_MARKER_KEY = 'goalradar:env';
export const PREVIEW_MARKER_VALUE = 'preview';

export type CronGateResult =
  | { ok: true }
  | { ok: false; reason: 'preview_cron_disabled' | 'kv_not_marked_preview' | 'kv_unavailable' };

async function readMarker(): Promise<unknown> {
  return kv.get(KV_ENV_MARKER_KEY);
}

export async function cronEnvironmentGate(
  env: Record<string, string | undefined> = process.env,
  read: () => Promise<unknown> = readMarker,
): Promise<CronGateResult> {
  if (env.VERCEL_ENV !== 'preview') return { ok: true };
  if (env.PREVIEW_CRON_ENABLED !== 'true') return { ok: false, reason: 'preview_cron_disabled' };
  if (!env.KV_REST_API_URL || !env.KV_REST_API_TOKEN) return { ok: false, reason: 'kv_unavailable' };
  let marker: unknown;
  try {
    marker = await read();
  } catch {
    return { ok: false, reason: 'kv_unavailable' };
  }
  return marker === PREVIEW_MARKER_VALUE ? { ok: true } : { ok: false, reason: 'kv_not_marked_preview' };
}

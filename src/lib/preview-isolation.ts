/**
 * B6.3 (2026-11-27) — Preview isolation at the environment level.
 *
 * Observed configuration (Vercel project `goalradar-v2`, read-only, 2026-11-27):
 * the production Upstash variables are scoped to "All Environments" and every
 * secret and provider key to "Production and Preview". A Preview deployment
 * therefore receives production KV credentials, production endpoint secrets
 * and the production provider quota.
 *
 * Every KV reader/writer uses the `@vercel/kv` default client, which reads
 * `KV_REST_API_URL` / `KV_REST_API_TOKEN` lazily on first use, and every secret
 * is read from `process.env` at request time — so rewriting the environment
 * before any request decides what a Preview deployment can reach.
 *
 * On VERCEL_ENV=preview, every variable below is removed and re-populated only
 * from its `PREVIEW_`-prefixed counterpart (set in the Preview project). A
 * missing counterpart leaves the variable unset: KV disabled (keyless page
 * paths), protected endpoints fail closed, no provider calls.
 * Production and local runs are untouched.
 *
 * Called from next.config.ts (build + prerender workers inherit the
 * environment) and src/instrumentation.ts (server runtime, before any request).
 * Idempotent. Never logs values.
 */

type Env = Record<string, string | undefined>;

/** Shared (possibly production) KV connection variables — never mapped individually. */
export const SHARED_KV_VARS = [
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'KV_REST_API_READ_ONLY_TOKEN',
  'KV_URL',
  'REDIS_URL',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
] as const;

/** Server-side secrets / keys that Preview may only take from PREVIEW_<NAME>. */
export const ISOLATED_SECRETS = [
  'CRON_SECRET',
  'REVALIDATE_SECRET',
  'ADMIN_SECRET',
  'DEBUG_TOKEN',
  'INTERNAL_TOKEN',
  'FOOTBALL_API_KEY',
  'API_FOOTBALL_KEY',
  'POSTGRES_URL',
  'RESEND_API_KEY',
  'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
  'GOOGLE_SERVICE_ACCOUNT_EMAIL',
  'CRON_ALLOW_QUERY_SECRET',
  // 2026-12-02: alert webhook — a Preview must never post into the production channel.
  'SLACK_WEBHOOK_URL',
] as const;

export const PREVIEW_PREFIX = 'PREVIEW_';

export type PreviewKvMode = 'unchanged' | 'preview-database' | 'disabled';

export interface PreviewIsolationResult {
  kv: PreviewKvMode;
  /** Names (never values) of variables now taken from PREVIEW_* counterparts. */
  mapped: string[];
}

export function isPreview(env: Env): boolean {
  return env.VERCEL_ENV === 'preview';
}

/** Rewrite the environment for a Preview deployment. Mutates `env`. */
export function applyPreviewIsolation(env: Env = process.env): PreviewIsolationResult {
  if (!isPreview(env)) return { kv: 'unchanged', mapped: [] };

  const mapped: string[] = [];
  const kvUrl = env[`${PREVIEW_PREFIX}KV_REST_API_URL`];
  const kvToken = env[`${PREVIEW_PREFIX}KV_REST_API_TOKEN`];
  for (const name of SHARED_KV_VARS) delete env[name];
  let kv: PreviewKvMode = 'disabled';
  if (kvUrl && kvToken) {
    env.KV_REST_API_URL = kvUrl;
    env.KV_REST_API_TOKEN = kvToken;
    mapped.push('KV_REST_API_URL', 'KV_REST_API_TOKEN');
    kv = 'preview-database';
  }

  for (const name of ISOLATED_SECRETS) {
    const own = env[`${PREVIEW_PREFIX}${name}`];
    delete env[name];
    // The query-secret opt-in is never honoured on Preview (endpoint-auth also
    // ignores it there); do not re-populate it even if a PREVIEW_ value exists.
    if (own && name !== 'CRON_ALLOW_QUERY_SECRET') {
      env[name] = own;
      mapped.push(name);
    }
  }
  return { kv, mapped };
}

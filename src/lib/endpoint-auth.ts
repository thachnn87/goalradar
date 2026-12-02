/**
 * Batch 0 (2026-11-26) — single authentication model for non-public endpoints.
 *
 * Rules:
 *   - Machine endpoints authenticate with `Authorization: Bearer <secret>`.
 *   - Fail CLOSED: if no secret is configured for a scope, every request is denied.
 *     A missing secret never means "allow all" (not even in development).
 *   - Secrets in query strings are rejected unless the transitional opt-in
 *     `CRON_ALLOW_QUERY_SECRET=true` is set (cron scope only, never on Vercel Preview — for schedulers that
 *     cannot send headers). Query secrets leak into logs and browser history.
 *   - Comparison is constant-time per candidate.
 *
 * Edge/Node agnostic: no `crypto` import, so it can run inside `proxy.ts`.
 */

export type AuthScope = 'cron' | 'admin' | 'debug';

/** Env var names accepted per scope (first configured match wins). */
export const SCOPE_SECRETS: Record<AuthScope, readonly string[]> = {
  cron: ['CRON_SECRET'],
  admin: ['ADMIN_SECRET'],
  debug: ['ADMIN_SECRET', 'CRON_SECRET', 'DEBUG_TOKEN'],
};

type EnvLike = Record<string, string | undefined>;

/** Configured (non-empty) secrets for a scope. */
export function configuredSecrets(scope: AuthScope, env: EnvLike = process.env): string[] {
  return SCOPE_SECRETS[scope]
    .map((name) => env[name])
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/** Constant-time string comparison (length difference still returns false). */
export function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** Extract the token from an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m ? m[1] : null;
}

/** Password from an `Authorization: Basic base64(user:password)` header. */
export function basicPassword(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header);
  if (!m) return null;
  try {
    const decoded = atob(m[1]);
    const idx = decoded.indexOf(':');
    return idx >= 0 ? decoded.slice(idx + 1) : null;
  } catch {
    return null;
  }
}

function matchesAny(candidate: string | null, secrets: string[]): boolean {
  if (!candidate) return false;
  let ok = false;
  for (const s of secrets) ok = safeEqual(candidate, s) || ok; // no early exit
  return ok;
}

export interface AuthRequestLike {
  headers: { get(name: string): string | null };
  url: string;
}

export interface AuthOptions {
  /** Accept HTTP Basic (password = secret). For browser-facing admin pages only. */
  allowBasic?: boolean;
  env?: EnvLike;
}

export type AuthResult =
  | { ok: true }
  | { ok: false; reason: 'not_configured' | 'missing' | 'invalid' };

/** Authorize a request for a scope. Never throws; never logs secret material. */
export function authorizeRequest(req: AuthRequestLike, scope: AuthScope, opts: AuthOptions = {}): AuthResult {
  const env = opts.env ?? process.env;
  const secrets = configuredSecrets(scope, env);
  if (secrets.length === 0) return { ok: false, reason: 'not_configured' };

  const header = req.headers.get('authorization');
  const bearer = bearerToken(header);
  if (matchesAny(bearer, secrets)) return { ok: true };

  if (opts.allowBasic && matchesAny(basicPassword(header), secrets)) return { ok: true };

  // Transitional, production-only compatibility path: exact opt-in value, cron
  // scope only, never on Vercel Preview (B6.2.3).
  if (scope === 'cron' && env.CRON_ALLOW_QUERY_SECRET === 'true' && env.VERCEL_ENV !== 'preview') {
    try {
      const q = new URL(req.url).searchParams.get('secret');
      if (matchesAny(q, secrets)) return { ok: true };
    } catch {
      /* malformed URL → deny */
    }
  }

  return { ok: false, reason: header ? 'invalid' : 'missing' };
}

/** Boolean convenience wrapper. */
export function isAuthorizedFor(req: AuthRequestLike, scope: AuthScope, opts?: AuthOptions): boolean {
  return authorizeRequest(req, scope, opts).ok;
}

/**
 * Path → scope for the central gate in `src/proxy.ts`. `null` = public.
 * Keep in sync with `config.matcher` in proxy.ts.
 */
export function scopeForPath(pathname: string): AuthScope | null {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  if (pathname.startsWith('/api/debug/') || pathname === '/api/debug') return 'debug';
  if (pathname.startsWith('/api/analytics/')) return 'admin';
  if (
    pathname === '/api/cache-stats' ||
    pathname === '/api/newsletter/admin' ||
    pathname === '/api/newsletter/migrate' ||
    pathname === '/api/push/stats' ||
    pathname === '/api/subscribers'
  ) {
    return 'debug';
  }
  return null;
}

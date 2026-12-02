/**
 * B6.2 (2026-11-26) — server-to-server calls to protected GoalRadar endpoints.
 *
 * The secret travels only in `Authorization: Bearer <secret>`; it is never
 * placed in the URL (query strings end up in access logs, proxies and traces).
 * An empty secret is refused before any network access.
 */

export class MissingInternalSecretError extends Error {
  constructor() {
    super('internal endpoint secret is not configured');
    this.name = 'MissingInternalSecretError';
  }
}

export interface InternalFetchOptions {
  timeoutMs?: number;
  method?: 'GET' | 'POST';
  fetchImpl?: typeof fetch;
}

/** Build the request target. Rejects paths that already carry credentials. */
export function internalUrl(baseUrl: string, path: string): string {
  if (/[?&](secret|token)=/i.test(path)) {
    throw new Error('credentials must not be placed in the URL');
  }
  return `${baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Headers for a protected internal call (Bearer only). */
export function internalAuthHeaders(secret: string): Record<string, string> {
  if (!secret) throw new MissingInternalSecretError();
  return { Authorization: `Bearer ${secret}`, 'Cache-Control': 'no-store' };
}

/** Fetch a protected internal endpoint with Bearer authentication. */
export function fetchInternalProtected(
  baseUrl: string,
  path: string,
  secret: string,
  opts: InternalFetchOptions = {},
): Promise<Response> {
  const headers = internalAuthHeaders(secret);
  const url = internalUrl(baseUrl, path);
  const doFetch = opts.fetchImpl ?? fetch;
  return doFetch(url, {
    method: opts.method ?? 'GET',
    headers,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
  });
}

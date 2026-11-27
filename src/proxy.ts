/**
 * Batch 0 (2026-11-26) — central gate for non-public surfaces.
 *
 * Admin pages, debug APIs and operational APIs require a Bearer secret
 * (admin pages also accept HTTP Basic so they can be opened in a browser).
 * Fail closed: when no secret is configured the surface is unavailable.
 * Route-level checks remain as a second layer.
 *
 * Public pages and public APIs are not matched and are unaffected.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { authorizeRequest, scopeForPath } from '@/lib/endpoint-auth';
import { applyPreviewIsolation } from '@/lib/preview-isolation';

// B6.3.1: the proxy may be deployed as its own function, where the
// instrumentation hook is not guaranteed to have run. Isolate here too so a
// Preview gate never accepts production secrets. Idempotent; no-op outside
// VERCEL_ENV=preview.
applyPreviewIsolation(process.env);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const scope = scopeForPath(pathname);
  if (!scope) return NextResponse.next();

  const isPage = !pathname.startsWith('/api/');
  const result = authorizeRequest(request, scope, { allowBasic: isPage });
  if (result.ok) return NextResponse.next();

  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  };
  if (result.reason === 'not_configured') {
    // Hide the surface entirely when it has not been configured.
    return new NextResponse(isPage ? 'Not Found' : JSON.stringify({ error: 'not_found' }), {
      status: 404,
      headers: { ...headers, 'Content-Type': isPage ? 'text/plain' : 'application/json' },
    });
  }
  if (isPage) headers['WWW-Authenticate'] = 'Basic realm="GoalRadar admin", charset="UTF-8"';
  return new NextResponse(isPage ? 'Unauthorized' : JSON.stringify({ error: 'unauthorized' }), {
    status: 401,
    headers: { ...headers, 'Content-Type': isPage ? 'text/plain' : 'application/json' },
  });
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/api/debug/:path*',
    '/api/analytics/:path*',
    '/api/cache-stats',
    '/api/newsletter/admin',
    '/api/newsletter/migrate',
    '/api/push/stats',
    '/api/subscribers',
  ],
};

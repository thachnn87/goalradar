import type { NextConfig } from 'next';
import { applyPreviewIsolation, verifyPreviewMarker } from './src/lib/preview-isolation';

// B6.3: a Preview build (and its prerender workers, which inherit this
// process environment) must never reach production KV, secrets or provider
// keys. No-op outside VERCEL_ENV=preview.
applyPreviewIsolation(process.env);

export const nextConfig: NextConfig = {
  async redirects() {
    return [
      // ── World Cup 2026 canonical redirects ───────────────────────────────
      // Flat-URL pages are the primary SEO targets. Legacy short-form URLs
      // 301 to the canonical flat URL so PageRank consolidates there.

      // /world-cup-2026/watch-live → canonical is /world-cup-2026-live-stream
      // (kept as SEPARATE pages — watch-live has today's matches widget;
      //  live-stream is the "free-first" editorial guide — NO redirect)

      // /world-cup/2026 typo variants
      {
        source: '/worldcup-2026',
        destination: '/world-cup-2026',
        permanent: true,
      },
      {
        source: '/world-cup/2026',
        destination: '/world-cup-2026',
        permanent: true,
      },
      {
        source: '/worldcup2026',
        destination: '/world-cup-2026',
        permanent: true,
      },
      {
        source: '/wc2026',
        destination: '/world-cup-2026',
        permanent: true,
      },
      {
        source: '/wc-2026',
        destination: '/world-cup-2026',
        permanent: true,
      },

      // ── WC Schedule alias redirects ─────────────────────────────────────
      // Old schedule was at /world-cup-2026/fixtures — keep that page live
      // (different content: API match cards vs timezone-first editorial).
      // Only redirect true duplicates, not related-but-distinct pages.

      // ── WC Results alias ─────────────────────────────────────────────────
      // /world-cup-2026/scores → editorial results page
      {
        source: '/world-cup-2026/scores',
        destination: '/world-cup-2026-results',
        permanent: true,
      },

      // ── Standings alias ─────────────────────────────────────────────────
      // /world-cup-2026/standings (doesn't exist as a page) → our SEO page
      {
        source: '/world-cup-2026/standings',
        destination: '/world-cup-2026-standings',
        permanent: true,
      },
      {
        source: '/world-cup-2026/table',
        destination: '/world-cup-2026-standings',
        permanent: true,
      },

      // ── Live stream aliases ──────────────────────────────────────────────
      {
        source: '/world-cup-2026/stream',
        destination: '/world-cup-2026-live-stream',
        permanent: true,
      },
      {
        source: '/world-cup-2026/watch',
        destination: '/world-cup-2026-live-stream',
        permanent: true,
      },

      // ── TV guide aliases ─────────────────────────────────────────────────
      {
        source: '/world-cup-2026/tv',
        destination: '/world-cup-2026-tv-guide',
        permanent: true,
      },
      {
        source: '/world-cup-2026/channel',
        destination: '/world-cup-2026-tv-guide',
        permanent: true,
      },

      // ── Groups aliases ───────────────────────────────────────────────────
      {
        source: '/world-cup-2026/group-stage',
        destination: '/world-cup-2026-groups',
        permanent: true,
      },

      // ── Bracket aliases ──────────────────────────────────────────────────
      {
        source: '/world-cup-2026/knockout',
        destination: '/world-cup-2026-bracket',
        permanent: true,
      },
      {
        source: '/world-cup-2026/knockout-stage',
        destination: '/world-cup-2026-bracket',
        permanent: true,
      },

      // ── Third-place duplicate route ──────────────────────────────────────
      // /world-cup-2026/third-place-playoff is a duplicate of the canonical
      // /world-cup-2026/third-place — consolidate PageRank here.
      {
        source: '/world-cup-2026/third-place-playoff',
        destination: '/world-cup-2026/third-place',
        permanent: true,
      },

      // ── PRODUCT-002 route migration (docs/product/INFORMATION_ARCHITECTURE.md) ──
      // /schedule was replaced by /fixtures. Query strings (?competition=…)
      // are forwarded automatically; /fixtures sends competition=WC on to the
      // World Cup archive schedule in one further hop. The WC variant is
      // matched first so /schedule?competition=WC stays a single hop.
      {
        source: '/schedule',
        has: [{ type: 'query', key: 'competition', value: '(WC|wc|Wc|wC)' }],
        destination: '/world-cup-2026-schedule',
        permanent: true,
      },
      {
        source: '/schedule',
        destination: '/fixtures',
        permanent: true,
      },

      // ── Schedule aliases ─────────────────────────────────────────────────
      {
        source: '/wc2026-schedule',
        destination: '/world-cup-2026-schedule',
        permanent: true,
      },
      {
        source: '/wc-2026-schedule',
        destination: '/world-cup-2026-schedule',
        permanent: true,
      },
      {
        source: '/worldcup2026-schedule',
        destination: '/world-cup-2026-schedule',
        permanent: true,
      },

      // ── Results aliases ──────────────────────────────────────────────────
      // NOTE: /world-cup-2026/results has its own page.tsx (live match feed).
      // Do NOT add a redirect here — it would shadow the page and create a loop
      // from /world-cup-2026-results → /world-cup-2026/results → redirect → loop.
      {
        source: '/wc2026-results',
        destination: '/world-cup-2026-results',
        permanent: true,
      },

      // ── Live stream aliases (additional) ─────────────────────────────────
      {
        source: '/world-cup-2026/live',
        destination: '/world-cup-2026-live-stream',
        permanent: true,
      },
      {
        source: '/world-cup-2026/live-stream',
        destination: '/world-cup-2026-live-stream',
        permanent: true,
      },
      {
        source: '/wc2026-live',
        destination: '/world-cup-2026-live-stream',
        permanent: true,
      },

      // ── Venues aliases ────────────────────────────────────────────────────
      {
        source: '/world-cup-2026/stadiums',
        destination: '/world-cup-2026/venues',
        permanent: true,
      },
      {
        source: '/wc2026-stadiums',
        destination: '/world-cup-2026/venues',
        permanent: true,
      },
      {
        source: '/wc2026-venues',
        destination: '/world-cup-2026/venues',
        permanent: true,
      },

      // /world-cup-2026/teams now has its own page (Sprint D2) — redirect removed
    ];
  },

  async headers() {
    // SEO-6 FIX 5: explicit CDN caching for sitemaps so Googlebot pings do
    // not regenerate the full sitemap pipeline on every fetch.  The child
    // sitemaps (/sitemap/{id}.xml) are Next.js metadata routes with
    // force-dynamic, which would otherwise be served with no-store.
    // WP2 (2026-12-03): Production still answered every sitemap fetch with
    // `public, max-age=0, must-revalidate` and x-vercel-cache MISS — the
    // Cache-Control below never reached the response (the metadata route sets
    // its own). Vercel-CDN-Cache-Control is consumed by the edge only and is
    // not overwritten, as on the match-day pages.
    const sitemapCache = [
      {
        key:   'Cache-Control',
        value: 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
      },
      { key: 'Vercel-CDN-Cache-Control', value: 'max-age=3600, stale-while-revalidate=86400' },
    ];
    // Batch 6: a Preview deployment is never indexable, independent of the
    // platform default (VERCEL_ENV is set by Vercel at build time).
    const previewNoindex = process.env.VERCEL_ENV === 'preview'
      ? [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }]
      : [];
    // INC-2026-12-03 (KV quota): /fixtures, /results, /live and /standings read
    // searchParams, so Next renders them on demand and sends no-store. Every
    // request was a function invocation + KV reads on whichever instance served
    // it (in-process caches are per instance). The responses are identical for
    // every visitor (no cookies/headers are read), so Vercel's shared CDN may
    // cache each full URL briefly. Vercel-CDN-Cache-Control applies to the
    // Vercel edge only; browsers still revalidate. Data changes only on ingest
    // (hourly baseline), so 2 min fresh + 10 min stale-while-revalidate is safe;
    // freshness labels are rendered from the data's own fetchedAt.
    const matchDayCdn = [
      { key: 'Vercel-CDN-Cache-Control', value: 'max-age=120, stale-while-revalidate=600' },
    ];
    // WP2 (2026-12-03): /match/[id] and /teams/[slug] export revalidate = 300 but
    // are rendered per request (Production: x-vercel-cache MISS on every hit,
    // Cache-Control private/no-store; absent from the prerender manifest) because
    // the KV client's fetch is no-store. Neither page reads cookies or headers,
    // so the edge may share each URL for the same 300 s the page intends.
    const detailCdn = [
      { key: 'Vercel-CDN-Cache-Control', value: 'max-age=300, stale-while-revalidate=600' },
    ];
    return [
      { source: '/sitemap.xml',       headers: sitemapCache },
      { source: '/match/:id',         headers: detailCdn },
      { source: '/teams/:slug',       headers: detailCdn },
      { source: '/sitemap/:id*.xml',  headers: sitemapCache },
      { source: '/sitemap/:file',     headers: sitemapCache },
      { source: '/fixtures',          headers: matchDayCdn },
      { source: '/results',           headers: matchDayCdn },
      { source: '/live',              headers: matchDayCdn },
      { source: '/standings',         headers: matchDayCdn },
      ...previewNoindex,
    ];
  },

  async rewrites() {
    return [
      // /sitemap.xml → sitemap index handler
      //
      // Why a rewrite and not src/app/sitemap.xml/route.ts:
      //   sitemap.ts exports generateSitemaps(), which causes Next.js to
      //   internally occupy the /sitemap.xml/route filesystem path for the
      //   metadata system. A custom route.ts at that path produces a
      //   Turbopack "conflicting route and metadata" build error.
      //   The rewrite keeps /sitemap.xml as the public URL while the handler
      //   lives safely at /api/sitemap-index.
      {
        source:      '/sitemap.xml',
        destination: '/api/sitemap-index',
      },
    ];
  },
};

// 2026-12-02: on a Preview build with a preview database, confirm the
// goalradar:env = "preview" marker before prerendering touches KV; otherwise
// the build runs with KV off. Resolved before any build worker starts.
export default async function config(): Promise<NextConfig> {
  const marker = await verifyPreviewMarker(process.env);
  if (marker !== 'not-applicable') console.log('[PreviewIsolation] build KV marker: ' + marker);
  return nextConfig;
}

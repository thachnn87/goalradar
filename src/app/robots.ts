import { MetadataRoute } from 'next';
import { SITE_ORIGIN } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/admin/',      // internal dashboard — no public value
          '/api/',        // server-side API routes
          '/newsletter/', // confirmation / invalid token pages
          // 2026-12-03 (INC KV read amplification): filter/date variants of the
          // match-day pages are noindex duplicates of the canonical bare paths and
          // form an unbounded URL space (date × competition × status × team).
          // Crawlers walking them drove ~50K on-demand renders/day. The canonical
          // pages (/fixtures, /results, /live, /standings) stay crawlable.
          '/fixtures?',
          '/results?',
          '/live?',
          '/standings?',
        ],
      },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
    host: SITE_ORIGIN,
  };
}

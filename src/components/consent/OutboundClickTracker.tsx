'use client';

/**
 * Batch 5 — one delegated listener for commercial/outbound click analytics.
 *   a[data-affiliate="true"]         → affiliate_click (partner, placement = path)
 *   other links to another host      → outbound_click (host only, placement = path)
 * Events go through lib/analytics, which sends nothing unless the visitor
 * granted analytics (gtag is only loaded after consent).
 */
import { useEffect } from 'react';
import { trackAffiliateClick, trackOutboundClick } from '@/lib/analytics';

export function classifyClick(
  a: { href: string; dataset: Record<string, string | undefined> },
  pageHost: string,
): { type: 'affiliate'; partner: string } | { type: 'outbound'; url: string } | null {
  if (a.dataset.affiliate === 'true') return { type: 'affiliate', partner: a.dataset.affiliatePartner || 'unknown' };
  try {
    const u = new URL(a.href);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && u.host !== pageHost) return { type: 'outbound', url: u.href };
  } catch { /* relative or malformed */ }
  return null;
}

export default function OutboundClickTracker() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      const c = classifyClick({ href: a.href, dataset: a.dataset }, window.location.host);
      const placement = window.location.pathname;
      if (c?.type === 'affiliate') trackAffiliateClick({ partner: c.partner, placement });
      else if (c?.type === 'outbound') trackOutboundClick({ url: c.url, placement });
    };
    document.addEventListener('click', onClick, { capture: true });
    return () => document.removeEventListener('click', onClick, { capture: true });
  }, []);
  return null;
}

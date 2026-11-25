/**
 * /competition/[code] — legacy route (PRODUCT-002 UX-004).
 *
 * Replaced by the League Center at /league/{slug}. Every tracked code
 * 308s in one hop to its canonical league page; WC keeps going to the
 * World Cup 2026 archive hub; unknown codes 404 (as before).
 */
import { notFound, permanentRedirect } from 'next/navigation';
import { legacyCompetitionDestination } from '@/lib/leagues';

type Params = { params: Promise<{ code: string }> };

export default async function LegacyCompetitionRedirect({ params }: Params) {
  const { code } = await params;
  const dest = legacyCompetitionDestination(code);
  if (!dest) notFound();
  permanentRedirect(dest);
}

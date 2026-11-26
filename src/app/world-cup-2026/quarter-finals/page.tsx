// GROWTH-2A: knockout round landing page — thin wrapper over WCRoundPage.
// Data via getWCKnockoutMatchesCached (KV-only, zero provider calls).
import WCRoundPage, { buildRoundMetadata } from '@/components/WCRoundPage';

// Results land during the round — refresh every 15 min (FIXTURES TTL).
export const revalidate = 86400; // DEP-0.2B: WC-2026 archived — content is the frozen WC-2026@v1 record (was 900)

export const metadata = buildRoundMetadata('quarter-finals');

export default function Page() {
  return <WCRoundPage slug="quarter-finals" />;
}

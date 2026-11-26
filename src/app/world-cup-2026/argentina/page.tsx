import type { Metadata } from 'next';
import { WC_TEAMS } from '@/lib/wc-teams';
import WCTeamPageContent from '@/components/WCTeamPageContent';
import { SITE_ORIGIN } from '@/lib/site';

export const revalidate = 86400; // DEP-0.2B: WC-2026 archived — content is the frozen WC-2026@v1 record (was 60)

const TEAM = WC_TEAMS.argentina;
const BASE_URL = SITE_ORIGIN;
const PAGE_URL = `${BASE_URL}/world-cup-2026/${TEAM.slug}`;

export const metadata: Metadata = {
  title: 'Argentina FIFA World Cup 2026 – Schedule, Squad & Live Scores | GoalRadar',
  description: TEAM.metaDescription,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    title: 'Argentina – FIFA World Cup 2026 | GoalRadar',
    description: TEAM.metaDescription,
    type: 'website',
    url: PAGE_URL,
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Argentina – FIFA World Cup 2026 | GoalRadar',
    description: TEAM.metaDescription,
  },
};

export default function ArgentinaTeamPage() {
  return <WCTeamPageContent team={TEAM} />;
}

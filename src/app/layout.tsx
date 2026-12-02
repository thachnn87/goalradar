import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";
import SiteHeader from "@/components/ui/SiteHeader";
import SiteFooter from "@/components/ui/SiteFooter";
import { MobileNav } from "@/components/ui/NavLinks";
import NavigationTracker from "@/components/NavigationTracker";
import { TimezoneProvider } from "@/contexts/TimezoneContext";
import OneSignalProvider from "@/components/OneSignalProvider";
import { SITE_ORIGIN } from '@/lib/site';
import ConsentManager from "@/components/consent/ConsentManager";
import OutboundClickTracker from "@/components/consent/OutboundClickTracker";
import { commercialConfigFromEnv } from "@/lib/consent";

// Batch 5: third-party scripts (GA4, AdSense, OneSignal) are loaded ONLY by
// ConsentManager, after the visitor's choice. Server HTML contains none.
const COMMERCIAL_CONFIG = commercialConfigFromEnv({
  VERCEL_ENV: process.env.VERCEL_ENV,
  NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID: process.env.NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID,
  NEXT_PUBLIC_GA_MEASUREMENT_ID: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  NEXT_PUBLIC_ADS_ENABLED: process.env.NEXT_PUBLIC_ADS_ENABLED,
  NEXT_PUBLIC_ADSENSE_ID: process.env.NEXT_PUBLIC_ADSENSE_ID,
  NEXT_PUBLIC_ONESIGNAL_APP_ID: process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID,
});



export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),

  title: {
    default: "GoalRadar — The Football Companion",
    template: "%s | GoalRadar",
  },

  description:
    "Live football scores, fixtures, standings, schedules and match results from Europe's top football leagues.",

  keywords: [
    "football",
    "live scores",
    "football scores",
    "premier league",
    "la liga",
    "serie a",
    "bundesliga",
    "ligue 1",
    "champions league",
    "standings",
    "fixtures",
    "schedule",
    "match results",
  ],

  openGraph: {
    title: "GoalRadar - Live Football Scores",
    description:
      "Live football scores, fixtures, standings and match results.",
    type: "website",
    siteName: "GoalRadar",
    locale: "en_US",
  },

  twitter: {
    card: "summary_large_image",
    title: "GoalRadar - Live Football Scores",
    description:
      "Live football scores, fixtures, standings and match results.",
  },

  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="dark">
      <body className="font-sans bg-gr-bg text-gr-text min-h-screen pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <TimezoneProvider>
          <ConsentManager config={COMMERCIAL_CONFIG} />
          <OutboundClickTracker />
          {/* OneSignal SDK initialiser — no-op when NEXT_PUBLIC_ONESIGNAL_APP_ID is unset */}
          <OneSignalProvider />

          {/* Route-change page_view tracker — Suspense required for usePathname */}
          <Suspense fallback={null}>
            <NavigationTracker />
          </Suspense>

          {/* 2026-12-02: Preview deployments show seeded test data — label it. Never rendered on Production. */}
          {process.env.VERCEL_ENV === 'preview' && (
            <div role="note" className="bg-amber-500 text-black text-center text-xs sm:text-sm font-semibold px-4 py-1.5">
              Preview environment — test (fixture) data, not real football results.
            </div>
          )}

          <SiteHeader />

          <main id="main" className="max-w-gr mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
            {children}
          </main>

          <SiteFooter />
          <MobileNav />
        </TimezoneProvider>
      </body>
    </html>
  );
}
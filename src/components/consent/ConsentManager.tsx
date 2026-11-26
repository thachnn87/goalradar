'use client';

/**
 * Batch 5 — consent manager + the ONLY loader of third-party scripts.
 *
 * Server HTML contains no third-party script tags. After mount, the stored
 * choice is read from localStorage; scripts load only for granted categories
 * (allowedScripts in src/lib/consent.ts). Missing configuration → nothing to
 * ask, no banner, no scripts.
 */
import Script from 'next/script';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  allowedScripts, configuredCategories, makeConsent, needsDecision, parseConsent, requiresReload,
  CONSENT_EVENT, CONSENT_STORAGE_KEY,
  type CommercialConfig, type ConsentCategory, type ConsentState,
} from '@/lib/consent';
import { trackConsentChange } from '@/lib/analytics';
import ConsentBannerView from './ConsentBannerView';

/** Event the footer "Cookie settings" link dispatches to reopen the choices. */
export const OPEN_CONSENT_SETTINGS_EVENT = 'gr:open-consent-settings';

function readStored(): ConsentState | null {
  try {
    return parseConsent(window.localStorage.getItem(CONSENT_STORAGE_KEY));
  } catch {
    return null; // storage blocked → treat as undecided (nothing optional loads)
  }
}

// Subscribe to consent changes made in this tab (custom event) or another tab (storage).
function subscribe(cb: () => void): () => void {
  window.addEventListener(CONSENT_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(CONSENT_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}
let lastRaw: string | null | undefined;
let lastParsed: ConsentState | null = null;
function snapshot(): ConsentState | null {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(CONSENT_STORAGE_KEY); } catch { raw = null; }
  if (raw !== lastRaw) { lastRaw = raw; lastParsed = readStored(); }
  return lastParsed;
}
const serverSnapshot = (): ConsentState | null | undefined => undefined; // undecided until hydrated

export default function ConsentManager({ config }: { config: CommercialConfig }) {
  const consent = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const hydrated = consent !== undefined;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<Partial<Record<ConsentCategory, boolean>>>({});
  const categories = configuredCategories(config);

  useEffect(() => {
    const open = () => {
      const current = snapshot();
      setSelection({ analytics: current?.analytics, advertising: current?.advertising, push: current?.push });
      setExpanded(true);
      setSettingsOpen(true);
    };
    window.addEventListener(OPEN_CONSENT_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_CONSENT_SETTINGS_EVENT, open);
  }, []);

  const decide = useCallback((choice: Partial<Record<ConsentCategory, boolean>>) => {
    const prev = snapshot();
    const next = makeConsent(choice);
    try {
      window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(next));
    } catch { /* storage blocked: choice applies to this page view only */ }
    if (config.gaMeasurementId && !next.analytics) {
      (window as unknown as Record<string, boolean>)[`ga-disable-${config.gaMeasurementId}`] = true;
    }
    setSettingsOpen(false);
    setExpanded(false);
    window.dispatchEvent(new Event(CONSENT_EVENT));
    if (next.analytics) trackConsentChange({ analytics: next.analytics, advertising: next.advertising, push: next.push });
    if (requiresReload(prev, next)) window.location.reload(); // unload scripts that were already running
  }, [config.gaMeasurementId]);

  if (!hydrated) return null;
  const state = consent ?? null;
  const scripts = allowedScripts(config, state);
  const showBanner = settingsOpen ? categories.length > 0 : needsDecision(config, state);
  const all = Object.fromEntries(categories.map((c) => [c, true])) as Partial<Record<ConsentCategory, boolean>>;

  return (
    <>
      {scripts.map((s) => {
        if (s.kind === 'ga') {
          return (
            <span key="ga" hidden>
              <Script src={`https://www.googletagmanager.com/gtag/js?id=${s.id}`} strategy="afterInteractive" />
              <Script id="ga4-init" strategy="afterInteractive">
                {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(s.id)},{send_page_view:true,anonymize_ip:true});`}
              </Script>
            </span>
          );
        }
        if (s.kind === 'adsense') {
          return (
            <Script key="adsense" async crossOrigin="anonymous" strategy="afterInteractive"
              src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(s.client)}`} />
          );
        }
        return <Script key="onesignal" src="https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js" strategy="afterInteractive" defer />;
      })}
      {showBanner && (
        <ConsentBannerView
          categories={categories}
          expanded={expanded}
          selection={selection}
          onAcceptAll={() => decide(all)}
          onRejectAll={() => decide({})}
          onToggleExpanded={() => setExpanded(true)}
          onSelect={(c, on) => setSelection((s) => ({ ...s, [c]: on }))}
          onSave={() => decide(selection)}
        />
      )}
    </>
  );
}

/**
 * /cookie-policy — Batch 5. Describes exactly what the code does
 * (src/lib/consent.ts, src/components/consent/*): no first-party cookies,
 * named browser-storage items, and optional third-party services that load
 * only after consent. Not legal advice; owner/counsel review pending.
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { SITE_ORIGIN } from '@/lib/site';
import { PageHeader } from '@/components/ui/Section';
import Breadcrumb from '@/components/Breadcrumb';
import CookieSettingsButton from '@/components/consent/CookieSettingsButton';
import OwnerPlaceholder from '@/components/legal/OwnerPlaceholder';

export const metadata: Metadata = {
  title: 'Cookie Policy | GoalRadar',
  description: 'Which cookies and browser storage GoalRadar uses, which optional services need your consent, and how to change your choice.',
  alternates: { canonical: `${SITE_ORIGIN}/cookie-policy` },
  robots: { index: true, follow: true },
};

const STORAGE: Array<[string, string, string]> = [
  ['gr_consent (local storage)', 'Remembers your privacy choices so we do not ask on every visit', 'Until you change it; asked again after 12 months'],
  ['Timezone preference (local storage)', 'Shows kick-off times in your timezone', 'Until you clear it'],
  ['Country hint (session storage)', 'Orders "where to watch" options for your country', 'Until you close the tab'],
  ['Navigation timing (session storage)', 'Measures how fast match pages open (stays in your browser except a timing number)', 'Until you close the tab'],
  ['push_subscribed (local storage)', 'Remembers that you turned on match alerts (only if you do)', 'Until you clear it'],
];

const OPTIONAL: Array<[string, string, string, string]> = [
  ['Analytics', 'Google Analytics 4', 'Counts page views and feature use; IP addresses are anonymised', 'https://policies.google.com/privacy'],
  ['Advertising', 'Google AdSense', 'Shows and measures ads; Google may use cookies to personalise ads', 'https://policies.google.com/technologies/partner-sites'],
  ['Match alerts', 'OneSignal', 'Delivers browser notifications you choose to turn on', 'https://onesignal.com/privacy_policy'],
];

export default function CookiePolicyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-10">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Cookie policy' }]} />
      <PageHeader title="Cookie Policy" subtitle="Last updated: 26 November 2026" />

      <p className="text-sm text-gr-muted">
        This page explains the cookies and similar browser storage used on {SITE_ORIGIN.replace('https://', '')},
        operated by <OwnerPlaceholder name="operator legal name" />. GoalRadar works without any optional cookies.
      </p>

      <section aria-labelledby="essential" className="space-y-3">
        <h2 id="essential" className="text-lg font-bold text-gr-text">Strictly necessary storage</h2>
        <p className="text-sm text-gr-muted">
          GoalRadar itself sets no cookies. We keep a few small items in your browser&apos;s storage to make the site work as you
          expect. They never leave your browser for advertising or tracking and do not need consent.
        </p>
        <div className="gr-card overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Browser storage used by GoalRadar</caption>
            <thead><tr className="text-xs text-gr-subtle">
              <th scope="col" className="px-3 py-2 text-left font-medium">Item</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">Purpose</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">Kept</th>
            </tr></thead>
            <tbody className="divide-y divide-gr-border text-gr-muted">
              {STORAGE.map(([item, purpose, kept]) => (
                <tr key={item}><td className="px-3 py-2 text-gr-text">{item}</td><td className="px-3 py-2">{purpose}</td><td className="px-3 py-2">{kept}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="optional" className="space-y-3">
        <h2 id="optional" className="text-lg font-bold text-gr-text">Optional services (only with your consent)</h2>
        <p className="text-sm text-gr-muted">
          These services are loaded only after you allow them, and only if they are switched on for the site. Until then, no
          request is made to them. They may set their own cookies, described in their policies.
        </p>
        <div className="gr-card overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Optional third-party services</caption>
            <thead><tr className="text-xs text-gr-subtle">
              <th scope="col" className="px-3 py-2 text-left font-medium">Category</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">Provider</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">Purpose</th>
            </tr></thead>
            <tbody className="divide-y divide-gr-border text-gr-muted">
              {OPTIONAL.map(([cat, provider, purpose, url]) => (
                <tr key={cat}>
                  <td className="px-3 py-2 text-gr-text">{cat}</td>
                  <td className="px-3 py-2">
                    <a href={url} target="_blank" rel="noopener noreferrer" className="gr-focus rounded text-gr-accent hover:text-gr-accent-strong">
                      {provider}<span className="sr-only"> privacy policy (opens in a new tab)</span>
                    </a>
                  </td>
                  <td className="px-3 py-2">{purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="choices" className="space-y-3">
        <h2 id="choices" className="text-lg font-bold text-gr-text">Your choices</h2>
        <p className="text-sm text-gr-muted">
          You can accept or reject each optional category, and change your mind at any time. Withdrawing consent reloads the page
          so that the service stops running. You can also delete stored items through your browser settings.
        </p>
        <CookieSettingsButton className="text-sm font-semibold text-gr-accent hover:text-gr-accent-strong" />
      </section>

      <p className="text-xs text-gr-subtle">
        More about how we handle personal data: <Link href="/privacy-policy" className="gr-focus rounded text-gr-accent">Privacy policy</Link>.
        Questions: see our <Link href="/contact" className="gr-focus rounded text-gr-accent">contact page</Link>.
      </p>
    </div>
  );
}

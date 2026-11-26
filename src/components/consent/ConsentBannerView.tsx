import Link from 'next/link';
import type { ConsentCategory } from '@/lib/consent';

export const CATEGORY_COPY: Record<ConsentCategory, { title: string; body: string }> = {
  analytics: {
    title: 'Analytics',
    body: 'Google Analytics measures which pages are used so we can improve GoalRadar. IP addresses are anonymised.',
  },
  advertising: {
    title: 'Advertising',
    body: 'Google AdSense shows ads that help keep GoalRadar free. Google may use cookies to measure and personalise ads.',
  },
  push: {
    title: 'Match alerts',
    body: 'OneSignal powers optional browser notifications. Nothing is sent unless you also turn alerts on.',
  },
};

/**
 * Presentational consent banner (no hooks — renders on the server for tests;
 * the client wrapper supplies state and handlers). Reject is as prominent as
 * accept; choices are per category.
 */
export default function ConsentBannerView({
  categories,
  expanded,
  selection,
  onAcceptAll,
  onRejectAll,
  onToggleExpanded,
  onSelect,
  onSave,
}: {
  categories: ConsentCategory[];
  expanded: boolean;
  selection: Partial<Record<ConsentCategory, boolean>>;
  onAcceptAll?: () => void;
  onRejectAll?: () => void;
  onToggleExpanded?: () => void;
  onSelect?: (c: ConsentCategory, on: boolean) => void;
  onSave?: () => void;
}) {
  const btn = 'gr-focus rounded-gr-sm px-4 py-2 text-sm font-semibold';
  return (
    <section
      role="region"
      aria-labelledby="consent-title"
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 z-50 border-t border-gr-border bg-gr-surface p-4 shadow-lg"
    >
      <div className="mx-auto max-w-gr space-y-3">
        <h2 id="consent-title" className="text-sm font-bold text-gr-text">Your privacy choices</h2>
        <p className="text-sm text-gr-muted">
          GoalRadar works without optional cookies. With your permission we also use the services below.
          You can change your choice at any time under “Cookie settings” at the bottom of every page.{' '}
          <Link href="/cookie-policy" className="gr-focus rounded text-gr-accent hover:text-gr-accent-strong">Cookie policy</Link>
        </p>
        {expanded && (
          <fieldset className="space-y-2">
            <legend className="sr-only">Optional services</legend>
            {categories.map((c) => (
              <label key={c} className="flex items-start gap-3 rounded-gr-sm border border-gr-border p-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selection[c] === true}
                  onChange={(e) => onSelect?.(c, e.currentTarget.checked)}
                  name={`consent-${c}`}
                />
                <span>
                  <span className="block text-sm font-semibold text-gr-text">{CATEGORY_COPY[c].title}</span>
                  <span className="block text-xs text-gr-muted">{CATEGORY_COPY[c].body}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onRejectAll} className={`${btn} border border-gr-border-strong text-gr-text hover:bg-gr-surface-2`}>
            Reject non-essential
          </button>
          <button type="button" onClick={onAcceptAll} className={`${btn} border border-gr-border-strong text-gr-text hover:bg-gr-surface-2`}>
            Accept all
          </button>
          {expanded ? (
            <button type="button" onClick={onSave} className={`${btn} bg-gr-accent text-gr-accent-fg hover:bg-gr-accent-strong`}>
              Save choices
            </button>
          ) : (
            <button type="button" onClick={onToggleExpanded} aria-expanded={false} className={`${btn} text-gr-accent hover:text-gr-accent-strong`}>
              Choose services
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

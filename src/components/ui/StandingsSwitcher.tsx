'use client';

import { useId, useRef, useState } from 'react';

/**
 * Accessible tab switcher for server-rendered panels (WAI-ARIA tabs pattern).
 * All panels are rendered on the server so content is crawlable and the
 * switch costs no data requests.
 */
export default function StandingsSwitcher({
  tabs,
}: {
  tabs: { key: string; label: string; panel: React.ReactNode }[];
}) {
  const [active, setActive] = useState(0);
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const focusTab = (i: number) => {
    const n = (i + tabs.length) % tabs.length;
    setActive(n);
    refs.current[n]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label="Choose competition" className="-mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto">
        <div className="flex gap-1.5 w-max pb-3">
          {tabs.map((t, i) => (
            <button
              key={t.key}
              ref={(el) => { refs.current[i] = el; }}
              role="tab"
              id={`${base}-tab-${i}`}
              aria-selected={i === active}
              aria-controls={`${base}-panel-${i}`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => setActive(i)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') { e.preventDefault(); focusTab(i + 1); }
                if (e.key === 'ArrowLeft') { e.preventDefault(); focusTab(i - 1); }
                if (e.key === 'Home') { e.preventDefault(); focusTab(0); }
                if (e.key === 'End') { e.preventDefault(); focusTab(tabs.length - 1); }
              }}
              className={`gr-focus whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                i === active ? 'bg-gr-accent text-gr-accent-fg border-gr-accent' : 'bg-gr-surface text-gr-muted border-gr-border hover:text-gr-text'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tabs.map((t, i) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`${base}-panel-${i}`}
          aria-labelledby={`${base}-tab-${i}`}
          hidden={i !== active}
          tabIndex={0}
          className="gr-focus rounded-gr"
        >
          {t.panel}
        </div>
      ))}
    </div>
  );
}

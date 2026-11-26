'use client';

import { OPEN_CONSENT_SETTINGS_EVENT } from './ConsentManager';

/** Footer control to revisit or change consent at any time. */
export default function CookieSettingsButton({ className = '' }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT_SETTINGS_EVENT))}
      className={`gr-focus rounded ${className}`}
    >
      Cookie settings
    </button>
  );
}

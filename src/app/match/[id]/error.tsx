'use client';

import Link from 'next/link';

/** Error boundary for the Match Centre: a calm, actionable message. */
export default function MatchError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-2xl pb-10">
      <div role="alert" className="gr-card p-6 text-center space-y-3">
        <h1 className="text-lg font-bold text-gr-text">Match details are unavailable</h1>
        <p className="text-sm text-gr-muted">Something went wrong while loading this match. Please try again.</p>
        <div className="flex flex-wrap justify-center gap-4 pt-1 text-sm font-medium">
          <button type="button" onClick={reset} className="gr-focus rounded px-1 text-gr-accent hover:text-gr-accent-strong">
            Try again
          </button>
          <Link href="/fixtures" className="gr-focus rounded px-1 text-gr-muted hover:text-gr-text">Fixtures</Link>
          <Link href="/results" className="gr-focus rounded px-1 text-gr-muted hover:text-gr-text">Results</Link>
        </div>
      </div>
    </div>
  );
}

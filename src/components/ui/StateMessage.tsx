import Link from 'next/link';
import type { DisplayState } from '@/lib/data-status';

export interface StateAction { href: string; label: string }

/**
 * Empty / unavailable / error message. Copy must never claim an off-season
 * unless the caller passes a state that proves it (DATA_DISPLAY_CONTRACT.md).
 */
export default function StateMessage({
  title,
  body,
  actions = [],
  tone = 'neutral',
  compact = false,
}: {
  title: string;
  body?: string;
  actions?: StateAction[];
  tone?: 'neutral' | 'warn' | 'error';
  compact?: boolean;
}) {
  const border = tone === 'error' ? 'border-gr-live/40' : tone === 'warn' ? 'border-gr-warn/40' : 'border-gr-border';
  return (
    <div role="status" className={`bg-gr-surface border ${border} rounded-gr ${compact ? 'p-4' : 'p-6 sm:p-8'} text-center`}>
      <p className="text-sm font-semibold text-gr-text">{title}</p>
      {body && <p className="mt-1 text-sm text-gr-muted max-w-prose mx-auto">{body}</p>}
      {actions.length > 0 && (
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {actions.map((a) => (
            <Link key={a.href} href={a.href} className="gr-focus text-sm font-medium text-gr-accent hover:text-gr-accent-strong px-2 py-1 rounded">
              {a.label} →
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** Standard copy for a resolved display state (standings). */
export function standingsStateCopy(state: DisplayState, leagueName: string): { title: string; body: string } {
  switch (state.status) {
    case 'UPCOMING':
      return { title: `${leagueName} season has not started`, body: 'The table will appear after the first matchday.' };
    case 'ARCHIVED':
      return { title: `${leagueName} season completed`, body: 'This is the final table of the most recent season we hold.' };
    case 'UNAVAILABLE':
    default:
      return {
        title: `${leagueName} table is temporarily unavailable`,
        body: 'We could not load the latest table right now. This is a data issue on our side, not an off-season. Please check back shortly.',
      };
  }
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="gr-card p-3 space-y-3" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 rounded-gr-sm bg-gr-surface-2 motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

import type { DisplayState } from '@/lib/data-status';

function fmt(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  }) + ' UTC';
}

/**
 * Small, honest data-freshness line. Shows the provider's own timestamp when
 * one exists; otherwise says the update time is unknown. Never invents time.
 */
export default function FreshnessNote({
  state,
  source = 'football-data.org',
  delayedNotice = false,
}: {
  state: Pick<DisplayState, 'status' | 'lastUpdated'>;
  source?: string;
  delayedNotice?: boolean;
}) {
  const parts: string[] = [];
  if (state.lastUpdated) parts.push(`Provider update ${fmt(state.lastUpdated)}`);
  else parts.push('Update time not available');
  if (state.status === 'STALE') parts.push('data may be out of date');
  if (delayedNotice || state.status === 'DELAYED') parts.push('scores may be delayed');
  return (
    <p className="text-xs text-gr-subtle">
      <span className={state.status === 'STALE' ? 'text-gr-warn' : ''}>{parts.join(' · ')}</span>
      {' · '}Data: {source}
    </p>
  );
}

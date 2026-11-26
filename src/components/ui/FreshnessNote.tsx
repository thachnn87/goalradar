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
 *
 * Batch 1: when `fetchedAt` is passed (last successful GoalRadar update from
 * the stored feed), it is shown as "Updated …" and an entry older than
 * `staleAfterMs` is flagged "may be out of date". `fetchedAt === null` means
 * the feed has no stored update time.
 */
export default function FreshnessNote({
  state,
  source = 'football-data.org',
  delayedNotice = false,
  fetchedAt,
  staleAfterMs,
  nowMs,
}: {
  state: Pick<DisplayState, 'status' | 'lastUpdated'>;
  source?: string;
  delayedNotice?: boolean;
  fetchedAt?: number | null;
  staleAfterMs?: number;
  nowMs?: number;
}) {
  const parts: string[] = [];
  // Pure render: staleness is only judged when the caller passes nowMs.
  const ownStale = typeof fetchedAt === 'number' && staleAfterMs !== undefined && nowMs !== undefined
    && nowMs - fetchedAt > staleAfterMs;
  if (fetchedAt !== undefined) {
    parts.push(fetchedAt === null ? 'Update time not available' : `Updated ${fmt(new Date(fetchedAt).toISOString())}`);
  } else if (state.lastUpdated) parts.push(`Provider update ${fmt(state.lastUpdated)}`);
  else parts.push('Update time not available');
  const stale = state.status === 'STALE' || ownStale;
  if (stale) parts.push('data may be out of date');
  if (delayedNotice || state.status === 'DELAYED') parts.push('scores may be delayed');
  return (
    <p className="text-xs text-gr-subtle">
      <span className={stale ? 'text-gr-warn' : ''}>{parts.join(' · ')}</span>
      {' · '}Data: {source}
    </p>
  );
}

import type { Match } from '@/lib/types';
import { deriveMatchDisplay } from '@/lib/match-display';
import LocalTime from '@/components/LocalTime';

/** Screen-reader sentence for a match's state. Exported for tests. */
export function matchStatusSpeech(match: Match): string {
  const d = deriveMatchDisplay(match);
  switch (match.status) {
    case 'IN_PLAY':
      return `In play${match.minute != null ? `, ${match.minute}th minute` : ''}. Score may be delayed.`;
    case 'PAUSED': return 'Half-time. Score may be delayed.';
    case 'FINISHED': return d.showPenalty ? 'Full time after penalties.' : d.showET ? 'Full time after extra time.' : 'Full time.';
    case 'POSTPONED': return 'Postponed.';
    case 'CANCELLED': return 'Cancelled.';
    case 'SUSPENDED': return 'Suspended.';
    default: return `Kick-off ${d.displayTime} UTC.`;
  }
}

/** Screen-reader sentence for a last-known in-progress record. Exported for tests. */
export function lastKnownSpeech(match: Match): string {
  const at = match.status === 'PAUSED' ? 'at half-time' : match.minute != null ? `in the ${match.minute}th minute` : 'in play';
  return `Last known state: ${at}. This match may have finished or changed.`;
}

/**
 * Compact status cell. In-progress matches are labelled "In play" — never
 * "Live" — because provider scores may be delayed (DATA_DISPLAY_CONTRACT.md).
 */
export default function MatchStatus({ match, stale = false, lastKnown = false }: { match: Match; stale?: boolean; lastKnown?: boolean }) {
  const d = deriveMatchDisplay(match);
  const sr = <span className="sr-only">{matchStatusSpeech(match)}{stale ? ' Last update is old.' : ''}</span>;

  // DEP-0.1 (F2/F3): an in-progress record we can no longer vouch for is not
  // shown as "In play" — it is the last known state and may have changed.
  if (lastKnown && (match.status === 'IN_PLAY' || match.status === 'PAUSED')) {
    const clock = match.status === 'PAUSED' ? 'HT' : match.minute != null ? `${match.minute}'` : null;
    return (
      <span className="flex flex-col items-center gap-0.5" title="Last known state — this match may have finished or changed">
        <span className="sr-only">{lastKnownSpeech(match)}</span>
        <span aria-hidden="true" className="text-[11px] font-semibold text-gr-warn">Last known</span>
        {clock && <span aria-hidden="true" className="text-[10px] text-gr-subtle">{clock}</span>}
      </span>
    );
  }

  if (match.status === 'IN_PLAY' || match.status === 'PAUSED') {
    return (
      <span className="flex flex-col items-center gap-0.5" title={stale ? 'Last provider update is more than 10 minutes old' : 'Scores may be delayed'}>
        {sr}
        <span aria-hidden="true" className="inline-flex items-center gap-1 text-xs font-bold text-gr-live">
          <span className="h-1.5 w-1.5 rounded-full bg-gr-live motion-safe:animate-pulse" />
          {match.status === 'PAUSED' ? 'HT' : d.clockLabel === 'LIVE' ? 'In play' : d.clockLabel}
        </span>
        {stale && <span aria-hidden="true" className="text-[10px] font-medium text-gr-warn">delayed</span>}
      </span>
    );
  }
  if (d.badgeStyle) {
    const tone =
      d.badgeStyle === 'finished' ? 'text-gr-muted'
      : d.badgeStyle === 'cancelled' ? 'text-gr-subtle line-through'
      : 'text-gr-warn';
    return (
      <span className={`text-xs font-semibold ${tone}`}>
        {sr}
        <span aria-hidden="true">{d.statusLabel}</span>
      </span>
    );
  }
  return (
    <span className="flex flex-col items-center leading-tight">
      {sr}
      <span aria-hidden="true" className="text-xs font-semibold text-gr-text">{d.displayTime}</span>
      <span aria-hidden="true" className="text-[10px] text-gr-subtle">UTC</span>
      <LocalTime utcDate={match.utcDate} className="!text-gr-info" />
    </span>
  );
}

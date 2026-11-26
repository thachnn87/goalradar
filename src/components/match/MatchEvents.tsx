import type { MatchDetail } from '@/lib/types';
import { buildTimeline, minuteLabel, type TimelineEvent, type TimelineKind } from '@/lib/match-centre';

const ICON: Record<TimelineKind, { glyph: string; className: string }> = {
  goal: { glyph: '⚽', className: '' },
  penalty_goal: { glyph: '⚽', className: '' },
  own_goal: { glyph: '⚽', className: 'opacity-70' },
  yellow: { glyph: '', className: 'inline-block h-3.5 w-2.5 rounded-[2px] bg-yellow-400' },
  second_yellow: { glyph: '', className: 'inline-block h-3.5 w-2.5 rounded-[2px] bg-gradient-to-r from-yellow-400 to-red-500' },
  red: { glyph: '', className: 'inline-block h-3.5 w-2.5 rounded-[2px] bg-red-500' },
  sub: { glyph: '⇄', className: 'text-gr-info' },
};

function EventLine({ e, teamName }: { e: TimelineEvent; teamName: string | null }) {
  const icon = ICON[e.kind];
  const alignRight = e.side === 'away';
  return (
    <li className={`flex items-start gap-3 py-2 ${alignRight ? 'sm:flex-row-reverse sm:text-right' : ''}`}>
      <span className="w-12 shrink-0 text-xs font-semibold tabular-nums text-gr-muted">{minuteLabel(e.minute, e.injuryTime)}</span>
      <span className={`mt-0.5 shrink-0 text-sm ${icon.className}`} aria-hidden="true">{icon.glyph}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gr-text">{e.primary}</span>
        <span className="block text-xs text-gr-subtle">
          {e.label}{teamName ? ` · ${teamName}` : ''}{e.secondary ? ` · ${e.secondary}` : ''}
        </span>
      </span>
    </li>
  );
}

/** Goals, cards and substitutions present in the stored record. Renders nothing when there are none. */
export default function MatchEvents({ match }: { match: MatchDetail }) {
  const events = buildTimeline(match);
  if (events.length === 0) return null;
  const nameOf = (side: TimelineEvent['side']) =>
    side === 'home' ? match.homeTeam?.name ?? null : side === 'away' ? match.awayTeam?.name ?? null : null;
  return (
    <ol className="gr-card divide-y divide-gr-border px-4" aria-label="Match events in order">
      {events.map((e, i) => (
        <EventLine key={`${e.kind}-${e.minute}-${e.injuryTime ?? 0}-${i}`} e={e} teamName={nameOf(e.side)} />
      ))}
    </ol>
  );
}

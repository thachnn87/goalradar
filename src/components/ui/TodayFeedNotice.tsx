import { todayListNotice, type TodayListState } from '@/lib/match-freshness';

/**
 * DEP-0.1 (F2) — list-level freshness line for today's match lists. Shows the
 * real KV fetch time of today's feed (never an invented time) and clearly
 * separates current, delayed, last-known (stale) and unavailable data.
 */
export default function TodayFeedNotice({ state }: { state: TodayListState }) {
  const n = todayListNotice(state);
  return n.tone === 'warn' ? (
    <p role="status" className="text-xs text-gr-warn">{n.text}</p>
  ) : (
    <p className="text-xs text-gr-subtle">{n.text}</p>
  );
}

import Link from 'next/link';
import { dayLabel, shiftDay } from '@/lib/football-day';
import { withParams } from './FilterBar';
import { MATCH_DAY_PARAM_MAX_DAYS } from '@/lib/filters';

/**
 * Yesterday / Today / Tomorrow chips plus a native date picker submitted as a
 * GET form — no client JS required, fully keyboard accessible.
 */
export default function DateNav({
  base,
  selected,
  today,
  extraParams = {},
}: {
  base: string;
  selected: string;
  today: string;
  extraParams?: Record<string, string | undefined>;
}) {
  const days = [-1, 0, 1].map((n) => shiftDay(today, n));
  const prev = shiftDay(selected, -1);
  const next = shiftDay(selected, 1);
  const link = (d: string) => withParams(base, { ...extraParams, date: d === today ? undefined : d });
  // 2026-12-03: dates outside the data window return 404 (bounded params) — never link to them.
  const minDay = shiftDay(today, -MATCH_DAY_PARAM_MAX_DAYS);
  const maxDay = shiftDay(today, MATCH_DAY_PARAM_MAX_DAYS);
  const inWindow = (d: string) => d >= minDay && d <= maxDay;
  const chip = 'gr-focus inline-flex items-center rounded-full px-3 py-1.5 text-sm font-medium border transition-colors';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {inWindow(prev) ? (
        <Link rel="nofollow" href={link(prev)} className={`${chip} bg-gr-surface text-gr-muted border-gr-border hover:text-gr-text`} aria-label={`Previous day, ${dayLabel(prev, today)}`}>
          <span aria-hidden="true">‹</span>
        </Link>
      ) : (
        <span className={`${chip} bg-gr-surface text-gr-subtle border-gr-border opacity-50`} aria-hidden="true">‹</span>
      )}
      <ul className="flex gap-1.5">
        {days.map((d) => {
          const active = d === selected;
          return (
            <li key={d}>
              <Link
                rel="nofollow"
                href={link(d)}
                aria-current={active ? 'date' : undefined}
                className={`${chip} ${active ? 'bg-gr-accent text-gr-accent-fg border-gr-accent' : 'bg-gr-surface text-gr-muted border-gr-border hover:text-gr-text'}`}
              >
                {dayLabel(d, today)}
              </Link>
            </li>
          );
        })}
      </ul>
      {inWindow(next) ? (
        <Link rel="nofollow" href={link(next)} className={`${chip} bg-gr-surface text-gr-muted border-gr-border hover:text-gr-text`} aria-label={`Next day, ${dayLabel(next, today)}`}>
          <span aria-hidden="true">›</span>
        </Link>
      ) : (
        <span className={`${chip} bg-gr-surface text-gr-subtle border-gr-border opacity-50`} aria-hidden="true">›</span>
      )}
      <form action={base} method="get" className="flex items-center gap-1.5">
        {Object.entries(extraParams).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
        <label htmlFor="gr-date" className="sr-only">Choose a date</label>
        <input
          id="gr-date"
          type="date"
          name="date"
          min={minDay}
          max={maxDay}
          defaultValue={selected}
          className="gr-focus rounded-gr-sm border border-gr-border bg-gr-surface px-2 py-1 text-sm text-gr-text [color-scheme:inherit]"
        />
        <button type="submit" className="gr-focus rounded-gr-sm border border-gr-border bg-gr-surface-2 px-2.5 py-1 text-sm font-medium text-gr-text hover:border-gr-border-strong">
          Go
        </button>
      </form>
    </div>
  );
}

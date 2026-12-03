import Link from 'next/link';
import { PARAM_ORDER } from '@/lib/filters';

export interface FilterOption { value: string; label: string; href: string }

/**
 * Link-based segmented filter (competition, status, date). Works without JS,
 * is crawlable, and keeps state in the URL.
 */
export default function FilterBar({
  label,
  options,
  selected,
}: {
  label: string;
  options: FilterOption[];
  selected: string;
}) {
  return (
    <nav aria-label={label} className="-mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto">
      <ul className="flex gap-1.5 w-max">
        {options.map((o) => {
          const active = o.value === selected;
          return (
            <li key={o.value}>
              <Link
                rel="nofollow"
                href={o.href}
                aria-current={active ? 'page' : undefined}
                className={`gr-focus inline-block whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium border transition-colors ${
                  active
                    ? 'bg-gr-accent text-gr-accent-fg border-gr-accent'
                    : 'bg-gr-surface text-gr-muted border-gr-border hover:text-gr-text hover:border-gr-border-strong'
                }`}
              >
                {o.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Build a URL with updated search params (drops empty / default values). */
export function withParams(base: string, params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  // Keys in the canonical order the pages enforce (filters.nonCanonicalQuery),
  // so in-app links never cost a 308.
  const rank = (k: string) => { const i = PARAM_ORDER.indexOf(k); return i < 0 ? PARAM_ORDER.length : i; };
  const entries = Object.entries(params).sort((a, b) => rank(a[0]) - rank(b[0]));
  for (const [k, v] of entries) if (v) sp.set(k, v);
  const q = sp.toString();
  return q ? `${base}?${q}` : base;
}

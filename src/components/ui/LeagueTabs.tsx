'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LEAGUE_TABS, leaguePath } from '@/lib/leagues';

/** League Center tab bar — real links (crawlable), current tab via aria-current. */
export default function LeagueTabs({ slug }: { slug: string }) {
  const pathname = usePathname() ?? '';
  return (
    <nav aria-label="League sections" className="-mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto border-b border-gr-border">
      <ul className="flex w-max gap-1">
        {LEAGUE_TABS.map(({ tab, label }) => {
          const href = leaguePath({ slug }, tab);
          const active = pathname === href;
          return (
            <li key={tab}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`gr-focus -mb-px inline-block border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  active ? 'border-gr-accent text-gr-text' : 'border-transparent text-gr-muted hover:text-gr-text'
                }`}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

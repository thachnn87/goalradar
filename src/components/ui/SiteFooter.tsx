import Link from 'next/link';
import CookieSettingsButton from '@/components/consent/CookieSettingsButton';
import { LEAGUES, leaguePath } from '@/lib/leagues';

const COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: 'Football',
    links: [
      { href: '/live', label: 'Live scores' },
      { href: '/fixtures', label: "Today's fixtures" },
      { href: '/results', label: 'Recent results' },
      { href: '/standings', label: 'League tables' },
      { href: '/leagues', label: 'All leagues' },
    ],
  },
  {
    title: 'Leagues',
    links: LEAGUES.map((l) => ({ href: leaguePath(l), label: l.shortName })),
  },
  {
    title: 'Archive',
    links: [
      { href: '/world-cup-2026', label: 'World Cup 2026' },
      { href: '/world-cup-2026-results', label: 'WC 2026 results' },
      { href: '/world-cup-2026-bracket', label: 'WC 2026 bracket' },
      { href: '/world-cup-2026-standings', label: 'WC 2026 groups' },
    ],
  },
  {
    title: 'GoalRadar',
    links: [
      { href: '/about', label: 'About' },
      { href: '/contact', label: 'Contact' },
      { href: '/privacy-policy', label: 'Privacy policy' },
      { href: '/cookie-policy', label: 'Cookie policy' },
      { href: '/terms', label: 'Terms' },
      { href: '/affiliate-disclosure', label: 'Affiliate disclosure' },
    ],
  },
];

export default function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-gr-border bg-gr-surface/40">
      <div className="mx-auto max-w-gr px-4 sm:px-6 py-10">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          {COLUMNS.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-gr-subtle">{c.title}</h2>
              <ul className="mt-3 space-y-2">
                {c.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="gr-focus rounded text-sm text-gr-muted hover:text-gr-text">{l.label}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mt-10 flex flex-col gap-2 border-t border-gr-border pt-6 text-xs text-gr-subtle sm:flex-row sm:items-center">
          <p><span className="font-semibold text-gr-muted">GoalRadar</span> — The Football Companion. Your daily destination for football.</p>
          <CookieSettingsButton className="text-left text-gr-muted hover:text-gr-text sm:ml-auto" />
          <p>Football data provided by football-data.org. Scores may be delayed.</p>
        </div>
      </div>
    </footer>
  );
}

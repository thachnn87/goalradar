'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PRIMARY_NAV, isNavActive } from '@/lib/nav';

/** Desktop primary navigation (≥ md). */
export function DesktopNav() {
  const pathname = usePathname() ?? '/';
  return (
    <nav aria-label="Primary" className="hidden md:block">
      <ul className="flex items-center gap-0.5">
        {PRIMARY_NAV.map((item) => {
          const active = isNavActive(item, pathname);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`gr-focus inline-flex items-center gap-1.5 rounded-gr-sm px-2.5 lg:px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                  active ? 'text-gr-text bg-gr-surface-2' : 'text-gr-muted hover:text-gr-text'
                } ${item.archive ? 'lg:ml-2 lg:border-l lg:border-gr-border lg:pl-4 lg:rounded-none' : ''}`}
              >
                {item.label === 'Live' && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-gr-live" />}
                {item.archive ? (
                  <>
                    <span className="hidden lg:inline">World Cup 2026</span>
                    <span className="lg:hidden">WC 2026</span>
                    <span className="sr-only"> archive</span>
                  </>
                ) : item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Mobile navigation: a fixed bottom tab bar for the five daily destinations
 * plus a "More" sheet (Results, World Cup archive, info pages).
 */
export function MobileNav() {
  const pathname = usePathname() ?? '/';
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const bar = PRIMARY_NAV.filter((i) => i.mobileBar);
  const more = PRIMARY_NAV.filter((i) => !i.mobileBar);

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('a')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const moreActive = more.some((i) => isNavActive(i, pathname));

  return (
    <>
      {open && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/50" onClick={() => setOpen(false)} aria-hidden="true" />
      )}
      <div
        id="gr-more"
        ref={panelRef}
        hidden={!open}
        className="md:hidden fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-50 mx-3 mb-2 rounded-gr border border-gr-border bg-gr-surface p-2 shadow-lg"
      >
        <ul>
          {[...more, { href: '/about', label: 'About GoalRadar' }].map((i) => (
            <li key={i.href}>
              <Link href={i.href} className="gr-focus block rounded-gr-sm px-3 py-3 text-sm font-medium text-gr-text hover:bg-gr-surface-2">
                {i.label}{'archive' in i && i.archive ? ' archive' : ''}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <nav
        aria-label="Primary mobile"
        className="md:hidden fixed inset-x-0 bottom-0 z-50 border-t border-gr-border bg-gr-surface/95 backdrop-blur supports-[backdrop-filter]:bg-gr-surface/85 pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="grid grid-cols-6">
          {bar.map((item) => {
            const active = isNavActive(item, pathname);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`gr-focus flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${active ? 'text-gr-accent' : 'text-gr-muted'}`}
                >
                  <NavGlyph label={item.label} active={active} />
                  {item.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="gr-more"
              onClick={() => setOpen((v) => !v)}
              className={`gr-focus flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${open || moreActive ? 'text-gr-accent' : 'text-gr-muted'}`}
            >
              <NavGlyph label="More" active={open || moreActive} />
              More
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}

/** Minimal inline SVG icons — no icon dependency. */
function NavGlyph({ label, active }: { label: string; active: boolean }) {
  const common = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: active ? 2.2 : 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (label) {
    case 'Home': return <svg {...common}><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>;
    case 'Live': return <svg {...common}><circle cx="12" cy="12" r="3" fill="currentColor" /><path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4" /></svg>;
    case 'Fixtures': return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
    case 'Leagues': return <svg {...common}><path d="M8 4h8v5a4 4 0 0 1-8 0zM12 13v4M8 21h8M5 5H3v2a3 3 0 0 0 5 2M19 5h2v2a3 3 0 0 1-5 2" /></svg>;
    case 'Standings': return <svg {...common}><path d="M4 6h16M4 12h16M4 18h10" /></svg>;
    default: return <svg {...common}><circle cx="5" cy="12" r="1.5" fill="currentColor" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><circle cx="19" cy="12" r="1.5" fill="currentColor" /></svg>;
  }
}

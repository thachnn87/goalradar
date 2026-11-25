/** Primary navigation model (PRODUCT-002 · INFORMATION_ARCHITECTURE.md). */

export interface NavItem {
  href: string;
  label: string;
  /** Additional path prefixes that mark this item active. */
  match?: string[];
  /** Shown in the mobile bottom bar. */
  mobileBar?: boolean;
  archive?: boolean;
}

export const PRIMARY_NAV: readonly NavItem[] = [
  { href: '/',               label: 'Home',      mobileBar: true },
  { href: '/live',           label: 'Live',      mobileBar: true },
  { href: '/fixtures',       label: 'Fixtures',  mobileBar: true, match: ['/schedule'] },
  { href: '/leagues',        label: 'Leagues',   mobileBar: true, match: ['/league/', '/competition/'] },
  { href: '/standings',      label: 'Standings', mobileBar: true },
  { href: '/results',        label: 'Results' },
  { href: '/world-cup-2026', label: 'World Cup 2026', archive: true, match: ['/world-cup-2026'] },
];

export function isNavActive(item: NavItem, pathname: string): boolean {
  if (item.href === '/') return pathname === '/';
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) return true;
  return (item.match ?? []).some((p) => pathname.startsWith(p));
}

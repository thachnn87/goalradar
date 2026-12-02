import Link from 'next/link';
import { DesktopNav } from './NavLinks';

/** Global header. The mobile tab bar lives in <MobileNav/> (rendered by the root layout). */
export default function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-gr-border bg-gr-bg/90 backdrop-blur supports-[backdrop-filter]:bg-gr-bg/75">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-gr-accent focus:px-3 focus:py-2 focus:text-gr-accent-fg">
        Skip to content
      </a>
      <div className="mx-auto flex h-14 max-w-gr items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="gr-focus flex items-center gap-2 rounded shrink-0" aria-label="GoalRadar home">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="14" fill="none" stroke="rgb(var(--gr-accent))" strokeWidth="2.5" />
            <circle cx="16" cy="16" r="8" fill="none" stroke="rgb(var(--gr-accent))" strokeOpacity="0.55" strokeWidth="2" />
            <circle cx="16" cy="16" r="3" fill="rgb(var(--gr-accent))" />
          </svg>
          <span className="leading-none">
            <span className="block text-[17px] font-black tracking-tight text-gr-text">GoalRadar</span>
            <span className="hidden sm:block text-[10px] font-medium uppercase tracking-[0.14em] text-gr-subtle">The Football Companion</span>
          </span>
        </Link>
        <div className="ml-auto">
          <DesktopNav />
        </div>
      </div>
    </header>
  );
}

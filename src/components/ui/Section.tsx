import Link from 'next/link';

/** Page section with an accessible heading and optional "see all" link. */
export default function Section({
  id,
  title,
  href,
  hrefLabel = 'See all',
  aside,
  children,
}: {
  id: string;
  title: string;
  href?: string;
  hrefLabel?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div className="flex items-center gap-3">
        <h2 id={id} className="text-base sm:text-lg font-bold text-gr-text">{title}</h2>
        {aside}
        {href && (
          <Link href={href} className="gr-focus ml-auto text-sm font-medium text-gr-accent hover:text-gr-accent-strong rounded px-1">
            {hrefLabel} <span aria-hidden="true">→</span>
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** Page title block used by every new top-level page. */
export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-gr-text">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-gr-muted">{subtitle}</p>}
      </div>
      {children && <div className="ml-auto">{children}</div>}
    </div>
  );
}

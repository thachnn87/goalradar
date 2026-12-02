import { getLeagueView, LEAGUE_STATIC_PARAMS } from '@/lib/league-view';
import TeamCrest from '@/components/ui/TeamCrest';
import LeagueTabs from '@/components/ui/LeagueTabs';

export const revalidate = 300;
export const dynamicParams = false;
export function generateStaticParams() { return LEAGUE_STATIC_PARAMS; }

/** Shared League Center shell: identity header + tab navigation. */
export default async function LeagueLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const v = await getLeagueView(slug);
  const { league } = v;
  return (
    <div className="space-y-6">
      <header className="flex items-center gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-gr bg-gr-surface border border-gr-border">
          {v.emblem ? <TeamCrest src={v.emblem} name={league.name} size={40} /> : <span aria-hidden="true" className="text-3xl">{league.flag}</span>}
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-gr-subtle">
            {league.region} · {league.type === 'CUP' ? 'Club competition' : 'Domestic league'}
            {v.season ? ` · Season ${v.season}` : ''}
          </p>
          <p className="truncate text-2xl sm:text-3xl font-black tracking-tight text-gr-text">{league.name}</p>
        </div>
      </header>
      <LeagueTabs slug={league.slug} />
      {children}
    </div>
  );
}

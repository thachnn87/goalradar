import { Skeleton } from '@/components/ui/StateMessage';

/**
 * Match Centre loading state — mirrors the header layout (crest / score /
 * crest) so the real content replaces it without layout shift.
 */
export default function MatchLoading() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-10" aria-busy="true">
      <span className="sr-only" role="status">Loading match</span>
      <div className="h-4 w-56 rounded bg-gr-surface-2 motion-safe:animate-pulse" aria-hidden="true" />
      <div className="gr-card p-4 sm:p-6 space-y-4" aria-hidden="true">
        <div className="mx-auto h-3 w-40 rounded bg-gr-surface-2 motion-safe:animate-pulse" />
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
          {[0, 1].map((i) => (
            <div key={i} className={`flex flex-col items-center gap-2 ${i === 1 ? 'order-3' : ''}`}>
              <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-full bg-gr-surface-2 motion-safe:animate-pulse" />
              <div className="h-3 w-20 rounded bg-gr-surface-2 motion-safe:animate-pulse" />
            </div>
          ))}
          <div className="order-2 h-10 w-24 rounded bg-gr-surface-2 motion-safe:animate-pulse" />
        </div>
        <div className="mx-auto h-3 w-48 rounded bg-gr-surface-2 motion-safe:animate-pulse" />
      </div>
      <Skeleton rows={3} />
      <Skeleton rows={4} />
    </div>
  );
}

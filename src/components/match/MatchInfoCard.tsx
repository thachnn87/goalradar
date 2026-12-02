import type { MatchDetail } from '@/lib/types';
import { matchInfoRows, unavailableDetails } from '@/lib/match-centre';
import LocalTime from '@/components/LocalTime';

/** Match facts that exist in the stored record, plus an honest note about what the provider does not supply. */
export default function MatchInfoCard({ match }: { match: MatchDetail }) {
  const rows = matchInfoRows(match);
  const missing = unavailableDetails(match);
  return (
    <div className="gr-card p-4 space-y-3">
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-gr-subtle">Kick-off</dt>
        <dd className="text-gr-text">
          <time dateTime={match.utcDate}>
            {new Date(match.utcDate).toLocaleString('en-GB', {
              day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
            })}{' '}UTC
          </time>
          <LocalTime utcDate={match.utcDate} className="ml-2" />
        </dd>
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-gr-subtle">{r.label}</dt>
            <dd className="text-gr-text">{r.value}</dd>
          </div>
        ))}
      </dl>
      {missing.length > 0 && (
        <p className="text-xs text-gr-subtle">
          Not available for this match from our data provider: {missing.join(', ')}.
        </p>
      )}
    </div>
  );
}

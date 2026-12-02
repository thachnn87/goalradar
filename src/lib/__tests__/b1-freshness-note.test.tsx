/**
 * Batch 1 — Fixtures/Results show the last successful GoalRadar update
 * (stored feed fetchedAt), flag stale data, and never invent a time.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import FreshnessNote from '@/components/ui/FreshnessNote';

const NOW = Date.parse('2026-11-26T12:00:00Z');
const state = { status: 'AVAILABLE', lastUpdated: null } as const;

test('shows "Updated <time> UTC" from the stored fetch time', () => {
  const html = renderToStaticMarkup(
    <FreshnessNote state={state} fetchedAt={NOW - 30 * 60_000} staleAfterMs={6 * 3_600_000} nowMs={NOW} />,
  );
  expect(html).toContain('Updated 26 Nov, 11:30 UTC');
  expect(html).not.toContain('out of date');
});

test('flags data older than the stale window', () => {
  const html = renderToStaticMarkup(
    <FreshnessNote state={state} fetchedAt={NOW - 7 * 3_600_000} staleAfterMs={6 * 3_600_000} nowMs={NOW} />,
  );
  expect(html).toContain('data may be out of date');
  expect(html).toContain('text-gr-warn');
});

test('a feed that was never stored says so — no invented time', () => {
  const html = renderToStaticMarkup(<FreshnessNote state={state} fetchedAt={null} staleAfterMs={1} nowMs={NOW} />);
  expect(html).toContain('Update time not available');
  expect(html).not.toContain('Updated ');
});

test('without fetchedAt the previous provider-timestamp behaviour is unchanged', () => {
  const html = renderToStaticMarkup(<FreshnessNote state={{ status: 'AVAILABLE', lastUpdated: '2026-11-26T10:00:00Z' }} />);
  expect(html).toContain('Provider update 26 Nov, 10:00 UTC');
});

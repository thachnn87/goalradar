/**
 * DEP-0.2B — archived WC-2026 pages must not regenerate (ISR write) or read the
 * provider-backed live feed more often than their frozen content requires.
 *
 * Source-level guard: Next.js reads `export const revalidate` statically, so the
 * literal in each route file IS the effective interval (build route table).
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const APP = join(process.cwd(), 'src', 'app');
const rel = (p: string) => relative(process.cwd(), p).split('\\').join('/');

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return pageFiles(p);
    return name === 'page.tsx' || name === 'layout.tsx' ? [p] : [];
  });
}

const WC_ROUTE_FILES = readdirSync(APP)
  .filter((d) => d === 'world-cup-2026' || d.startsWith('world-cup-2026-'))
  .flatMap((d) => pageFiles(join(APP, d)));

const revalidateOf = (file: string): number | null => {
  const m = readFileSync(file, 'utf8').match(/^export const revalidate = (\d+);/m);
  return m ? Number(m[1]) : null;
};

/** Pages that print the current date — hourly so the date label never lags a day. */
const HOURLY = new Set([
  'src/app/world-cup-2026/matches-today/page.tsx',
  'src/app/world-cup-2026/matches-tomorrow/page.tsx',
  'src/app/world-cup-2026/watch-live/page.tsx',
]);

describe('DEP-0.2B — archived WC route revalidation intervals', () => {
  test('the WC route inventory is found (guards against a silent empty scan)', () => {
    expect(WC_ROUTE_FILES.length).toBeGreaterThan(40);
  });

  test.each(WC_ROUTE_FILES.map((f) => [rel(f), f]))('%s revalidates at most hourly / daily', (name, file) => {
    const r = revalidateOf(file);
    if (r === null) return; // static (no ISR) or inherits — nothing regenerates on a timer
    if (HOURLY.has(name)) expect(r).toBe(3_600);
    else expect(r).toBeGreaterThanOrEqual(86_400);
  });
});

describe('DEP-0.2B — archived WC pages do not read the provider-backed live feed', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

  test.each([
    // Batch 4: the whole data load is gated — frozen matches/standings and an empty
    // live list while archived; the live feed is read only on the non-archived path.
    ['src/components/WCTeamPageContent.tsx', /WC_2026_HISTORICAL_AVAILABLE\s*\?\s*\[[\s\S]*?frozenMatches\(\)[\s\S]*?matches: \[\] as Match\[\][\s\S]*?\]\s*:\s*await Promise\.allSettled\(\[[\s\S]*?getWCLiveMatchesCached\(\)/],
    ['src/app/world-cup-2026/watch-live/page.tsx', /WC_2026_HISTORICAL_AVAILABLE \? Promise\.resolve\(\[\] as Match\[\]\) : getCurrentLiveMatches\(\)/],
    ['src/app/world-cup-2026/matches-today/page.tsx', /WC_2026_HISTORICAL_AVAILABLE \? Promise\.resolve\(new Set<number>\(\)\) : getLiveMatchIdSet\(\)/],
  ])('%s gates its live read on the archive flag', (file, pattern) => {
    const s = src(file);
    expect(s).toMatch(pattern);
    expect(s).toMatch(/import \{ WC_2026_HISTORICAL_AVAILABLE \} from '@\/lib\/wc-frozen';/);
  });

  test('the archive gate is active for the frozen WC-2026@v1 dataset', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { WC_2026_HISTORICAL_AVAILABLE } = require('@/lib/wc-frozen') as typeof import('@/lib/wc-frozen');
    expect(WC_2026_HISTORICAL_AVAILABLE).toBe(true);
  });
});

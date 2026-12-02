// Batch 2 (2026-11-26): ESLint 9 flat config for Next.js 16.
// Replaces the legacy .eslintrc.json (`next lint` was removed in Next 16).
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ['**/*.{js,jsx,mjs,ts,tsx}'],
    rules: {
      // Carried over from .eslintrc.json: crests/flags are remote provider
      // images rendered with <img> deliberately.
      '@next/next/no-img-element': 'off',
      // BASELINE (Batch 2, 2026-11-26) — React Compiler rules introduced by
      // eslint-plugin-react-hooks 7. Lint could not run before Batch 2, so the
      // existing findings (legacy match page, WC countdowns, a few client
      // effects; see docs/reports/goalradar-rebaseline/B2-TOOLCHAIN.md) are
      // tracked as WARNINGS and fixed as those components are rebuilt in
      // Batches 3–4. Flip back to 'error' when the warning count reaches 0.
      'react-hooks/purity': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/error-boundaries': 'warn',
      'react-hooks/static-components': 'warn',
    },
  },
  {
    // CommonJS scripts (e.g. the cron outcome gate run by GitHub Actions).
    files: ['**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'node_modules/**',
    'public/**',
    'coverage/**',
  ]),
]);

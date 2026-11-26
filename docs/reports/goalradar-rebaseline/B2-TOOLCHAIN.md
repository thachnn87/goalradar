# B2 — Toolchain (Execution Phase 1, Batch 2)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the lint baseline changes, CI steps change, or dependencies are added/removed.
Authority: Batch report. CI definition: `.github/workflows/ci.yml`; lint config: `eslint.config.mjs`.

Prepared by an AI agent (Claude Code).

## 1. Lint

| Item | Before | After |
|---|---|---|
| Command | `next lint` (removed in Next 16 → "Invalid project directory") | `eslint .` |
| Config | legacy `.eslintrc.json` (`next/core-web-vitals`) | `eslint.config.mjs` flat config: `eslint-config-next/core-web-vitals` + `/typescript` (16.4.6, matches `next`); `no-img-element` off carried over |
| Result | did not run | **0 errors, 105 warnings** |

First run found 47 errors in 23 files (all pre-existing; lint had not been able to run). Fixed:
- 19 `react/no-unescaped-entities` — apostrophes in JSX text replaced with `&apos;` at the exact reported positions (no copy change).
- 2 `prefer-const`, 3 unused `eslint-disable` directives — `eslint --fix` on those files only.
- `@typescript-eslint/no-require-imports` — off for `*.cjs` (CommonJS by design: `scripts/cron-outcome-gate.cjs`); scoped disable around `jest.resetModules()` requires in one test.
- `@next/next/no-html-link-for-pages` — admin "Refresh" link keeps a full reload on purpose (re-reads KV); inline disable with reason.
- `react-hooks/purity` in the Batch 1 `FreshnessNote` — staleness now judged only when the caller passes `nowMs` (render stays pure).

**Tracked baseline (warnings, not hidden):** React Compiler rules new in `eslint-plugin-react-hooks` 7 — `purity` 8, `error-boundaries` 6, `set-state-in-effect` 5, `static-components` 2 — in the legacy match page, WC countdowns, league pages' `Date.now()` and a few client effects. Set to `warn` in `eslint.config.mjs` with a comment; to be fixed as those components are rebuilt (Batches 3–4) and flipped back to `error` at zero. Also 75 `no-unused-vars` and 9 `no-unused-expressions` warnings (default severity).

## 2. TypeScript

`tsc --noEmit`: **0 errors**. The 2 historical baseline errors (`knockout-graph.test.ts:144`) were fixed in Batch 0 because Next 16.4 type-checks test files during `next build`. New script: `npm run typecheck`.

## 3. CI (`.github/workflows/ci.yml`)

Pull requests and pushes to non-`main` branches: `npm ci` → lint → typecheck → `jest --ci` → `check:wc-frozen` + `check:wc-arch` → keyless `next build`. No secrets, read-only permissions, no deploy step. Takes effect only when pushed (owner).

`scripts/verify-frozen-checksum.mjs` (`npm run check:wc-frozen`): recomputes the canonical sha256 (same procedure as `wc-frozen-dataset.ts`) against a **pinned** `c9498255…54aab`, checks `manifest.json` agrees and that there are 104 matches — a dataset edit cannot pass by also editing the manifest.

## 4. Dependencies

| Change | Evidence |
|---|---|
| Removed `fs-extra`, `@types/fs-extra` | no import in `src`, `scripts`, configs or tests |
| `eslint-config-next` 15.5.4 → 16.4.6 | aligned with `next` 16.4.6 |
| `npm audit fix` (non-breaking) | dev-only critical `handlebars` and other transitive fixes |

`npm audit --omit=dev`: **0**. Full `npm audit`: 19 dev-only (18 moderate, 1 high `brace-expansion`) — remaining fixes need `--force` major upgrades of test tooling (jest/ts-jest chain); not applied (no mass upgrade). `ts-jest` 29 with `jest` 30 remains a tracked compatibility risk; tests pass.

## 5. Validation (executed)

lint 0 errors · tsc 0 · jest **499/499** · `check:wc-frozen` PASS · `check:wc-arch` PASS · build PASS (384 pages, 0 provider calls) · prod audit 0.

# Preview Isolation Readiness

Status: Current. **Code is ready and tested locally. The infrastructure is NOT isolated and NOT cloud-verified.**
Owner: Project maintainer
Last Reviewed: 2026-12-02 (second pass)
Update Trigger: Update after each setup gate, and after every acceptance run on the real Preview.
Authority: Readiness status and Preview acceptance criteria. Setup: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md` (gates A–E). Variables: `PREVIEW-ENVIRONMENT-VARIABLE-INVENTORY.md`. Design: ADR-014.

Prepared by an AI agent (Claude Code). Legend: [V] verified read-only, [L] tested locally, [?] unknown. Names and scopes only; no value was read.

## 1. Infrastructure [V Vercel, 2026-12-02 second pass]

| Item | Now | Required (gate) |
|---|---|---|
| Projects | `goalradar-v2` only (Hobby) | + `goalradar-preview` (C) |
| `goalradar-v2` Ignored Build Step | Automatic | Custom command, tested (A1) |
| `goalradar-v2` protection | Vercel Authentication, Standard. Preview URLs return 302 to sign-in; `goalradar-v2.vercel.app` (a production domain) returns 200. | unchanged |
| Variables | 14 of 15 reach Preview; the 5 KV variables reach All Environments | Production only (A2) |
| Upstash | `goalradar-kv` only | + `goalradar-preview-kv` with marker (B) |
| Legacy Preview `4UGLFw7…` | Ready; protected (302 to sign-in); 2 `vercel.app` URLs; production values; pre-isolation code | delete after A (owner; recommended, not authorised here) |
| `goalradar-preview` | does not exist | All Deployments protection, preview-only build, no Production deployment, no domain (C) |

## 2. Code isolation [L], 688/688 tests

| Requirement | Proof (test file) |
|---|---|
| Preview reads and writes only its own database. The real `@vercel/kv` client runs and every HTTP request is checked by host. | `preview-host-isolation` |
| Preview database missing or down: no fallback to production | `preview-host-isolation` |
| Production database down: Preview unaffected. Preview database down: Production unaffected. | `preview-host-isolation` |
| **New:** the Preview database must carry `goalradar:env = preview` before *any* read or write (build, server start, pages, cache, telemetry, cron). If it is unmarked, wrongly marked or unreachable, KV is off. A pasted production URL causes one marker GET and zero writes. | `preview-host-isolation` (7 new tests) |
| **New:** the seeding script refuses an unmarked database. Only fixture keys are written to a marked one. | `seed-preview-kv` (2 new tests, local 127.0.0.1 stand-in) |
| Production never reads the marker | `preview-host-isolation` |
| No production provider keys, alert webhook or cron secret on Preview | `preview-host-isolation`, `b63-preview-isolation` |
| Production cron secret → 401. Preview cron → `SKIPPED preview_cron_disabled` unless `PREVIEW_CRON_ENABLED=true` **and** the marker is present. | `preview-host-isolation`, `b6-env-guard` |
| `X-Robots-Tag: noindex, nofollow` on Preview | `b6-env-guard` |
| Build-time stripping before prerendering | `b63-preview-isolation` |

Code change in this pass: `verifyPreviewMarker()` (`src/lib/preview-isolation.ts`) runs in `src/instrumentation.ts` and in `next.config.ts`, whose default export is now an async config function. Before this change the marker guarded only cron writes.

## 3. Remaining risks and unknowns

1. **Dual build.** Until A1 is saved, a push also builds the branch in `goalradar-v2`. The code strips the shared values, but defence in depth is missing.
2. **Legacy Preview.** It keeps production values until deleted, and a signed-in visitor's requests use production KV.
3. **Project creation.** Importing deploys `main` as Production. Gate C neutralises this: the build command is `exit 1` on import, then All Deployments protection and a preview-only Ignored Build Step. If the import screen has no build-command override, stop [?].
4. **Storage connection UI.** Whether `goalradar-kv`'s environments can be changed without disconnecting is unverified [?]. If not, A2b stops; that is safe because the code strips those five variables.
5. **Variable naming.** The names created by Upstash's "connect project with prefix" are unverified [?]. The manual option is the default.
6. **Free plan.** The Upstash Free command quota for the Preview database is unconfirmed [?].
7. **Production branch.** Whether Vercel accepts a non-existent Production branch on `goalradar-preview` is unverified [?]. The skip command covers it either way.
8. **Harness flake.** Intermittent empty league prerenders were seen only in the local harness. To be confirmed on the real Preview.

## 4. Preview acceptance tests (Gate E). Cloud only; local runs do not count.

Evidence is recorded per row: deployment id, URL, HTTP status/header, log line (names only) or Upstash metric. Never a value.

| # | Test | Method | Pass | Evidence |
|---|---|---|---|---|
| 1 | Homepage renders | open `/` signed in | 200, content | pending |
| 2 | Fixtures and results render | `/fixtures`, `/results` | 200, fixture rows | pending |
| 3 | Standings render | `/standings`, `/league/premier-league` | tables present | pending |
| 4 | Match details render | a fixture match page | 200 | pending |
| 5 | Team pages render | a fixture team page | 200 | pending |
| 6 | Freshness labels correct | "Updated … UTC" against the seed time | matches the seed age | pending |
| 7 | Labelled test data | team names show "(fixture)" | yes | pending |
| 8 | Preview uses only its own database | runtime log `[PreviewIsolation] KV: preview-database`; `goalradar-preview-kv` metrics rise | yes | pending |
| 9 | No fallback to Production KV | `goalradar-kv` command count against the Gate A baseline (only normal Production traffic); log never shows production names | unchanged | pending |
| 10 | Preview cron disabled | authorised call with `PREVIEW_CRON_SECRET`, by the owner or agent without echoing it | `SKIPPED preview_cron_disabled` | pending |
| 11 | Preview cannot run Production cron | unauthenticated call / Vercel Cron list | 401 / no Preview cron | pending |
| 12 | Production cannot reach Preview KV | `goalradar-v2` has no `PREVIEW_*` variables; `goalradar-preview-kv` Projects list shows no `goalradar-v2` | yes | pending |
| 13 | No provider secrets in browser bundles | fetch `/_next/static/**/*.js` of the Preview; search for variable names and key patterns | none | pending |
| 14 | Protected from unauthorised access | unauthenticated request to the Preview URL and to `goalradar-preview.vercel.app` | 302 to sign-in / 404, never 200 | pending |
| 15 | Not indexable | response header | `X-Robots-Tag: noindex, nofollow` | pending |
| 16 | Production unchanged | `www.goalradar.org` deployment id; `goalradar-v2` shows the push as `CANCELED` | unchanged | pending |

## 5. Status

- Code: ready.
- Infrastructure: Gate A is waiting for the owner.
- **Isolation is not complete until all 16 rows pass on the real `goalradar-preview` + `goalradar-preview-kv`.**

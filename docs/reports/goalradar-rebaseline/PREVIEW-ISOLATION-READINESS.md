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
| `goalradar-v2` Ignored Build Step | **Custom command saved 2026-12-02 (A1 done)** | Custom command, tested (A1) |
| `goalradar-v2` protection | Vercel Authentication, Standard. Preview URLs return 302 to sign-in; `goalradar-v2.vercel.app` (a production domain) returns 200. | unchanged |
| Variables | 14 of 15 reach Preview; the 5 KV variables reach All Environments | Production only (A2). **A2a/A2b stopped 2026-12-02**: blank-value Secret edits and the Upstash prefix field are undocumented and could break the next Production build. Held until rotation / cut-over; safe because of A1 + ADR-014 (`GATE-A-EXECUTION-RECORD.md`). |
| Upstash | `goalradar-kv` only (Free; the account's single Free database) | + `goalradar-preview-kv` with marker (B). **Gate B stopped 2026-12-02**: no second Free database in the Vercel-managed account. Owner chooses a separate Upstash account (Free, recommended) or Pay As You Go (`GATE-B-EXECUTION-RECORD.md`). |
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
4. **Storage connection UI.** [V 2026-12-02] "Update Project Connection" can change environments without disconnecting. But its prefix field is blank (placeholder `STORAGE`), while the live names use `KV`, so a save may rename the production variables. A2b is stopped; the connection stays on All Environments. That is safe because the code strips those five on Preview and A1 stops Preview builds.
4a. **Secret edits.** [V 2026-12-02] The 9 A2a variables are type Secret, and their Edit form has an empty Value box. Saving a scope-only change is undocumented, so A2a is held until each value is re-entered (CP5, CP6, cut-over).
5. **Variable naming.** The names created by Upstash's "connect project with prefix" are unverified [?]. The manual option is the default.
6. **Free plan.** [V 2026-12-02] Free = 1 database per account, 500K commands/month, 250 MB. A Preview database on Free therefore needs its own Upstash account.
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
- Infrastructure: A1 (Ignored Build Step) done and verified 2026-12-02; A2a and A2b are stopped and held (see risks 4 and 4a).
- **Isolation is not complete until all 16 rows pass on the real `goalradar-preview` + `goalradar-preview-kv`.**

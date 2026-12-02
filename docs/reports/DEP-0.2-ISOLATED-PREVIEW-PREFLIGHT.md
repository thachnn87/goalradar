# DEP-0.2 — Isolated Preview Preflight

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when the preview-isolation blocker is resolved and Phases C–E are executed.
Authority: Point-in-time verification report. Lower authority than `.ai/CURRENT_SPRINT.md`.

Prepared by an AI agent (Claude Code); every result below must be verified by the owner before it is relied on.

## Overall result: **BLOCKED at Phase B (preview isolation)**

Phase A (local baseline) passes. Phase B fails: the Vercel project `goalradar-v2` shares **all** secrets — the KV store, `CRON_SECRET`, `FOOTBALL_API_KEY` and `API_FOOTBALL_KEY` — between Production and Preview. Any preview deployment would therefore read and write **production KV** and use **production provider credentials**. Isolation cannot be proven without changing project environment variables, which this phase may not do. Per the brief, work stopped before deployment. Phases C, D and E were **not executed**.

No deployment, push, merge, workflow run, cron call, KV access or environment/setting change took place.

---

## 1. Baseline and Git state

| Check | Expected | Observed | Result |
|---|---|---|---|
| Repository root | `C:\dev\goalradar` | `git rev-parse --show-toplevel` → `C:/dev/goalradar` | PASS |
| Branch | `feature/goalradar-platform-rebuild` | same | PASS |
| HEAD | `4378835` | `4378835` | PASS |
| Working tree | clean | `git status --porcelain` empty (before and after the build) | PASS |
| Ancestry | from `a95e69c` | `git merge-base --is-ancestor a95e69c HEAD` OK; `b84d953` also an ancestor | PASS |
| DEP-0.1 commits in order | `de1a0e3` → `a24cf99` → `3302db8` → `4378835` | `git log --oneline`: exactly this order directly on `b84d953` | PASS |
| Package files | unchanged | `git diff --quiet a95e69c HEAD -- package.json package-lock.json` → no diff | PASS |
| Frozen dataset | unchanged | `git diff --stat b84d953 HEAD -- src/data/wc-2026-frozen/` → empty | PASS |
| Frozen checksum | `c9498255…54aab` | recomputed (sha256 of recursive key-sorted JSON, the method in `manifest.json`): `c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab`, 104 matches | PASS |

Note: the sha256 of the raw file bytes (`ed4567aa…`) differs by design; the signed-off checksum is over canonicalised JSON.

Commit history:

```
4378835 docs: record dep-0.1 regression fixes
3302db8 fix: handle cron midnight and extreme retry headers
a24cf99 fix: prevent stale and phantom in-play matches
de1a0e3 fix: restore frozen world cup seo consumers
b84d953 docs: record DEP-0 cache, season, retry and workflow policies
06ea1e3 fix: improve homepage cached live fallback
93226b8 fix: bound provider retry and enforce cron outcomes
da38a36 fix: guard standings season fallback
4ef64eb fix: correct today and recent match cache behavior
a95e69c docs(product): PRODUCT-002 strategy, IA, design system and data contract
```

## 2. Test results (local, 2026-11-26)

| Gate | Command | Result |
|---|---|---|
| Jest | `npx jest --ci` | **PASS** — 25 suites, 400/400 tests, exit 0 |
| TypeScript | `npx tsc --noEmit -p .` | exit 2 — **only the 2 known baseline errors**, `src/lib/__tests__/knockout-graph.test.ts(144,58)` and `(144,81)`, TS2345 `number \| null` → `number`. No new errors. |
| WC architecture guard | `npm run check:wc-arch` | **PASS** — "WC architecture check passed — ONE SOURCE, ONE PIPELINE upheld." |
| Production build | `npm run build` | **PASS** — exit 0, "Compiled successfully", 385/385 static pages, `[Alias] generateStaticParams: 104 WC fixture aliases generated (frozen dataset)` |

Local build environment: there are no `.env*` files except `.env.local.example`. The build had no KV credentials or provider keys (log: `FOOTBALL_API_KEY missing`, `API_FOOTBALL_KEY not set`, `getTodayMatchesCached: KV miss`). No production resource was used.

## 3. Vercel isolation evidence (read-only dashboard inspection)

Source: the Vercel dashboard in the owner's signed-in Chrome, read-only. Only variable names and scopes were read; no values were revealed or recorded. No setting was changed.

- Team: `thachnn87's projects`, plan **Hobby**. The usage panel shows **"Exceeded free resources"** (ISR Writes 364K / 200K).
- Project: `goalradar-v2`, Git `thachnn87/goalradar`.

### Environment variables (names and scopes only)

| Variable | Scope | Preview isolation requirement | Result |
|---|---|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` | **All Environments** | separate KV or none | **FAIL** — preview uses production KV |
| `CRON_SECRET` | Production and Preview | separate preview secret | **FAIL** — shared |
| `FOOTBALL_API_KEY` | Production and Preview | separate key or unset | **FAIL** — shared |
| `API_FOOTBALL_KEY` | Production and Preview | unset | **FAIL** — set |
| `REVALIDATE_SECRET`, `DEBUG_TOKEN` | Production and Preview | preview-only | **FAIL** — shared |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Production and Preview | GA disabled | **FAIL** — GA active on preview |
| `AUTHORITY_CACHE_ENABLED`, `AUTHORITY_CACHE_PILOT`, `ENABLE_ESPN_ENRICHMENT`, `ENABLE_AF_ENRICHMENT` | Production and Preview | config flags | n/a (behaviour flags; with shared KV, enrichment would write production keys) |
| Postgres, Resend, Slack, Google service account, AdSense, OneSignal | not present in project list | unset | PASS (absent) |

### Other settings

| Item | Evidence | Result |
|---|---|---|
| Deployment Protection | Settings → Deployment Protection: Vercel Authentication "Require Log In" toggle **on**, "Standard Protection". Password protection is off (Pro only). | PASS |
| Preview `noindex` | The app sets `robots: { index: true, follow: true }` in `src/app/layout.tsx`; it has no preview-specific `noindex`. Preview noindex relies on Vercel's platform `X-Robots-Tag` on non-production URLs. This needs a response check on a real preview. | **UNVERIFIED** |
| `maxDuration = 300` | Fluid Compute is **Enabled** (Settings → Functions); the plan is Hobby. Vercel's published Hobby + Fluid limit is 300 s. The project's own max-duration value is under the collapsed "Advanced Settings" and was not opened. | **UNVERIFIED** (consistent with docs; confirm in the UI) |

**Conclusion:** isolation **cannot be proven**. Phase B = **BLOCKED**.

## 4. Preview deployment

**Not deployed.** Phase B did not pass. No preview URL exists for this commit.

## 5. Real Upstash EVAL evidence

**BLOCKED.** No isolated KV store exists. The only KV is the production store (scoped to All Environments). The fake-KV unit tests (lock acquire/release/ownership in the jest suite) do **not** prove Upstash `EVAL` compatibility.

## 6. Orchestrator test matrix (Phase D)

| # | Test | Real-preview result | Local unit-test coverage (not a substitute) |
|---|---|---|---|
| 1 | Lock acquire | BLOCKED | fake KV |
| 2 | Lock release via real Upstash EVAL | BLOCKED | fake KV only — **no evidence** |
| 3 | Concurrent run → lock-held, no duplicate work | BLOCKED | fake KV |
| 4 | Release after success | BLOCKED | fake KV |
| 5 | Release after task failure | BLOCKED | fake KV |
| 6 | KV unavailable → fail-closed | BLOCKED | unit test |
| 7 | SUCCESS passes gate | BLOCKED | `scripts/cron-outcome-gate.cjs` tests |
| 8 | PARTIAL non-critical → warn/pass | BLOCKED | gate tests |
| 9 | PARTIAL critical → fail | BLOCKED | gate tests |
| 10 | FAILED → fail | BLOCKED | gate tests |
| 11 | Lock unavailable / 503 → fail | BLOCKED | gate tests |
| 12 | Retry-After 60 s cap / 20 s margin | BLOCKED | `dep01-cron-midnight-retry.test.ts` (F6) |

## 7. Frontend route QA matrix (Phase E)

All rows: **BLOCKED (no isolated preview)**. Local build evidence is shown where it exists.

| Route / check | Preview result | Local evidence |
|---|---|---|
| Homepage, `/live`, `/fixtures`, `/results` | BLOCKED | built; render tests in jest |
| Standings hub + 6 league tabs | BLOCKED | built |
| WC archive | BLOCKED | built from frozen dataset |
| WC aliases (F1) | BLOCKED | 104 aliases pre-generated at build; `dep01-wc-seo.test.ts` (valid, invalid → 404, historical spellings, empty KV) |
| Sitemap 4 — 104 WC URLs (F1) | BLOCKED | `dep01-wc-seo.test.ts` |
| F2 stale > 45 min / Last known / miss ≠ empty | BLOCKED | `dep01-live-freshness.test.tsx` |
| F3 fresh live feed authoritative | BLOCKED | `dep01-live-freshness.test.tsx` |
| F4 midnight key/date alignment | BLOCKED | `dep01-cron-midnight-retry.test.ts` |
| F6 extreme Retry-After | BLOCKED | `dep01-cron-midnight-retry.test.ts` |
| Desktop, 375 px, dark theme, loading/current/delayed/stale/empty/unavailable | BLOCKED | none visual |

## 8. Screenshots

None. No preview deployment from `C:\dev\goalradar` exists. Per the rules, no screenshots were taken from any other checkout or deployment. The one dashboard screenshot used for the Deployment Protection check is not app evidence and is not included.

## 9. Browser console / network findings

There is no preview to inspect. One relevant observation from the **local build log**:

- **Finding N1 — page rendering dispatches a provider request.** During static generation, `[LIVE CACHE] miss | live-matches | fetching from API` is followed by `[PROVIDER_CALL] provider=football-data | endpoint=getLiveMatches()` (8 times) and `[RATE_LIMITER] dispatching`. This happens even with `FOOTBALL_API_KEY` unset. Locally that means an unauthenticated request. On a preview or production build with the shared key, page rendering would spend the **production provider quota**. This is a page-render provider call, not orchestrator seeding. It predates DEP-0.1 (live-cache path) but is relevant to "page rendering must not trigger unintended provider requests". It was not changed (no code changes in this phase). Needs owner triage.
- Also in the build log: `[API-AUDIT] DUPLICATE "/matches?dateFrom=…#meta" — called 7x in last 3000ms`. These are in-process cache hits, not provider calls. Informational only.

## 10. Production readiness gaps — owner-executed, read-only checklist

The AI did not access production KV. The owner runs these read-only checks:

1. **API-Football standings without season metadata** — in the Upstash console (read-only), inspect the `goalradar:/competitions/*/standings` and `goalradar:dr:/competitions/*/standings` entries for `season`/`provider` fields. Record which lack a season. Do not delete or edit them.
2. **KV quota and usage** — Upstash console → database → Usage. Past build logs showed `ERR max requests limit exceeded` (limit 500 000). Record the current monthly request count, the limit and the reset date.
3. **Vercel plan and maxDuration** — the plan is **Hobby** and **free resources are exceeded** (ISR Writes 364K/200K). Open Settings → Functions → Advanced Settings and confirm the 300 s max duration. Decide whether Hobby limits are acceptable or a plan change is needed. Hobby has no password protection or IP allow-listing.
4. **Production workflow schedule and outcome gate** — `.github/workflows/orchestrator-cron.yml` runs `*/15 * * * *` against `https://www.goalradar.org/api/cron/orchestrator`. The gate (`scripts/cron-outcome-gate.cjs`) is fetched from the default branch, so it only takes effect after a merge to `main`. In GitHub Actions, confirm whether the workflow is enabled on `main` and which version of it runs.
5. **Canonical host mismatch** — `src/app/robots.ts` declares `host`/`sitemap` on the apex `https://goalradar.org`, while the workflow targets `https://www.goalradar.org`. In Vercel → Domains, confirm which host is primary and which redirects. No change was made.

## 11. Gate summary

| Gate | Result | Evidence |
|---|---|---|
| A1 Git baseline | **PASS** | §1 |
| A2 Frozen checksum | **PASS** | §1 recomputation |
| A3 Package files unchanged | **PASS** | §1 |
| A4 Jest | **PASS** | 400/400 |
| A5 TypeScript | **PASS (baseline only)** | 2 known errors, none new |
| A6 Build | **PASS** | exit 0, 104 aliases |
| A7 WC guard | **PASS** | guard output |
| B1 Separate KV | **FAIL** | KV vars scoped All Environments |
| B2 Preview CRON_SECRET | **FAIL** | Production and Preview |
| B3 FOOTBALL_API_KEY separate/unset | **FAIL** | Production and Preview |
| B4 API_FOOTBALL_KEY unset | **FAIL** | set for Preview |
| B5 No DB/email/Slack/Google creds | **PASS** | absent from project list |
| B6 GA/Ads/OneSignal disabled | **FAIL** | GA ID set for Preview |
| B7 Deployment Protection | **PASS** | Vercel Authentication on |
| B8 Preview noindex | **UNVERIFIED** | needs response check |
| B9 maxDuration 300 supported | **UNVERIFIED** | Hobby + Fluid; confirm in UI |
| **Phase B overall** | **BLOCKED** | isolation not provable |
| C Preview deployment | **BLOCKED** | — |
| D Orchestrator / Upstash EVAL | **BLOCKED** | no isolated KV |
| E Frontend QA / screenshots | **BLOCKED** | no preview |
| F Production gap checklist | **PREPARED** | §10 (owner to execute) |

**Production readiness is not claimed.**

## 12. Recommended next action (owner decision required)

To unblock, the owner must make **one** of these environment changes. The AI must not make them.

- **Option 1 (preferred): a separate Vercel project for preview QA**, e.g. `goalradar-preview`, linked to the same repo. Give it its own Upstash database and its own random `CRON_SECRET`/`REVALIDATE_SECRET`/`DEBUG_TOKEN`. Leave `FOOTBALL_API_KEY` either unset or set to a separate key, and leave `API_FOOTBALL_KEY` and `NEXT_PUBLIC_GA_MEASUREMENT_ID` unset. Leave Vercel Authentication on. Production settings stay untouched.
- **Option 2: re-scope the existing project's variables.** Change every secret and KV variable from "Production and Preview"/"All Environments" to Production only. Then add Preview-only values pointing at a new Upstash database. This edits production env scoping and needs an explicit owner change window.

After that: rerun Phases B–E against the protected preview, including the real Upstash `EVAL` lock-release test and the response `noindex` check. Also triage finding N1 (provider call during page render). DEP-1, DEP-2, UX-005 and UX-006 remain not started.

## 13. Clarification (2026-11-26, DEP-0.2B.1)

Appended later; the evidence above (HEAD `4378835`) is unchanged.

- Since this preflight, the ISR remediation was committed locally as `b81fa25` on top of `4378835` (not pushed, not merged, not deployed) and reviewed in `docs/reports/DEP-0.2B-ISR-INDEPENDENT-REVIEW.md`.
- The Phase B blocker is **unchanged**: Production and Preview still share KV, secrets and provider keys, so DEP-0.2 remains **BLOCKED** and no preview exists.
- The 364K / 200K ISR Writes figure remains **unattributed**. The review's remaining upper-bound estimate (≈ 317K/month, 82 % from `/` and the 30 league tabs) is a formula estimate, not measured usage. Per-route Vercel Usage data is an outstanding owner action.

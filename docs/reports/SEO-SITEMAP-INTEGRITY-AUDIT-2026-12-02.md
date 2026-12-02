# Sitemap & Technical SEO Integrity Audit — 2026-12-02

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update after any sitemap/robots/canonical change or after Search Console re-reads the sitemap.
Authority: Evidence report. Rules live in `docs/seo/CANONICAL_MAP.md`.

## 1. Verdict: PASS WITH ISSUES

The live sitemap is correct: it is valid, complete, uses only www URLs, and lists only indexable pages. Three evidence-backed defects were fixed and deployed: fabricated `lastmod` dates, a doubled title suffix on 104 pages, and invalid WC hub schema. The remaining issues are P2 and on the Google side (§6, §11). The "0 discovered pages" figure in Search Console can't be re-checked from here because there is no GSC access.

## 2. Architecture (verified in source and Production)

- `/sitemap.xml` is a **sitemap index**. A rewrite in `next.config.ts` sends it to `src/app/api/sitemap-index/route.ts`. The index lists 6 children, `/sitemap/0..5.xml`, which come from `generateSitemaps()` in `src/app/sitemap.ts`.
- Children: 0 core (12), 1 WC flat SEO (8), 2 WC hub (163), 3 league centre (30), 4 matches + predictions (2,708), 5 league team pages (111). **Total 3,032.**
- Data sources: static lists, the frozen `WC-2026@v1` dataset, and `get*Cached` (L1 → KV read-only → static/empty). Sitemap generation makes **no provider calls**. A Jest test mocks the provider module so any access throws.
- `robots.ts` returns `Allow: /`, disallows `/admin/ /api/ /newsletter/`, and declares `Sitemap: https://www.goalradar.org/sitemap.xml` and `Host: https://www.goalradar.org`.
- `metadataBase` and all canonicals come from `SITE_ORIGIN = https://www.goalradar.org` (ADR-013).
- Preview gets `X-Robots-Tag: noindex, nofollow` on every path when `VERCEL_ENV=preview` (`next.config.ts`).

## 3. Root cause of "0 discovered pages"

| Cause | Status | Evidence |
|---|---|---|
| Cross-host sitemap. Before the cut-over, Production served `main@832d0a0`, which hard-coded `https://goalradar.org` in the sitemap index (`api/sitemap-index/route.ts:22`), in every child URL (`sitemap.ts:51`), in robots and in `metadataBase`, while the apex 308-redirects to www. The www sitemap (last read Jun 11) pointed Google to apex children on another host. The apex sitemap (last read Nov 25) redirected to www and then listed apex URLs that all redirect. | **Confirmed in code history; high confidence that it caused the count.** | `git show 832d0a0:src/app/api/sitemap-index/route.ts`; the apex 308 is confirmed live today and recorded in `src/lib/site.ts`. |
| Fix already in Production | Confirmed | `769a9cf` (ADR-013) was deployed by the 2026-12-02 cut-over (`bd73aa4`), after both GSC reads. |
| Google hasn't re-read since | Confirmed by dates | GSC last reads were Jun 11 and Nov 25, both before the 2 Dec deploy. |
| Empty index or children, invalid child references, XML errors, robots blocks, noindex, redirect URLs | **Ruled out for the current state** | §10 |
| Whether the GSC properties are Domain or URL-prefix (this affects cross-host acceptance) | Not verified | No GSC access |

## 4. Before/after URL counts

| Child | Before (pre-fix, 2 Dec) | After (`38f1850`) | `<lastmod>` before → after |
|---|---|---|---|
| 0 | 12 | 12 | 12 (request-time or hand-typed) → 0 |
| 1 | 8 | 8 | 8 → 0 |
| 2 | 163 | 163 | 163 → 0 |
| 3 | 30 | 30 | 30 → 0 |
| 4 | 2,708 | 2,708 | 2,708 → 2,708 (provider `lastUpdated` for 2,604; frozen archive date 2026-08-26 for 104) |
| 5 | 111 | 111 | 111 → 0 |
| Total | 3,032 | 3,032 | |

URL membership did not change. Only the `lastmod` values changed.

## 5. Route coverage and indexability matrix (Production, 2 Dec)

| Route family | Indexable | In sitemap | HTTP | Canonical | Robots | Reason |
|---|---|---|---|---|---|---|
| `/` | yes | 0 | 200 | self (www) | index | core |
| `/live` `/fixtures` `/results` `/standings` `/leagues` | yes (bare path); `?param` variants are noindex | 0 | 200 | self | index | core hubs; parameter variants excluded |
| `/league/{slug}[/fixtures\|results\|standings\|teams]` ×6 leagues | yes | 3 (30) | 200 | self | index | evergreen league intents |
| `/competition/{code}` | no (308 → `/league/…`) | no | 308 | — | — | legacy redirect |
| `/schedule` | no (308 → `/fixtures`) | no | 308 | — | — | legacy redirect |
| `/match/{id}-{slug}` league | yes; unknown id is noindex | 4 | 200 | self | index | recent and upcoming from the KV cache |
| `/match/{wcId}-{slug}` WC archive | yes | 4 (104) | 200 | self | index | frozen dataset, exactly 104 |
| `/predict/{id}-{slug}` | yes | 4 (upcoming/live only) | 200 | self | index | finished predictions excluded |
| `/{home}-vs-{away}-prediction\|-live-score` | no (308) | no | 308 | — | — | aliases are never listed |
| `/teams/{id}-{slug}` | yes; unknown id is noindex | 5 (111) | 200 | self | index | teams from the standings of the 6 leagues |
| `/team/{id}` | no (redirect) | no | — | — | — | legacy |
| `/world-cup-2026` hub, flat pages, groups, rounds, teams, venues, TV, watch-live | yes | 1, 2 | 200 | self | index | WC archive |
| `/world-cup-2026/results`, `/scores`, `/standings` | no (redirects) | no | 3xx | — | — | intentionally omitted |
| Legal: about, contact, privacy, terms, affiliate, cookie | yes | 0 | 200 | self | index | trust pages |
| `/admin/*` `/api/*` `/newsletter/*` | no | no | — | — | disallowed and noindex | internal |

## 6. Findings

- **P0:** none in the current state. The historical P0 was the apex/www cross-host sitemap (§3), fixed by ADR-013 before this audit.
- **P1 (fixed):** 104 WC match pages had the title `… | GoalRadar | GoalRadar`. `frozenMatchMetadata` didn't use `pageTitle()`.
- **P1 (fixed):** The `/world-cup-2026` JSON-LD had `eventStatus: EventCompleted`, which is not a schema.org EventStatusType and is flagged by validators.
- **P1 (fixed):** All 324 entries in sitemaps 0/1/2/3/5 (and any match entry lacking `lastUpdated`) had `lastmod` set to the request time (`new Date()`), or to hand-typed dates such as `2025-01-01` on legal pages that were rewritten on 2026-11-26. They are now omitted unless data backs them.
- **P2 (fixed):** The WC hub emitted two BreadcrumbList blocks. The manual copy was removed and the `<Breadcrumb>` component's copy kept.
- **P2 (open):** Child sitemaps are served `Cache-Control: public, max-age=0, must-revalidate` (`X-Vercel-Cache: MISS` on every fetch). The `next.config.ts` header rule for `/sitemap/:id*.xml` has no effect because Next overrides Cache-Control on its own routes. The cost is a few KV reads and no provider calls. The fix would mean turning the children into route handlers, which is out of scope.
- **P2 (open):** `/world-cup-2026/teams/{slug}` and `/world-cup-2026/teams` still emit two BreadcrumbList blocks (manual plus component). Google tolerates this. Remove the manual copy in a later batch.
- **P2 (open):** `http://goalradar.org` takes 2 hops (→ https apex → www). This is the platform default, and DNS/domain settings are out of scope.
- **P2 (open):** `goalradar-v2.vercel.app` serves Production with a 200. Its canonical points to www, so there is no duplicate-index risk.
- **P2 (note):** 1,209 `/predict/*` pages are indexable. Watch GSC for "Crawled – currently not indexed" and prune if they come out thin. That is a product decision.
- **Note:** `/about` and `/contact` titles contain "GoalRadar" twice because the brand is in the page name. This is intentional and not a duplicate suffix.

## 7. Files changed

- `src/app/sitemap.ts`: removed fabricated `lastModified`, kept only values backed by data, added the policy comment.
- `src/components/FrozenMatchDetail.tsx`: `title: pageTitle(title)`. OG/Twitter titles are unchanged.
- `src/app/world-cup-2026/page.tsx`: valid EventStatusType; removed the duplicate BreadcrumbList.
- `src/lib/__tests__/seo-sitemap-integrity.test.ts` (new): 9 gates.
- `docs/seo/CANONICAL_MAP.md`: lastmod rule.
- Frozen data, redirects, robots, routes and Preview isolation are untouched.

## 8. Tests (local, branch `fix/sitemap-seo-integrity`)

- New suite: 9/9 pass. Against the pre-fix source, 3 fail (lastmod, title, schema), which shows the tests catch these defects.
- Full Jest: **710/710**, 52 suites. `tsc --noEmit`: 0 errors. ESLint: 0 errors, 83 warnings (all pre-existing). `next build`: PASS, including the `check:wc-arch` prebuild.
- `check:wc-frozen`: sha256 `c9498255d554bb46…`, **104 matches**, unchanged. `check:secrets`: clean.

## 9. Deployment

- Commit `2a1f08f`, merged as `38f1850` (`--no-ff`) and pushed to `main` (`bd73aa4..38f1850`, no force). The push also carried 2 existing unpushed docs commits (`7256192`, `6079f04`).
- Vercel `goalradar-v2` Production deployment **`BNQXX3dZZXfyHgwdMiEp8VHnpUtk`**: "Deployment has completed".
- `goalradar-preview` was "Canceled by Ignored Build Step" for `main`, so Preview isolation is preserved.

## 10. Post-deployment verification (Production, 2 Dec, after `38f1850`)

- `https://www.goalradar.org/robots.txt`: 200 `text/plain`. It declares only the www sitemap.
- `https://www.goalradar.org/sitemap.xml`: 200 `application/xml`, a sitemap index with 6 `<loc>` entries, all `https://www.goalradar.org/sitemap/{0..5}.xml`.
- `https://goalradar.org/sitemap.xml`: 308 → www (1 hop), then 200. `http://goalradar.org/sitemap.xml`: 2 hops, then 200.
- All 6 children return 200 `application/xml`. All 7 files parse as XML (PowerShell `[xml]`).
- 3,032 URLs: **0 duplicates, 0 non-www, 0 apex, 0 vercel.app/localhost, 0 `/api|/admin|/newsletter`**.
- URL checks (GET, no redirect following, 800 URLs): all 324 URLs in children 0/1/2/3/5, all 104 WC match URLs, and a 1-in-7 sample of 372 league match/predict URLs. Results: **800 × 200, 0 redirects, 0 4xx/5xx, 0 missing canonicals, 0 canonical ≠ URL, 0 noindex (meta or header), 0 doubled title suffixes**. The other 2,232 match/predict URLs were not individually fetched.
- JSON-LD on `/world-cup-2026` is now `SportsEvent(EventScheduled), BreadcrumbList` with a single breadcrumb. The WC match page title ends `| GoalRadar` once.
- Preview: `goalradar-preview.vercel.app` → 404 (no Production deployment there). Gate E recorded that unauthenticated per-deployment Preview URLs → 302 to Vercel sign-in, and `X-Robots-Tag: noindex, nofollow`. No new Preview deployment was built, so those were not re-tested here.

## 11. Search Console owner actions (manual)

1. In the **www** property (or the Domain property, if you have one), keep `https://www.goalradar.org/sitemap.xml` and resubmit it so Google reads it again.
2. **Remove** the `https://goalradar.org/sitemap.xml` submission. The apex redirects to www, so one canonical sitemap is enough.
3. Expect a delay of days to weeks before "Discovered pages" and the indexing reports refresh. Submitting a sitemap does not guarantee indexing.
4. Use URL Inspection → Request indexing for these URLs only, not every dynamic URL:
   1. `https://www.goalradar.org/`
   2. `/live`, `/fixtures`, `/results`, `/standings`, `/leagues`
   3. `/league/premier-league`, `/league/champions-league`, `/league/la-liga`, `/league/bundesliga`, `/league/serie-a`, `/league/ligue-1`
   4. `/league/premier-league/standings`
   5. `/world-cup-2026`
   6. One Match Centre page, e.g. `/match/400021443-mexico-vs-south-africa`, plus one current league match from `/fixtures`
   7. One Team Centre page, e.g. `/teams/57-arsenal-fc`
5. After Google re-reads the sitemap, check the per-child counts in GSC against §4.

## 12. Rollback

- Previous Production: `CoRZF82DKKHdMptPTAFL6uGEfm8z` (`bd73aa4`). In Vercel → Deployments → Instant Rollback.
- Or `git revert -m 1 38f1850` on `main` and push.
- Older baseline: `2zXUdCnFAuCRt6SmkMSdRCVQtHm4` (`832d0a0`).

## 13. Not verified

- Search Console state: property type, current discovered count, whether a re-read happened. There is no GSC access.
- 2,232 of the 2,708 sitemap/4 URLs were not individually fetched. They were sampled at 1 in 7, with 0 failures.
- Preview behaviour on a fresh Preview deployment (none was built). Preview protection was verified in code and by the Gate E record.
- Google's rendering of the pages, and Rich Results Test output. Validation here was structural only.

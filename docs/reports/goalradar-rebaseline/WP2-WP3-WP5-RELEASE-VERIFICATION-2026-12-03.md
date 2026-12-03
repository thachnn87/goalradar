# WP2 / WP3 / WP5 release verification (2026-12-03)

Status: Current. Verdict **PARTIALLY RECOVERED — DATA RESTORE BLOCKED** (Production KV `goalradar-kv` suspended on the Upstash Free quota).
Owner: Project maintainer
Last Reviewed: 2026-12-03
Update Trigger: Update on Production deploy of `fix/bounded-cache-keys`, on KV reset, and on the first scheduled GitHub run.
Authority: Evidence for WP2 (CDN), WP3 (URL normalisation, DateNav, SEO) and WP5 (scheduled orchestration). Incident: `INC-2026-12-03-KV-QUOTA-EXHAUSTION.md` §8.7.

Labels: **VERIFIED** (observed in this session), **REPORTED** (from a document or another tool, not re-observed), **NOT VERIFIED**, **NOT OBSERVABLE** (layer cannot be seen from outside), **BLOCKED**, **FAILED**.

## 1. WP2 — CDN behaviour (Production `www.goalradar.org`, deployment `d6b28dd`)

Method: `curl` of public URLs, no secrets, no purge. Matching routes used a unique `cdn=` tag so each test began on an empty cache key. Raw output was kept in the session scratchpad.

| Route | UTC | 1st | 2nd (+3 s) | +150 s | after SWR refill | expired (>720 s idle) | Cache-Control | Verdict |
|---|---|---|---|---|---|---|---|---|
| `/fixtures?competition=FL1&cdn=T` | 12:19–12:46 | 200 MISS | 200 HIT age 25 | STALE age 192 | HIT age 25 | MISS 0.42 s → HIT 0.16 s | `private, no-cache, no-store` | VERIFIED |
| `/results?competition=SA&cdn=T` | same | 200 MISS | HIT age 25 | STALE age 192 | HIT age 24 | MISS 0.39 s → HIT 0.13 s | same | VERIFIED |
| `/live?cdn=T` | same | 200 MISS | HIT age 23 | STALE age 189 | HIT age 22 | MISS 2.37 s → HIT 0.14 s | same | VERIFIED |
| `/standings?competition=PD&cdn=T` | same | 308 MISS | HIT | STALE | HIT | MISS 0.38 s → HIT 0.16 s | same | VERIFIED (legacy 308 cached) |
| `/` | 12:19–12:33 | 200 HIT age 98 | STALE age 120 | HIT age 14 | HIT age 38 | n/a | `public, max-age=0, must-revalidate` (ISR) | VERIFIED |
| `/match/560668-coventry-city-fc-vs-ipswich-town-fc` | 12:19–12:34 | 200 MISS | MISS | MISS | MISS | MISS | `private, no-cache, no-store` | **FAILED** (never cached) → fixed on branch |
| `/teams/57-arsenal-fc` | same | 200 MISS | MISS | MISS | MISS | MISS | same | **FAILED** → fixed on branch |

Additional observations (VERIFIED):
- **Invalid params are cached as 404s:** `/fixtures?date=2031-01-01`, `/results?status=nope` and `/fixtures?team=a/b` returned 404 MISS, then 404 HIT one second later.
- **No request collapsing:** six concurrent requests for a new key were all MISS. Each was a function invocation.
- **The `Vercel-CDN-Cache-Control` header never reaches the client:** the edge consumes it, so its effect is visible only through `x-vercel-cache` and `age`.
- **First "expired" probe was not expired:** at 12:33:45 the URLs were still STALE (age 665). The STALE hit at 12:22:40 had refilled them, so the 720 s window had not elapsed. A second probe at 12:46:31, after more than 720 s with no requests, observed MISS. Effective window: `max-age=120` plus `stale-while-revalidate=600`.

**Why match and team pages were never cached (VERIFIED):**
- The Upstash client defaults every request to `cache: "no-store"` (`node_modules/@upstash/redis/nodejs.mjs:228`).
- Because of that, the `/match/[id]` and `/teams/[slug]` renders are dynamic: the build lists them as `ƒ`, and they are absent from `prerender-manifest.json`. Their `export const revalidate = 300` is ineffective.
- **Fix (branch):** add `Vercel-CDN-Cache-Control: max-age=300, stale-while-revalidate=600` for `/match/:id` and `/teams/:slug` (`next.config.ts`). The pages read no cookies or headers, so the output is identical for every visitor.
- **Production effect NOT VERIFIED:** that needs a Production deploy.

**Sitemaps were never cached at the edge (VERIFIED, 12:55 UTC):**
- `/sitemap/0–5.xml` returned MISS on every fetch, with age 0 and `Cache-Control: public, max-age=0, must-revalidate`.
- The `max-age=3600, s-maxage=3600` rule in `next.config.ts` reaches the response locally under `next start`, but not on Vercel. Every crawler fetch was therefore a function run plus KV reads.
- **Fix (branch):** `Vercel-CDN-Cache-Control: max-age=3600, stale-while-revalidate=86400` on `/sitemap.xml` and `/sitemap/:file`. Locally VERIFIED. Production effect NOT VERIFIED.

**Sitemap content during the outage (VERIFIED, BLOCKED on data):**
- The index has 6 children: 12 + 8 + 163 + 30 + 104 + 0 = 317 URLs, against 3,032 in the 2026-12-02 audit.
- The team sitemap is empty and match URLs are reduced, because the data-driven children read the suspended KV.
- No code defect. Re-check after the KV reset.

Layer attribution per request:

| Layer | How it shows | Status |
|---|---|---|
| Edge cache | `x-vercel-cache` HIT / STALE / MISS, `age` | VERIFIED |
| Function | MISS (synchronous render, 0.38–2.4 s) or STALE (background refill) | VERIFIED by inference from headers and timing. Function logs were not read. |
| Instance memory (pool memo 60 s, home-live memo 60 s, overlay cache 30 s) | Not exposed in any response | NOT OBSERVABLE |
| KV | Suspended. Pages render the "not available" states (`/results`: "not available right now"; `/standings`: "temporarily unavailable"; `/fixtures`: 0 match links) | VERIFIED (symptom). Per-request command counts are NOT OBSERVABLE. |
| Provider | Page renders make no provider calls (ADR-012; `match-snapshot.ts:520`) | VERIFIED in code. NOT OBSERVABLE at runtime. |

## 2. WP3 — URL normalisation (branch `fix/bounded-cache-keys`)

**Method:**
- 96 cases via `curl` against `next start` of the branch build, with KV disabled. This is valid for these tests because redirects and 404s happen before any data read.
- Spot checks on the isolated Preview `goalradar-preview-4w1wrb7b3…` (project `goalradar-preview`, own KV) in signed-in Chrome.

**Final matrix (VERIFIED, local):** 0 loops, at most 1 hop, every invalid value is a 404 with no redirect first.

| Case | `/fixtures` | `/results` | `/live` | `/standings` |
|---|---|---|---|---|
| bare / valid (`?competition=PL`, `all`) | 200 | 200 | 200 | bare 200; `PL` → 308 `/league/premier-league/standings` |
| unknown key `?utm_source=x` | 308 → bare | 308 → bare | 308 → bare | 308 → `/standings` |
| unknown + valid `?competition=PL&fbclid=…` | 308 `?competition=PL` | same | same | 308 → league table (1 hop; was 2) |
| duplicate `?competition=PL&competition=SA` | 308 `?competition=PL` (first wins) | same | same | 308 → league table |
| empty `?competition=` / `?date=` | 308 → bare | 308 → bare | 308 → bare | 308 → `/standings` (was 200 duplicate) |
| invalid `TOOLONGX`, `<x>`, malformed `%E0%A4%A` | 404 | 404 | 404 | 308 → `/standings` |
| unknown code `ZZ` / `zz` | 404 (was 200) | 404 | 404 | 308 → `/standings` |
| case `pl` / `ALL` | 308 `PL` / `all` | 308 | 308 | 308 → league table |
| encoded `%50%4C` (= `PL`) | 200 (decoded before the page sees it; see §6) | 200 | 200 | 308 → league table |
| order `competition=PL&date=D` | 308 `?date=D&competition=PL` | 308 | n/a | n/a |
| date today, ±30 | 200 | 200 | 308 → `/live` (date not accepted) | n/a |
| date ±31, `2026-02-30`, `abc` | 404 | 404 | n/a | n/a |
| status `live` / `nope` | 200 / 404 | `status` → 308 bare | n/a | n/a |
| team `Arsenal` / `a/b` / 41 chars / empty | 200 / 404 / 404 / 308 bare | n/a | n/a | n/a |
| legacy `/schedule?competition=PL` | 308 `/fixtures?competition=PL` | | | |

**Preview spot checks (VERIFIED, final URL in Chrome):**
- `/fixtures?competition=pl&utm_source=x` → `/fixtures?competition=PL`
- `/fixtures?competition=PL&date=2026-12-03` → `/fixtures?date=2026-12-03&competition=PL`
- `/results?competition=PL&competition=SA` → `/results?competition=PL`
- `/live?competition=PL&fbclid=1` → `/live?competition=PL`
- `/standings?competition=PL&fbclid=abc` → `/league/premier-league/standings` (1 hop)
- `/standings?competition=` → `/standings`
- `/fixtures?competition=ZZ` and `/fixtures?date=2027-01-03` → "404 Page not found"

**Data read before validation (VERIFIED in code):**
- The `nonCanonicalQuery` redirect and `invalidMatchDayParams` → `notFound()` both run before `getMatchPool` (`fixtures` lines 58–65, `results` 52–57) and before the `/live` feed reads (line 54–64).
- `/standings` redirects before `getLeagueView`.

**In-app links (VERIFIED by test):**
- `withParams` emits keys in the canonical order, so filter, DateNav and form links never cost a 308.
- The team search form posts in DOM order date, competition, status, team, which is already canonical. An empty team value is one 308 to the clean URL.

**DateNav (VERIFIED, local HTML):**

| Page | Prev | Next | Picker |
|---|---|---|---|
| `/fixtures` (today) | link "Yesterday" | link "Tomorrow" | `min=2026-11-03 max=2027-01-02` |
| `/fixtures?date=2027-01-02` (+30) | link | **none** (disabled span) | same |
| `/fixtures?date=2026-11-03` (−30) | **disabled span** | link | same |
| `/results?date=2026-11-03`, `?date=2026-11-20&competition=PL` | disabled / link | link | same |

**Historical results data: BLOCKED.**
- Production `/results?date=2026-11-20` and `?date=2026-12-01` show "No results found".
- KV is suspended, so this is not a code defect. Re-test after the KV reset and the first ingestion.

**SEO (Production, VERIFIED):**
- **robots.txt** disallows `/fixtures?`, `/results?`, `/live?` and `/standings?`, and lists `Sitemap: https://www.goalradar.org/sitemap.xml`.
- **Sitemap:** an index of 6 child sitemaps holding 317 URLs (reduced by the KV outage; see §1), none with a query string and none on the apex host. The bare `/fixtures`, `/results`, `/live` and `/standings` are included.
- **Canonicals:** every variant page is `noindex, nofollow` with a canonical pointing at the bare path, and bare pages are indexable (branch build).
- **Hosts:**
  - `https://goalradar.org/*` → one 308 to `https://www.goalradar.org/*`, path and query kept.
  - `http://goalradar.org/live` → 2 hops (`https://goalradar.org/live`, then www). This is a Vercel domain-level chain and pre-existing. It was not changed, because DNS and domain settings are out of scope.

## 3. WP5 — GitHub scheduled orchestration

See §7 (filled at the 13:17 UTC slot).

## 4. Release gates (branch `fix/bounded-cache-keys` @ `6b94e94`, base `origin/main` `d6b28dd`)

| Gate | Result |
|---|---|
| git diff | VERIFIED. 12 files: 3 app pages plus `/standings`, `filters.ts`, `FilterBar.tsx`, `DateNav.tsx`, `next.config.ts`, 1 test file, 1 doc. No package, workflow or data changes. |
| Lint | VERIFIED. `eslint src next.config.ts --quiet` exit 0. |
| TypeScript | VERIFIED. `tsc --noEmit` exit 0. |
| Tests | VERIFIED. 752/752 (53 suites). |
| Build | VERIFIED. `next build` exit 0 (local, KV unset). The Preview build on Vercel is Ready. |
| URL behaviour | VERIFIED (§2). |
| CDN | VERIFIED for the 4 match-day routes and `/`. The match/team page fix is NOT VERIFIED in Production until deployed. |
| SEO | VERIFIED (§2). |
| WC hash | VERIFIED. `check:wc-frozen`: `c9498255…54aab`, 104 matches. No diff under `src/data/wc-2026-frozen`. |
| Security | VERIFIED: no secret patterns in the diff. `npm audit --omit=dev` reports 1 high, `ws@8.21.0` via `@vercel/postgres` (GHSA-37g9-w4hg-h9qr). It is pre-existing and not touched by this branch; follow-up. |
| Infrastructure | **BLOCKED.** Production KV is suspended (Upstash Free quota) and the reset timing is undocumented. |
| Single writer | VERIFIED. Only `C:\dev\goalradar` writes Production. The scheduler worktree branch is local and unpushed. QStash is paused. |
| Rollback | VERIFIED available. Production `2BbHF4B2AvpFrPErspm9MEQMsp73` (`d6b28dd`); previous `G8HccoDwjhDxh41k7zwxcXsFAHCy`; bundles `goalradar-0344e50-2026-12-03.bundle`, `goalradar-18bdd2f-2026-12-03.bundle`. |

**Production deploy:** not performed. The infrastructure gate is BLOCKED, and the brief requires every applicable gate to pass. The code gates all pass. The deploy is an owner decision: it would cut KV reads and function invocations as soon as KV returns.

## 5. Changes in this round

- `77b40dc`:
  - bounded query keys: `nonCanonicalQuery` 308s on `/fixtures`, `/results`, `/live` and `/standings`;
  - `/live` param validation;
  - DateNav ±30 bounds;
  - edge cache for `/match/:id` and `/teams/:slug`;
  - licensing inquiry draft.
- `6b94e94`:
  - closed competition set;
  - case, empty-value and key-order canonicalisation;
  - single-hop `/standings`;
  - canonical key order in `withParams`.

- Third commit: edge cache for sitemaps (`Vercel-CDN-Cache-Control`).

## 6. Residual issues

- **Percent-encoded spellings of a valid value** (`%50%4C` for `PL`) are separate edge cache keys. Next decodes them before the page sees them, so the app cannot redirect them. The set is bounded (encoding variants of a closed value set), the pages are `noindex`, and robots.txt disallows `?` URLs.
- **`http://goalradar.org/*` → 2 hops** (Vercel domain configuration, unchanged).
- **The 404 page under `/fixtures` uses the `/fixtures` title.** The status is a correct 404 (cosmetic, pre-existing).
- **`ws` advisory** (§4).

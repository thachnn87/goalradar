# Gate E — Preview cloud acceptance (fixture data)

Status: Current. **Preview cloud acceptance PASS on fixture data (2026-12-02).** This does **not** test the real provider integration; that is only proven by the first controlled Production ingestion.
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update after any Preview redeploy used as cut-over evidence.
Authority: Preview acceptance evidence. Criteria: `PREVIEW-ISOLATION-READINESS.md` §4.

Labels used below:
- **[C]** cloud (real Vercel/Upstash);
- **[F]** fixture data (fictional teams, local harness, labelled "(fixture)");
- **[L]** local test only.

## Deployments

| Project | Deployment | Commit | Environment | Result |
|---|---|---|---|---|
| `goalradar-preview` | `AgtWHgf5ucb6gG51jLCgm4C3pYkb` | `7d9319f` | Preview | Ready; first acceptance pass |
| `goalradar-preview` | **`4EUiyEBs678E5LcGBfRPizDFZew4`** | **`57c0e17`** | Preview | Ready; final acceptance, after the fixes below |
| `goalradar-v2` | `4tLvQMpR8x2G…`, `8zwK4CcFHtHT…` | same | Preview | **Canceled by Ignored Build Step** (A1) |
| `goalradar-v2` Production | `2zXUdCnFA…` | `832d0a0` | Production | unchanged; `www.goalradar.org` 200 |

## Seed [C][F]

Owner run, `preview-fixture-2026-12-02b` (sha256 `8f1fa406…`):
- 51 keys written, 51/51 with TTL, 0 missing, 0 without expiry;
- marker `preview`; DBSIZE 52.

Agent read-back in the `goalradar-preview-kv` CLI (read-only):
- after the seed: `DBSIZE` 52, `GET goalradar:env` = `preview`, PL standings TTL 6,313 s;
- after browsing: `DBSIZE` 68. The Preview runtime's own writes landed in the Preview database.

## Database identity and isolation [C]

| Check | Evidence |
|---|---|
| Build uses the Preview database | build log: `[PreviewIsolation] build KV marker: marked` |
| Runtime uses only Preview values | runtime log: `[PreviewIsolation] KV: preview-database; from PREVIEW_*: KV_REST_API_URL, KV_REST_API_TOKEN, CRON_SECRET, REVALIDATE_SECRET` |
| Preview writes go to Preview KV | `goalradar-preview-kv` DBSIZE 52 → 68 during acceptance |
| Preview has no production values | `goalradar-preview` variables: only the 4 `PREVIEW_*` (Secret, Preview, branch-scoped) |
| Production has no Preview values | `goalradar-v2` variables: 15 production names, no `PREVIEW_*` |
| Separate databases | `goalradar-preview-kv` (separate Upstash account, id `97d2f24d…`) vs `goalradar-kv` (Vercel-managed, id `660cb98f…`) |
| No database (variables absent) degrades safely | deployment `4ri5oKaVi…` (before the variables): pages 200 with empty states, no 5xx |
| Missing or wrong marker fails closed | [L] `preview-host-isolation` tests (7); not forced in the cloud, to avoid touching the marker |

## Protection and auth [C]

- Unauthenticated Preview URL → 302 to Vercel sign-in. `goalradar-preview.vercel.app` → 404 (no Production deployment).
- Requests with no secret, a wrong bearer or `?secret=` are all rejected:
  - `/api/cron/orchestrator`, `/api/cron/drift-scan`, `/api/cron/health-archive` → 401;
  - `POST /api/revalidate` → 401;
  - `/api/debug/cron-status` → 401;
  - `/admin` → 404 (hidden).
- `X-Robots-Tag: noindex, nofollow` on every page tested.

## Functional [C][F] — final deployment `4EUiyEBs…`: 39/39

Each page was checked for 200, a canonical `https://www.goalradar.org/…` and `noindex`:
- `/`, `/live`, `/fixtures`, `/results`, `/standings`, `/leagues`;
- for each of PL, PD, BL1, SA, FL1, CL: overview, `/standings`, `/fixtures` and `/results`;
- a match page and a team page;
- `/world-cup-2026` with bracket, results, fixtures and standings (the frozen archive);
- `sitemap.xml`: an index of 6 www sitemaps, with no apex and no vercel.app URLs;
- `robots.txt`: `Host` and `Sitemap` on www; `/admin/`, `/api/` and `/newsletter/` disallowed.

Also checked:
- Redirects: `/schedule` → `/fixtures`; `/competition/PL` → `/league/premier-league`; `/competition/CL` → `/league/champions-league`. Unknown path → 404.
- Homepage: in play 6, today 24, 6 competitions.
- Live rows read "In play, 40th minute. Score may be delayed. Last update is old" with a "delayed" badge; the footer reads "Scores may be delayed · updated 12:52 UTC". No unqualified "live" claim.
- Standings: 8 rows per league, "Updated 2 Dec, 12:51 UTC".
- Mobile, 375 px frame: `/`, `/leagues`, `/fixtures`, `/results`, standings, match, team, `/world-cup-2026/bracket` and `/live` all fit (scrollWidth 360, no horizontal overflow).

## Defects found and fixed during acceptance

| # | Defect | Fix | Commit |
|---|---|---|---|
| 1 | Negative scores shown (`-1`, `-2`): fixture harness used a signed shift on the hash | harness `h >>> 3`; `deriveMatchDisplay` never renders a negative, fractional or non-numeric score (+2 tests) | `ed9fcdf` |
| 2 | Fixture label not visible: pages show short names, and the "(fixture)" suffix is in the full name | Preview-only banner "Preview environment — test (fixture) data, not real football results" (`VERCEL_ENV === 'preview'` only) | `57c0e17` |
| 3 | Homepage 21 px too wide at 375 px: league cards in a grid without `grid-cols-1` | `grid-cols-1` on the homepage and `/leagues` grids; `min-w-0` on `LeagueCard` | `57c0e17` |

Note: the runbook's `/league/premier-league/table` does not exist (and never did on `main`). The route is `/league/<slug>/standings`.

## Engineering [L]

- 701/701 tests (51 suites); tsc 0; ESLint 0 errors (83 known warnings).
- Secret scan and URL-secret scan clean; frozen WC checksum `c9498255…`, 104 matches.
- Backup `goalradar-7d9319f-2026-12-02.bundle` verified.

## Not covered by this gate

- Real football-data.org ingestion.
- Production KV contents.
- Scheduler.
- Cron-secret match (`cron-auth-check.yml`, after merge).

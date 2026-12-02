# B6 — Preview Validation Checklist

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when routes, consent behaviour or security surfaces change.
Authority: Release checklist. Automated part: `scripts/preview-validate.mjs`.

Prepared by an AI agent (Claude Code). **Execution status: BLOCKED** — no isolated preview exists, and in this session the app's preview tool is bound to the retired checkout (see `B6-OWNER-DECISIONS.md`, incident note). Nothing below has been run against a deployment yet.

## 1. Automated (HTTP, read-only)

```
node scripts/preview-validate.mjs https://<preview-url> --expect-noindex
```

(With Vercel Authentication on, run it from a session that can pass the protection, e.g. a protection-bypass header configured by the owner; the script itself sends no credentials.)

Covers: 200 + canonical on `www` + no third-party script in server HTML for core pages (`/`, `/live`, `/fixtures`, `/results`, `/standings`, `/leagues`), 6 leagues × 5 tabs, 6 legal pages, 15 WC archive pages incl. groups A–L, all **104** frozen match URLs (bare id → canonical slug → 200), all 48 WC team pages, sitemap index + 6 child sitemaps on the canonical origin, robots rules, protected surfaces (`/admin/*`, `/api/debug/*`, `/api/analytics/summary`, `/api/cron/orchestrator`, `/api/revalidate` must not return 2xx without credentials), and the preview `noindex` header. Exit code 1 on any failure.

## 2. Manual browser checks (real browser)

| # | Check | Pass criteria |
|---|---|---|
| P-1 | Home, Live, Fixtures, Results, Standings, Leagues, 6 league pages | render on mobile (375 px) and desktop; no layout shift on load; freshness lines present |
| P-2 | Match Centre (a league match from today's feed) | header, status wording ("In play", never "LIVE"), info card, related sections; unknown id → 404 |
| P-3 | Team Centre (a team from the standings) | identity, position, fixtures/results with H/A and W/D/L |
| W-1 | WC hub, groups A–L, bracket, results, schedule, a frozen match, a team page | frozen data shown; shoot-out marked; team links go to `/world-cup-2026/teams/…` |
| C-1 | First visit with GA/Ads **test** ids configured | banner shown; DevTools Network: **no** request to googletagmanager / googlesyndication / onesignal before a choice |
| C-2 | "Reject non-essential" | banner closes; still no third-party request after reload |
| C-3 | "Choose services" → analytics only → Save | only `gtag/js` loads; no AdSense request |
| C-4 | "Accept all" | GA and AdSense scripts load; ad slots show the "Advertisement" label |
| C-5 | Footer "Cookie settings" → withdraw advertising | page reloads; AdSense no longer requested |
| C-6 | `localStorage.gr_consent` | versioned record; deleting it re-shows the banner |
| C-7 | Legal pages | render; owner placeholders visibly marked (launch gate: 0) |
| C-8 | Affiliate blocks | none rendered (all placeholders) |
| S-1 | `/admin/performance` in browser | Basic-auth challenge (configured) or 404 (unconfigured) |
| S-2 | Response headers on any page | `X-Robots-Tag: noindex, nofollow` |

## 3. Security and isolation checks

| # | Check | Pass criteria |
|---|---|---|
| I-1 | `GET goalradar:env` in preview Upstash / production Upstash | `"preview"` / nil |
| I-2 | Preview cron without flag | `SKIPPED / preview_cron_disabled` |
| I-3 | Preview cron with flag, production KV accidentally configured | `SKIPPED / kv_not_marked_preview` (simulated in tests) |
| I-4 | Production Upstash metrics during preview tests | no increase attributable to preview |
| I-5 | `/api/debug/kv?secret=…` (query secret) | 401 (header only) |

## 4. Evidence to record

Validator JSON summary, screenshots for C-1…C-5 (Network tab), Upstash marker reads, cron responses, date and preview deployment URL/commit.

## 5. Local evidence available now

| Item | Result |
|---|---|
| Unit/integration tests (consent gating, legal, canonical, cron guards, noindex header, frozen data, Match/Team, WC) | jest **592/592** |
| Keyless production build with test commercial ids | PASS, 385 pages, 0 provider calls |
| Built HTML (keyless build) | 0 files with a third-party script host; 0 with the apex origin (Batch 5) |
| Real-browser consent check | **BLOCKED** |

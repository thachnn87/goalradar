# B5 — Commercial Readiness Audit (Phase A)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a third-party script, legal page, consent rule, ad/affiliate placement or the canonical host changes.
Authority: Point-in-time audit at `8a6a451`. Implementation: `B5-COMMERCIAL-READINESS.md`.

Prepared by an AI agent (Claude Code). Not legal advice — every legal item below needs the owner's (and, where noted, counsel's) confirmation. **C** = confirmed in code or by a read-only production request; **I** = inferred; **O** = owner decision/input required.

## 1. Baseline

Branch `feature/goalradar-platform-rebuild`, HEAD `8a6a451`, clean tree. Batch 4 gates re-confirmed: jest 547, tsc 0, lint 0 errors / 85 warnings, `check:wc-arch` PASS, `check:wc-frozen` PASS (`c9498255…`, 104), build 384 pages / 0 provider calls.

## 2. Source-of-truth documents

`docs/PROJECT_CONTEXT.md`, `docs/architecture/DECISIONS.md` (ADR-005, 007, 009, 011, 012), `docs/seo/CANONICAL_MAP.md`, `docs/business/REVENUE_READINESS.md`, `docs/deployment/OPERATIONS.md`, `.ai/AI_RULES.md`, `.ai/CURRENT_SPRINT.md`, Batch 0–4 reports.

## 3. Canonical host (production evidence)

Read-only `HEAD` requests on 2026-11-26 (no credentials, no data sent):

| Request | Result |
|---|---|
| `https://goalradar.org/` | **308 → `https://www.goalradar.org/`** (C) |
| `https://goalradar.org/leagues`, `/world-cup-2026`, `/match/400021543`, `/sitemap.xml` | **308 → same path on `www`** (C) |
| `http://goalradar.org/` | 308 → `https://goalradar.org/` (then 308 → www) (C) |
| `https://www.goalradar.org/`, `/sitemap.xml` | 200 (C) |
| Production `robots.txt` | `Host: https://goalradar.org`, `Sitemap: https://goalradar.org/sitemap.xml` (C) |
| Production `<link rel="canonical">` on `/` | `https://goalradar.org` (C) |
| Production sitemap index `<loc>` | `https://goalradar.org/sitemap/N.xml` (C) |

**Finding:** every canonical, sitemap URL and robots host points at an origin that 308-redirects. Code: 116 apex literals in 98 files (57 separate constants). The `www` direction is verified; the code fix is safe without DNS/Vercel changes.

## 4. Routes affected

All indexable pages (canonical/OG/JSON-LD URLs), `robots.ts`, `sitemap.ts`, `/api/sitemap-index`, the legal pages, pages with `AdSlot` (63 usages: match, team, WC pages) and `AffiliateBlock` (9 usages, all `url="#"`), `src/app/layout.tsx` (all third-party scripts).

## 5. Third-party scripts and data collection

| Script / service | Loaded from | Gate today | Class | Data |
|---|---|---|---|---|
| Google Analytics 4 (`gtag.js`) | `layout.tsx` `<Script afterInteractive>` | `NEXT_PUBLIC_GA_MEASUREMENT_ID` set | Analytics | cookies, page views, events; `anonymize_ip` |
| Google AdSense (`adsbygoogle.js`) | `layout.tsx` | `NEXT_PUBLIC_ADS_ENABLED=true` + `NEXT_PUBLIC_ADSENSE_ID` | Advertising | cookies, browsing data, personalised ads |
| OneSignal Web SDK v16 | `layout.tsx` + `OneSignalProvider` | `NEXT_PUBLIC_ONESIGNAL_APP_ID` | Other (push; feature deferred) | push subscription id, browser info |
| Resend / Vercel Postgres | server only (newsletter) | `RESEND_API_KEY`, `POSTGRES_URL` | Other (newsletter; deferred) | email address |
| GA4 Data API | server only (admin, gated) | `GOOGLE_*` service account | internal | aggregated reporting |

**No consent mechanism exists (C).** With the env variables set, GA4, AdSense and OneSignal load on first page view for every visitor. First-party storage: no cookies are set by the app (C); `localStorage` (timezone preference, push flag) and `sessionStorage` (geo country cache, match-navigation timing) — preference/functional, no third party. The privacy policy's "session and CSRF cookies" statement is therefore inaccurate (C).

## 6. Legal and consent gaps

| Page | Finding |
|---|---|
| Privacy Policy (`/privacy-policy`) | No data controller identity/address (**O**). Lists AdSense/analytics but not OneSignal. Claims session/CSRF cookies (none exist). Says advertising cookies use "a consent mechanism where presented" (none existed). Promises a newsletter unsubscribe link — no unsubscribe route exists (C). |
| Terms (`/terms`) | "Governed by the laws of England and Wales" — unverified (**O**, counsel). Newsletter unsubscribe promise (as above). |
| Affiliate Disclosure | Self-certifies "FTC compliant" and describes streaming/VPN partner links that do not exist (all affiliate URLs are `#`) (C). |
| Cookie Policy | **Missing.** Cookie information is a section of the privacy policy. |
| Advertising disclosure | Only inside the privacy policy/about page; no per-slot "Advertisement" label rendered (the `label` prop is an `aria-label`). |
| Contact / About | Five addresses (`contact@`, `privacy@`, `data@`, `partnerships@`, `press@`) — existence unverified (**O**). No company name/registration (**O**). |

**Consent requirement (I, needs counsel):** the site targets a global, largely European audience (PL, La Liga, Bundesliga, Serie A, Ligue 1, UCL). Under GDPR/ePrivacy (EEA, UK) non-essential cookies (analytics, advertising, push) need prior opt-in consent. **Google requires a Google-certified CMP (IAB TCF v2.2) to serve ads to users in the EEA, UK and Switzerland** — a self-built banner does not satisfy that for AdSense. California (CCPA/CPRA) requires an opt-out of "sale/sharing" for advertising.

## 7. Affiliate and advertising readiness

- Affiliate: 9 blocks, all `url="#"` → render nothing; `rel="noopener noreferrer sponsored"`; "Partner offer" label. No partner relationships exist in the repository (**O**).
- AdSense: `ads.txt` holds a placeholder (`pub-XXXXXXXXXXXXXXXX`); slot ids are names like `"match-top"`, but AdSense needs numeric unit ids (**O**). `AdSlot` renders nothing when disabled; reserves `min-height` when enabled (no CLS). No `AdSlot` on admin/debug routes (C).
- Batch 3/4 pages: one `AdSlot` each on Match/Team Centre, below the primary content.

## 8. Analytics

`src/lib/analytics.ts`: `send()` no-ops without `window.gtag` (SSR-safe, blocked-safe). Events: `page_view`, `match_view`, `team_view`, `competition_view`, `live_banner_click`, `country_chip_click`, `calendar_subscribe`. No affiliate/outbound/consent events. Payloads carry ids/names only (no email/token) (C). Because `gtag` exists only when the GA script loads, gating the script gates all events.

## 9. Technical and operational risks

1. Canonicals/sitemaps on a redirecting origin (SEO signal dilution) — **fixable now (code only)**.
2. Non-essential scripts load without consent when enabled — **fixable now (gating)**; AdSense in EEA/UK additionally needs a certified CMP (**O**).
3. Legal text partly inaccurate or unverified — accuracy fixes now; identity/jurisdiction need owner input.
4. `ads.txt` placeholder and non-numeric slot ids — ads cannot serve; harmless while disabled.
5. Newsletter unsubscribe promise without an endpoint — newsletter is deferred by the owner directive; the promise must be fixed or the signup hidden before launch (**O**).

## 10. Owner-only decisions and dependencies

| # | Decision |
|---|---|
| O-1 | Legal entity name, registered address, data-controller contact, governing law (counsel review) |
| O-2 | Which contact mailboxes exist |
| O-3 | Certified CMP for ads in EEA/UK (e.g. Google Privacy & messaging) or no personalised ads there |
| O-4 | AdSense publisher id + numeric slot ids; `ads.txt` line |
| O-5 | Affiliate partners and URLs (none exist) |
| O-6 | GA4 property / measurement id for production; retention settings |
| O-7 | Newsletter: implement unsubscribe or hide signup (feature deferred) |
| O-8 | Production activation of any of the above (env variables in Vercel Production) |

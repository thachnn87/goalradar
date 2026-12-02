# B5 — Commercial Readiness (Execution Phase 1, Batch 5)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when an owner decision below is taken, a commercial service is activated, or the consent model changes.
Authority: Batch report. Durable rules: ADR-013. Audit: `B5-COMMERCIAL-AUDIT.md`.

Prepared by an AI agent (Claude Code). **Not legal advice.** Local commits only; nothing pushed, merged or deployed; no production environment, Vercel, DNS or KV change. The only production contact was read-only `HEAD`/`GET` requests to the public site to verify redirect behaviour.

## 1. Baseline → end

Start `8a6a451` (clean; jest 547, tsc 0, lint 0/85, build 384, frozen `c9498255…`/104). End: see §8.

| Commit | Purpose |
|---|---|
| `64d1e9c` | Phase A audit |
| `769a9cf` | one canonical origin (`www`) |
| `5611f9e` | consent-gated third-party scripts + analytics sanitiser/events |
| `f923b59` | legal and trust pages, cookie policy |
| `551efba` | affiliate/ad disclosure, consent-aware click analytics |
| docs commit | this report, ADR-013, authority-doc updates |

## 2. Status by item

| Item | Implemented locally | Tested locally | Needs external verification | Needs owner approval | Deferred |
|---|---|---|---|---|---|
| Canonical origin `www` (robots, sitemaps, canonicals, OG, JSON-LD) | ✔ | ✔ | Search Console after deploy | deploy | — |
| Consent mechanism + script gating | ✔ | ✔ (logic, banner, server HTML, analytics) | browser QA on preview (BLOCKED: no preview) | activation | certified CMP for EEA/UK ads |
| Cookie policy; privacy/terms/affiliate corrections | ✔ | ✔ | counsel review | O-1 identity, jurisdiction, transfers | — |
| Affiliate readiness (rel, disclosure, https-only) | ✔ | ✔ | — | partners/URLs (O-5) | partnerships |
| Advertising readiness (label, CLS, no admin/debug) | ✔ | ✔ | AdSense policy review | publisher + slot ids (O-4) | activation |
| Analytics taxonomy + sanitiser | ✔ | ✔ | GA4 DebugView on preview | measurement id (O-6) | — |
| Newsletter unsubscribe | — | — | — | O-7 | newsletter (owner directive) |

## 3. Canonical and SEO

Evidence (2026-11-26): `https://goalradar.org/<path>` → 308 → `https://www.goalradar.org/<path>`; `www` → 200; production canonicals, robots host/sitemap and sitemap index all used the apex. Implemented `src/lib/site.ts` (`SITE_ORIGIN`, `absoluteUrl`); 110 literals in 93 files now derive from it (57 local constants kept as aliases); built HTML contains no apex URL. Robots: `/admin/`, `/api/`, `/newsletter/` disallowed (unchanged, tested). `/cookie-policy` added to sitemap/0 (additive). Frozen WC match URLs and FIFA ids unchanged. No route, redirect or DNS change. Not changed (owner decisions): `/predict/*` indexability, WC duplicate pairs.

## 4. Consent and third-party scripts

| Script | Class | Before | After |
|---|---|---|---|
| Google Analytics 4 | analytics | `layout.tsx`, every visitor (when configured) | `ConsentManager`, only after **analytics** consent |
| Google AdSense | advertising | `layout.tsx`, every visitor (when enabled) | only after **advertising** consent |
| OneSignal SDK | push (feature deferred) | `layout.tsx` | only after **push** consent |

Design (`src/lib/consent.ts`, `src/components/consent/*`): first-party, no new vendor; server HTML contains no third-party script; categories shown only if configured (no banner when nothing optional is configured); "Reject non-essential" as prominent as "Accept all"; per-category choice; versioned record in `localStorage` (`gr_consent`), re-asked after 12 months; "Cookie settings" in the footer and on the cookie policy; withdrawing a granted category sets GA's disable flag and reloads so running scripts stop.

**Limits (honest):** this is a consent mechanism, not proof of compliance. Google requires a **Google-certified CMP (IAB TCF v2.2)** to serve AdSense to users in the EEA, UK and Switzerland; until the owner adopts one (O-3), advertising must stay off for those regions (or entirely). CCPA "Do not sell or share" handling for California is covered functionally by the advertising opt-out but not labelled as such (counsel).

## 5. Legal and trust

- New `/cookie-policy` (exact storage items, optional services, how to change).
- Privacy policy: data controller placeholder; advertising/analytics/push described as consent-gated; OneSignal and GA added to the provider table; false "session and CSRF cookies" removed; unsubscribe now "contact us"; transfer safeguard is a placeholder.
- Terms: unsubscribe wording; governing law is a placeholder.
- Affiliate disclosure: no active partnerships stated; brand names and "FTC compliant" self-certification removed; advertising section added.
- **Owner placeholders (launch gate = 0):** operator legal name; operator legal name and registered address; governing law and courts; transfer mechanism. Rendered visibly via `OwnerPlaceholder`; counted by `b5-legal.test.tsx`.
- Unchanged and flagged: contact mailbox existence (O-2); "hashed IP … deleted after 1 hour" retention line (unverified).

## 6. Advertising and affiliate

- `AffiliateBlock`: renders only `https://` URLs; `rel="sponsored nofollow noopener noreferrer"`; "Partner offer · we may earn a commission" links to the disclosure; `data-affiliate` marker. All 9 usages remain `#` (nothing invented — tested).
- `AdSlot`: renders nothing without configuration; live slots show a visible "Advertisement" label; reserved min-height retained (no CLS); no slots on admin/debug/API (tested). Placement policy: never inside scores, fixtures or match details (current single slots on Match/Team Centre sit below the primary content).
- `ads.txt` keeps its placeholder line until O-4 (an incomplete `ads.txt` is harmless while ads are off).

## 7. Analytics event schema

All events go through `src/lib/analytics.ts` → `send()`: no-op on the server/build, no-op without `gtag` (i.e. without analytics consent), payload sanitised (drops keys naming email/token/secret/password/auth/session/phone, drops email-like values, redacts sensitive query parameters, 300-char cap).

| Event | Parameters | Fired by |
|---|---|---|
| `page_view` | `page_location`, `page_title?` | GA config + `NavigationTracker` |
| `competition_view` | `competition_code`, `competition_name`, `view_context` | league pages |
| `match_view` | `match_id`, `home_team`, `away_team`, `competition`, `match_status` | Match Centre |
| `team_view` | `team_id`, `team_name` | Team Centre |
| `affiliate_click` | `partner`, `placement` (path) | `OutboundClickTracker` |
| `outbound_click` | `link_domain` (host only), `placement` (path) | `OutboundClickTracker` |
| `consent_change` | `consent_analytics`, `consent_advertising`, `consent_push` | `ConsentManager` (only when analytics granted) |
| legacy: `live_banner_click`, `country_chip_click`, `calendar_subscribe` | ids/labels | existing components |

No user ids, emails or free text are collected. One analytics system (GA4) only.

## 8. Validation (executed)

| Gate | Baseline | Batch 5 |
|---|---|---|
| jest | 547 | **583/583** (+36: canonical 5, consent 13, legal 11, commercial 7; canonical expectations in 4 existing suites updated to `www`) |
| tsc | 0 | **0** |
| lint | 0 errors / 85 warnings | **0 errors / 85 warnings** (no new warnings) |
| `check:wc-arch`, `check:wc-frozen` | PASS | **PASS** (`c9498255…`, 104 matches; files unchanged) |
| build (keyless) | 384 pages | **385 pages** (+ `/cookie-policy`), **0 provider calls**, **0** built HTML files containing a third-party script host or the apex origin |

Batch 3 Match/Team and Batch 4 archive suites pass unchanged except for the canonical host.

## 9. Production activation checklist (owner-controlled)

1. **Prerequisites:** rotate exposed credentials (Batch 0); deploy this branch to an isolated preview (own Upstash, preview secrets, `noindex`).
2. **Legal:** fill all `OwnerPlaceholder` facts (test must report zero) with counsel; confirm mailboxes; decide newsletter unsubscribe or hide signup.
3. **Canonical:** after deploy, re-check `curl -I` apex → www, view-source canonical on 5 page types, submit `https://www.goalradar.org/sitemap.xml` in Search Console (www property).
4. **Analytics:** create GA4 property; set `NEXT_PUBLIC_GA_MEASUREMENT_ID` in **Preview** first; verify in DebugView that nothing fires before consent and events appear after; set data retention; then Production.
5. **Advertising:** adopt a Google-certified CMP for EEA/UK/CH (or keep ads off there); replace `ads.txt` placeholder; map named slots to numeric AdSense unit ids; set `NEXT_PUBLIC_ADS_ENABLED=true` + `NEXT_PUBLIC_ADSENSE_ID` in Preview; check CLS and placements; then Production.
6. **Affiliate:** sign partners; add real `https` URLs; list partners by name on `/affiliate-disclosure`.
7. **Push:** keep `NEXT_PUBLIC_ONESIGNAL_APP_ID` unset (feature deferred).
8. **Rollback:** unset the env variable (service stops loading on next deploy) or `git revert` the relevant commit.

## 10. Remaining risks

- Visual/browser QA of the banner, settings and script loading is **not performed** (no isolated preview; no jsdom in the test stack) — logic and server output are tested.
- AdSense in EEA/UK cannot be enabled compliantly without a certified CMP.
- Legal text is more accurate but not counsel-reviewed.
- Search engines will see the canonical host change only after deployment; temporary dual signals until recrawl.

**Verdict: PASS WITH CONDITIONS** — local scope complete and tested; owner/legal/CMP items and preview QA remain.

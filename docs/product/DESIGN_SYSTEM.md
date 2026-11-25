# Design System

Status: Current (PRODUCT-002 UX-001)
Owner: Project maintainer
Last Reviewed: 2026-11-25
Update Trigger: Update when tokens, primitives or theming rules change.
Authority: Visual and interaction rules for new and migrated pages.

## Principles

Data first, decoration last. Dense but readable rows, tabular numbers, one accent colour, red reserved for in-play state. No gradients, glass, or decorative animation; motion respects `prefers-reduced-motion`.

## Tokens (`src/app/globals.css`, exposed as Tailwind `gr-*`)

| Token | Dark | Light | Use |
|---|---|---|---|
| `gr-bg` | `#080d1a` navy | `#f4f6fa` | page |
| `gr-surface` / `gr-surface-2` | `#0f172a` / `#162036` | `#fff` / `#f1f5f9` | cards / raised rows, hover |
| `gr-border` / `-strong` | `#1e293b` / `#334155` | `#e2e8f0` / `#cbd5e1` | separators |
| `gr-text` / `gr-muted` / `gr-subtle` | `#f1f5f9` / `#94a3b8` / `#7d8ca3` | `#0f172a` / `#475569` / `#5a687d` | text hierarchy |
| `gr-accent` (+`-strong`, `-fg`) | `#22c55e` (fg `#052e16`) | `#15803d` (fg `#fff`) | brand, active, links |
| `gr-live` | `#ef4444` | `#dc2626` | in-play only |
| `gr-warn` | `#f59e0b` | `#b45309` | delayed / stale / unavailable |
| `gr-info` | `#60a5fa` | `#2563eb` | local time |
| `gr-archive` | `#ca8a04` | `#a16207` | World Cup archive accent |

Radius: `rounded-gr` 12 px (cards), `rounded-gr-sm` 8 px (rows, chips). Width: `max-w-gr` 80 rem. Spacing: Tailwind 4-px scale; sections `space-y-8/10`, cards `p-3…p-7`. Shadows: none on cards (borders separate); only the mobile "More" sheet uses `shadow-lg`. Breakpoints: Tailwind defaults; `md` (768) switches mobile tab bar ↔ desktop nav. Typography: system UI stack, `tabular-nums` globally; page titles `font-black`, section titles `text-base/lg font-bold`, rows `text-sm`.

Utility classes: `.gr-card` (surface + border + radius), `.gr-focus` (2 px accent focus ring with offset — use on every interactive element).

## Theming

Dark is active (`<html data-theme="dark">`). Light tokens are complete and the new primitives use tokens only, but site-wide light mode is **not yet enabled**: ~70 legacy files (WC archive, match, team pages) hard-code `gray-9xx`/`text-white`. Enable a theme toggle after UX-005/UX-006 migrate them (tracked in the roadmap). Do not add new hard-coded grays.

## Primitives (`src/components/ui/`)

| Component | Notes |
|---|---|
| `SiteHeader`, `NavLinks` (`DesktopNav`, `MobileNav`) | skip link, `aria-current`, Escape closes More sheet, inline SVG icons (no icon dependency) |
| `SiteFooter` | league + archive internal links, data attribution |
| `Section`, `PageHeader` | `aria-labelledby` sections, consistent "See all →" |
| `MatchRow`, `MatchRows`, `MatchListByCompetition` | whole row is one link to the match page; `aria-label` with teams + score; long names truncate with full name in `title` |
| `MatchStatus` | `sr-only` sentence ("In play, 67th minute. Score may be delayed."), "In play"/"HT" never "Live"; stale flag after 10 min without provider update |
| `TeamCrest` | https-only images, lazy; initials fallback for missing logos |
| `StandingsTable` (`src/components/StandingsTable.tsx`) | `compact` / full; `caption`, `abbr` headers, `scope`; GF/GA/W/D/L hide on small screens; form pills with accessible label; **no qualification zones** unless competition-specific rules are added to the data contract |
| `StandingsSwitcher` | WAI-ARIA tabs (arrow/Home/End), all panels server-rendered |
| `LeagueCard`, `LeagueTabs`, `LeagueStandings` | League Center building blocks |
| `FilterBar`, `DateNav` | link-based filters; native date input in a GET form (works without JS) |
| `StateMessage`, `Skeleton` | `role="status"`; copy helpers that never claim off-season without proof |
| `FreshnessNote` | provider timestamp or "Update time not available"; never invented |
| `Breadcrumb` (existing) | BreadcrumbList JSON-LD |

## Accessibility checklist (new pages)

Semantic landmarks (`header`, `nav` with labels, `main#main`, `footer`), one `h1` per page, visible focus, AA contrast (computed WCAG ratios, dark: text 17:1, muted ≈ 7.6:1, subtle ≈ 5.7:1 on bg / 5.2:1 on surface, accent ≈ 7.8:1, live ≈ 5.2:1, accent-fg on accent ≈ 6.6:1; light: subtle ≈ 5.2:1, white on accent ≈ 5.0:1), status not conveyed by colour alone, tables with caption/abbr/scope, keyboardable tabs and menus, reduced motion honoured.

# Production Canonical Host Verification

Status: Current — **canonical host: `https://www.goalradar.org`**
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when the domain setup, `SITE_ORIGIN` or the deployed branch changes.
Authority: Evidence for ADR-013. Policy: `docs/seo/CANONICAL_MAP.md`.

Prepared by an AI agent (Claude Code). Read-only checks on 2026-12-02; nothing was changed.

## Evidence

| Check | Result | Source |
|---|---|---|
| Vercel domains (`goalradar-v2`) | `www.goalradar.org` = Production domain; `goalradar.org` → **308 to `www.goalradar.org`**; `goalradar-v2.vercel.app` Production | Vercel → Settings → Domains |
| `https://goalradar.org/` | 308 → `https://www.goalradar.org/` | curl |
| `http://goalradar.org/` | 308 → `https://goalradar.org/` → 308 → www (two hops) | curl |
| `https://goalradar.org/competition/PL` | 308 → `https://www.goalradar.org/competition/PL` | curl |
| Live HTML on www (`main` `832d0a0`) | `<link rel="canonical" href="https://goalradar.org">`, `og:url` `https://goalradar.org` | curl |
| Live `sitemap.xml` | index of 6 child sitemaps, all `https://goalradar.org/sitemap/N.xml` | curl |
| Live `robots.txt` | `Sitemap: https://goalradar.org/sitemap.xml` | curl |
| `main` source | hard-coded `https://goalradar.org` in several modules (alias pages, sitemap index, calendar, newsletter confirm, admin SEO) | `git grep 832d0a0` |
| Branch source | one origin `SITE_ORIGIN = https://www.goalradar.org` (`src/lib/site.ts`); **no** apex literal outside tests | `git grep HEAD` |
| Branch build (fixture run) | every crawled page canonical `https://www.goalradar.org/…` | e2e crawl 2026-11-30 |
| Policy | ADR-013 + `CANONICAL_MAP.md`: canonical origin is www | docs |

## Conclusion

Production serves on **www** and redirects the apex to it, but today's `main` declares the **apex** as canonical, in `og:url`, the sitemap and robots. Every canonical therefore points at a URL that redirects — a mixed signal to search engines. The rebuild branch already emits www everywhere, so the discrepancy disappears at cut-over without any DNS or domain change.

**Recommendation: keep `https://www.goalradar.org` as the single canonical host** (it is where Vercel serves Production and where the apex already redirects). After cut-over: submit `https://www.goalradar.org/sitemap.xml` in Search Console for the www property (owner). Optional, owner: Vercel flags "DNS Change Recommended" on both domains — review in Vercel → Domains; not required for the canonical fix.

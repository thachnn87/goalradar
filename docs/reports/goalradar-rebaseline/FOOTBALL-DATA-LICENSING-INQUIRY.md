# football-data.org licensing inquiry (DRAFT — owner sends)

Status: Draft. Not sent; the owner sends it from the GoalRadar contact address.
Owner: Project maintainer
Last Reviewed: 2026-12-03
Update Trigger: Update when sent and when answered; record the answer verbatim (minus personal data).
Authority: Provider permission status for football-data.org. Findings: `INC-2026-12-03-KV-QUOTA-EXHAUSTION.md` §8.5.

Context: the published terms (register page, last updated 2018-06-01) require the credit "Football data provided by the Football-Data.org API" (§7.1) and limit a key to a single application (§2.3). They do not address commercial use, advertising, caching or retention.

---

**To:** info@football-data.org
**Subject:** Permitted use of the Free tier for a public football website (GoalRadar)

Hello,

GoalRadar (https://www.goalradar.org) is a public football results and fixtures website. We use one Free-tier API key from a single server-side application. We call the API on a schedule (about hourly, well within 10 requests/minute) and serve visitors from our own cache. Visitors never call your API.

Could you confirm whether the following is permitted on the Free tier, and if not, which plan would be needed?

1. Displaying fixtures, completed results, delayed live scores and league tables from the API on public web pages.
2. Operating the site with advertising and/or affiliate links (a commercial website).
3. Caching API responses and revalidating them periodically, rather than calling the API on each page view.
4. Displaying completed match scores and standings for the six competitions we cover (PL, PD, BL1, SA, FL1, CL).
5. Retaining historical result snapshots (completed matches) after they leave the API's current-season window.
6. The exact attribution you require and where it must appear. We currently show "Football data provided by football-data.org" on data pages.

Thank you,
GoalRadar

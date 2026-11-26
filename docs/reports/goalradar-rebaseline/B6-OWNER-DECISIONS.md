# B6 — Owner Decision Register

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update when a decision is taken.
Authority: Decision register (owner-only items). Technical recommendations are marked; nothing here has been executed.

Prepared by an AI agent (Claude Code).

## Decisions

| # | Decision | Technical recommendation | Owner-only action | Blocks |
|---|---|---|---|---|
| 1 | Credential rotation | Rotate football-data token, api-football key, `REVALIDATE_SECRET`, `CRON_SECRET` (+ `ADMIN_SECRET`, `DEBUG_TOKEN`), and the KV token | issue new values in provider consoles; update Vercel Production + GitHub secret; redeploy | everything below |
| 2 | Git history rewrite | Not required after rotation; do it only if the repo is or may become public | decide repo visibility; approve rewrite window | — |
| 3 | Safe branch backup | Local bundle exists and is verified; add an off-machine copy | approve `git push origin feature/goalradar-platform-rebuild` (no merge) **or** copy the bundle to approved storage | loss risk |
| 4 | Vercel Preview project | Dedicated project, Vercel Authentication on, no custom domain | create it | preview QA |
| 5 | Dedicated Upstash database | New database + `SET goalradar:env preview` | create it | preview QA |
| 6 | Preview environment secrets | Preview-only random secrets; provider keys unset; change production secrets to "Production only" | set them; change scopes | preview QA |
| 7 | Preview deployment approval | Deploy this branch to the preview project only | approve deployment | browser QA |
| 8 | Legal placeholders | Fill 4 placeholders with counsel; confirm mailboxes | provide facts | launch |
| 9 | CMP for EU/UK/CH | Google-certified CMP (e.g. Google Privacy & messaging) before any EEA/UK ads; otherwise keep ads off there | choose and configure | ads launch |
| 10 | GA4, AdSense, affiliates | GA4 test property for preview; production property later; AdSense ids + `ads.txt`; affiliate partners optional | create accounts / provide ids | analytics/ads launch |

## Incident note (2026-11-26, Batch 6)

While attempting local browser QA, the app's `preview_start` tool started the dev server of the **retired OneDrive checkout** (Next 16.2.7, `.env.local` loaded) instead of `C:\dev\goalradar`. It ran 13 s and was stopped immediately; its log shows only "Compiling / …" — no completed render, request, provider call or KV line was recorded. No file in the retired checkout was modified. Production impact: **none evidenced, cannot be fully excluded** (a page compile had started). Follow-ups: do not use the app preview tool for GoalRadar in this session (recorded in agent memory); run browser QA on the isolated Vercel Preview. **Owner:** consider deleting `.env.local` from the retired checkout or archiving that folder.

## Next safe action

Owner: decision 1 (rotation), then 3 (off-machine backup), then 4–6 (preview project, database, secrets). After that, approve 7 and run `B6-PREVIEW-VALIDATION-CHECKLIST.md`.

# Gate C Execution Record — `goalradar-preview` project

Status: Current. Project created and locked down. No deployment has served content. Cloud observations below.
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when project settings change or the first Preview deployment is verified.
Authority: Evidence for Gate C. Steps: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md` Gate C.

Executed by the agent (Claude Code) in the owner's signed-in Chrome, under the owner's full-delivery authorisation of 2026-12-02.

## Steps and results

| # | Action | Result |
|---|---|---|
| 1 | Add New → Import `thachnn87/goalradar`; name `goalradar-preview`; Next.js; Build Command override `exit 1`; no variables | **Create Project** created the project **without deploying**. The current Vercel flow has a separate Deploy button, which was not pressed. Deployments: "No Production Deployment". |
| 2 | Deployment Protection → Vercel Authentication → **All Deployments** → Save | "Vercel Authentication updated"; after a reload: All Deployments, Require Log In on |
| 3 | Ignored Build Step → Custom `if [ "$VERCEL_ENV" = "preview" ]; then exit 1; fi; exit 0` → Save | after a reload: Custom, exact text (57 characters) |
| 4 | Build Command override **off** → Save | after a reload: default `npm run build` / `next build` |
| 5 | Node.js 26.x (new-project default) → **24.x** → Save | matches `goalradar-v2` and the local toolchain |
| 6 | Production branch | `main` (left unchanged; a non-existent branch was not needed, because the skip command covers it) |
| 7 | Domains | only `goalradar-preview.vercel.app`, "No Deployment"; unauthenticated GET → **404** |
| 8 | Environment variables | none; System Environment Variables on |
| 9 | Git | `thachnn87/goalradar` connected |

## Cloud observations after the push of `feature/goalradar-platform-rebuild` @ `284f7ce` (10:30 UTC)

GitHub commit statuses, read from the public API:

| Project | Deployment | Environment | Result |
|---|---|---|---|
| `goalradar-v2` | `5h1FiBMddibNpQLuwzmDv9obtrmM` | Preview | **Canceled by Ignored Build Step**: the cloud proof of the Preview half of A1. Production `2zXUdCnFA…` unchanged. |
| `goalradar-preview` | `DroWfZnXtWRGw6X5TfcDjSiLeF4t` | **Production** | **Canceled by Ignored Build Step**. Vercel made the project's first Git deployment a Production deployment, even from a non-production branch. The Preview-only command refused it, as designed; nothing was built or served. |

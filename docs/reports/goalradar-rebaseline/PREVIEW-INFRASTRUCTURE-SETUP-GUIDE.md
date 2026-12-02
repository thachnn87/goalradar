# Preview Infrastructure Setup Guide

Status: Current — **ready for the owner; nothing executed**
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update after each step is executed or when Vercel/Upstash UI paths change.
Authority: Owner runbook for the isolated Preview. Variables: `PREVIEW-ENVIRONMENT-VARIABLE-INVENTORY.md`. Status: `PREVIEW-ISOLATION-READINESS.md`. Supersedes `B6-3-OWNER-RUNBOOK.md` §E–J.

Labels: **[READ]** read-only · **[OWNER]** owner action (needs your login, a secret or a project change) · **[AGENT]** safe for the agent to do · **[NO]** Production-impacting, not part of this guide.

Rules: secrets go from the password manager or Upstash straight into the Vercel form — never into chat, a terminal that echoes, a file or a screenshot. Do the steps in order; stop at any check that fails.

## 0. Before you start — [READ] [AGENT]

The agent confirms (names/scopes only): 15 variables in `goalradar-v2` as listed in the inventory §1; one project; one database `goalradar-kv`; Production = `2zXUdCnFA…` Ready. Write down the Upstash command count of `goalradar-kv` (Vercel → Storage → `goalradar-kv` → Open in Upstash → Usage) as the baseline.

## 1. Stop `goalradar-v2` from building other branches — [OWNER] (≈ 2 min)

Vercel → `goalradar-v2` → Settings → **Build and Deployment** → **Ignored Build Step** → Behavior: **Only build production** → Save.
Effect: pushes of any branch other than `main` no longer create Preview deployments in the production project. `main` builds are unchanged. No redeploy.
Check [AGENT]: setting shows "Only build production".

## 2. Re-scope `goalradar-v2` variables to Production only — [OWNER] (≈ 10 min)

Values are **not** re-entered; only the Environments checkboxes change. No redeploy (the running Production deployment keeps its values).

2a. Vercel → `goalradar-v2` → Settings → **Environment Variables**. For each variable below: **⋯ → Edit** → Environments: keep **Production** ticked, **untick Preview** (and Development if ticked) → **Save**. If the value field appears, leave it untouched.

| # | Variable |
|---|---|
| 1 | `API_FOOTBALL_KEY` |
| 2 | `AUTHORITY_CACHE_ENABLED` |
| 3 | `AUTHORITY_CACHE_PILOT` |
| 4 | `ENABLE_ESPN_ENRICHMENT` |
| 5 | `ENABLE_AF_ENRICHMENT` |
| 6 | `REVALIDATE_SECRET` |
| 7 | `CRON_SECRET` |
| 8 | `DEBUG_TOKEN` |
| 9 | `NEXT_PUBLIC_GA_MEASUREMENT_ID` |

2b. The five KV variables (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL`) belong to the storage connection: Vercel → **Storage** → `goalradar-kv` → **Projects** (connected projects) → `goalradar-v2` → **⋯ / Edit / Manage environments** → keep **Production** only → Save. If the UI only offers disconnect/reconnect, **stop and tell the agent** — do not disconnect Production.

Check [AGENT]: the variables page shows all 15 as "Production"; `FOOTBALL_API_KEY` unchanged.
Rollback: tick Preview again on the same variables (not recommended).

## 3. Create the Preview database — [OWNER] (≈ 5 min)

Vercel → **Storage** → **Create Database** → **Upstash for Redis** → plan **Free** → name `goalradar-preview-kv`, region same as `goalradar-kv` → Create. When asked to connect a project: **skip for now** (it is connected in step 5).
Then: `goalradar-preview-kv` → **Open in Upstash** → **Data Browser** (or CLI) of **this** database → run `SET goalradar:env preview` → expect `OK`.
Never run that command on `goalradar-kv`.
Check [AGENT, read-only in the Upstash console]: two databases listed; `GET goalradar:env` → `preview` on the new one only; the REST hostnames differ.

## 4. Create the Preview project — [OWNER] (≈ 5 min)

Vercel → **Add New → Project** → Import Git Repository **`thachnn87/goalradar`** → Project Name **`goalradar-preview`** → Framework Next.js (auto) → **no environment variables yet** → Deploy.
Vercel builds `main` once as this project's *Production*; it has no variables, so it runs keyless (no KV, no provider, cron routes answer 401). That is expected.
Then in `goalradar-preview` → Settings:
- **Domains**: keep only `*.vercel.app`; add no custom domain.
- **Deployment Protection**: Vercel Authentication **Standard Protection** on.
- **Build and Deployment → Ignored Build Step**: **Only build pre-production** (stops further Production builds here).
- **Environments**: Production branch stays `main`; Preview tracks all other branches. Do **not** make `feature/goalradar-platform-rebuild` the Production branch of this project (it would run as `VERCEL_ENV=production`, where Preview isolation does not apply, and its daily cron would run).

## 5. Preview variables — [OWNER] (≈ 10 min)

Vercel → `goalradar-preview` → Settings → **Environment Variables** → add each with Environments = **Preview only**:

| Variable | Value |
|---|---|
| `PREVIEW_KV_REST_API_URL` | Upstash → `goalradar-preview-kv` → REST API → URL |
| `PREVIEW_KV_REST_API_TOKEN` | same page → read-write token (mark Sensitive) |
| `PREVIEW_CRON_SECRET` | new random value from the password manager (≥ 32 chars; mark Sensitive) |
| `PREVIEW_REVALIDATE_SECRET` | new random value (Sensitive) |

Alternative for the first two: Storage → `goalradar-preview-kv` → Connect Project → `goalradar-preview`, environment **Preview** only, custom prefix **`PREVIEW_KV`** — then confirm the created names are exactly `PREVIEW_KV_REST_API_URL` / `PREVIEW_KV_REST_API_TOKEN` [? UI naming]; otherwise use the manual table.
Do not add `PREVIEW_CRON_ENABLED`, `PREVIEW_FOOTBALL_API_KEY` or any production name.
Check [AGENT]: names and "Preview" scope only; no `KV_*`, `CRON_SECRET` or `FOOTBALL_API_KEY` in this project.

## 6. Seed labelled fixture data — [OWNER] on your PC, [AGENT] prepares (≈ 10 min)

The agent generates the fixture dataset locally (`e2e-local.mjs <dir> build` + `ingest 1`) and gives you the `kv.json` path. In PowerShell, in `C:\dev\goalradar`:

```powershell
$env:PREVIEW_KV_REST_API_URL = Read-Host 'Preview REST URL'
```

```powershell
$t = Read-Host 'Preview token' -AsSecureString; $env:PREVIEW_KV_REST_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($t))
```

```powershell
node scripts/dev/seed-preview-kv.mjs <kv.json path>
```

```powershell
node scripts/dev/seed-preview-kv.mjs <kv.json path> --apply --confirm-host <preview REST hostname>
```

```powershell
Remove-Item Env:PREVIEW_KV_REST_API_TOKEN, Env:PREVIEW_KV_REST_API_URL
```

The script refuses the production host and never prints values. Expected: `wrote N fixture keys to <preview host>`.

## 7. Connect the branch (push) — [OWNER approval], [AGENT] executes on your explicit "push approved"

Pre-checks [AGENT]: clean tree, `npm run check:secrets`, full tests. Then `git push origin feature/goalradar-platform-rebuild` (the branch becomes public). Vercel builds it as a **Preview** in `goalradar-preview` only (step 1 blocks `goalradar-v2`).

## 8. Verify the Preview deployment — [AGENT] (read-only)

| Check | Expected |
|---|---|
| `goalradar-v2` → Deployments | **no** new deployment from the push |
| `goalradar-preview` → Deployments | branch deployment Ready, environment Preview |
| Runtime log (first request) | `[PreviewIsolation] KV: preview-database; from PREVIEW_*: …` — names only, never `KV: disabled` |
| Pages (agent opens them in your logged-in Chrome) | `/`, `/fixtures`, `/results`, `/standings`, a league table, a match, a team: 200, "(fixture)" teams, "Updated … UTC" |
| Response header | `X-Robots-Tag: noindex, nofollow` |
| `/api/cron/orchestrator` without auth | 401; with no `PREVIEW_CRON_ENABLED` any authorised call → `SKIPPED preview_cron_disabled` |
| Provider | no request to football-data (no key on Preview) |
| Upstash `goalradar-kv` command count | unchanged vs step 0 baseline (± normal Production traffic) |
| Upstash `goalradar-preview-kv` | reads from Preview traffic |

Only after every row passes is Preview isolation **cloud-verified**.

## 9. Rollback

| Undo | How | Production impact |
|---|---|---|
| Preview deployment | `goalradar-preview` → Deployments → delete it | none |
| Preview project | `goalradar-preview` → Settings → Advanced → Delete Project | none |
| Preview database | Storage → `goalradar-preview-kv` → Settings → Delete | none |
| Step 1 | Ignored Build Step back to Automatic | none |
| Step 2 | tick Preview again on the variables | re-exposes production secrets to Preview — avoid |
| Pushed branch | cannot be made private again by deletion (forks/caches); delete with `git push origin --delete feature/goalradar-platform-rebuild` only on your instruction | none |

## Not in this guide — [NO]

Production deploy or fast-forward of `main`; rotating or deleting production credentials (CP4–CP6, API-Football retirement); enabling GitHub workflows or an external scheduler; DNS/domain changes; deleting the legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` (owner, separate step R8 — recommended right after step 2, because it still holds production values).

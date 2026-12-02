# Preview Infrastructure Setup Guide

Status: Current. **Gate A: A1 DONE (Custom command saved and verified 2026-12-02); A2a and A2b STOPPED after the pre-flight (Production risk; see `GATE-A-EXECUTION-RECORD.md`). Nothing has been executed.**
Owner: Project maintainer
Last Reviewed: 2026-12-02 (second pass: verified command, safe project creation, marker gate)
Update Trigger: Update after each gate is executed or when the Vercel/Upstash UI changes.
Authority: Owner runbook for the isolated Preview. Variables: `PREVIEW-ENVIRONMENT-VARIABLE-INVENTORY.md`. Status and acceptance: `PREVIEW-ISOLATION-READINESS.md`. Supersedes `B6-3-OWNER-RUNBOOK.md` §E–J.

Labels:
- **[READ]**: read-only.
- **[OWNER]**: owner action (needs your login, a secret or a project change).
- **[AGENT]**: safe for the agent (read-only checks, local work).
- **[NO]**: not allowed in this phase.

Rules:
- Secrets go from Upstash or the password manager straight into the Vercel form. Never put them in chat, an echoing terminal, a file or a screenshot.
- Do the gates in order. Stop at any check that fails and tell the agent which one.
- After each gate, say "Gate X done". The agent then verifies it read-only before the next gate.

## Verified starting state (2026-12-02, read-only)

| Item | State |
|---|---|
| Vercel team / plan | `thachnn87's projects`, Hobby |
| Projects | one: `goalradar-v2` |
| `goalradar-v2` Production branch | `main`; domains `www.goalradar.org`, `goalradar-v2.vercel.app`; auto-assign custom production domains enabled |
| Production deployment | `2zXUdCnFA…` (`main`, `832d0a0`) |
| Ignored Build Step | Automatic (every branch builds) |
| Deployment Protection | Vercel Authentication on, **Standard Protection**: "Protect all except production Custom Domains". Observed: the Preview URLs redirect to Vercel sign-in (302); `goalradar-v2.vercel.app` answers 200 publicly, because it is a production domain. |
| System Environment Variables | exposed (checkbox on) |
| Variables | 15, unchanged (inventory §1). 14 of them reach Preview. |
| Storage | one Upstash database, `goalradar-kv` |
| Legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` | Ready, Preview, branch `epic/wc-frozen-flip` @ `832d0a0`, built Sep 8 2026. Two URLs (`goalradar-v2-git-epic-wc-frozen-flip-…vercel.app`, `goalradar-v2-2rco5ie44-…vercel.app`), both redirect to Vercel sign-in. No custom domain. |
| GitHub scheduled workflows | all four `disabled_inactivity` |
| Rebuild branch on GitHub | not pushed. `origin` has 8 branches: `main` = `832d0a0` plus 7 older ones (corrected 2026-12-02 Gate A pre-flight). |

---

## GATE A — make `goalradar-v2` Production-only

### A1. Ignored Build Step: custom command, not a preset — [OWNER] (≈ 2 min)

Why custom:
- Vercel's documentation lists the presets but **does not publish the commands they generate**. The KB example for "only production" is `if [ "$VERCEL_ENV" == "production" ]; then exit 1; else exit 0; fi`. That skips every build, Production included, if `VERCEL_ENV` were ever empty, and `==` is not POSIX `sh`.
- The command below is the agent's own and was tested locally. It **fails open for Production**: whenever the environment is unclear, it builds.

Where: Vercel → `goalradar-v2` → Settings → **Build and Deployment** → **Ignored Build Step** → Behavior: **Custom**. The Command field is single-line, so a multi-line version cannot be pasted. Paste this exactly (one line, 206 characters) → **Save**:

```
if [ "$VERCEL_ENV" = "production" ]; then exit 1; fi; if [ "$VERCEL_ENV" = "preview" ]; then exit 0; fi; if [ -n "$VERCEL_GIT_COMMIT_REF" ] && [ "$VERCEL_GIT_COMMIT_REF" != "main" ]; then exit 0; fi; exit 1
```

Semantics, as the Vercel UI states them: exit **1 = build**, exit **0 = skip** (the deployment becomes `CANCELED`). The project already exposes System Environment Variables, so `VERCEL_ENV` and `VERCEL_GIT_COMMIT_REF` are available.

Vercel does not document which shell runs the command (build image: Amazon Linux 2023). The command is plain POSIX, and `bash -c`, `bash --posix -c`, `sh -c` and `dash -c` give identical results:

| VERCEL_ENV | VERCEL_GIT_COMMIT_REF | Exit | Result |
|---|---|---|---|
| production | main | 1 | **build** |
| production | any other | 1 | **build** (Production is never skipped) |
| preview | feature/goalradar-platform-rebuild | 0 | skip |
| preview | main | 0 | skip |
| unset | main | 1 | build (fail open) |
| unset | feature/… | 0 | skip |
| unset | unset | 1 | build (fail open) |
| development | main | 1 | build |

Effects and limits:
- **No redeploy.** The live Production deployment is untouched.
- A skipped Preview still shows in the list as `CANCELED` and counts as a deployment on the Hobby quota.
- Emergency Production rebuild: Deployments → ⋯ → Redeploy → untick "Use project's Ignore Build Step".

Rollback: Behavior → Automatic → Save.

Cloud proof:
- The Preview half is proven at Gate E, when the push shows `CANCELED` in `goalradar-v2`.
- The Production half is proven by the next push to `main`, which is the cut-over. Until then, the evidence is the local table and the setting text.

Check [AGENT, read-only]: Behavior = Custom and the command text matches exactly.

### A2. Re-scope `goalradar-v2` variables to Production only — **STOPPED (2026-12-02 pre-flight)**

> **Do not run A2a or A2b as written below.** The pre-flight found two Production risks; details are in `GATE-A-EXECUTION-RECORD.md` §3–§4.
> - **A2a:** all 9 variables are type Secret, and the Edit form shows an empty Value box. Vercel does not document whether saving with it empty keeps the stored value. If it does not, the next Production build gets empty secrets.
>   Safe path: re-scope each variable when its value is entered anyway (CP5 `CRON_SECRET`, CP6 `REVALIDATE_SECRET`/`DEBUG_TOKEN`, cut-over `API_FOOTBALL_KEY`/`ENABLE_AF_ENRICHMENT`), or re-type the exact current value in the same save.
> - **A2b:** "Update Project Connection" does allow scope edits without disconnecting. But its prefix field is blank (placeholder `STORAGE`), while the live names use prefix `KV`. A save may rename the variables. Leave the connection unchanged.
>
> Holding both is safe: A1 stops Preview builds in `goalradar-v2`, and the code ignores these variables on Preview (ADR-014).

Values are **not** re-entered; only the Environments checkboxes change. **No redeploy:** the running Production deployment keeps the values it was built with. Nothing is deleted. Full per-variable reasoning is in the inventory §1.

A2a. Settings → **Environment Variables**. For each of the 9 variables below: **⋯ → Edit** → Environments: keep **Production**, untick **Preview** → **Save**. Do not touch the value field.

`API_FOOTBALL_KEY`, `AUTHORITY_CACHE_ENABLED`, `AUTHORITY_CACHE_PILOT`, `ENABLE_ESPN_ENRICHMENT`, `ENABLE_AF_ENRICHMENT`, `REVALIDATE_SECRET`, `CRON_SECRET`, `DEBUG_TOKEN`, `NEXT_PUBLIC_GA_MEASUREMENT_ID`.

A2b. The five database variables (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL`) are owned by the storage connection (marked "Needs Attention" in the list).
1. Go to Vercel → **Storage** → `goalradar-kv` → **Projects** → row `goalradar-v2` → **⋯** → the option to edit or manage environments.
2. Keep **Production**; untick **Preview** and **Development** → Save.
3. **STOP** if the only options are *Disconnect* or *Remove*, or if the dialog says the connection will be recreated. Do not disconnect. Tell the agent what the dialog offers. Leaving A2b undone is safe: since `ba9e957` the branch code ignores these five on Preview (inventory §3).
4. Do **not** edit these five on the Environment Variables page instead. They are integration-managed, and editing them there may detach them from the integration [? not documented].

Check [AGENT, read-only]: all 9 from A2a show "Production"; `FOOTBALL_API_KEY` is unchanged; the five KV variables show "Production", or remain "All Environments" if A2b stopped. `www.goalradar.org` still serves the same deployment.

Rollback: tick Preview again. Not recommended: it re-exposes production secrets.

### A3. Production intact — [AGENT, read-only]

Production deployment id unchanged; `https://www.goalradar.org/` returns 200 with the same deployment; Upstash `goalradar-kv` command count noted as the **baseline** for Gate E (Storage → `goalradar-kv` → Open in Upstash → Usage; [OWNER] if the console needs your login).

### A4. Legacy Preview `4UGLFw7H22U5fcSnCnBVgfXQwQSG` — recommendation only (deletion not authorised in this phase)

Findings:
- Its build carries the then-Production+Preview values: production KV credentials, `CRON_SECRET`, `REVALIDATE_SECRET`, `DEBUG_TOKEN` and the API-Football key.
- It runs pre-isolation code, so a signed-in visitor's requests read and write **production KV**.
- It is protected: both URLs redirect to Vercel sign-in, so only team members, or holders of a Shareable Link or automation bypass, can reach it.
- Vercel Cron never targets Preview deployments.
- Re-scoping variables (A2) does **not** change it. The values are frozen into the deployment.
- There is no per-deployment "disable". The options are deletion, or keeping it behind project-wide protection.

Recommendation:
- **Delete it** (owner, Deployments → `4UGLFw7…` → ⋯ → Delete) **after Gate A**.
- It serves no domain and nothing depends on it. Production is unaffected.
- Consequences: its two URLs stop working permanently; build logs for that deployment are lost.
- Until then: keep Vercel Authentication on, and create no Shareable Link or automation bypass for this project.

---

## GATE B — dedicated Preview database `goalradar-preview-kv`

### B1. Create — [OWNER] (≈ 5 min)

> **2026-12-02: B1 as written below is not possible.** Upstash Free is "Limited to 1 database per account", and `goalradar-kv` already uses it. The Vercel create screen offers only Pay As You Go and Fixed plans. Use the options and steps in `GATE-B-EXECUTION-RECORD.md` §2–§3. The recommendation is a separate Upstash account (Free) at console.upstash.com, region us-east-1, with no Vercel connection.

1. Open the **team** Storage page: Vercel top bar → **Storage**. Do **not** use the Storage tab inside `goalradar-v2`, which connects new stores to that project.
2. **Create Database** → **Upstash for Redis** → plan **Free** → name `goalradar-preview-kv` → region: the same as `goalradar-kv` → Create.
3. If a "Connect project" step appears: connect **nothing** (skip or close).
4. If the dialog will not continue without a project, **cancel** and do Gate B after Gate C. Then connect only `goalradar-preview` with **Preview** only and prefix `PREVIEW_KV` (see D1, option 2). Never connect `goalradar-v2`.

The Free plan is sufficient. Preview has no scheduler and only fixture data. The Free command quota is not confirmed [?]; check Upstash → Usage after Gate E.

### B2. Marker — [OWNER] (≈ 1 min)

1. Go to `goalradar-preview-kv` → **Open in Upstash** → check that the database name at the top is **`goalradar-preview-kv`**.
2. Open **Data Browser** (or **CLI**) and run: `SET goalradar:env preview` → expect `OK`. Then `GET goalradar:env` → expect `"preview"`.
3. **Never run SET on `goalradar-kv`.**

What the marker does (code since this pass; tests listed in the readiness doc). On a Preview deployment:
- **Every** database use waits for `GET goalradar:env` = `preview`. That covers the build, server start, pages, cache, telemetry, subscriber endpoints and cron.
- Any other answer, or no answer within 3 s, switches the database **off** for that deployment.
- The seeding script refuses an unmarked database.
- A pasted production URL therefore cannot be written, because production has no marker.

### B3. Check — [OWNER reads aloud, AGENT records]

- **Storage list:** two databases.
- **REST hostnames:** `goalradar-preview-kv` and `goalradar-kv` have different hostnames. Say only whether they differ; do not read the hostnames out.
- **Connections:** `goalradar-preview-kv` → Projects: none, or `goalradar-preview` (Preview) only. `goalradar-kv` → Projects: `goalradar-v2` only.

---

## GATE C — create `goalradar-preview` without a public Production deployment

The problem, verified:
- Importing a repository creates the project and, when you press **Deploy**, starts its first deployment. On a new project that is a **Production** deployment of `main`, the default branch.
- Under Standard Protection, the project's production domain `goalradar-preview.vercel.app` would be **public**. `goalradar-v2.vercel.app` is public today for the same reason.
- Vercel's docs do not state a way to import without that first deployment, nor whether connecting Git later deploys by itself.

Safe sequence: the first deployment is made to fail at the build command, so nothing is ever served. All settings are fixed before any real build.

### C1. Import with a failing build — [OWNER] (≈ 3 min)

1. Vercel → **Add New… → Project** → Import Git Repository → **`thachnn87/goalradar`**.
2. Project Name: **`goalradar-preview`**. Framework: Next.js (auto). Root Directory: default.
3. Expand **Build and Output Settings** → **Build Command** → Override **on** → enter `exit 1`.
4. **Environment Variables:** add **none**.
5. **Deploy.** Expected: the deployment ends in **Error** at the build step. Nothing is published, and `goalradar-preview.vercel.app` has no deployment to serve.

If the import screen offers no Build Command override, **stop**. Do not deploy; tell the agent.

### C2. Lock the project down before any further build — [OWNER] (≈ 5 min)

All in `goalradar-preview` → Settings:

1. **Deployment Protection** → Vercel Authentication **on** → scope **All Deployments** ("Protect all domains") → Save. This option is offered on Hobby; it covers the production domain too.
2. **Build and Deployment** → **Ignored Build Step** → **Custom**:
   ```
   if [ "$VERCEL_ENV" = "preview" ]; then exit 1; fi; exit 0
   ```
   This builds only when `VERCEL_ENV` is exactly `preview`. Production, or an unclear environment, is skipped: it fails closed for this project. Local test: preview → 1 (build); production, development or unset → 0 (skip).
3. **Build and Deployment** → **Build Command** → turn the Override **off** (back to the framework default) → Save.
4. **Environments → Production → Branch Tracking:** change `main` to `production-disabled`, a branch that does not exist, so pushes to `main` never create Production deployments here.
   - If Vercel refuses a non-existent branch, leave `main`. Step 2 already skips those builds.
   - Do **not** set `feature/goalradar-platform-rebuild` as this project's Production branch. It would run as `VERCEL_ENV=production`, where Preview isolation does not apply.
5. **Domains:** add nothing.
6. **Environment Variables:** System Environment Variables exposed (default on). Leave everything else empty until Gate D.
7. **Deployments:** delete the failed first deployment (optional; it serves nothing).

### C3. Check — [AGENT, read-only]

| Check | Expected |
|---|---|
| `goalradar-preview` deployments | one, **Error** (or none after the deletion); nothing Ready |
| `https://goalradar-preview.vercel.app/` unauthenticated | 302 to Vercel sign-in, or 404 "deployment not found"; never 200 |
| Protection | All Deployments |
| Ignored Build Step | Custom, text matches |
| Domains | only `goalradar-preview.vercel.app` |
| Production branch | `production-disabled` (or `main` with the skip command) |
| `goalradar-v2` | unchanged |

---

## GATE D — Preview variables (Preview scope only)

### D1. Add — [OWNER] (≈ 10 min)

Option 1 (manual, recommended). `goalradar-preview` → Settings → Environment Variables → add each, Environments = **Preview only**, Sensitive on:

| Variable | Value source |
|---|---|
| `PREVIEW_KV_REST_API_URL` | Upstash → `goalradar-preview-kv` → REST API → URL |
| `PREVIEW_KV_REST_API_TOKEN` | same page → the read-write token |
| `PREVIEW_CRON_SECRET` | new random value from the password manager, ≥ 32 characters, never a production value |
| `PREVIEW_REVALIDATE_SECRET` | new random value, as above |

Option 2 (database variables only):
1. Storage → `goalradar-preview-kv` → Connect Project → `goalradar-preview`, environment **Preview** only, custom prefix **`PREVIEW_KV`**.
2. Check that the created names are exactly `PREVIEW_KV_REST_API_URL` and `PREVIEW_KV_REST_API_TOKEN` [? naming not confirmed]. If not, disconnect this new connection, which belongs to the preview project only, and use option 1.

**Do not add:**
- `PREVIEW_CRON_ENABLED`: the Preview scheduler stays off.
- `PREVIEW_FOOTBALL_API_KEY`: Preview makes no provider calls.
- Any production name: `KV_*`, `CRON_SECRET`, `FOOTBALL_API_KEY`, `API_FOOTBALL_KEY`, `SLACK_WEBHOOK_URL`, etc.

Production values are never copied into this project.

### D2. Check — [AGENT, read-only]

The variables page shows exactly these four names, each "Preview". There are no Production or Development entries and no production names.

### D3. Seed labelled fixture data — [OWNER] on your PC, [AGENT] prepares (≈ 10 min)

The agent generates the fixture dataset locally (`e2e-local.mjs <dir> build` + `ingest 1`; teams are labelled "(fixture)") and gives you the `kv.json` path.

**Key count depends on when you seed.** The seeder skips keys whose TTL has already lapsed, so `fixture data keys: N` falls over time. For the 2026-12-02 fixture (`C:\dev\goalradar-backups\preview-fixture-2026-12-02\kv.json`, 55 stored keys, ingest finished 10:32 UTC):

| Window (UTC) | Keys written | Why |
|---|---|---|
| 10:32 → 10:59 on 12-02 | 51 | all data keys still live (the count in the first agent report) |
| 10:59 → 12:29 on 12-02 | 50 → 44 | `goalradar:live:matches`, today's `/matches`, then the 6 primary `/standings` keys lapse one by one (their `goalradar:dr:` copies remain) |
| 12:29 on 12-02 → 10:29 on 12-03 | 43 | stable |
| 10:29 → 10:32 on 12-03 | 43 → 27 | the 6 `SCHEDULED,TIMED` lists and the 10 `/teams/…` keys lapse |
| 12:29 → 12:31 on 12-03 | 27 → 14 | today's DR `/matches` and the 12 recent-results lists lapse |

Four non-data keys are never written (`goalradar:wc:authority:v1`, `…:authority:last-write`, `…:cron:orchestrator:last-run`, `…:prewarm:last-run`). If you seed after 10:29 UTC on 12-03, ask the agent for a fresh fixture first (local harness only, ≈ 5 min).

Run this as one paste in **your own** Windows PowerShell 5.1 window (not inside the Claude app, and not while `Start-Transcript` is on). It prompts for the URL and the token with hidden input, checks the URL locally (https, port 443, no path/query/fragment/credentials, host matches the pinned Preview hash), shows only "set"/"missing", runs a dry run, asks you to type `SEED`, writes, and then clears the variables and the clipboard (including clipboard history) whatever happens. Nothing is sent anywhere until you type `SEED`.

```powershell
Set-Location C:\dev\goalradar
$fixture = 'C:\dev\goalradar-backups\preview-fixture-2026-12-02\kv.json'
$pinned  = '776779142164425c141af6fc803e9d4dd6d676403f87ce43c4fa374526083547'
function Read-HiddenText([string]$prompt) {
  $s = Read-Host $prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
Remove-Item Env:GOALRADAR_SEED_LOOPBACK_TEST -ErrorAction SilentlyContinue
try {
  $u = $null
  if (-not [Uri]::TryCreate((Read-HiddenText 'Preview REST URL (hidden)').Trim(), [UriKind]::Absolute, [ref]$u)) { throw 'Not a valid absolute URL.' }
  if ($u.Scheme -ne 'https') { throw 'The URL must use https.' }
  if ($u.Port -ne 443) { throw 'The URL must use port 443.' }
  if ($u.UserInfo) { throw 'The URL must not contain credentials.' }
  if ($u.AbsolutePath -ne '/' -or $u.Query -or $u.Fragment) { throw 'The URL must be a bare origin (no path, query or fragment).' }
  $previewHost = $u.IdnHost.ToLowerInvariant().TrimEnd('.')
  $sha = [Security.Cryptography.SHA256]::Create()
  $hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($previewHost)) | ForEach-Object { $_.ToString('x2') })
  if ($hash -ne $pinned) { throw 'This is not the allowlisted Preview database (goalradar-preview-kv). Nothing was sent.' }
  'URL check: OK (https, port 443, bare origin, allowlisted host)'
  $env:PREVIEW_KV_REST_API_URL = "https://$previewHost"
  $env:PREVIEW_KV_REST_API_TOKEN = Read-HiddenText 'Preview Read-Write token (hidden)'
  foreach ($n in 'PREVIEW_KV_REST_API_URL', 'PREVIEW_KV_REST_API_TOKEN') {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($n, 'Process'))) { throw "$n is missing." }
    "$n : set"
  }
  if ([string]::IsNullOrWhiteSpace($previewHost)) { throw 'confirm-host is empty.' }
  'confirm-host : set'
  if (-not (Test-Path -LiteralPath $fixture)) { throw 'Fixture file not found.' }
  node scripts/dev/seed-preview-kv.mjs $fixture
  if ($LASTEXITCODE -ne 0) { throw "Dry run failed (exit $LASTEXITCODE)." }
  if ((Read-Host 'Type SEED to write these keys to the Preview database') -cne 'SEED') { throw 'Cancelled. Nothing was written.' }
  node scripts/dev/seed-preview-kv.mjs $fixture --apply --confirm-host $previewHost
  "seeder exit code: $LASTEXITCODE"
} catch {
  "STOPPED: $($_.Exception.Message)"
} finally {
  Remove-Item Env:PREVIEW_KV_REST_API_TOKEN, Env:PREVIEW_KV_REST_API_URL -ErrorAction SilentlyContinue
  Remove-Variable u, previewHost, hash -ErrorAction SilentlyContinue
  try { Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::Clear() } catch { cmd /c 'echo off | clip' }
  try { $null = [Windows.ApplicationModel.DataTransfer.Clipboard, Windows.ApplicationModel.DataTransfer, ContentType=WindowsRuntime]; $null = [Windows.ApplicationModel.DataTransfer.Clipboard]::ClearHistory() } catch { 'Clear clipboard history manually: Win+V, then Clear all.' }
  'Credentials and clipboard cleared.'
}
```

Success looks like `wrote 43 fixture keys to the allowlisted Preview database` followed by `seeder exit code: 0` (the count matches the dry run). Any line starting `refused:` or `write failed:`, or `STOPPED:`, means stop and tell the agent the line (it contains no secret or hostname).

The script refuses, before any write, when:
- `PREVIEW_KV_REST_API_URL` or `PREVIEW_KV_REST_API_TOKEN` is not set (checked before any network request);
- the URL is not https on port 443, or has a path, query, fragment or embedded credentials;
- the host is not the single pinned Preview host (SHA-256 allowlist), production included, whatever its marker says;
- the host equals `KV_REST_API_URL`, or `--confirm-host` does not match;
- the database lacks `goalradar:env = preview`, or cannot be reached (5 s timeout);
- the database already holds more than 1000 keys, or its size cannot be read.

It sends only `GET goalradar:env`, `DBSIZE` and `SET … EX` (never DEL, FLUSH*, KEYS or SCAN), never prints values, the token or the hostname, writes only fixture data keys, and sets a TTL of at most 7 days.

---

## GATE E — push, deploy Preview, acceptance

### E1. Push — [OWNER approval] → [AGENT]

Executed only on an explicit "push approved".

Pre-checks [AGENT]:
- Gates A–D are verified.
- The working tree is clean.
- `npm run check:secrets` passes, along with the full tests, the type-check and the build.

Then: `git push origin feature/goalradar-platform-rebuild`. The branch becomes public on GitHub.

Expected:
- `goalradar-v2`: one deployment `CANCELED` (A1).
- `goalradar-preview`: one **Preview** deployment, building.

### E2. Acceptance — [AGENT] (read-only, in your signed-in Chrome; evidence recorded in `PREVIEW-ISOLATION-READINESS.md` §4)

The 16 tests are listed in the readiness doc. Preview isolation is called **cloud-verified only when all 16 pass on the real deployment.** Local tests do not count.

---

## Rollback

| Undo | How | Production impact |
|---|---|---|
| A1 | Ignored Build Step → Automatic | none |
| A2 | tick Preview again | re-exposes secrets to Preview; avoid |
| Preview deployment / project | `goalradar-preview` → delete deployment / Settings → Advanced → Delete Project | none |
| Preview database | Storage → `goalradar-preview-kv` → Settings → Delete (owner; not authorised for the agent) | none |
| Pushed branch | deleting it does not make it private again; `git push origin --delete feature/goalradar-platform-rebuild` only on your instruction | none |

## Not in this guide — [NO]

- Production deploy or fast-forward of `main`.
- Changing or rotating production secrets (CP4–CP6, API-Football retirement).
- Disconnecting `goalradar-kv` from `goalradar-v2`.
- Deleting the legacy Preview (A4 is a recommendation) or any database.
- Enabling GitHub workflows, or any external scheduler.
- DNS or domain changes.
- Purchases.

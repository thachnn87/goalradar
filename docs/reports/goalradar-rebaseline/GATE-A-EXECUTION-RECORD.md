# Gate A Execution Record — `goalradar-v2` build isolation and variable scopes

Status: Current. **A1 DONE and verified (2026-12-02, owner-authorised, saved by the agent). A2a and A2b STOPPED (Production risk, see §3–§4). No other Vercel setting changed.**
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when the owner saves A1, after each read-only verification, and if A2a/A2b are unblocked.
Authority: Evidence for Gate A. Steps: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md` Gate A. Variables: `PREVIEW-ENVIRONMENT-VARIABLE-INVENTORY.md`.

Prepared by an AI agent (Claude Code) in the owner's signed-in Chrome, read-only. No value was read, copied or recorded. Two dialogs were opened only to read their fields and were closed with **Cancel**, without saving:
- the Edit form of `AUTHORITY_CACHE_ENABLED`;
- "Update Project Connection" on `goalradar-kv`.

## 1. Before-state (2026-12-02)

| Item | Observed |
|---|---|
| Production deployment | `2zXUdCnFAuCRt6SmkMSdRCVQtHm4`, "Redeploy of `4qkmQdh59…`", `main` `832d0a0`, **Ready**, current Production |
| Deployments building | none (all 5 listed deployments Ready) |
| Production branch | `main` (Settings → Environments: Production tracks `main`; `www.goalradar.org` +4 domains; Preview = "All unassigned git branches") |
| Ignored Build Step | Behavior **Automatic** ("Vercel skips builds for commits with a previously deployed SHA") |
| Root Directory | `./` |
| Variables | 15 names, scopes unchanged (table §3). `FOOTBALL_API_KEY` = Production. |
| Variable types | the 10 manually added variables show a lock icon, i.e. type **Secret** (confirmed in the form for `AUTHORITY_CACHE_ENABLED`). The 5 integration variables are not Secret; 4 are flagged "Needs Attention" = "looks like a secret; consider rotating and saving as Secret" (not a scope issue). |
| Upstash connection | `goalradar-kv` (Free) → `goalradar-v2`, Environments **Production, Preview, Development**, 5 variables |
| HTTP | `https://www.goalradar.org/` 200; `https://goalradar-v2.vercel.app/` 200; `https://goalradar.org/` 308 → www |
| GitHub | all four scheduled workflows **Disabled**. `origin` has 8 branches (`main` = `832d0a0`, plus 7 older branches); the rebuild branch is **not** pushed. |
| Local | `feature/goalradar-platform-rebuild` @ `5fc9b80`, clean |

Correction: the setup guide said "`origin` has only `main`". It has 8 branches. With Automatic, a push to any of the 7 older branches would build a Preview in `goalradar-v2` with production values and pre-isolation code. That is one more reason for A1.

## 2. A1 — Ignored Build Step

Command (one line, 206 characters):

```
if [ "$VERCEL_ENV" = "production" ]; then exit 1; fi; if [ "$VERCEL_ENV" = "preview" ]; then exit 0; fi; if [ -n "$VERCEL_GIT_COMMIT_REF" ] && [ "$VERCEL_GIT_COMMIT_REF" != "main" ]; then exit 0; fi; exit 1
```

It is the brief's four-line command joined with `;`, with identical logic. The Command field is a single-line `<input type="text">` (inspected), so a multi-line paste is not possible.

What Vercel documents (project-settings page and KB guide, read 2026-12-02):
- The command runs in the Root Directory.
- It can read the System Environment Variables available at build time. This project has them enabled.
- Exit 1 means build; exit 0 means skip, and the deployment becomes `CANCELED` (it still counts towards the quota).
- The build image is Amazon Linux 2023.
- Redeploy has an option "Use project's Ignore Build Step" that can be unticked.

What Vercel does **not** document:
- which shell runs the command (`sh` or `bash`);
- whether Promote or Instant Rollback runs it;
- which `VERCEL_ENV` value a `vercel deploy --prod` CLI deploy gets.

Mitigation: the command uses only POSIX `[ … ]`, `=`, `-n`, `&&` and `exit`, so the shell does not matter. Local results, identical in `bash -c`, `bash --posix -c`, `sh -c` and `dash -c`:

| VERCEL_ENV | VERCEL_GIT_COMMIT_REF | Exit | Brief's required outcome |
|---|---|---|---|
| production | main | 1 build | Production / main → Build ✔ |
| production | feature/x | 1 build | (Production never skipped) |
| preview | feature/goalradar-platform-rebuild | 0 skip | Preview / feature → Skip ✔ |
| preview | main | 0 skip | Preview / main → Skip ✔ |
| unset | main | 1 build | Unknown → Build ✔ |
| unset | feature/x | 0 skip | (non-main branch) |
| unset | unset | 1 build | Unknown → Build ✔ |
| development | main | 1 build | (fail open) |

Limits of this evidence (not claimed as Vercel behaviour):
- The Preview half is proven in the cloud at Gate E, when the push appears as `CANCELED` in `goalradar-v2`.
- The Production half is proven at the next push to `main` (the cut-over). No deployment is triggered just to test it.
- Emergency Production rebuild: Deployments → ⋯ → Redeploy → untick "Use project's Ignore Build Step".

Owner steps:
1. Vercel → `goalradar-v2` → Settings → **Build and Deployment** → **Ignored Build Step**.
2. Behavior: **Custom**. Paste the line above into **Command** → **Save** (only that section's Save).
3. Say "A1 saved". The agent then reads back the Behavior and the exact command text, checks that no new deployment appeared, and re-checks the three URLs.

Rollback: Behavior → Automatic → Save.

After-state: **A1 PASS (2026-12-02).** The owner authorised the change ("OWNER-AUTHORIZED A1 EXECUTION"), and the agent saved it in the owner's signed-in Chrome.

Steps:
1. Pre-flight: project `goalradar-v2`; Production branch `main`; Behavior Automatic; 5 deployments, all Ready, none building; Production `2zXUdCnFA…` Ready.
2. Set Behavior to **Custom**. The Command field came pre-filled with `echo "Hello World"`; that text was replaced.
3. Before saving, a script compared the field with the approved string: exact match, 206 of 206 characters, no `maxlength`. Only the Ignored Build Step section was pending; the Node.js select still showed 24.x and its Save stayed disabled.
4. Pressed that section's **Save**. Vercel showed the toast "Ignored build step updated".
5. Reloaded the page: Behavior is Custom, the command matches exactly (206 characters), Node.js is still 24.x.

Vercel then shows a warning icon, "Ignored Build Step Production Overrides". It is informational: the current Production deployment was built with Automatic, and the project value takes effect on the next deployment. This is expected; no action was taken.

Rollback was not needed.

## 3. A2a — the 9 variables: STOPPED

Reason: every one of the 9 is type **Secret**. The Edit form shows an **empty Value box** (the stored value cannot be revealed), next to the Environments picker (Production ✔, Preview ✔, Development ☐). Vercel's docs say:
- "For Secret variables, the current value is hidden. Provide a new value to rotate the secret."
- You can edit the value and environment of any variable.

They do **not** say whether saving with the Value box empty keeps the stored value, rejects the save or stores an empty value. If it stores an empty value:
- the running deployment is unaffected (its values are fixed at build);
- but the **next Production build** (the cut-over) would run with an empty `CRON_SECRET`, `REVALIDATE_SECRET` and so on;
- and the empty value cannot be seen in the UI.

That is a silent Production break. Under the brief's "ambiguous or could disrupt Production" rule, this action is stopped.

| # | Variable | Current | Proposed | Production needs it now (`main`) | Upstash-managed | Effect on existing deployments | Redeploy | Status / safe path |
|---|---|---|---|---|---|---|---|---|
| 1 | `API_FOOTBALL_KEY` | Production + Preview | Production | yes (failover, on by default) | no | none (values fixed at build) | no | Hold. Re-scope at the cut-over, when it is retired (ADR-016). |
| 2 | `AUTHORITY_CACHE_ENABLED` | Production + Preview | Production | yes (flag) | no | none | no | Hold, or re-scope only by re-typing the exact current value in the same save, if the owner knows it. |
| 3 | `AUTHORITY_CACHE_PILOT` | Production + Preview | Production | yes (flag) | no | none | no | as #2 |
| 4 | `ENABLE_ESPN_ENRICHMENT` | Production + Preview | Production | yes (flag) | no | none | no | as #2 |
| 5 | `ENABLE_AF_ENRICHMENT` | Production + Preview | Production | yes (flag) | no | none | no | Hold. Retire at the cut-over. |
| 6 | `REVALIDATE_SECRET` | Production + Preview | Production | yes | no | none | no | Hold. Set Production-only when the new value is entered at CP6. |
| 7 | `CRON_SECRET` | Production + Preview | Production | yes (GitHub cron auth) | no | none | no | Hold. Set Production-only when the new value is entered at CP5. |
| 8 | `DEBUG_TOKEN` | Production + Preview | Production | yes (debug routes) | no | none | no | Hold. Delete at CP6. |
| 9 | `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Production + Preview | Production | yes (client analytics) | no | none | no | as #2 (public id; the owner can read it from GA) |

Untouched: `FOOTBALL_API_KEY` (already Production only).

Why holding is safe:
1. After A1, `goalradar-v2` builds no Preview, so nothing new receives these values on Preview.
2. The rebuild code ignores all of them on Preview anyway (ADR-014, tested).
3. Secret values cannot be revealed or copied in the dashboard.

The remaining exposure is the legacy Preview `4UGLFw7…`, which re-scoping would not fix in any case (A4).

Safe ways to unblock, owner's choice:
- **(a) Re-enter at rotation.** Do each re-scope when its new value is entered anyway (CP5, CP6, cut-over). The value box is then filled deliberately. This is recommended.
- **(b) Re-type the value now,** only for a variable whose exact current value the owner holds (flags, GA id). Type it in the same save as the scope change.
- **(c) Ask Vercel support** whether a blank Value on a Secret edit keeps the stored value. With a written answer, A2a can run as originally written.

## 4. A2b — Upstash connection: STOPPED

Path: Vercel → `goalradar-v2` → Storage → `goalradar-kv` → Projects → row `goalradar-v2` → ⋮. The menu offers **Update Project Connection** and **Remove Project Connection**. Remove was not touched.

"Update Project Connection" opens "Configure goalradar-v2" with:
- Environments: All Environments (Production ✔, Preview ✔, Development ✔);
- Require Active Resource Before Deploy: Not Required;
- **Custom Environment Variable Prefix: empty, placeholder `STORAGE`**, suffix shown `_URL`;
- Sensitive: off.

So scope *can* be edited without disconnecting, but the prefix field does not show the connection's current prefix. The live names are `KV_URL`, `KV_REST_API_URL` and so on (prefix `KV`). Vercel/Upstash do not document what "Save Changes" does with a blank prefix. It may keep the names, or it may recreate them as `STORAGE_*`. The rebuild and `main` read `KV_REST_API_URL` and `KV_REST_API_TOKEN`, so a rename would break the next Production build. Typing `KV` is also undocumented. **Stopped. Nothing was saved, nothing was disconnected.**

Safe alternative:
- Leave the connection as it is. The code ignores all five on Preview (ADR-014), A1 stops Preview builds, and Gate D puts the Preview database in the separate `goalradar-preview` project.
- Revisit only if Vercel/Upstash document the prefix behaviour. Otherwise do it during a planned window at the cut-over: change it, then immediately check the variable names before any build.

Development scope: `vercel env pull` (Development) can still download these 5 values. Mitigation: nobody runs `vercel env pull` for this project. Local work uses the harness and throwaway values (inventory §4).

## 5. Production safety checks (repeat after A1)

| Check | Before | After A1 (2026-12-02) |
|---|---|---|
| Production deployment id / status | `2zXUdCnFA…` Ready | `2zXUdCnFA…` Ready, still current Production |
| Production branch | `main` | `main` |
| Deployments list | 5, newest = `2zXUdCnFA…` | same 5; **no new deployment** |
| `www.goalradar.org` | 200 | 200. The home page renders (35,310 bytes, normal title; canonical unchanged from `main`). `/competition/PL` 200. |
| `goalradar-v2.vercel.app` | 200 | 200, same page |
| `goalradar.org` (apex) | 308 → www | 308 → `https://www.goalradar.org/` |
| Variables | 15, scopes as §3 | identical names and scopes; none deleted |
| `goalradar-kv` connection | Production, Preview, Development; 5 `KV_*`/`REDIS_URL` names | identical |
| GitHub workflows | 4 Disabled | 4 Disabled |

What was not checked:
- No data freshness, interactive flows or server functions beyond these two page fetches.
- The Ignored Build Step itself is only proven in the cloud at the next Preview push (Gate E, expect `CANCELED`) and the next push to `main` (expect a build).

## 6. Other observations (no action)

- Deployment Retention: canceled, errored, pre-production and production deployments are each kept for 30 days. Rollback targets in `PRODUCTION-RECOVERY-CUTOVER.md` assume old deployments still exist; confirm before relying on an old one.
- The Environment Variables page links "Separate Production Secret Values" (a Vercel team policy). It is not relevant to removing Preview, but it matters if values are ever shared across environments.

## 7. Not done (out of scope of Gate A)

- Gate B: no Preview database created.
- Gate C: no Preview project created.
- No legacy deletion, push, deploy or workflow change.

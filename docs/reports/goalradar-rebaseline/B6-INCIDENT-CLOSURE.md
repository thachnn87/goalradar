# B6 — Incident Closure: Retired Checkout Started by the App Preview Launcher

Status: Current — **OPEN (owner checks pending)**
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update when the owner completes the Upstash / football-data checks or retires the folder.
Authority: Incident record. Initial record: `B6-1-SECURITY-REMEDIATION-VERIFICATION.md` §5.

Prepared by an AI agent (Claude Code). No Upstash, football-data.org or Vercel log access exists in this session; the retired checkout and its `.env.local` were not opened, read or modified.

## Confirmed evidence

| Item | Evidence |
|---|---|
| 2026-11-26 ≈ 08:51:58–08:52:11.699 UTC (13 s) | app preview tool process list: "dev" configuration, serverId `29cdbdcd-…`, stopped by the agent |
| Code that ran | the **retired OneDrive checkout** (`next dev`, Next 16.2.7), not `C:\dev\goalradar` |
| Env file loaded | log line "Environments: .env.local" |
| Network binding | log shows `http://localhost:3000` and the LAN address `172.30.104.67:3000` |
| Activity | log after "Ready in 466ms": "○ Compiling / …" and a Browserslist notice only |
| Earlier event | serverId `71172481-…`, "dev" on port 3000, ended 2026-11-25 16:09:51 UTC (previous session) |
| Files | no file in the retired checkout modified by the agent |

## Inference (not proven)

- No completed request: no response/timing line was logged; the provider manager's module-load line is absent, suggesting page server modules were not evaluated before the stop.
- The 2026-11-25 event is likely the same launcher behaviour recorded in the DEP-0.1 handoff; its duration and activity are unknown.

## Unknowns

- Whether any KV command or provider request was issued during either window.
- Whether another device on the network reached port 3000 during the 13 s.
- Which credentials the retired `.env.local` contains (assumed production-capable).

## Near-miss (2026-11-27, this session)

During backup verification, a shell command ending in `cd /` caused the session's default shell folder to fall back to the retired checkout path. **No command executed there** (the next command started with `cd /c/dev/goalradar`; the tool reported the switch and the following call restored `C:\dev\goalradar`). No file there was read or changed. Control: every command now starts with an explicit `cd /c/dev/goalradar`.

## Required owner checks (read-only, owner accounts)

| # | Check | Window (UTC) | Anomaly criteria |
|---|---|---|---|
| 1 | Upstash (production DB) → Usage/metrics: command count per minute | 2026-11-26 08:45–09:00 and 2026-11-25 15:55–16:15 | spike or commands outside the normal `*/15` orchestrator / page-traffic pattern; compare with the same window the previous day |
| 2 | football-data.org account → request usage | same windows | requests outside orchestrator runs |
| 3 | Vercel/GitHub: nothing expected (local process) | — | — |
| 4 | Owner privately opens the retired `.env.local` (not via AI) and lists the **names** present | — | include all of them in rotation |

## Closure criteria

1. Checks 1–2 show no anomaly (or anomalies are explained).
2. All credentials named in check 4 rotated (`B6-CREDENTIAL-ROTATION-REGISTER.md`).
3. Evidence preserved: keep this record; optionally export the Upstash usage screenshot to approved storage.
4. **Then** archive the retired folder (move outside OneDrive sync or delete) and delete its `.env.local`. Not before rotation and evidence preservation.
5. Ensure the app's preview launcher no longer points at the retired folder (agent memory already forbids its use for GoalRadar).

No-impact is **not** claimed.

## Update 2026-11-27 (B6.3)

| Classification | Item |
|---|---|
| Confirmed | GitHub ingest workflows were disabled during both windows (last runs 2026-11-08) — scheduled ingest is not a confounder for the Upstash/football-data checks |
| Confirmed | Vercel links `goalradar-kv` to All Environments; a Preview deployment (2026-09-08) also has production access — an additional, unrelated path to production KV |
| Not observed | any local log line of a KV command or provider request from the retired checkout |
| Unknown | Upstash and football-data usage in the windows (no access; Upstash console requires login) |
| Owner action required | runbook §C (C1–C4); do not archive the folder before rotation |

# B6 — Security and Branch Audit (Execution Phase 1, Batch 6)

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-26
Update Trigger: Update after credential rotation, a history rewrite decision, a push/backup, or a new secret finding.
Authority: Point-in-time audit. Credential handling rules: ADR-011; scanner: `scripts/scan-secrets.mjs`.

Prepared by an AI agent (Claude Code). No secret value was printed; detection used patterns, lengths and 8-character sha256 fingerprints only. Nothing pushed, merged, deployed or rewritten.

## 1. Commit range and branch state

| Item | Value |
|---|---|
| Branch | `feature/goalradar-platform-rebuild` (no remote branch — **local only**) |
| Start HEAD | `8e46235` (clean), 41 commits ahead of `origin/main` (`832d0a0`), 0 behind |
| Commits added in Batch 6 | `a581537` (remaining credentials removed + secret scan), `e84e23d` (preview cron guards), `cded718` (preview noindex), docs commit |
| Remote | `origin` = `github.com/thachnn87/goalradar` (fetch/push); 9 remote-tracking branches incl. `origin/main` |
| Unrelated remote refs | `origin/claude-fixes`, `origin/claude/laughing-visvesvaraya-aa5780`, `origin/epic/wc-frozen-flip`, `origin/fix/*` (3), `origin/vercel/react-server-components-cve-vu-pd5k97` |

## 2. Credentials in reachable history

Full scan of every commit reachable from any local or remote-tracking ref (added lines only):

| Fingerprint | Type (len) | First commit(s) | Files | In pushed history | In tree at `8e46235` | Now |
|---|---|---|---|---|---|---|
| `cc18ffda` | football-data token (32) | `b72c46e`, `c39245a`, `fa96916`, `532f490` | `.claude/settings.local.json`, `.env.local.example`, `scripts/data14b_fd_matches.mjs`, `scripts/data15b_resolve_check.mjs` | **yes** | **yes (2 scripts)** | removed from tree (`a581537`) |
| `22dba43c` | api-football key (32, `AF_KEY`) | `582451c` | `scripts/data15a_af_fixtures.mjs` | **yes** | **yes** | removed (`a581537`) |
| `333060a8` | revalidate Bearer token (73) | `688e95b`, `fa96916` | `docs/deployment/DATA9_PRODUCTION_VERIFY.md` (3 lines), `scripts/data14b_revalidate.mjs` | **yes** | **yes (doc lines 20, 283)** | removed (Batch 0 + `a581537`) |
| `fc9a153a` | cron-style secret (47) | `c696095` | `.claude/settings.local.json`, `scripts/data18c0_audit.mjs` (fallback default) | **yes** | **yes (script)** | removed (`a581537`) |
| `e4468fd2` | `$env:CRON_SECRET` example (19, no digits) | `c696095` | `scripts/data12b_sample.ps1` | yes | yes | INFERRED placeholder; not flagged by the scanner |
| `5b1a3a5f` | `RESEND_API_KEY` example (22, no digits) | `7d9067d` | `.env.local.example` | yes | yes | INFERRED placeholder |

**Correction to Batch 0:** its working-tree rescan reported "0 matches", but its patterns did not cover `…_KEY = '…'` constants, `process.env.X ?? '…'` fallbacks or doc "Value:" literals. Four real values were still in tracked files until `a581537`. The new committed scanner (`npm run check:secrets`, CI step, test) detects all 12 historical occurrences and now passes on the tree.

## 3. Credentials requiring owner rotation

All values above were pushed to GitHub (`origin/main` history) and must be treated as compromised:

1. football-data.org API token (`cc18ffda`).
2. api-football key (`22dba43c`).
3. `REVALIDATE_SECRET` (`333060a8`).
4. The 47-character cron/debug secret (`fc9a153a`) — rotate `CRON_SECRET` (and `ADMIN_SECRET`/`DEBUG_TOKEN` if the same value was reused).
5. Recommended at the same time: `KV_REST_API_TOKEN` (shared with Preview per DEP-0.2), `RESEND_API_KEY`, Google service-account key — not found in history, but reachable from the shared Preview scope.

## 4. Can the branch be backed up safely?

Yes. Verified local backup:

- `C:\dev\goalradar-backups\goalradar-a581537-2026-11-26.bundle` (≈ 4.1 MB, all refs), `git bundle verify` OK.
- Restore test: cloned into a scratch folder → HEAD `a581537`, 421 commits, frozen checksum `c9498255…`, 104 matches; scratch clone deleted.
- The bundle contains the same history (including the old values above) — store it with the same protection as the repository; do not upload it to non-approved storage.

The bundle is on the same disk as the repo. An **off-machine** copy needs an owner decision: push the branch to `origin` (private repo; contains no secret in the tree since `a581537`) or copy the bundle to company-approved storage.

## 5. Is history rewriting necessary?

Not for safety once the values are rotated — a rotated credential in history is inert. A rewrite (`git filter-repo` on `.claude/settings.local.json`, the scripts and the doc, plus `--replace-text` for the four values) is advisable **only if** the repository is or may become public, and must follow the plan in `B0-SECURITY-BASELINE.md` §2 (backup first, coordinate all clones, force-push, GitHub cache purge). Recommendation: rotate now; decide on rewrite with repository visibility.

## 6. Backup and recovery procedure

1. `git bundle create <dir>/goalradar-<sha>-<date>.bundle --all`
2. `git bundle verify <bundle>`
3. Test restore: `git clone -b feature/goalradar-platform-rebuild <bundle> <tmp>`; check HEAD and `npm run check:wc-frozen` in the clone.
4. Off-machine copy (owner): approved storage, or `git push origin feature/goalradar-platform-rebuild` (no merge).
5. Recovery: clone from the bundle or the remote branch; `npm ci`; `npm test`.

## 7. Owner approvals required

| # | Approval |
|---|---|
| A-1 | Rotate the four exposed credentials (+ recommended set) — owner action in provider consoles, Vercel and GitHub secrets |
| A-2 | Push `feature/goalradar-platform-rebuild` to `origin` as an off-machine backup (no merge) — or copy the bundle to approved storage |
| A-3 | History rewrite: yes/no, after deciding repository visibility |
| A-4 | Delete or keep the unrelated remote branches (`origin/claude-fixes`, …) |

> **Correction (2026-11-27, B6.3):** the GitHub repository is **public**. Pushing the branch is publication, not a private backup; §5's condition for a history rewrite ("repo is or may become public") is met. See `B6-3-CREDENTIAL-ROTATION-MATRIX.md`.

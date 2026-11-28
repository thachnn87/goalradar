# B6.3.1 — Public Repository History Remediation Proposal

Status: Proposal — **not executed; requires owner approval; only after revocation**
Owner: Project maintainer
Last Reviewed: 2026-11-28
Update Trigger: Update when the owner approves, schedules or completes the rewrite.
Authority: Proposal. Earlier plan: `B0-SECURITY-BASELINE.md` §2. Exposure evidence: `B6-3-1-EMERGENCY-CONTAINMENT.md` §1.

Prepared by an AI agent (Claude Code). Nothing rewritten or pushed. A rewrite **does not** make leaked credentials safe — anyone may already have cloned the public repository. **Revoke/rotate everything first (containment runbook R1–R6).**

## 1. What must be removed

| Item | Commits | Paths |
|---|---|---|
| E-1 football-data token | `b72c46e`, `c39245a`, `532f490`, `fa96916` | `.claude/settings.local.json`, `.env.local.example`, `scripts/data15b_resolve_check.mjs`, `scripts/data14b_fd_matches.mjs` |
| E-2 api-football key | `582451c` | `scripts/data15a_af_fixtures.mjs` |
| E-3 revalidate secret | `688e95b`, `fa96916` | `docs/deployment/DATA9_PRODUCTION_VERIFY.md`, `scripts/data14b_revalidate.mjs` |
| E-4 cron secret | `c348c72`, `c696095` | `scripts/data18c0_audit.mjs`, `.claude/settings.local.json` |
| Current tip of public `main` | `832d0a0` | the same files still contain the values today |

## 2. Affected refs

- Remote branches containing exposure commits [O]: `main`, `epic/wc-frozen-flip`, `claude/laughing-visvesvaraya-aa5780`, `fix/inc-002-results-empty-state`, `fix/wc-group-standings-integrity`, `fix/wc-knockout-schedule-dates`, `claude-fixes` and `vercel/react-server-components-cve-vu-pd5k97` (E-1 commits of 2026-06-02). No tags.
- Local: `main`, `feature/goalradar-platform-rebuild` (50+ unpushed commits on top).
- **GitHub-managed refs:** open PR #1 (`vercel[bot]`, "Fix React Server Components CVE vulnerabilities") — `refs/pull/1/*` cannot be force-pushed; close the PR and request removal via GitHub Support's sensitive-data process. Cached views of old commits remain reachable by SHA until GitHub garbage-collects them (Support request).
- Forks: none (observed 2026-11-27). Clones: unknown (public).

## 3. Options

| Option | Effect | Cost |
|---|---|---|
| A. Rotate only (minimum) | values become useless; history keeps dead values | none beyond rotation |
| B. A + cleanup commit on `main` | current files no longer show values; history still does | one owner-approved push (or merge of the branch) |
| C. A + full rewrite (`git filter-repo`) of all branches + Support purge | values gone from GitHub views | every SHA changes; all clones, Vercel links, PR #1 and open branches affected |

Recommendation: **A immediately, then B, then decide C** (C is reasonable for a public repo but only after A).

## 4. Procedure for C (owner-run)

1. **Backup:** encrypted bundle of all refs (`B6-3-OWNER-RUNBOOK.md` §D) plus a mirror clone kept offline; record sha256.
2. **Freeze:** no pushes; disable Vercel auto-deploys for the window; note open branches to keep/delete (delete the stale ones in §2 rather than rewriting them).
3. **Replacement file:** the owner creates `replacements.txt` locally (one `value==>REDACTED` line per credential; never shared, deleted afterwards).
4. In a fresh mirror clone: `git filter-repo --replace-text replacements.txt --path .claude/settings.local.json --invert-paths` (removes the file from all history and redacts the values elsewhere).
5. **Validate (before pushing):**
   - history scan (the committed scanner over every added line, as in B6.3.1) → 0 findings for E-1…E-4;
   - `git log --all -S` per fingerprinted value (owner, locally) → no results;
   - checkout `feature/goalradar-platform-rebuild`: `npm ci && npm test && npm run check:secrets && npm run check:wc-frozen` (checksum `c9498255…`, 104 matches);
   - commit counts per branch unchanged; trees identical to pre-rewrite except removed/redacted content.
6. **Publish:** `git push --force --mirror` (or per branch) — irreversible for collaborators; close PR #1 first.
7. **After:** GitHub Support sensitive-data request (cached views, PR refs); every clone deletes and re-clones; Vercel redeploys from the new SHAs; update the backup.

## 5. Coordination checklist

- [ ] R1–R6 complete (revocation proven)
- [ ] Encrypted backup + mirror verified
- [ ] Stale branches deleted or included
- [ ] PR #1 closed
- [ ] Vercel auto-deploy paused during the window
- [ ] Re-clone instruction sent to anyone with a clone (incl. local `C:\dev\goalradar`, the retired checkout is archived)
- [ ] Support request submitted

## 6. Update 2026-11-28 (P0)

**Preconditions (all required, in order):** P0 checklist R1–R6 complete (`P0-ROTATION-READINESS.md`) → legacy Preview deleted → cleanup decision for the public tip → this rewrite.

| Topic | Detail |
|---|---|
| Public `main` | GitHub shows `main` at `832d0a0` (2026-09-08) [O, 2026-11-28]; its **current files** contain E-1…E-4 (13 scanner findings in 7 files). Rewriting history is not enough on its own: the rewritten `main` must also drop/redact those files at its tip. Fastest exposure reduction after rotation: one owner-approved cleanup commit on `main`, then the rewrite. |
| Other remote branches (7) | `epic/wc-frozen-flip`, `claude/laughing-visvesvaraya-aa5780`, `fix/inc-002-results-empty-state`, `fix/wc-group-standings-integrity`, `fix/wc-knockout-schedule-dates` (E-1…E-4); `claude-fixes`, `vercel/react-server-components-cve-vu-pd5k97` (E-1 commits of 2026-06-02). Delete stale branches before the rewrite rather than rewriting them; any kept branch is rewritten in the same mirror run. |
| PR #1 / `refs/pull/1/*` | Open PR by `vercel[bot]` from `vercel/react-server-components-cve-vu-pd5k97` [O]. `refs/pull/1/head` and `refs/pull/1/merge` are GitHub-managed and keep the old commits after a force-push. Close the PR (re-apply its fix on the rewritten base if still wanted) and list `refs/pull/1/*` in the GitHub Support request. |
| Forks | none on 2026-11-27 [O]; re-check immediately before the rewrite (a later fork keeps the values). |
| Existing clones and caches | Number of clones unknown (public) [U]. GitHub keeps unreachable commits viewable by SHA until garbage collection; search engines, archives and build caches may hold copies. The owner cannot clean these — **revocation is the real remedy**; the rewrite only stops further casual discovery. Known local clones: `C:\dev\goalradar` (re-clone after the rewrite) and the retired OneDrive checkout (archive after rotation; never push from it). |
| Backup | Before: encrypted bundle of all refs (create with `--all`, verify, restore-test, gpg AES-256, approved storage) **and** an offline mirror clone. The pre-rewrite bundle still contains the (by then revoked) values — keep it encrypted. |
| Restoration | Before the push: discard the working mirror and start again. After the push: clone the pre-rewrite bundle as a mirror and force-push it back (re-exposes only revoked values). Keep the pre-rewrite bundle until the rewritten repository has passed §4 step 5 and one full Production deploy. |
| GitHub Support | Submit a sensitive-data removal request: repository, affected commit SHAs (§1), `refs/pull/1/*`, confirmation that the credentials were rotated; ask for cached views and unreachable objects to be purged. Record the ticket reference here. |
| Validation of rewritten history | history scan over all refs → 0 findings for E-1…E-4; scan of every branch tip → 0; on `feature/goalradar-platform-rebuild`: clean install, tests, both secret scans and the frozen-dataset check (`c9498255…`, 104 matches); commit counts per branch unchanged; tree diff vs pre-rewrite limited to the redacted files. |

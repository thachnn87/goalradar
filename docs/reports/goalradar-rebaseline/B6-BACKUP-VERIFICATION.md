# B6 — Backup Verification

Status: Current
Owner: Project maintainer
Last Reviewed: 2026-11-27
Update Trigger: Update after a new bundle, encryption, off-machine copy or restore test.
Authority: Backup evidence. Procedure origin: `B6-SECURITY-AND-BRANCH-AUDIT.md` §6.

Prepared by an AI agent (Claude Code). Nothing uploaded or copied off this machine.

## Artifacts (`C:\dev\goalradar-backups\`)

| File | Size | sha256 | Content |
|---|---|---|---|
| `goalradar-a581537-2026-11-26.bundle` | 4,146,026 | (B6) | all refs at `a581537` |
| `goalradar-d392c78-2026-11-26.bundle` | 4,170,216 | `1545c5a0452cdbdcec958984db25bc70f64d4353496bae38fc5ed248a53037c9` | all refs at `d392c78`; `verify` OK (re-checked 2026-11-27) |
| **`goalradar-0d7d046-2026-11-27.bundle`** | 4,178,299 | `83a657bde31194109243ce7e27ddda87f7328fe3d9114809611911bdc940d391` | **all refs (12) at current HEAD `0d7d046`** |
| `goalradar-0d7d046-b62-staged-2026-11-27.patch` | — | `b8cfc1ff63e2414b9792aeb23dceb41eb586ca69b532bb004032c4b573744b6e` | B6.2 staged changes (80 files, not yet committed) |
| `goalradar-0d7d046-b62-unstaged-docs-2026-11-27.tar` | — | `f304adef4f10918aae2852f4df24752fd6a6432da9825d67dff3684188cef185` | B6.2 docs + `.ai` updates (uncommitted) |

The patch and tar exist because the B6.2 work cannot be committed until a git identity is configured; they are superseded once the commits exist (then create a fresh bundle).

## Verification (2026-11-27)

| Check | Result |
|---|---|
| `git bundle verify` (d392c78, 0d7d046) | both "is okay" |
| Expected head | `refs/heads/feature/goalradar-platform-rebuild` → `0d7d046` |
| Isolated restore (scratch folder) | HEAD `0d7d046`, 426 commits, clean tree |
| Frozen dataset in restore | PASS — `c9498255…`, 104 matches |
| Patch applies to restore | `git apply --index` clean; 80 staged files; with docs tar extracted, tree equals the working copy (3 files differ only by CRLF) |
| Secret scans in restore | both PASS (tree) |
| Scratch folder | deleted |

**Sensitivity:** every bundle contains historical credentials E-1…E-4 (until rotated). Treat as confidential.

## Encryption

| Item | Status |
|---|---|
| Tool | GnuPG 2.4.9 (bundled with Git for Windows); 7-Zip not installed |
| Procedure test | encrypted a temporary copy of the 0d7d046 bundle with a throwaway random passphrase (never printed): packet `cipher 9` = **AES-256**, decrypted output sha256 **matches**, wrong passphrase **rejected**; test files deleted |
| Real encryption | **BLOCKED — owner passphrase.** An agent-chosen passphrase would be unrecoverable or would have to be stored next to the file. |

Owner command (prompts for the passphrase; store it in the company password manager):

```
gpg --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 C:\dev\goalradar-backups\goalradar-0d7d046-2026-11-27.bundle
```

Verify: `gpg -d -o %TEMP%\check.bundle C:\dev\goalradar-backups\goalradar-0d7d046-2026-11-27.bundle.gpg`, compare `certutil -hashfile %TEMP%\check.bundle SHA256` with the value above, `git bundle verify %TEMP%\check.bundle`, delete the check file.

## Off-machine preservation

**BLOCKED — no company-approved storage available to this session.** Owner: copy only the `.gpg` file to approved storage (organisation policy: approved platforms only; no personal cloud), record the storage reference and the encrypted file's sha256 here, then delete the unencrypted bundles/patch/tar or keep them only on an encrypted disk. ~~Alternative: push the branch~~ — **not a backup option: the repository is public** (observed 2026-11-27).

## Update 2026-11-27 (B6.3)

Re-verified sha256 of the 0d7d046 bundle, patch, tar and the d392c78 bundle — all unchanged. The patch and tar are superseded by commits `b1cd43d`, `bb39bc4`, `74d01b6`. New bundle after the B6.3 commits: `C:devgoalradar-backupsgoalradar-8f3f613-2026-11-27.bundle` — 4,267,377 bytes, sha256 `5f9bb0bc8e0724ebe1bc469a12d00e6ce6c3fb505da21f001a420991c517d9b6`, `verify` OK, restore → HEAD `8f3f613`, 432 commits, clean, frozen 104 PASS, secret scan PASS. This is the bundle to encrypt (it does not contain the docs-only commit that records it). Owner encryption procedure (interactive passphrase): `B6-3-OWNER-RUNBOOK.md` §D.

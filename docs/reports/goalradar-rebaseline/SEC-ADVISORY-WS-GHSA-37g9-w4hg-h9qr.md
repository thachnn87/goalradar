# Security advisory: `ws` GHSA-37g9-w4hg-h9qr (remediated and deployed)

Status: Remediated. `ws` 8.23.1 is deployed to Production in `a6f143c` (deployment `6WPAzFYU8pPRwuUR2PGkkwQXPnkZ`), 2026-12-03.
Owner: Project maintainer
Last Reviewed: 2026-12-03
Update Trigger: Update when the remediation branch is merged and deployed, or if the advisory changes.
Authority: Finding and remediation plan for the `ws` advisory reported by `npm audit --omit=dev` on 2026-12-03.

## Finding (VERIFIED, `npm audit --omit=dev --json` and `npm ls ws`, 2026-12-03)

| Field | Value |
|---|---|
| Package | `ws@8.21.0` (`node_modules/ws`) |
| Advisory | GHSA-37g9-w4hg-h9qr: "Memory exhaustion DoS via unbounded automatic pong responses" |
| Severity | High (CVSS 7.5) |
| Affected range | `8.0.0 – 8.22.2` (npm audit). Fixed in later 8.x releases; `npm view ws@8 version` lists 8.23.0 and 8.23.1 |
| Dependency path | `goalradar@0.1.0 → @vercel/postgres@0.10.0 → ws@8.21.0` (production dependency) |
| Fix available | `fixAvailable: true` (non-breaking, within the parent's semver range) |
| Introduced by current branch | No. Pre-existing on `main`; the branch changes no `package.json` or lockfile |

## Exposure

- `@vercel/postgres` is imported server-side only, by `src/lib/db.ts` and `src/app/api/subscribers/route.ts`. In Node it opens WebSocket connections to the Postgres endpoint.
- The DoS needs the **remote peer** to flood pings. The peer is the managed database endpoint, not a visitor, so exploitability from the public internet is **low**. It is not zero: a compromised or misbehaving endpoint or network path could exhaust function memory.
- The application exposes no `ws` server and does not import `ws` directly. VERIFIED: `grep -rn "WebSocketServer\|from 'ws'" src` returns 0 hits.

## Remediation (separate branch, FREE)

1. **Branch:** `chore/ws-ghsa-37g9`, from `main`, after `fix/bounded-cache-keys` is settled.
2. **Change:** `npm audit fix --omit=dev`, without `--force`. This should be **lockfile-only**, updating `ws` under `@vercel/postgres` to a fixed 8.x.
   - If npm needs a `package.json` change, use an `overrides` entry `"ws": "^8.23.1"` instead of upgrading `@vercel/postgres`.
   - No new or paid dependencies.
3. **Verify:**
   - `npm ls ws` shows only fixed versions.
   - `npm audit --omit=dev` shows 0 high.
   - `git diff --stat` shows only `package-lock.json` (and `package.json` if an override was needed).
4. **Gates:** lint, `tsc --noEmit`, full jest, `next build`, `check:wc-frozen` (`c9498255…54aab`), secret scan, CI green, and a Preview deploy.
   - Smoke the code paths that use `@vercel/postgres`: `/api/subscribers` (POST with a test address on the Preview, if a Preview database is configured; otherwise record NOT VERIFIED).
5. **Deploy:** with the next normal Production release, under the single-writer rule, with a rollback ID recorded.

## Interim

Accept the risk until the remediation deploys, with this record as the tracking item. It is listed as an open gate item in the release verification report.

## Resolution (2026-12-03)

| Check | Result | Label |
|---|---|---|
| Fix commit | `8b010a3` on `chore/ws-ghsa-37g9` (lockfile only: `ws` 8.21.0 → 8.23.1) | VERIFIED |
| Branch CI `verify` | success on `8b010a3` | VERIFIED |
| Merged into `main` | `a6f143c` (merge), pushed 14:32:12 UTC | VERIFIED |
| `git show a6f143c:package-lock.json` | `node_modules/ws` version 8.23.1 | VERIFIED |
| `npm audit` on `a6f143c` | 0 vulnerabilities | VERIFIED |
| Gates on `a6f143c` | lint 0, tsc 0, jest 752/752, build 0, WC hash unchanged | VERIFIED (local) |
| CI on `a6f143c` itself | not run: `ci.yml` ignores pushes to `main` by design; both parents passed CI | NOT VERIFIED (by design) |
| Production | deployment `6WPAzFYU8pPRwuUR2PGkkwQXPnkZ`, Ready, Current, source `main` `a6f143c` | VERIFIED |
| Rollback | `2BbHF4B2AvpFrPErspm9MEQMsp73` (`d6b28dd`) still Ready in Production history | VERIFIED |

Lesson: `npm audit fix --omit=dev` pruned dev dependencies from `node_modules` and broke lint/tsc/build locally; run `npm ci` after any audit fix.

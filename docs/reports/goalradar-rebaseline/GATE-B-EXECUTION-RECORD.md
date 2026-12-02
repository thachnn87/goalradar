# Gate B Execution Record — dedicated Preview database `goalradar-preview-kv`

Status: Current. **Gate B COMPLETE (2026-12-02).** `goalradar-preview-kv` was created in a separate Upstash account (Free, AWS us-east-1), and its marker `goalradar:env = preview` is verified. Production is unchanged. See §0.

## 0. Result (2026-12-02)

The owner chose Option 1. The owner created and signed in to the new Upstash account, then authorised the agent to create the database and set the marker. The agent did both in the owner's signed-in Chrome. The connection panel was not opened beyond the default Details view; no endpoint, token or password was copied or recorded.

| Check | Evidence |
|---|---|
| Account | console.upstash.com, team "Personal". Before creation it held **0** databases. It is not the Vercel-managed account: it does not show `goalradar-kv`. |
| Database | name **`goalradar-preview-kv`**, Upstash database id `97d2f24d-…` |
| Plan | **Free Tier** (create summary: "Monthly: $0"; no payment method on the account) |
| Region | **AWS us-east-1 (N. Virginia)**, no read regions, eviction off, TLS enabled, REST API on. us-east-1 is the same area as `goalradar-kv` and the Vercel functions (iad1). |
| Marker, in this database's own CLI | `SET goalradar:env preview` → `OK`; `GET goalradar:env` → `preview`; `TTL goalradar:env` → `-1` (never expires) |
| Contents | `DBSIZE` → **1** (only the marker): no Production data copied |
| Separate from Production | different Upstash account and database id (`97d2f24d-…` vs `goalradar-kv` `660cb98f-…`), so it has its own endpoint and credentials. The two hostnames were not printed side by side; the seed script's `--confirm-host` plus the marker check enforce the target at seeding time. |
| Not connected to Vercel | Vercel team Storage still lists only `goalradar-kv`. `goalradar-preview-kv` exists only in the separate account and has no Vercel integration. |
| `goalradar-kv` unchanged | Free, iad1, connected to `goalradar-v2` only (Production, Preview, Development), the same 5 variable names. No command was run on it. |
| `goalradar-v2` unchanged | 15 variables with identical scopes and no `PREVIEW_*`; Production `2zXUdCnFA…` Ready; no new deployment |
| Production KV writes | none. The agent ran commands only in the `goalradar-preview-kv` CLI. |

Seeding is not done yet. That is Gate D3, after the Gate C project and the Gate D variables.
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update when the owner chooses an option, after creation, and after marker verification.
Authority: Evidence for Gate B. Steps: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md` Gate B. Status: `PREVIEW-ISOLATION-READINESS.md`.

Prepared by an AI agent (Claude Code), read-only, in the owner's signed-in Chrome. No credential page was opened and no value was read. The "Create Storage" dialog was opened as far as the plan list and closed with ✕, without creating anything.

## 1. Pre-flight (2026-12-02)

| Item | Observed |
|---|---|
| Team Storage page (`thachnn87's projects`, Hobby) | **one** store: `goalradar-kv`, Upstash for Redis, **Free**, connected to `goalradar-v2`, Available |
| `goalradar-kv` | Upstash ID `660cb98f-…`; primary region **iad1** (Washington, D.C.); no read regions; eviction off; Free: 500,000 commands/month, 10,000 commands/s, 250 MB |
| Free plan text in `goalradar-kv` → Settings | "For trying out things. **Limited to 1 database per account.**" |
| Create Storage → Upstash → Upstash for Redis → plan list | Pay As You Go ($0.2 per 100K commands), Fixed 250MB ($10/month + read regions), Fixed 1GB … 500GB. **No Free option.** Default region Washington, D.C., USA (East). |
| Upstash pricing (upstash.com/pricing/redis, read 2026-12-02) | "A free account can have 1 database." Pay as You Go: $0.2 per 100K commands, no monthly base fee listed; first 10 databases have no per-database charge; a per-database maximum monthly budget is available on Pay as You Go. |
| Rebuild branch | local, unpushed |
| `goalradar-kv` | untouched |

Brief rule: "If the database creation UI requires a paid plan … stop and report before proceeding." **Stopped.**

## 2. Options (owner decides)

| | **Option 1 — separate Upstash account, Free (recommended)** | Option 2 — Pay As You Go in the Vercel-managed account |
|---|---|---|
| Where | console.upstash.com, a **new** Upstash account owned by you, not created through Vercel | Vercel → Storage → Create → Upstash for Redis → Pay As You Go |
| Cost | $0 (Free: 1 database, 500K commands/month, 250 MB) | Usage-billed through Vercel. Preview traffic with fixture data and no scheduler is estimated at well under 100K commands/month, i.e. cents. It is still a purchase and needs your approval. |
| Isolation | strongest: a different account, different credentials, no link to `goalradar-v2` and nothing that can auto-inject variables into Vercel | separate database, same Upstash account as Production; the connect dialog has to be skipped carefully |
| Variables (Gate D) | entered manually into `goalradar-preview` (already the guide's default) | manual entry, or a Preview-only connection to `goalradar-preview` |
| Unknowns [?] | Upstash's inactivity policy for idle Free databases | whether a spending cap ("budget") is exposed in the Vercel-managed billing |
| Who acts | owner: sign-up, creation, marker. Account creation and credentials stay with you. | owner: purchase approval, creation, marker |

Not recommended:
- Reusing `goalradar-kv` under another key prefix. That is not isolation.
- Running a Preview without KV. Acceptance tests 1–9 would fail.

## 3. Owner steps — Option 1 (after you choose it)

B1. Create:
1. Sign up or sign in at `https://console.upstash.com` with an account that is **not** the Vercel-managed one.
2. **Create Database**: name `goalradar-preview-kv`; type **Regional**; provider **AWS**, region **us-east-1 (N. Virginia)**; plan **Free**; leave the other options at their defaults → Create.
   Region reasoning: `goalradar-kv` and the Vercel functions run in iad1 (Washington, D.C.); us-east-1 is the same area, so latency matches Production.
3. If the console asks for a payment method or does not offer Free: stop and tell the agent.

B2. Marker, run only in this database:
1. Open `goalradar-preview-kv` and check the database name at the top of the page.
2. In the **CLI** tab (or Data Browser), run `SET goalradar:env preview` → expect `OK`.
3. Then run `GET goalradar:env` → expect `"preview"`.
4. Never run these commands in the Vercel Storage REPL/CLI of `goalradar-kv`.

B3. Tell the agent, without credentials or screenshots of the connection details:
- the database name;
- plan;
- region;
- the result of `GET goalradar:env`;
- whether the REST hostname shown in Upstash differs from the one Vercel shows for `goalradar-kv` (yes/no only).

## 4. Agent verification after creation (read-only)

- Vercel team Storage still lists only `goalradar-kv`, connected only to `goalradar-v2`, with environments unchanged.
- `goalradar-v2` variables are unchanged (15), and no `PREVIEW_*` variables exist.
- Production deployment `2zXUdCnFA…` is unchanged.
- The marker result as reported by the owner. If the owner prefers, the agent reads the key list in the Upstash Data Browser in the owner's Chrome: key names only, without opening the "Connect"/credentials panel.

## 5. Seeding guard (code, verified locally)

`scripts/dev/seed-preview-kv.mjs` refuses to write when any of these holds:

| Case | Behaviour | Test |
|---|---|---|
| credentials missing | refused | `--apply without preview credentials is refused` |
| **any host other than `goalradar-preview-kv`** (exact allowlist: SHA-256 of its REST hostname, pinned 2026-12-02; the hostname itself is not published) | refused before any request, the production database included, **even if it carries the marker** | `any https host other than the allowlisted Preview database is refused…` |
| plain http (only the 127.0.0.1 test stand-in, behind an explicit test flag) | refused | `plain http is refused…`, `loopback without the explicit test flag is refused` |
| marked database with more than 1,000 keys (not the Preview database) | refused after GET + DBSIZE, zero writes | `a marked database far larger…` |
| `--confirm-host` ≠ target host | refused | `--apply refuses when --confirm-host does not match` |
| target = host of `KV_REST_API_URL` (production variable name) | refused | `--apply refuses a target equal to the production variable host` |
| marker missing | refused after one GET, zero writes | `a database without goalradar:env = "preview" is refused` |
| marker wrong (e.g. `production`) | refused after one GET, zero writes | **new** |
| database rejects the request (HTTP 401 etc.) | "could not be verified" | **new** |
| unreachable or timeout (5 s) | "could not be verified" | **new** |
| marked Preview database | only fixture data keys, each with a TTL of 7 days or less | `a marked preview database receives only the fixture keys` |

Production endpoint:
- The Production database never carries the marker. No code on `main` (`832d0a0`) or on the branch writes `goalradar:env`; checked by `git grep`.
- So the marker check refuses Production even when the production variable is not in the shell.

Tests: 691/691 (50 suites); tsc 0; ESLint clean on the changed files.

## 6. Other observation (no action)

`goalradar-kv` → Settings → **Allowed Environments** offers "Production environment only". The description says secrets then propagate as Sensitive variables and are no longer readable from the dashboard or CLI, and owner permission is needed to switch back. This is a candidate safe path for the held A2b (Production-only scope without the prefix dialog). Its effect on the existing `KV_*` variable names is undocumented [?]. It is not authorised and not done.

## 7. Not done

- No database created; no marker set.
- No Vercel project; no connection; no variables.
- No push; nothing changed in `goalradar-kv` or Production.

**Gate B is NOT complete.**

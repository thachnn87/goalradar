# Gate D Execution Record — Preview variables and fixture seed

Status: Current. Variables PASS. Seed: waiting for the owner to run `scripts/dev/seed-preview.ps1`, which uses hidden prompts.
Owner: Project maintainer
Last Reviewed: 2026-12-02
Update Trigger: Update after the seed and after the Preview redeploy.
Authority: Evidence for Gate D. Steps: `PREVIEW-INFRASTRUCTURE-SETUP-GUIDE.md` Gate D.

## D1/D2 — variables (owner entered the values; agent verified names and scopes only)

Source: `goalradar-preview` → Environment Variables.

| Name | Type | Environment | Branch |
|---|---|---|---|
| `PREVIEW_KV_REST_API_URL` | Secret (lock icon) | Preview | `feature/goalradar-platform-rebuild` |
| `PREVIEW_KV_REST_API_TOKEN` | Secret | Preview | same |
| `PREVIEW_CRON_SECRET` | Secret | Preview | same |
| `PREVIEW_REVALIDATE_SECRET` | Secret | Preview | same |

- No Production or Development entries.
- No production variable names in the project.
- No `PREVIEW_CRON_ENABLED` and no `PREVIEW_FOOTBALL_API_KEY`.
- System Environment Variables on.

## Credential boundary

The agent does not read, type or paste credential values, even with owner authorisation. This follows the agent's safety rules and the organisation's AI policy.

The owner enters the values. Before handing over, the agent checked that `PREVIEW_KV_REST_API_URL` and `PREVIEW_KV_REST_API_TOKEN` were not present at Process, User or Machine scope under `tvj-ict-1090-1\vjt00`. They were not.

## Fixture count: 51 vs 43

`preview-fixture-2026-12-02/kv.json` (sha256 `6993e354…`) holds:
- **55 records**;
- **51 eligible data keys**, of which **22 provider-format** and **21 auxiliary** were still writable at 12:50 UTC;
- **8 expired** fixture entries.

The seeder skips any entry whose fixture expiry has passed. That explains the drop from 51 to 43 as time went on.

The expired entries were:
- all six league `standings`;
- today's `matches`;
- `live:matches`;
- `wc:authority:v1`.

Seeding that file would leave the standings pages empty. A fresh fixture was therefore generated with the same harness in a **new** directory, `preview-fixture-2026-12-02b`. The original file is unchanged.

## Seeder state (`8e2286a`)

- exact host allowlist (SHA-256 of the normalised hostname);
- https on port 443 only; bare origin only;
- marker must be `preview`;
- at most 1,000 existing keys;
- only fixture data keys are written, each with a TTL;
- per-command write errors fail the run;
- read-back after writing: marker, DBSIZE, and the TTL of every key;
- no DEL, FLUSH, KEYS or SCAN;
- neither the token nor the hostname is printed.

Tests: 15/15.

Database state before the seed (Upstash CLI of `goalradar-preview-kv`, read-only): `DBSIZE` = 1, the marker only.

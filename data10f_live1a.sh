#!/bin/bash
# DEPRECATED (B6.2.3, 2026-11-26) - DATA-10F LIVE-1A one-off consistency sampler.
#
# It compared /api/live-score (all matches) with /api/live-score/{id}. The list
# route /api/live-score has never existed in this repository (only
# /api/live-score/[matchId] does), so the "/live" half of every sample failed.
# It was written for the WC-2026 match window (docs/analysis/runtime/
# DATA10F_RUNTIME_REPORT.md); the tournament is now archived (WC-2026@v1) and no
# script or process consumes its output.
#
# Replacements:
#   - Per-match layer trace (provider / KV / live-score / snapshot):
#       export CRON_SECRET=<secret>; bash data10f_trace.sh <matchId>
#   - Cross-surface live-set consistency (protected, header auth):
#       curl -H "Authorization: Bearer $CRON_SECRET" https://www.goalradar.org/api/debug/live-consistency
#   - Public single-match check (no credentials):
#       curl https://www.goalradar.org/api/live-score/<matchId>
#
# Kept as a stub so old instructions fail loudly instead of sampling a
# non-existent endpoint. It makes no network call.

echo "data10f_live1a.sh is deprecated: /api/live-score (list) does not exist." >&2
echo "Use data10f_trace.sh <matchId> or /api/debug/live-consistency (see header)." >&2
exit 2

/**
 * GET /api/cron/prewarm-worldcup
 *
 * @deprecated Merged into /api/cron/orchestrator (RATE-3).
 *
 * This endpoint is kept as a tombstone so existing external scheduler configs
 * (UptimeRobot, EasyCron, GitHub Actions) continue to return HTTP 200 and
 * don't trigger alerts. The cron orchestrator now handles all WC prewarm
 * tasks — and all standings tasks — in a single sequential run.
 *
 * Auth: Authorization: Bearer <CRON_SECRET>  OR  ?secret=<CRON_SECRET>
 * Update your scheduler to call /api/cron/orchestrator instead.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedExternalRequest } from '@/lib/refresh';
import { cronEnvironmentGate } from '@/lib/env-guard';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isAuthorizedExternalRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Batch 6: Preview isolation — no scheduled work on a Preview deployment unless
  // explicitly enabled, and never against a KV database not marked "preview".
  const envGate = await cronEnvironmentGate();
  if (!envGate.ok) {
    return NextResponse.json(
      { job: 'prewarm-worldcup', outcome: 'SKIPPED', reason: envGate.reason, timestamp: new Date().toISOString() },
      { status: 200, headers: { 'x-goalradar-outcome': 'SKIPPED' } },
    );
  }

  console.warn('[Cron] prewarm-worldcup is deprecated — use /api/cron/orchestrator');

  return NextResponse.json({
    deprecated: true,
    message:    'This endpoint has been merged into /api/cron/orchestrator (RATE-3). Please update your scheduler.',
    redirect:   '/api/cron/orchestrator',
    timestamp:  new Date().toISOString(),
  });
}

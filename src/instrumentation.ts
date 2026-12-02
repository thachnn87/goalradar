/**
 * Next.js instrumentation hook — runs once per server instance before any
 * request is handled.
 *
 * B6.3: on a Vercel Preview deployment, drop any shared (possibly production)
 * KV credentials and use only the dedicated preview database variables. See
 * src/lib/preview-isolation.ts.
 */
import { applyPreviewIsolation, verifyPreviewMarker } from '@/lib/preview-isolation';

export async function register(): Promise<void> {
  const result = applyPreviewIsolation(process.env);
  if (result.kv !== 'unchanged') {
    // 2026-12-02: the preview database must carry goalradar:env = "preview"
    // before anything touches it; otherwise KV is switched off (fail closed).
    const marker = await verifyPreviewMarker(process.env);
    const kv = result.kv === 'preview-database' && marker !== 'marked' ? `disabled (marker ${marker})` : result.kv;
    console.log(`[PreviewIsolation] KV: ${kv}; from PREVIEW_*: ${result.mapped.join(', ') || 'none'}`);
  }
}

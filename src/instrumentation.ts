/**
 * Next.js instrumentation hook — runs once per server instance before any
 * request is handled.
 *
 * B6.3: on a Vercel Preview deployment, drop any shared (possibly production)
 * KV credentials and use only the dedicated preview database variables. See
 * src/lib/preview-isolation.ts.
 */
import { applyPreviewIsolation } from '@/lib/preview-isolation';

export async function register(): Promise<void> {
  const result = applyPreviewIsolation(process.env);
  if (result.kv !== 'unchanged') {
    console.log(`[PreviewIsolation] KV: ${result.kv}; from PREVIEW_*: ${result.mapped.join(', ') || 'none'}`);
  }
}

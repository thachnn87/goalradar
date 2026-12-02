/**
 * Batch 5 — first-party consent model (pure; no IO, no React).
 *
 * Categories:
 *   necessary   — always on (consent record, timezone/geo preferences). No third parties.
 *   analytics   — Google Analytics 4.
 *   advertising — Google AdSense.
 *   push        — OneSignal web push SDK (feature deferred; off unless configured).
 *
 * Rules: nothing non-essential runs before an explicit choice; "reject" is as
 * easy as "accept"; the choice is versioned and expires after 12 months; it
 * can be changed at any time. This is a consent MECHANISM, not proof of
 * compliance — in particular, serving AdSense in the EEA/UK/CH additionally
 * requires a Google-certified CMP (see docs/reports/goalradar-rebaseline/
 * B5-COMMERCIAL-READINESS.md).
 */

export type ConsentCategory = 'analytics' | 'advertising' | 'push';
export const CONSENT_CATEGORIES: readonly ConsentCategory[] = ['analytics', 'advertising', 'push'];

export const CONSENT_STORAGE_KEY = 'gr_consent';
/** Bump when the categories or their meaning change — forces a new choice. */
export const CONSENT_VERSION = 1;
export const CONSENT_MAX_AGE_MS = 365 * 24 * 3_600_000;
export const CONSENT_EVENT = 'gr:consent-change';

export interface ConsentState {
  version: number;
  decidedAt: string; // ISO
  analytics: boolean;
  advertising: boolean;
  push: boolean;
}

/** Which optional services are configured in this deployment (public env). */
export interface CommercialConfig {
  gaMeasurementId: string | null;
  adsenseClientId: string | null; // only when ads are explicitly enabled
  oneSignalAppId: string | null;
}

export function commercialConfigFromEnv(env: Record<string, string | undefined>): CommercialConfig {
  const val = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
  const adsense = val(env.NEXT_PUBLIC_ADSENSE_ID);
  // B6.3: production ids may be shared with Preview ("Production and Preview"
  // scope). A Preview deployment never loads ads or push, and uses analytics
  // only from a dedicated test property.
  if (env.VERCEL_ENV === 'preview') {
    return {
      gaMeasurementId: val(env.NEXT_PUBLIC_PREVIEW_GA_MEASUREMENT_ID),
      adsenseClientId: null,
      oneSignalAppId: null,
    };
  }
  return {
    gaMeasurementId: val(env.NEXT_PUBLIC_GA_MEASUREMENT_ID),
    adsenseClientId: env.NEXT_PUBLIC_ADS_ENABLED === 'true' ? adsense : null,
    oneSignalAppId: val(env.NEXT_PUBLIC_ONESIGNAL_APP_ID),
  };
}

/** Categories that actually have a configured service (the only ones worth asking about). */
export function configuredCategories(cfg: CommercialConfig): ConsentCategory[] {
  const out: ConsentCategory[] = [];
  if (cfg.gaMeasurementId) out.push('analytics');
  if (cfg.adsenseClientId) out.push('advertising');
  if (cfg.oneSignalAppId) out.push('push');
  return out;
}

export function makeConsent(choice: Partial<Record<ConsentCategory, boolean>>, now: Date = new Date()): ConsentState {
  return {
    version: CONSENT_VERSION,
    decidedAt: now.toISOString(),
    analytics: choice.analytics === true,
    advertising: choice.advertising === true,
    push: choice.push === true,
  };
}

/** Parse a stored record. Anything malformed, old-version or expired → null (ask again). */
export function parseConsent(raw: string | null | undefined, nowMs: number = Date.now()): ConsentState | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<ConsentState>;
    if (o?.version !== CONSENT_VERSION || typeof o.decidedAt !== 'string') return null;
    const at = Date.parse(o.decidedAt);
    if (!Number.isFinite(at) || nowMs - at > CONSENT_MAX_AGE_MS || at - nowMs > 60_000) return null;
    return {
      version: CONSENT_VERSION,
      decidedAt: o.decidedAt,
      analytics: o.analytics === true,
      advertising: o.advertising === true,
      push: o.push === true,
    };
  } catch {
    return null;
  }
}

export function isGranted(state: ConsentState | null, category: ConsentCategory): boolean {
  return !!state && state[category] === true;
}

/** Show the banner only when something optional is configured and no valid choice exists. */
export function needsDecision(cfg: CommercialConfig, state: ConsentState | null): boolean {
  return configuredCategories(cfg).length > 0 && state === null;
}

export type ScriptDescriptor =
  | { kind: 'ga'; id: string }
  | { kind: 'adsense'; client: string }
  | { kind: 'onesignal' };

/** The ONLY place that decides which third-party scripts may load. */
export function allowedScripts(cfg: CommercialConfig, state: ConsentState | null): ScriptDescriptor[] {
  const out: ScriptDescriptor[] = [];
  if (cfg.gaMeasurementId && isGranted(state, 'analytics')) out.push({ kind: 'ga', id: cfg.gaMeasurementId });
  if (cfg.adsenseClientId && isGranted(state, 'advertising')) out.push({ kind: 'adsense', client: cfg.adsenseClientId });
  if (cfg.oneSignalAppId && isGranted(state, 'push')) out.push({ kind: 'onesignal' });
  return out;
}

/** A category that was granted and is now withdrawn needs a reload to unload its script. */
export function requiresReload(prev: ConsentState | null, next: ConsentState): boolean {
  return CONSENT_CATEGORIES.some((c) => isGranted(prev, c) && !next[c]);
}

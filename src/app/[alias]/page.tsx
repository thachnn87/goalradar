/**
 * SEO Alias Route  —  /[alias]
 *
 * Handles human-readable match-intent URLs like:
 *   /mexico-vs-south-africa-live-score   → 308 → /match/{id}-{home}-vs-{away}
 *   /england-vs-usa-prediction           → 308 → /predict/{id}-… for an unfinished
 *                                          match, otherwise the match page (GROWTH-2A)
 *
 * DEP-0.1 (F1): aliases resolve against the frozen WC-2026@v1 dataset via
 * src/lib/wc-seo-matches.ts — no KV, no provider. They previously depended on
 * the dynamic WC upcoming/recent cache keys, which are empty for an archived
 * tournament once those keys hold their correct (30-day FINISHED) window.
 *
 * Strategy:
 *   1. generateStaticParams  — pre-builds an alias page for every WC match.
 *   2. generateMetadata      — sets alternates.canonical to the real target URL.
 *   3. Page component        — issues a 308 permanent redirect to that URL.
 *
 * Conflict safety: Next.js static routes take priority over [alias], so
 * /live, /schedule, /standings, etc. are never intercepted.
 *
 * Only slugs ending with a known suffix that match a WC fixture are handled;
 * all others call notFound().
 */

import { permanentRedirect, notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { resolveWcAlias, wcAliasStaticParams, WC_PREDICTION_SUFFIX } from '@/lib/wc-seo-matches';
import { SITE_ORIGIN } from '@/lib/site';

// Aliases are stable — regenerate daily.
export const revalidate = 86400;

const BASE_URL = SITE_ORIGIN;

export async function generateStaticParams() {
  const params = wcAliasStaticParams();
  console.log(`[Alias] generateStaticParams: ${params.length} WC fixture aliases generated (frozen dataset)`);
  return params;
}

type Params = { params: Promise<{ alias: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { alias } = await params;
  const r = resolveWcAlias(alias);
  if (!r) return { title: 'GoalRadar' };

  const home = r.match.homeTeam.name ?? 'TBD';
  const away = r.match.awayTeam.name ?? 'TBD';
  const canonical = `${BASE_URL}${r.target}`;

  if (r.suffix === WC_PREDICTION_SUFFIX) {
    return {
      title: `${home} vs ${away} Prediction | FIFA World Cup 2026`,
      description: `${home} vs ${away} match prediction, score forecast and betting-free analysis for World Cup 2026.`,
      alternates: { canonical },
    };
  }
  return {
    title: `${home} vs ${away} Live Score | FIFA World Cup 2026`,
    description: `Follow ${home} vs ${away} live score, match results and World Cup 2026 updates.`,
    alternates: { canonical },
  };
}

export default async function AliasPage({ params }: Params) {
  const { alias } = await params;
  const r = resolveWcAlias(alias);
  if (!r) notFound();
  // 308 Permanent Redirect → canonical URL for the matched intent.
  permanentRedirect(r.target);
}

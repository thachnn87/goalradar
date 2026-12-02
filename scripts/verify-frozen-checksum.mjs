#!/usr/bin/env node
/**
 * Batch 2 (2026-11-26): CI guard for the immutable WC-2026@v1 frozen dataset.
 *
 * Recomputes the canonical checksum (recursive key-sorted JSON, sha256 — same
 * procedure as src/lib/wc-frozen-dataset.ts canonicalise()) and compares it with
 * a PINNED value, independently of manifest.json, so a dataset change cannot
 * pass by updating the manifest in the same commit. Also asserts 104 matches.
 * Changing the frozen data requires a governed new version (DGP-001), never an
 * edit of this constant.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const EXPECTED = 'c9498255d554bb46310b11ee86aeab1571fd156e19610a76f6ea0aa30ee54aab';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const datasetPath = join(root, 'src', 'data', 'wc-2026-frozen', 'dataset.json');
const manifestPath = join(root, 'src', 'data', 'wc-2026-frozen', 'manifest.json');

function canonicalise(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalise).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonicalise(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'));
const actual = createHash('sha256').update(canonicalise(dataset)).digest('hex');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const manifestSum = manifest?.checksum?.dataset ?? null;
const matches = Array.isArray(dataset.matches) ? dataset.matches.length : -1;

const problems = [];
if (actual !== EXPECTED) problems.push(`checksum ${actual} != pinned ${EXPECTED}`);
if (manifestSum && manifestSum !== EXPECTED) problems.push(`manifest checksum ${manifestSum} != pinned ${EXPECTED}`);
if (matches !== 104) problems.push(`expected 104 matches, found ${matches}`);

if (problems.length) {
  console.error('✗ WC-2026@v1 frozen dataset check FAILED:\n  - ' + problems.join('\n  - '));
  process.exit(1);
}
console.log(`✓ WC-2026@v1 frozen dataset intact — sha256 ${actual.slice(0, 16)}…, ${matches} matches`);

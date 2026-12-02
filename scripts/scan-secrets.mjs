#!/usr/bin/env node
/**
 * Batch 6 (2026-11-26): secret scanner for tracked files.
 *
 * Flags credential-shaped literals and exits 1 if any are found. Prints only
 * file, line, type and length — never the value. Placeholders (no digit, or
 * starting with your/example/xxx/changeme/test/dummy/<…>) are ignored.
 *
 * Usage: node scripts/scan-secrets.mjs            # all git-tracked files
 *        node scripts/scan-secrets.mjs <dir>      # every file under <dir> (tests)
 */
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PATTERNS = [
  ['auth-header-token', /X-Auth-Token["'\s:=]+([A-Za-z0-9]{20,})/gi],
  ['apisports-key', /x-apisports-key["'\s:=]+([A-Za-z0-9]{20,})/gi],
  ['query-secret', /[?&](?:secret|token|key)=([A-Za-z0-9_-]{20,})/g],
  ['bearer-literal', /Bearer\s+([A-Za-z0-9_\-.]{30,})/g],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----()/g],
  ['secret-const', /\b[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)[A-Z0-9_]*\s*=\s*['"`]([A-Za-z0-9_\-.]{16,})['"`]/g],
  ['secret-fallback', /process\.env\.[A-Z0-9_]+\s*\?\?\s*['"`]([A-Za-z0-9_\-.]{16,})['"`]/g],
  ['env-assignment', /^\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)[A-Z0-9_]*\s*=\s*["']?([A-Za-z0-9_\-.]{16,})/gm],
  ['ps-env-assignment', /\$env:[A-Z0-9_]*(?:KEY|SECRET|TOKEN)[A-Z0-9_]*\s*=\s*["']([A-Za-z0-9_\-.]{16,})["']/g],
  ['doc-value-literal', /Value:\s*`([A-Za-z0-9_\-]{40,})`/g],
];
const PLACEHOLDER = /^(?:x{4,}|your|example|placeholder|changeme|redacted|test|dummy|sample|<)/i;
const SKIP = /(^|\/)(package-lock\.json|node_modules\/|\.next\/)|\.(png|jpe?g|gif|ico|webp|woff2?|pdf|zip)$/i;

function isSecretLike(value) {
  if (!value) return true; // pattern with no capture (e.g. private key header)
  if (PLACEHOLDER.test(value)) return false;
  if (!/\d/.test(value)) return false; // real keys/tokens contain digits
  if (/^(.)\1+$/.test(value)) return false;
  return true;
}

function listFiles(dir) {
  if (!dir) {
    return execSync('git ls-files', { maxBuffer: 1e9 }).toString().split('\n').filter(Boolean);
  }
  const out = [];
  (function walk(d) {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(process.cwd(), p).split('\\').join('/'));
    }
  })(dir);
  return out;
}

const findings = [];
for (const file of listFiles(process.argv[2])) {
  if (SKIP.test(file) || file === 'scripts/scan-secrets.mjs') continue;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { continue; }
  if (text.includes('\u0000')) continue;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const [type, re] of PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        if (isSecretLike(m[1])) findings.push(`${file}:${i + 1}  ${type}  len=${(m[1] || '').length}`);
      }
    }
  });
}

if (findings.length) {
  console.error(`✗ secret scan: ${findings.length} finding(s) — values not shown:\n  ${findings.join('\n  ')}`);
  process.exit(1);
}
console.log('✓ secret scan: no credential-shaped literals in tracked files');

#!/usr/bin/env node
/**
 * B6.2 (2026-11-26) — secret-in-URL scanner.
 *
 * Finds credentials carried in URLs (`?secret=`, `&token=`, …) and server code
 * that accepts them (`searchParams.get('secret')`). Every hit is classified:
 *
 *   active        executable code/script line → FAILS the scan
 *   comment       code comment describing usage/history
 *   test-fixture  test file (asserts rejection / redaction)
 *   documentation docs/ and .ai/ (historical reports, runbooks)
 *   allowed       an explicitly reviewed exception (see ALLOWED)
 *
 * Usage: node scripts/scan-url-secrets.mjs [--verbose] [dir]
 * Prints file:line and class only — never the matched value. Exit 1 on any
 * active finding.
 */
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PARAM = '(?:secret|token|api_?key|apikey|access_token|auth)';
const PATTERNS = [
  { type: 'query-credential', re: new RegExp(`[?&]${PARAM}=`, 'i') },
  { type: 'server-query-read', re: new RegExp(`searchParams\\.(?:get|has)\\(\\s*['"\`]${PARAM}['"\`]`, 'i') },
  { type: 'query-builder', re: new RegExp(`(?:searchParams\\.(?:set|append)|URLSearchParams\\(\\s*\\{[^}]*)\\(?\\s*['"\`]?${PARAM}['"\`]?\\s*[,:]`, 'i') },
];

/** Reviewed exceptions: path → line-content test, with the reason. */
export const ALLOWED = [
  {
    file: 'src/lib/endpoint-auth.ts',
    test: (l) => /searchParams\.get\('secret'\)/.test(l),
    reason: 'shared gate: query secret only under the owner opt-in CRON_ALLOW_QUERY_SECRET (cron scope, ADR-011)',
  },
  {
    file: 'src/app/api/cron/orchestrator/route.ts',
    test: (l) => /searchParams\.has\('secret'\)/.test(l),
    reason: 'telemetry only: labels the trigger source after authorisation; grants nothing',
  },
  {
    file: 'src/app/api/revalidate/route.ts',
    test: (l) => /searchParams\.has\('secret'\)/.test(l),
    reason: 'telemetry only: labels the trigger source after authorisation; grants nothing',
  },
  {
    file: 'src/lib/cron-recorder.ts',
    test: (l) => /searchParams\.has\('secret'\)/.test(l),
    reason: 'telemetry only: labels the trigger source after authorisation; grants nothing',
  },
  {
    file: 'scripts/scan-url-secrets.mjs',
    test: () => true,
    reason: 'this scanner',
  },
];

function isComment(line) {
  if (/^\s*(\/\/|\*|\/\*|#|<#|REM\b)/.test(line)) return true;
  // Trailing comment: the code before " // " carries no match.
  const code = line.split(/\s\/\/\s/)[0];
  return !PATTERNS.some((p) => p.re.test(code));
}

export function classify(file, line) {
  const f = file.replace(/\\/g, '/');
  if (f.startsWith('docs/') || f.startsWith('.ai/') || /\.md$/i.test(f)) return 'documentation';
  if (/(^|\/)__tests__\//.test(f) || /\.test\.[cm]?[jt]sx?$/.test(f)) return 'test-fixture';
  const allowed = ALLOWED.find((a) => a.file === f && a.test(line));
  if (allowed) return 'allowed';
  if (isComment(line)) return 'comment';
  return 'active';
}

const TEXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|ps1|psm1|bat|cmd|md|env|example|txt|toml|html)$|^\.env/i;

function listFiles(dir) {
  if (!dir) {
    return execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean);
  }
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (n === 'node_modules' || n === '.git' || n === '.next') continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out;
}

export function scan(dir) {
  const base = dir ?? process.cwd();
  const hits = [];
  for (const file of listFiles(dir)) {
    const name = file.split(/[\\/]/).pop();
    if (!TEXT.test(name)) continue;
    let text;
    try { text = readFileSync(join(base, file), 'utf8'); } catch { continue; }
    text.split(/\r?\n/).forEach((line, i) => {
      for (const p of PATTERNS) {
        if (p.re.test(line)) {
          hits.push({ file: file.replace(/\\/g, '/'), line: i + 1, type: p.type, cls: classify(file, line) });
          break;
        }
      }
    });
  }
  return hits;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const dir = args.find((a) => !a.startsWith('--'));
  const hits = scan(dir);
  const counts = hits.reduce((m, h) => ((m[h.cls] = (m[h.cls] ?? 0) + 1), m), {});
  const active = hits.filter((h) => h.cls === 'active');
  for (const h of verbose ? hits : active) {
    (h.cls === 'active' ? console.error : console.log)(`${h.file}:${h.line}\t${h.type}\t${h.cls}`);
  }
  const summary = Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ') || 'none';
  if (active.length) {
    console.error(`✗ secret-in-URL scan: ${active.length} active finding(s) (${summary})`);
    process.exit(1);
  }
  console.log(`✓ secret-in-URL scan: no active secret-bearing URL (${summary})`);
}

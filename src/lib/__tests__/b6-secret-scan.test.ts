/**
 * Batch 6 — the committed secret scanner passes on the repository and fails on
 * a credential-shaped literal (generated at test time; never a real value).
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const run = (args: string[] = []) =>
  spawnSync(process.execPath, [join(process.cwd(), 'scripts', 'scan-secrets.mjs'), ...args], { encoding: 'utf8' });

test('tracked files contain no credential-shaped literal', () => {
  const r = run();
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
});

test('a hard-coded key is detected, its value is not printed, and placeholders are ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gr-scan-'));
  try {
    const fake = Array.from({ length: 32 }, (_, i) => 'a1b2c3d4'[i % 8]).join(''); // generated test value
    writeFileSync(join(dir, 'leak.mjs'), `const FD_KEY = '${fake}';\n`);
    writeFileSync(join(dir, 'ok.env'), 'API_FOOTBALL_KEY=your_api_football_key\n');
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/leak\.mjs:1\s+secret-const\s+len=32/);
    expect(r.stderr).not.toContain(fake);
    expect(r.stderr).not.toMatch(/ok\.env/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * ORCH-001 — run-lock tests (src/lib/cron-run-lock.ts).
 * KV is an in-memory fake; no network, no production KV.
 */
jest.mock('@vercel/kv', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});

import { kv } from '@vercel/kv';
import {
  acquireRunLock,
  verifyRunLock,
  releaseRunLock,
  runLockKey,
  newRunId,
  RELEASE_IF_OWNER_SCRIPT,
} from '@/lib/cron-run-lock';
import type { FakeKv } from './helpers/fake-kv';

const fakeKv = kv as unknown as FakeKv;
const JOB = 'orchestrator';
const KEY = runLockKey(JOB);

let clock = 1_000_000;
beforeEach(() => {
  fakeKv.reset();
  clock = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  process.env.KV_REST_API_URL   = 'https://fake-kv.test';
  process.env.KV_REST_API_TOKEN = 'fake-token';
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('ORCH-001 run lock — acquisition', () => {
  test('first run acquires the lock atomically with SET NX EX and a unique run id', async () => {
    const r = await acquireRunLock(JOB, 360, 'run-A');
    expect(r.status).toBe('acquired');
    expect(fakeKv.set).toHaveBeenCalledWith(KEY, 'run-A', { nx: true, ex: 360 });
    expect(fakeKv.peek(KEY)).toBe('run-A');
  });

  test('duplicate run cannot acquire while the lock is held, and sees the holder', async () => {
    await acquireRunLock(JOB, 360, 'run-A');
    const dup = await acquireRunLock(JOB, 360, 'run-B');
    expect(dup).toEqual({ status: 'held', key: KEY, holder: 'run-A' });
    expect(fakeKv.peek(KEY)).toBe('run-A'); // not overwritten
  });

  test('generated run ids are unique and explicit about the job', () => {
    const a = newRunId(JOB, 1);
    const b = newRunId(JOB, 1);
    expect(a).not.toBe(b);
    expect(a.startsWith('orchestrator.1.')).toBe(true);
  });

  test('stale lock recovery: after TTL expiry a new run can acquire', async () => {
    await acquireRunLock(JOB, 360, 'run-A');
    clock += 359_000;
    expect((await acquireRunLock(JOB, 360, 'run-B')).status).toBe('held');
    clock += 2_000; // now past 360 s
    const r = await acquireRunLock(JOB, 360, 'run-B');
    expect(r.status).toBe('acquired');
    expect(fakeKv.peek(KEY)).toBe('run-B');
  });
});

describe('ORCH-001 run lock — KV unavailable (fail-closed)', () => {
  test('KV not configured → unavailable, no KV command issued', async () => {
    delete process.env.KV_REST_API_URL;
    const r = await acquireRunLock(JOB, 360, 'run-A');
    expect(r).toMatchObject({ status: 'unavailable', reason: 'kv_not_configured' });
    expect(fakeKv.set).not.toHaveBeenCalled();
  });

  test('SET NX throws → unavailable (never "run anyway")', async () => {
    fakeKv.failNext('set', new Error('ERR max requests limit exceeded'));
    const r = await acquireRunLock(JOB, 360, 'run-A');
    expect(r).toMatchObject({ status: 'unavailable', reason: 'kv_error', error: 'ERR max requests limit exceeded' });
  });

  test('holder lookup failure on contention still reports held (not acquired)', async () => {
    await acquireRunLock(JOB, 360, 'run-A');
    fakeKv.failNext('get');
    const r = await acquireRunLock(JOB, 360, 'run-B');
    expect(r).toEqual({ status: 'held', key: KEY, holder: null });
  });
});

describe('ORCH-001 run lock — release and ownership', () => {
  test('release after success deletes the lock via compare-and-delete (never bare DEL)', async () => {
    const r = await acquireRunLock(JOB, 360, 'run-A');
    if (r.status !== 'acquired') throw new Error('expected acquired');
    expect(await releaseRunLock(r.lock)).toBe('released');
    expect(fakeKv.eval).toHaveBeenCalledWith(RELEASE_IF_OWNER_SCRIPT, [KEY], ['run-A']);
    expect(fakeKv.del).not.toHaveBeenCalled();
    expect(fakeKv.peek(KEY)).toBeNull();
    expect((await acquireRunLock(JOB, 360, 'run-B')).status).toBe('acquired');
  });

  test('old run cannot release (or overwrite) the new owner\'s lock after its TTL expired', async () => {
    const a = await acquireRunLock(JOB, 360, 'run-A');
    if (a.status !== 'acquired') throw new Error('expected acquired');
    clock += 361_000;                                    // A's lock expired while A still "running"
    const b = await acquireRunLock(JOB, 360, 'run-B');   // B takes over
    expect(b.status).toBe('acquired');

    expect(await verifyRunLock(a.lock)).toBe('lost');
    expect(await releaseRunLock(a.lock)).toBe('not_owner');
    expect(fakeKv.peek(KEY)).toBe('run-B');              // B's lock intact
    if (b.status === 'acquired') expect(await verifyRunLock(b.lock)).toBe('owned');
  });

  test('verify reports unknown when KV read fails', async () => {
    const a = await acquireRunLock(JOB, 360, 'run-A');
    if (a.status !== 'acquired') throw new Error('expected acquired');
    fakeKv.failNext('get');
    expect(await verifyRunLock(a.lock)).toBe('unknown');
  });

  test('release failure never throws; the TTL remains the recovery path', async () => {
    const a = await acquireRunLock(JOB, 360, 'run-A');
    if (a.status !== 'acquired') throw new Error('expected acquired');
    fakeKv.failNext('eval');
    await expect(releaseRunLock(a.lock)).resolves.toBe('error');
    expect(fakeKv.peek(KEY)).toBe('run-A');
    clock += 360_000;
    expect(fakeKv.peek(KEY)).toBeNull();
  });

  test('release after an exception in the protected section', async () => {
    const a = await acquireRunLock(JOB, 360, 'run-A');
    if (a.status !== 'acquired') throw new Error('expected acquired');
    const work = async () => { throw new Error('task blew up'); };
    await expect((async () => {
      try { await work(); } finally { await releaseRunLock(a.lock); }
    })()).rejects.toThrow('task blew up');
    expect(fakeKv.peek(KEY)).toBeNull();
  });
});

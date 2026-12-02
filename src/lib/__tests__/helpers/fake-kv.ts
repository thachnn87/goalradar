/**
 * In-memory stand-in for `@vercel/kv` used by ORCH-001 tests.
 * Never touches the network or production KV.
 *
 * Supports exactly what the run lock and the cron routes use:
 *   set(key, value, { nx?, ex? })  → 'OK' | null
 *   get(key)                       → value | null   (honours TTL expiry)
 *   eval(script, [key], [arg])     → compare-and-delete semantics (1 | 0)
 *   del(key)                       → number deleted
 *
 * Expiry uses Date.now(), so tests can move time with jest.spyOn(Date, 'now').
 * Individual methods can be made to fail with failNext(method, error).
 */

type Entry = { value: unknown; expiresAt: number | null };

export interface FakeKv {
  set:  jest.Mock;
  get:  jest.Mock;
  eval: jest.Mock;
  del:  jest.Mock;
  /** Batch 1: multi-get (home-live, overlays). */
  mget: jest.Mock;
  /** Batch 1: telemetry side effects (hash/counter/sorted-set) — accepted, not stored. */
  hincrby: jest.Mock; hset: jest.Mock; hgetall: jest.Mock; expire: jest.Mock; incr: jest.Mock; zadd: jest.Mock;
  /** Test helpers */
  reset(): void;
  peek(key: string): unknown;
  seed(key: string, value: unknown, exSec?: number): void;
  failNext(method: 'set' | 'get' | 'eval' | 'del', err?: Error): void;
}

export function createFakeKv(): FakeKv {
  const store = new Map<string, Entry>();
  const failures: Partial<Record<'set' | 'get' | 'eval' | 'del', Error>> = {};

  const live = (key: string): Entry | undefined => {
    const e = store.get(key);
    if (e && e.expiresAt !== null && Date.now() >= e.expiresAt) {
      store.delete(key);
      return undefined;
    }
    return e;
  };
  const maybeFail = (m: 'set' | 'get' | 'eval' | 'del') => {
    const err = failures[m];
    if (err) { delete failures[m]; throw err; }
  };

  const fake: FakeKv = {
    set: jest.fn(async (key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) => {
      maybeFail('set');
      if (opts?.nx && live(key)) return null;
      store.set(key, { value, expiresAt: opts?.ex ? Date.now() + opts.ex * 1_000 : null });
      return 'OK';
    }),
    get: jest.fn(async (key: string) => {
      maybeFail('get');
      return live(key)?.value ?? null;
    }),
    eval: jest.fn(async (script: string, keys: string[], args: unknown[]) => {
      maybeFail('eval');
      // Only the compare-and-delete script is supported — guard against misuse.
      if (!/GET/.test(script) || !/ARGV\[1\]/.test(script) || !/DEL/.test(script)) {
        throw new Error(`fake-kv: unsupported script ${script}`);
      }
      const e = live(keys[0]);
      if (e && String(e.value) === String(args[0])) { store.delete(keys[0]); return 1; }
      return 0;
    }),
    del: jest.fn(async (key: string) => {
      maybeFail('del');
      return store.delete(key) ? 1 : 0;
    }),
    mget: jest.fn(async (...keys: Array<string | string[]>) =>
      keys.flat().map((k) => live(k)?.value ?? null)),
    hincrby: jest.fn(async () => 1),
    hset: jest.fn(async () => 1),
    hgetall: jest.fn(async () => null),
    expire: jest.fn(async () => 1),
    incr: jest.fn(async () => 1),
    zadd: jest.fn(async () => 1),
    reset() {
      store.clear();
      for (const k of Object.keys(failures) as Array<keyof typeof failures>) delete failures[k];
      fake.set.mockClear(); fake.get.mockClear(); fake.eval.mockClear(); fake.del.mockClear(); fake.mget.mockClear();
    },
    peek(key) { return live(key)?.value ?? null; },
    seed(key, value, exSec) {
      store.set(key, { value, expiresAt: exSec ? Date.now() + exSec * 1_000 : null });
    },
    failNext(method, err = new Error(`fake-kv: ${method} failed`)) { failures[method] = err; },
  };
  return fake;
}

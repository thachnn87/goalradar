/**
 * Local development harness (2026-11-28) — run the real app end-to-end with
 * NO external services: fixture football data + an in-process Upstash KV.
 *
 *   NODE_OPTIONS=--import=./scripts/dev/local-harness.mjs  next build | next start
 *
 * What it does (only inside the process that imports it):
 *   - Refuses to run on Vercel (VERCEL / VERCEL_ENV set).
 *   - Points KV at an in-process Upstash REST emulator, persisted to
 *     HARNESS_KV_FILE (shared by `next build` and `next start`).
 *   - Answers every request to football-data.org, api-sports.io and ESPN from
 *     generated FIXTURE data. Nothing leaves the machine; no real token is used.
 *     World Cup endpoints answer HTTP 403 "Restricted Resource" (as the Free
 *     plan does for unavailable resources) to exercise endpoint isolation.
 *   - Appends one JSON line per provider request to HARNESS_PROVIDER_LOG
 *     (path + status, never headers) so page rendering can be audited.
 *
 * All teams, scores and matches are fictional ("… FC (fixture)"). Never use the
 * output as real data.
 */
import { appendFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';

if (process.env.VERCEL || process.env.VERCEL_ENV) {
  throw new Error('local-harness must never run on Vercel');
}

const KV_URL = 'http://harness-kv.invalid';
const KV_FILE = process.env.HARNESS_KV_FILE;
const PROVIDER_LOG = process.env.HARNESS_PROVIDER_LOG;
if (!KV_FILE) throw new Error('local-harness: set HARNESS_KV_FILE');

process.env.KV_REST_API_URL = KV_URL;
process.env.KV_REST_API_TOKEN = 'harness-local-kv-token';
process.env.FOOTBALL_API_KEY = 'harness-fixture-provider-key';
delete process.env.API_FOOTBALL_KEY;
delete process.env.KV_URL;
delete process.env.REDIS_URL;
delete process.env.KV_REST_API_READ_ONLY_TOKEN;

const realFetch = globalThis.fetch;
const PROVIDER_HOSTS = ['api.football-data.org', 'api-sports.io', 'espn.com', 'espncdn.com'];

// ---------------------------------------------------------------------------
// Fixture football data (deterministic, fictional)
// ---------------------------------------------------------------------------
const AREAS = {
  ENG: { id: 2072, name: 'England', code: 'ENG', flag: null },
  ESP: { id: 2224, name: 'Spain', code: 'ESP', flag: null },
  DEU: { id: 2088, name: 'Germany', code: 'DEU', flag: null },
  ITA: { id: 2114, name: 'Italy', code: 'ITA', flag: null },
  FRA: { id: 2081, name: 'France', code: 'FRA', flag: null },
  EUR: { id: 2077, name: 'Europe', code: 'EUR', flag: null },
};
const COMPS = [
  { code: 'PL', id: 2021, name: 'Premier League', type: 'LEAGUE', area: AREAS.ENG },
  { code: 'PD', id: 2014, name: 'Primera Division', type: 'LEAGUE', area: AREAS.ESP },
  { code: 'BL1', id: 2002, name: 'Bundesliga', type: 'LEAGUE', area: AREAS.DEU },
  { code: 'SA', id: 2019, name: 'Serie A', type: 'LEAGUE', area: AREAS.ITA },
  { code: 'FL1', id: 2015, name: 'Ligue 1', type: 'LEAGUE', area: AREAS.FRA },
  { code: 'CL', id: 2001, name: 'UEFA Champions League', type: 'CUP', area: AREAS.EUR },
];
const TOWNS = ['Ashford', 'Brookmere', 'Calder', 'Dunmore', 'Eastwick', 'Fairhaven', 'Glenrock', 'Holloway'];
const CURRENT_MD = 9;
const DAY = 86_400_000;
const NOW = Date.now();
const todayMidnight = Date.UTC(new Date(NOW).getUTCFullYear(), new Date(NOW).getUTCMonth(), new Date(NOW).getUTCDate());

const compRef = (c) => ({ id: c.id, name: c.name, code: c.code, type: c.type, emblem: '', area: c.area });
const hash = (n) => { let x = n | 0; x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return (x ^ (x >>> 16)) >>> 0; };

const TEAMS = new Map(); // id -> { team, comp }
const MATCHES = []; // Match objects
COMPS.forEach((comp, ci) => {
  const teams = TOWNS.map((town, i) => {
    const id = 990000 + ci * 100 + i;
    const team = { id, name: `${town} ${comp.code} FC (fixture)`, shortName: `${town} ${comp.code}`, tla: (town.slice(0, 2) + comp.code[0]).toUpperCase(), crest: '' };
    TEAMS.set(id, { team, comp });
    return team;
  });
  // circle-method double round robin: 7 rounds x 2 = 14 matchdays, 4 matches each
  const n = teams.length;
  const rounds = [];
  const idx = teams.map((_, i) => i);
  for (let r = 0; r < n - 1; r++) {
    const pairs = [];
    for (let k = 0; k < n / 2; k++) pairs.push([idx[k], idx[n - 1 - k]]);
    rounds.push(pairs);
    idx.splice(1, 0, idx.pop());
  }
  const allRounds = [...rounds, ...rounds.map((p) => p.map(([a, b]) => [b, a]))];
  allRounds.forEach((pairs, r) => {
    const md = r + 1;
    pairs.forEach(([a, b], p) => {
      const id = 8_000_000 + ci * 10_000 + md * 10 + p;
      let kickoff = todayMidnight + (md - CURRENT_MD) * 7 * DAY + (15 + p) * 3_600_000;
      let status = md < CURRENT_MD ? 'FINISHED' : 'TIMED';
      let minute = null;
      if (md === CURRENT_MD) {
        const offsets = [-150, -40, 180, 300]; // minutes relative to now
        kickoff = NOW + offsets[p] * 60_000;
        status = p === 0 ? 'FINISHED' : p === 1 ? 'IN_PLAY' : 'TIMED';
        if (p === 1) minute = 40;
      }
      const h = hash(id);
      const ft = status === 'FINISHED' ? { home: h % 4, away: (h >>> 3) % 3 } : status === 'IN_PLAY' ? { home: h % 2, away: (h >>> 3) % 2 } : { home: null, away: null };
      const ht = status === 'TIMED' ? { home: null, away: null } : { home: Math.min(ft.home, 1), away: Math.min(ft.away, 1) };
      const winner = status !== 'FINISHED' ? null : ft.home > ft.away ? 'HOME_TEAM' : ft.home < ft.away ? 'AWAY_TEAM' : 'DRAW';
      MATCHES.push({
        id, utcDate: new Date(kickoff).toISOString().replace('.000Z', 'Z'), status, matchday: md, stage: comp.type === 'CUP' ? 'LEAGUE_STAGE' : 'REGULAR_SEASON', group: null,
        lastUpdated: new Date(Math.min(NOW, kickoff + 2 * 3_600_000)).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        competition: compRef(comp), homeTeam: teams[a], awayTeam: teams[b], minute,
        score: { winner, duration: 'REGULAR', fullTime: ft, halfTime: ht },
      });
    });
  });
});

function standingsFor(comp) {
  const rows = new Map();
  for (const { team, comp: c } of TEAMS.values()) if (c.code === comp.code) rows.set(team.id, { team, playedGames: 0, won: 0, draw: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, results: [] });
  for (const m of MATCHES) {
    if (m.competition.code !== comp.code || m.status !== 'FINISHED') continue;
    const H = rows.get(m.homeTeam.id); const A = rows.get(m.awayTeam.id);
    const { home: hg, away: ag } = m.score.fullTime;
    H.playedGames++; A.playedGames++; H.goalsFor += hg; H.goalsAgainst += ag; A.goalsFor += ag; A.goalsAgainst += hg;
    if (hg > ag) { H.won++; A.lost++; H.results.push('W'); A.results.push('L'); }
    else if (hg < ag) { A.won++; H.lost++; A.results.push('W'); H.results.push('L'); }
    else { H.draw++; A.draw++; H.results.push('D'); A.results.push('D'); }
  }
  const table = [...rows.values()].map((r) => ({ ...r, points: r.won * 3 + r.draw, goalDifference: r.goalsFor - r.goalsAgainst, form: r.results.slice(-5).reverse().join(',') || null }))
    .sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference || y.goalsFor - x.goalsFor)
    .map((r, i) => { const { results, ...rest } = r; void results; return { position: i + 1, ...rest }; });
  return {
    filters: {}, area: comp.area, competition: compRef(comp),
    season: { id: 9_000 + comp.id, startDate: new Date(todayMidnight - 70 * DAY).toISOString().slice(0, 10), endDate: new Date(todayMidnight + 50 * DAY).toISOString().slice(0, 10), currentMatchday: CURRENT_MD, winner: null },
    standings: [{ stage: 'REGULAR_SEASON', type: 'TOTAL', group: null, table }],
  };
}

function filterMatches(list, q) {
  let out = list;
  const status = q.get('status');
  if (status) { const s = status.split(','); out = out.filter((m) => s.includes(m.status) || (s.includes('LIVE') && (m.status === 'IN_PLAY' || m.status === 'PAUSED'))); }
  const from = q.get('dateFrom'); const to = q.get('dateTo');
  if (from) out = out.filter((m) => m.utcDate.slice(0, 10) >= from);
  if (to) out = out.filter((m) => m.utcDate.slice(0, 10) <= to);
  const md = q.get('matchday'); if (md) out = out.filter((m) => String(m.matchday) === md);
  const limit = Number(q.get('limit')); if (limit > 0) out = out.slice(-limit);
  return out;
}
const matchList = (matches, extra = {}) => ({ filters: {}, resultSet: { count: matches.length, first: matches[0]?.utcDate?.slice(0, 10) ?? null, last: matches.at(-1)?.utcDate?.slice(0, 10) ?? null, played: matches.filter((m) => m.status === 'FINISHED').length }, ...extra, matches });

function matchDetail(m) {
  const goals = [];
  const mk = (team, count, base) => { for (let i = 0; i < (count ?? 0); i++) goals.push({ minute: base + i * 17, injuryTime: null, type: 'REGULAR', team, scorer: { id: team.id * 10 + i, name: `${team.shortName} Player ${i + 1}` }, assist: null }); };
  mk(m.homeTeam, m.score.fullTime.home, 12); mk(m.awayTeam, m.score.fullTime.away, 21);
  return { ...m, goals: goals.sort((a, b) => a.minute - b.minute), bookings: [], substitutions: [], lineups: null, venue: `${m.homeTeam.shortName} Stadium (fixture)`, referees: [] };
}

function respondProvider(url) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/v4/, '');
  const q = u.searchParams;
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-requests-available-minute': '9', 'x-requestcounter-reset': '60' } });
  if (!u.hostname.endsWith('football-data.org')) return json(403, { message: 'harness: secondary providers are not available locally' });
  let m;
  if (/^\/competitions\/WC(\/|$)/.test(path)) return json(403, { message: 'The resource you are looking for is restricted. Please pass a valid API token and check your subscription for permission.', errorCode: 403 });
  if ((m = path.match(/^\/competitions\/([A-Z0-9]+)\/standings$/))) { const c = COMPS.find((x) => x.code === m[1]); return c ? json(200, standingsFor(c)) : json(404, { message: 'not found' }); }
  if ((m = path.match(/^\/competitions\/([A-Z0-9]+)\/matches$/))) { const c = COMPS.find((x) => x.code === m[1]); return c ? json(200, matchList(filterMatches(MATCHES.filter((x) => x.competition.code === c.code), q), { competition: compRef(c) })) : json(404, { message: 'not found' }); }
  if ((m = path.match(/^\/competitions\/([A-Z0-9]+)$/))) { const c = COMPS.find((x) => x.code === m[1]); return c ? json(200, { ...compRef(c), currentSeason: standingsFor(c).season }) : json(404, { message: 'not found' }); }
  if (path === '/matches') return json(200, matchList(filterMatches(MATCHES, q)));
  if ((m = path.match(/^\/matches\/(\d+)\/head2head$/))) {
    const base = MATCHES.find((x) => x.id === Number(m[1])); if (!base) return json(404, { message: 'not found' });
    const prev = MATCHES.filter((x) => x.status === 'FINISHED' && [x.homeTeam.id, x.awayTeam.id].sort().join() === [base.homeTeam.id, base.awayTeam.id].sort().join());
    const stat = (t) => ({ id: t.id, name: t.name, wins: prev.filter((x) => (x.score.winner === 'HOME_TEAM' && x.homeTeam.id === t.id) || (x.score.winner === 'AWAY_TEAM' && x.awayTeam.id === t.id)).length, draws: prev.filter((x) => x.score.winner === 'DRAW').length, losses: 0 });
    return json(200, { resultSet: { count: prev.length, first: prev[0]?.utcDate.slice(0, 10) ?? null, last: prev.at(-1)?.utcDate.slice(0, 10) ?? null, played: prev.length }, aggregates: { numberOfMatches: prev.length, totalGoals: prev.reduce((s, x) => s + x.score.fullTime.home + x.score.fullTime.away, 0), homeTeam: stat(base.homeTeam), awayTeam: stat(base.awayTeam) }, matches: prev });
  }
  if ((m = path.match(/^\/matches\/(\d+)$/))) { const x = MATCHES.find((y) => y.id === Number(m[1])); return x ? json(200, matchDetail(x)) : json(404, { message: 'not found' }); }
  if ((m = path.match(/^\/teams\/(\d+)\/matches$/))) { const id = Number(m[1]); return TEAMS.has(id) ? json(200, matchList(filterMatches(MATCHES.filter((x) => x.homeTeam.id === id || x.awayTeam.id === id), q))) : json(404, { message: 'not found' }); }
  if ((m = path.match(/^\/teams\/(\d+)$/))) {
    const e = TEAMS.get(Number(m[1])); if (!e) return json(404, { message: 'not found' });
    return json(200, { ...e.team, address: null, website: null, founded: 1900, clubColors: null, venue: `${e.team.shortName} Stadium (fixture)`, area: e.comp.area, runningCompetitions: [compRef(e.comp)], coach: null, squad: [] });
  }
  return json(404, { message: `harness: no fixture for ${path}` });
}

// ---------------------------------------------------------------------------
// In-process Upstash REST emulator (file-backed)
// ---------------------------------------------------------------------------
let store = new Map(); // key -> { t: 'string'|'hash'|'zset'|'set'|'list', v, exp }
let loadedMtime = -1;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Parallel `next build` workers share the file: retry reads/renames instead of
// silently serving an empty store (which once made prerendered pages empty).
function load() {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      if (!existsSync(KV_FILE)) {
        if (loadedMtime > 0) return;                 // file briefly absent mid-rename: keep what we have
        if (attempt < 3) { pause(25 * (attempt + 1)); continue; }
        store = new Map(); loadedMtime = 0; return;  // genuinely no data yet
      }
      const mt = statSync(KV_FILE).mtimeMs;
      if (mt === loadedMtime) return;
      const raw = JSON.parse(readFileSync(KV_FILE, 'utf8'));
      store = new Map(raw.map(([k, e]) => [k, { ...e, v: e.t === 'hash' || e.t === 'zset' ? new Map(e.v) : e.t === 'set' ? new Set(e.v) : e.v }]));
      loadedMtime = mt;
      return;
    } catch { pause(25 * (attempt + 1)); }
  }
  process.stderr.write('[local-harness] WARNING: could not read the KV file after retries; using the last loaded state\n');
}
function save() {
  // HARNESS_KV_READONLY=1 (set by e2e-local for `next build`): parallel build
  // workers keep their writes in memory, so the shared file is never renamed
  // while other workers read it (a reader in that window saw "no file" = empty KV).
  if (process.env.HARNESS_KV_READONLY === '1') return;
  const out = [...store.entries()].map(([k, e]) => [k, { ...e, v: e.v instanceof Map ? [...e.v.entries()] : e.v instanceof Set ? [...e.v] : e.v }]);
  const tmp = `${KV_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(out));
  for (let attempt = 0; attempt < 8; attempt++) {
    try { renameSync(tmp, KV_FILE); loadedMtime = statSync(KV_FILE).mtimeMs; return; } catch { pause(25 * (attempt + 1)); }
  }
  process.stderr.write('[local-harness] WARNING: could not persist a KV write after retries\n');
}
function live(key) { const e = store.get(key); if (!e) return null; if (e.exp && e.exp <= Date.now()) { store.delete(key); return null; } return e; }
const glob = (p) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
const num = (x) => Number(x);

function exec(args) {
  const [cmdRaw, ...a] = args.map((x) => (typeof x === 'number' ? String(x) : x));
  const cmd = String(cmdRaw).toUpperCase();
  const writeCmds = new Set(['SET', 'DEL', 'UNLINK', 'EXPIRE', 'PEXPIRE', 'INCR', 'INCRBY', 'DECR', 'HSET', 'HINCRBY', 'HDEL', 'ZADD', 'ZREMRANGEBYSCORE', 'SADD', 'SREM', 'LPUSH', 'RPUSH', 'LTRIM', 'EVAL', 'GETDEL', 'FLUSHALL']);
  load();
  let r;
  switch (cmd) {
    case 'PING': r = 'PONG'; break;
    case 'GET': { const e = live(a[0]); r = e ? e.v : null; break; }
    case 'MGET': r = a.map((k) => live(k)?.v ?? null); break;
    case 'GETDEL': { const e = live(a[0]); r = e ? e.v : null; store.delete(a[0]); break; }
    case 'SET': {
      const [k, v, ...opt] = a; const o = opt.map((x) => String(x).toUpperCase());
      const exists = !!live(k);
      if ((o.includes('NX') && exists) || (o.includes('XX') && !exists)) { r = null; break; }
      let exp = null; const at = (name) => opt[o.indexOf(name) + 1];
      if (o.includes('EX')) exp = Date.now() + num(at('EX')) * 1000;
      if (o.includes('PX')) exp = Date.now() + num(at('PX'));
      if (o.includes('EXAT')) exp = num(at('EXAT')) * 1000;
      if (o.includes('PXAT')) exp = num(at('PXAT'));
      if (o.includes('KEEPTTL') && exists) exp = store.get(k).exp;
      const prev = live(k)?.v ?? null;
      store.set(k, { t: 'string', v: String(v), exp });
      r = o.includes('GET') ? prev : 'OK'; break;
    }
    case 'DEL': case 'UNLINK': r = a.reduce((n, k) => n + (live(k) ? (store.delete(k), 1) : 0), 0); break;
    case 'EXISTS': r = a.filter((k) => live(k)).length; break;
    case 'TTL': case 'PTTL': { const e = live(a[0]); r = !e ? -2 : !e.exp ? -1 : cmd === 'TTL' ? Math.ceil((e.exp - Date.now()) / 1000) : e.exp - Date.now(); break; }
    case 'EXPIRE': case 'PEXPIRE': { const e = live(a[0]); if (!e) { r = 0; break; } e.exp = Date.now() + num(a[1]) * (cmd === 'EXPIRE' ? 1000 : 1); r = 1; break; }
    case 'TYPE': r = live(a[0])?.t ?? 'none'; break;
    case 'INCR': case 'INCRBY': case 'DECR': {
      const by = cmd === 'INCR' ? 1 : cmd === 'DECR' ? -1 : num(a[1]); const e = live(a[0]);
      const n = (e ? num(e.v) : 0) + by; store.set(a[0], { t: 'string', v: String(n), exp: e?.exp ?? null }); r = n; break;
    }
    case 'HSET': { const e = live(a[0]) ?? { t: 'hash', v: new Map(), exp: null }; let added = 0; for (let i = 1; i < a.length; i += 2) { if (!e.v.has(a[i])) added++; e.v.set(a[i], String(a[i + 1])); } store.set(a[0], e); r = added; break; }
    case 'HGET': r = live(a[0])?.v.get(a[1]) ?? null; break;
    case 'HGETALL': { const e = live(a[0]); r = e ? [...e.v.entries()].flat() : []; break; }
    case 'HINCRBY': { const e = live(a[0]) ?? { t: 'hash', v: new Map(), exp: null }; const n = num(e.v.get(a[1]) ?? 0) + num(a[2]); e.v.set(a[1], String(n)); store.set(a[0], e); r = n; break; }
    case 'HDEL': { const e = live(a[0]); r = e ? a.slice(1).filter((f) => e.v.delete(f)).length : 0; break; }
    case 'ZADD': {
      const e = live(a[0]) ?? { t: 'zset', v: new Map(), exp: null }; let i = 1; const flags = new Set();
      while (i < a.length && ['NX', 'XX', 'GT', 'LT', 'CH', 'INCR'].includes(String(a[i]).toUpperCase())) flags.add(String(a[i++]).toUpperCase());
      let added = 0; for (; i < a.length; i += 2) { const s = num(a[i]); const mbr = String(a[i + 1]); const has = e.v.has(mbr); if ((flags.has('NX') && has) || (flags.has('XX') && !has)) continue; if (!has) added++; e.v.set(mbr, s); }
      store.set(a[0], e); r = added; break;
    }
    case 'ZCARD': r = live(a[0])?.v.size ?? 0; break;
    case 'ZSCORE': { const s = live(a[0])?.v.get(a[1]); r = s === undefined ? null : String(s); break; }
    case 'ZREMRANGEBYSCORE': {
      const e = live(a[0]); if (!e) { r = 0; break; }
      const lim = (x, lo) => (x === '-inf' ? -Infinity : x === '+inf' ? Infinity : String(x).startsWith('(') ? num(String(x).slice(1)) + (lo ? 1e-9 : -1e-9) : num(x));
      const lo = lim(a[1], true); const hi = lim(a[2], false); let n = 0;
      for (const [mbr, s] of [...e.v]) if (s >= lo && s <= hi) { e.v.delete(mbr); n++; }
      r = n; break;
    }
    case 'ZRANGE': {
      const e = live(a[0]); const o = a.slice(3).map((x) => String(x).toUpperCase());
      let items = e ? [...e.v.entries()].sort((x, y) => x[1] - y[1]) : [];
      if (o.includes('BYSCORE')) {
        const p = (x) => (x === '-inf' ? -Infinity : x === '+inf' ? Infinity : num(String(x).replace('(', '')));
        let lo = p(a[1]); let hi = p(a[2]); if (o.includes('REV')) [lo, hi] = [hi, lo];
        items = items.filter(([, s]) => s >= lo && s <= hi);
        if (o.includes('REV')) items.reverse();
        const li = o.indexOf('LIMIT'); if (li >= 0) items = items.slice(num(a[3 + li + 1]), num(a[3 + li + 1]) + num(a[3 + li + 2]));
      } else {
        if (o.includes('REV')) items.reverse();
        const len = items.length; let s = num(a[1]); let t = num(a[2]); if (s < 0) s += len; if (t < 0) t += len; items = items.slice(Math.max(0, s), t + 1);
      }
      r = o.includes('WITHSCORES') ? items.flatMap(([mbr, s]) => [mbr, String(s)]) : items.map(([mbr]) => mbr); break;
    }
    case 'SADD': { const e = live(a[0]) ?? { t: 'set', v: new Set(), exp: null }; let n = 0; for (const x of a.slice(1)) if (!e.v.has(String(x))) { e.v.add(String(x)); n++; } store.set(a[0], e); r = n; break; }
    case 'SREM': { const e = live(a[0]); r = e ? a.slice(1).filter((x) => e.v.delete(String(x))).length : 0; break; }
    case 'SMEMBERS': r = [...(live(a[0])?.v ?? [])]; break;
    case 'SCARD': r = live(a[0])?.v.size ?? 0; break;
    case 'LPUSH': case 'RPUSH': { const e = live(a[0]) ?? { t: 'list', v: [], exp: null }; for (const x of a.slice(1)) { if (cmd === 'LPUSH') e.v.unshift(String(x)); else e.v.push(String(x)); } store.set(a[0], e); r = e.v.length; break; }
    case 'LRANGE': { const v = live(a[0])?.v ?? []; let s = num(a[1]); let t = num(a[2]); if (s < 0) s += v.length; if (t < 0) t += v.length; r = v.slice(Math.max(0, s), t + 1); break; }
    case 'LLEN': r = live(a[0])?.v.length ?? 0; break;
    case 'LTRIM': { const e = live(a[0]); if (e) { let s = num(a[1]); let t = num(a[2]); if (s < 0) s += e.v.length; if (t < 0) t += e.v.length; e.v = e.v.slice(Math.max(0, s), t + 1); } r = 'OK'; break; }
    case 'KEYS': r = [...store.keys()].filter((k) => live(k) && glob(a[0]).test(k)); break;
    case 'SCAN': { const o = a.map((x) => String(x).toUpperCase()); const mi = o.indexOf('MATCH'); const re = mi >= 0 ? glob(a[mi + 1]) : /.*/; r = ['0', [...store.keys()].filter((k) => live(k) && re.test(k))]; break; }
    case 'EVAL': {
      const [script, nk, ...rest] = a; const keys = rest.slice(0, num(nk)); const argv = rest.slice(num(nk));
      if (/redis\.call\('GET', KEYS\[1\]\) == ARGV\[1\] then return redis\.call\('DEL', KEYS\[1\]\)/.test(script)) { const e = live(keys[0]); r = e && e.v === argv[0] ? (store.delete(keys[0]), 1) : 0; }
      else throw new Error('harness: unsupported EVAL script');
      break;
    }
    case 'FLUSHALL': store.clear(); r = 'OK'; break;
    default: throw new Error(`harness: unsupported command ${cmd}`);
  }
  if (writeCmds.has(cmd)) save();
  return r;
}

function encode(v) {
  if (typeof v === 'string') return v === 'OK' ? 'OK' : Buffer.from(v, 'utf8').toString('base64');
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8').toString('base64') : Array.isArray(x) ? encode(x) : x));
  return v;
}

async function respondKv(url, init) {
  // HARNESS_KV_DOWN=1 simulates an Upstash outage (every command fails).
  if (process.env.HARNESS_KV_DOWN === '1') return new Response(JSON.stringify({ error: 'harness: KV outage simulated' }), { status: 503 });
  const headers = new Headers(init?.headers ?? {});
  if (headers.get('authorization') !== `Bearer ${process.env.KV_REST_API_TOKEN}`) return new Response(JSON.stringify({ error: 'harness: bad token' }), { status: 401 });
  const b64 = (headers.get('upstash-encoding') ?? '').toLowerCase() === 'base64';
  const body = JSON.parse(typeof init?.body === 'string' ? init.body : await new Response(init?.body).text());
  const path = new URL(url).pathname;
  const run = (cmd) => { try { const r = exec(cmd); return { result: b64 ? encode(r) : r }; } catch (e) { return { error: String(e.message) }; } };
  // 2026-12-03: optional KV meter (commands + response bytes) for read-budget measurement.
  const meter = (n, text) => { if (process.env.HARNESS_KV_METER) appendFileSync(process.env.HARNESS_KV_METER, `${n} ${Buffer.byteLength(text)} ${Array.isArray(body[0]) ? body.map((c) => c[0]).join(',') : body[0]}\n`); return text; };
  if (path.endsWith('/pipeline') || path.endsWith('/multi-exec')) return new Response(meter(body.length, JSON.stringify(body.map(run))), { status: 200, headers: { 'content-type': 'application/json' } });
  const out = run(body);
  return new Response(meter(1, JSON.stringify(out)), { status: out.error ? 400 : 200, headers: { 'content-type': 'application/json' } });
}

// ---------------------------------------------------------------------------
// fetch interception
// ---------------------------------------------------------------------------
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith(KV_URL)) return respondKv(url, init);
  let host = '';
  try { host = new URL(url).hostname; } catch { /* relative */ }
  if (PROVIDER_HOSTS.some((h) => host === h || host.endsWith('.' + h))) {
    const res = respondProvider(url);
    if (PROVIDER_LOG) {
      const u = new URL(url);
      appendFileSync(PROVIDER_LOG, JSON.stringify({ t: new Date().toISOString(), pid: process.pid, host: u.hostname, path: u.pathname + u.search, status: res.status }) + '\n');
    }
    return res;
  }
  return realFetch(input, init);
};

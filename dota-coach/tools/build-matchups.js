// Builds data/matchups.json (hero-vs-hero and hero-with-hero results from public ranked matches, per bracket).
//
//   node tools/build-matchups.js --fetch <dir> [days=10]   downloads the matches in chunks (OpenDota explorer,
//                                                          public_matches, ranked All Pick), newest first
//   node tools/build-matchups.js <dir>                     counts them and writes data/matchups.json
//
// The explorer stops queries after ~15 s, so the matches are read in small id ranges and counted here.
// Node needs NODE_USE_ENV_PROXY=1 behind a proxy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMatchupIndex } from '../src/coach/matchups.js';
import { bracketModel, draftFeatures, DEFAULT_MODEL } from '../src/coach/winmodel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const heroes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/heroes.json'), 'utf8'));
const args = process.argv.slice(2);
const fetchMode = args[0] === '--fetch';
const dir = fetchMode ? args[1] : args[0];
if (!dir) {
  console.error('Bruk: node tools/build-matchups.js [--fetch] <mappe> [dager]');
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });
const explorer = async (sql) => {
  const res = await fetch(`https://api.opendota.com/api/explorer?sql=${encodeURIComponent(sql)}`, { signal: AbortSignal.timeout(120000) });
  const j = await res.json();
  if (!res.ok || j.err || !Array.isArray(j.rows)) throw new Error(j.err || `HTTP ${res.status}`);
  return j.rows;
};

const CHUNK = 400000; // match ids per query (~50 000 ranked matches)

if (fetchMode) {
  const days = Number(args[2]) || 10;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let state;
  try {
    state = JSON.parse(fs.readFileSync(path.join(dir, 'range.json'), 'utf8'));
  } catch {
    const [top] = await explorer('SELECT max(match_id) AS mx FROM public_matches');
    state = { maxId: Number(top.mx), next: Number(top.mx), newest: null, oldest: null, days };
  }
  const stopAt = (state.newest || Date.now() / 1000) - days * 86400;
  while (!state.oldest || state.oldest > stopAt) {
    const hi = state.next;
    const lo = hi - CHUNK;
    const f = path.join(dir, `m${hi}.json`);
    let rows = null;
    for (let attempt = 1; attempt <= 4 && !rows; attempt++) {
      try {
        rows = await explorer(
          `SELECT start_time, radiant_win, radiant_team, dire_team, avg_rank_tier FROM public_matches WHERE match_id > ${lo} AND match_id <= ${hi} AND lobby_type = 7 AND avg_rank_tier IS NOT NULL`,
        );
      } catch (err) {
        console.log(hi, 'forsøk', attempt, 'feilet:', err.message);
        await sleep(5000 * attempt);
      }
    }
    if (!rows) throw new Error('ga opp');
    const out = [];
    for (const r of rows) {
      if (r.radiant_team?.length !== 5 || r.dire_team?.length !== 5) continue;
      out.push([Math.floor(r.avg_rank_tier / 10), r.radiant_win ? 1 : 0, ...r.radiant_team, ...r.dire_team]);
      const t = Number(r.start_time);
      if (!state.newest || t > state.newest) state.newest = t;
      if (!state.oldest || t < state.oldest) state.oldest = t;
    }
    fs.writeFileSync(f, JSON.stringify(out));
    state.next = lo;
    fs.writeFileSync(path.join(dir, 'range.json'), JSON.stringify(state));
    console.log(hi, out.length, new Date(state.oldest * 1000).toISOString());
    await sleep(800);
  }
  process.exit(0);
}

// Count: t[i] = [games, wins] of hero i; g/w[i*N+j] = hero i against hero j; ag/aw[i*N+j] = hero i with ally j.
const ids = heroes.heroes.map((h) => h.id).sort((a, b) => a - b);
const N = ids.length;
const pos = new Map(ids.map((id, i) => [id, i]));

function readMatches(files) {
  const out = [];
  for (const f of files) {
    for (const row of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      const [b] = row;
      if (!(b >= 1 && b <= 8)) continue;
      const ten = row.slice(2, 12);
      if (ten.some((id) => !pos.has(id)) || new Set(ten).size !== 10) continue;
      out.push(row);
    }
  }
  return out;
}

function count(matches) {
  const brackets = {};
  const bracket = (b) =>
    (brackets[b] ||= { t: ids.map(() => [0, 0]), g: new Array(N * N).fill(0), w: new Array(N * N).fill(0), ag: new Array(N * N).fill(0), aw: new Array(N * N).fill(0) });
  for (const row of matches) {
    const [b, rw] = row;
    const rad = row.slice(2, 7).map((id) => pos.get(id));
    const dire = row.slice(7, 12).map((id) => pos.get(id));
    const d = bracket(b);
    for (const [team, foes, won] of [
      [rad, dire, rw],
      [dire, rad, 1 - rw],
    ]) {
      for (const i of team) {
        d.t[i][0]++;
        d.t[i][1] += won;
        for (const j of foes) {
          d.g[i * N + j]++;
          d.w[i * N + j] += won;
        }
        for (const j of team) {
          if (j === i) continue;
          d.ag[i * N + j]++;
          d.aw[i * N + j] += won;
        }
      }
    }
  }
  for (const d of Object.values(brackets)) d.matches = Math.round(d.t.reduce((s, x) => s + x[0], 0) / 10);
  return brackets;
}

// Newest files (highest match ids) are held out to check the model; the rest fit it.
const files = fs
  .readdirSync(dir)
  .filter((x) => /^m\d+\.json$/.test(x))
  .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
const cut = Math.floor(files.length * 0.7);
const fitMatches = readMatches(files.slice(0, cut));
const holdMatches = readMatches(files.slice(cut));
console.log(`Tilpasning: ${fitMatches.length} kamper, kontroll: ${holdMatches.length} kamper.`);

const fitIndex = buildMatchupIndex({ heroes: ids, brackets: count(fitMatches) });
const featuresOf = (rows) => {
  const X = [];
  const y = [];
  for (const row of rows) {
    const m = bracketModel(fitIndex, row[0]);
    const f = draftFeatures(m, row.slice(2, 7), row.slice(7, 12));
    X.push([1, f.counter, f.synergy, f.winrate]);
    y.push(row[1]);
  }
  return { X, y };
};
// The fit part is split again in time: features from the older 70 %, weights fitted on the next 30 % of
// matches the features have not seen (otherwise every match would vouch for itself).
const fitCut = Math.floor(fitMatches.length * 0.7);
const train = featuresOf(holdMatches.length ? fitMatches.slice(fitCut) : fitMatches);
const test = featuresOf(holdMatches);

function logistic(X, y, iters = 25) {
  const k = X[0].length;
  let b = new Array(k).fill(0);
  for (let it = 0; it < iters; it++) {
    const grad = new Array(k).fill(0);
    const H = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let n = 0; n < X.length; n++) {
      const x = X[n];
      const p = 1 / (1 + Math.exp(-x.reduce((s, v, i) => s + v * b[i], 0)));
      const wgt = p * (1 - p);
      for (let i = 0; i < k; i++) {
        grad[i] += (y[n] - p) * x[i];
        for (let j = 0; j < k; j++) H[i][j] += wgt * x[i] * x[j];
      }
    }
    for (let i = 0; i < k; i++) H[i][i] += 1e-6;
    b = b.map((v, i) => v + solve(H, grad)[i]);
  }
  return b;
}
function solve(A, v) {
  const n = v.length;
  const M = A.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// Side-neutral scores (no intercept: the app does not know which side you are on).
const scoresOf = (data, w) => data.X.map((x) => w.counter * x[1] + w.synergy * x[2] + w.winrate * x[3]);
function metrics(data, w) {
  const s = scoresOf(data, w);
  let ll = 0;
  s.forEach((v, n) => {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, 1 / (1 + Math.exp(-v))));
    ll -= data.y[n] ? Math.log(p) : Math.log(1 - p);
  });
  const order = s.map((v, n) => [v, data.y[n]]).sort((a, b) => a[0] - b[0]);
  let pos1 = 0;
  let rankSum = 0;
  order.forEach(([, yy], r) => {
    if (yy) {
      pos1++;
      rankSum += r + 1;
    }
  });
  const neg = order.length - pos1;
  const auc = pos1 && neg ? (rankSum - (pos1 * (pos1 + 1)) / 2) / (pos1 * neg) : 0.5;
  return { auc, logloss: ll / s.length, scores: s };
}

let model = null;
if (test.X.length && train.X.length) {
  const b = logistic(train.X, train.y);
  const fitted = { counter: b[1], synergy: b[2], winrate: b[3] };
  const base = metrics(test, DEFAULT_MODEL);
  const mine = metrics(test, fitted);
  const useFitted = mine.logloss <= base.logloss;
  const weights = useFitted ? fitted : DEFAULT_MODEL;
  const chosen = useFitted ? mine : base;
  // Letter grades: the share of real drafts (both sides) a draft beats.
  const edges = chosen.scores.flatMap((v) => [(1 / (1 + Math.exp(-v)) - 0.5) * 100, (1 / (1 + Math.exp(v)) - 0.5) * 100]).sort((a, b) => a - b);
  const q = (share) => edges[Math.min(edges.length - 1, Math.floor(share * edges.length))];
  const grades = [
    ['A+', 0.97],
    ['A', 0.92],
    ['A−', 0.85],
    ['B+', 0.75],
    ['B', 0.62],
    ['B−', 0.5],
    ['C+', 0.38],
    ['C', 0.25],
    ['C−', 0.15],
    ['D', 0.05],
  ].map(([g, s]) => [g, Math.round(q(s) * 10) / 10]);
  grades.push(['F', null]);
  model = {
    weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round(v * 10000) / 10000])),
    fitted: useFitted,
    auc: Math.round(chosen.auc * 1000) / 1000,
    logloss: Math.round(chosen.logloss * 10000) / 10000,
    baseline: { auc: Math.round(base.auc * 1000) / 1000, logloss: Math.round(base.logloss * 10000) / 10000 },
    coinflip: Math.round(Math.log(2) * 10000) / 10000,
    holdout: test.X.length,
    grades,
  };
  console.log('Modell:', JSON.stringify({ ...model, grades: undefined }), 'tilpasset:', JSON.stringify(fitted));
}

let range = {};
try {
  range = JSON.parse(fs.readFileSync(path.join(dir, 'range.json'), 'utf8'));
} catch {}
// The shipped numbers use every match.
const brackets = count([...fitMatches, ...holdMatches]);
const total = fitMatches.length + holdMatches.length;
const out = {
  source: 'OpenDota public_matches (rankede kamper)',
  patch: heroes.patch,
  from: range.oldest ? new Date(range.oldest * 1000).toISOString() : null,
  to: range.newest ? new Date(range.newest * 1000).toISOString() : null,
  matches: total,
  heroes: ids,
  model,
  brackets,
};
fs.writeFileSync(path.join(ROOT, 'data/matchups.json'), JSON.stringify(out));
console.log(`Skrev data/matchups.json: ${total} kamper, ${Object.keys(brackets).length} ranker.`);

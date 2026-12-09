// Draft win chance, in the spirit of dotapicks.com: three numbers from public ranked matches, each in percentage
// points from your side's point of view, weighted and put through a logistic curve.
//
//   counter  = the average edge of your heroes against theirs: how much more often a hero wins against another
//              hero than the two heroes' own win rates predict
//   synergy  = your team's average edge together (two heroes on the same team, against what their win rates
//              predict) minus theirs
//   winrate  = your heroes' average win rate minus theirs
// (dotapicks measures the edges from 50 %; measured against the expected result, the three inputs do not overlap,
// which fitted better on real matches and keeps every weight positive.)
//
// Every edge is multiplied by n / (n + 200), n = the games behind it, so a matchup seen in a handful of games
// counts for little. Brackets are paired (Herald–Guardian, Crusader–Archon, Legend–Ancient, Divine–Immortal) to
// have enough games. The weights are fitted on real matches by tools/build-matchups.js (stored in
// data/matchups.json under `model`); the defaults below are used until then.

export const DEFAULT_MODEL = { counter: 0.06, synergy: 0.05, winrate: 0.08 };
const SHRINK = 200;
// Letter grades: the minimum edge (win chance − 50, in points) for each letter. Replaced by the fitted ones.
export const DEFAULT_GRADES = [
  ['A+', 14.7],
  ['A', 11.1],
  ['A−', 8.2],
  ['B+', 5.4],
  ['B', 2.4],
  ['B−', 0],
  ['C+', -2.5],
  ['C', -5.4],
  ['C−', -8.3],
  ['D', -13],
  ['F', -Infinity],
];

export const BRACKET_GROUPS = { 1: [1, 2], 2: [1, 2], 3: [3, 4], 4: [3, 4], 5: [5, 6], 6: [5, 6], 7: [7, 8], 8: [7, 8] };
export const GROUP_NAMES = { 1: 'Herald–Guardian', 3: 'Crusader–Archon', 5: 'Legend–Ancient', 7: 'Divine–Immortal' };
export const groupName = (bracket) => GROUP_NAMES[(BRACKET_GROUPS[Number(bracket)] || [5])[0]];

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const shrink = (n) => n / (n + SHRINK);

// The numbers for one bracket group, cached per matchup index. `index` comes from buildMatchupIndex.
const cache = new WeakMap();
export function bracketModel(index, bracket) {
  if (!index) return null;
  const group = BRACKET_GROUPS[Number(bracket)] || [5, 6];
  let byGroup = cache.get(index);
  if (!byGroup) cache.set(index, (byGroup = new Map()));
  const key = group.join('-');
  if (byGroup.has(key)) return byGroup.get(key);
  const N = index.N;
  const parts = group.map((b) => index.brackets.get(b)).filter(Boolean);
  if (!parts.length) {
    // Fall back to every bracket there is.
    parts.push(...index.brackets.values());
  }
  const sum = (field) => {
    const out = new Float64Array(N * N);
    for (const d of parts) if (d[field]) for (let k = 0; k < N * N; k++) out[k] += d[field][k];
    return out;
  };
  const g = sum('g');
  const w = sum('w');
  const ag = parts.some((d) => d.ag) ? sum('ag') : null;
  const aw = ag ? sum('aw') : null;
  const t = index.ids.map((_, i) => parts.reduce((s, d) => [s[0] + (d.t[i]?.[0] || 0), s[1] + (d.t[i]?.[1] || 0)], [0, 0]));
  // Each hero's win rate as log-odds (shrunk towards 50 %), for the expected results.
  const lg = t.map(([games, wins]) => {
    const p = (wins + 50) / (games + 100);
    return Math.log(p / (1 - p));
  });
  const matches = parts.reduce((s, d) => s + (d.matches || 0), 0);
  const total = t.reduce((s, x) => s + x[0], 0) / 10 || 1;
  const m = {
    index,
    group,
    matches,
    hasSynergy: !!ag,
    weights: { ...DEFAULT_MODEL, ...(index.model?.weights || {}) },
    grades: index.model?.grades || DEFAULT_GRADES,
    // Hero i: { games, wr (0..1), pp (win rate − 50, shrunk), share (share of matches it is picked in) }
    hero(id) {
      const i = index.pos.get(Number(id));
      if (i === undefined) return null;
      const [games, wins] = t[i];
      return { games, wr: games ? wins / games : 0.5, pp: games ? (wins / games - 0.5) * 100 * shrink(games) : 0, share: games / total };
    },
    // Hero a against hero b: { games, wr, expected, edge }. The edge is how much more often a wins than the two
    // heroes' own win rates predict (points, shrunk), so a strong hero is not a "counter" to everyone.
    vs(a, b) {
      const i = index.pos.get(Number(a));
      const j = index.pos.get(Number(b));
      if (i === undefined || j === undefined || i === j) return null;
      const expected = sigmoid(lg[i] - lg[j]);
      const n = g[i * N + j];
      if (!n) return { games: 0, wr: null, expected, edge: 0 };
      const wr = w[i * N + j] / n;
      return { games: n, wr, expected, edge: (wr - expected) * 100 * shrink(n) };
    },
    // Hero a together with hero b: { games, wr, expected, edge } (null when the data has no synergy numbers).
    with(a, b) {
      if (!ag) return null;
      const i = index.pos.get(Number(a));
      const j = index.pos.get(Number(b));
      if (i === undefined || j === undefined || i === j) return null;
      const expected = sigmoid(lg[i] + lg[j]);
      const n = ag[i * N + j];
      if (!n) return { games: 0, wr: null, expected, edge: 0 };
      const wr = aw[i * N + j] / n;
      return { games: n, wr, expected, edge: (wr - expected) * 100 * shrink(n) };
    },
  };
  byGroup.set(key, m);
  return m;
}

const sum = (list) => list.reduce((s, x) => s + x, 0);
const pairsOf = (team) => {
  const out = [];
  for (let i = 0; i < team.length; i++) for (let j = i + 1; j < team.length; j++) out.push([team[i], team[j]]);
  return out;
};

// The three inputs for a draft (hero ids), from `us`'s side, in points. Averages over a full draft (25 enemy
// pairs, 10 ally pairs per team, 5 heroes): a hero not picked yet counts as average (0), so a half-finished draft
// says less than a full one.
export function draftFeatures(m, us, them) {
  const counter = sum(us.flatMap((a) => them.map((b) => m.vs(a, b)?.edge ?? 0))) / 25;
  const synOf = (team) => sum(pairsOf(team).map(([a, b]) => m.with(a, b)?.edge ?? 0)) / 10;
  const synergy = synOf(us) - synOf(them);
  const wrOf = (team) => sum(team.map((id) => m.hero(id)?.pp ?? 0)) / 5;
  const winrate = wrOf(us) - wrOf(them);
  return { counter, synergy, winrate };
}

// Win chance (0..1) of `us` against `them`, plus the inputs and their share of the log-odds.
export function winChance(m, us, them) {
  const f = draftFeatures(m, us, them);
  const w = m.weights;
  const x = { counter: w.counter * f.counter, synergy: w.synergy * f.synergy, winrate: w.winrate * f.winrate };
  return { p: sigmoid(x.counter + x.synergy + x.winrate), features: f, x, picked: us.length + them.length };
}

export function gradeOf(m, p) {
  const edge = (p - 0.5) * 100;
  return (m?.grades || DEFAULT_GRADES).find(([, min]) => edge >= (min ?? -Infinity))?.[0] || 'F';
}

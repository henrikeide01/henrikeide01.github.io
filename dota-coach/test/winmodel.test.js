// The draft win-chance model (src/coach/winmodel.js) and the suggestions built on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/settings.js';
import { buildMatchupIndex } from '../src/coach/matchups.js';
import { bracketModel, winChance, draftFeatures, gradeOf, groupName, DEFAULT_GRADES } from '../src/coach/winmodel.js';
import { suggestHeroes, suggestBans, draftWinChance } from '../src/coach/draft.js';

const heroList = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/heroes.json'), 'utf8')).heroes;
const H = (n) => heroList.find((h) => h.name === n);
const file = path.join(ROOT, 'data/matchups.json');
const shipped = fs.existsSync(file) ? buildMatchupIndex(JSON.parse(fs.readFileSync(file, 'utf8'))) : null;

// Four heroes, one bracket: hero 0 beats hero 2 (60 %), heroes 0 and 1 win 60 % together. All win 50 % overall.
function tiny() {
  const N = 4;
  const z = () => new Array(N * N).fill(0);
  const d = { t: [[10000, 5000], [10000, 5000], [10000, 5000], [10000, 5000]], g: z(), w: z(), ag: z(), aw: z() };
  const vs = (a, b, games, wins) => {
    d.g[a * N + b] = games;
    d.w[a * N + b] = wins;
    d.g[b * N + a] = games;
    d.w[b * N + a] = games - wins;
  };
  const together = (a, b, games, wins) => {
    d.ag[a * N + b] = d.ag[b * N + a] = games;
    d.aw[a * N + b] = d.aw[b * N + a] = wins;
  };
  vs(0, 2, 2000, 1200);
  vs(0, 3, 2000, 1000);
  vs(1, 2, 2000, 1000);
  together(0, 1, 2000, 1200);
  return buildMatchupIndex({ heroes: [11, 12, 13, 14], brackets: { 5: d } });
}

test('edges are measured against expectation and shrunk by n / (n + 200)', () => {
  const m = bracketModel(tiny(), 5);
  const e = m.vs(11, 13);
  assert.equal(e.games, 2000);
  assert.ok(Math.abs(e.edge - 10 * (2000 / 2200)) < 0.01, `edge ${e.edge}`);
  assert.ok(Math.abs(m.vs(13, 11).edge + e.edge) < 0.01, 'the other way round');
  assert.ok(m.with(11, 12).edge > 4, 'synergy above what two 50 % heroes predict');
  assert.equal(m.vs(11, 99), null);
  assert.equal(m.with(11, 11), null);
  assert.equal(groupName(5), 'Legend–Ancient');
  assert.equal(groupName(8), 'Divine–Immortal');
});

test('win chance: symmetric, grows with counters and synergy, average when nobody is picked', () => {
  const m = bracketModel(tiny(), 5);
  const a = winChance(m, [11, 12], [13, 14]);
  const b = winChance(m, [13, 14], [11, 12]);
  assert.ok(Math.abs(a.p + b.p - 1) < 1e-9);
  assert.ok(a.p > 0.5);
  assert.ok(a.features.counter > 0 && a.features.synergy > 0);
  assert.equal(winChance(m, [], []).p, 0.5);
  // A half-finished draft says less than a full one: missing heroes count as average.
  assert.ok(winChance(m, [11], [13]).p < winChance(m, [11, 12], [13]).p);
  assert.deepEqual(Object.keys(draftFeatures(m, [11], [13])), ['counter', 'synergy', 'winrate']);
  assert.equal(gradeOf(m, 0.5), 'B−');
  assert.equal(gradeOf(m, 0.2), 'F');
  assert.equal(gradeOf(null, 0.7), DEFAULT_GRADES[0][0]);
});

test('the shipped model is fitted on real matches and beats a coin flip', () => {
  if (!shipped) return;
  const model = shipped.model;
  assert.ok(model, 'model in data/matchups.json');
  for (const k of ['counter', 'synergy', 'winrate']) assert.ok(model.weights[k] > 0, `${k} weight positive`);
  assert.ok(model.auc > 0.55 && model.logloss < model.coinflip);
  assert.ok(model.holdout > 100000);
  assert.equal(model.grades.at(-1)[0], 'F');
  const m = bracketModel(shipped, 5);
  assert.ok(m.hasSynergy);
});

test('suggestions rank by win chance and explain every enemy and ally', () => {
  if (!shipped) return;
  const pub = { index: shipped, bracket: 5 };
  const enemies = ['antimage', 'pudge', 'lion'].map(H);
  const allies = ['axe', 'crystal_maiden'].map(H);
  const res = suggestHeroes({ heroes: heroList, pub, enemies, allies, role: 2, bracket: 5, kb: {} });
  assert.ok(res.picks.length >= 5);
  for (let i = 1; i < res.picks.length; i++) assert.ok(res.picks[i - 1].delta >= res.picks[i].delta, 'sorted by the change in win chance');
  const top = res.picks[0];
  assert.equal(top.vs.length, 3);
  assert.equal(top.with.length, 2);
  assert.ok(top.vs.every((v) => typeof v.edge === 'number' && v.games >= 0));
  assert.ok(Math.abs(top.parts.matchups + top.parts.synergy + top.parts.winrate - top.delta) < 1e-9);
  // Only heroes played in the role (their two main positions).
  assert.ok(res.picks.every((p) => p.positions.slice(0, 2).includes(2)));
  assert.ok(res.winChance && res.winChance.p > 0 && res.winChance.p < 1 && res.winChance.picked === 5);
  assert.equal(res.group, 'Legend–Ancient');
  // Taken heroes are never suggested.
  const taken = new Set([...enemies, ...allies].map((h) => h.name));
  assert.ok(res.picks.every((p) => !taken.has(p.name)));
  // A hero from your hero grid may be off-role, and is marked.
  const pool = suggestHeroes({ heroes: heroList, pub, enemies, allies, role: 2, bracket: 5, kb: {}, pool: new Set(['crystal_maiden', 'lich']), limit: 200 });
  assert.ok(pool.picks.find((p) => p.name === 'lich')?.mine);
  assert.equal(draftWinChance(pub, [], []), null);
});

test('bans: what the hero would add to the enemy, only heroes people pick', () => {
  if (!shipped) return;
  const pub = { index: shipped, bracket: 5 };
  const bans = suggestBans({ heroes: heroList, pub, allies: [H('axe')], role: 3, bracket: 5 });
  assert.equal(bans.length, 5);
  assert.ok(bans.every((b) => b.model && b.delta > 0 && b.share >= 0.015 && b.reasons.length));
  const name = bans[4].name;
  const plain = suggestBans({ heroes: heroList, pub, allies: [H('axe')], role: 3, bracket: 5, limit: 50 }).find((b) => b.name === name);
  const usual = suggestBans({ heroes: heroList, pub, allies: [H('axe')], role: 3, bracket: 5, usualBans: new Set([name]), limit: 50 }).find((b) => b.name === name);
  assert.ok(usual.reasons.includes('På ban-lista di'));
  assert.ok(usual.score > plain.score);
});

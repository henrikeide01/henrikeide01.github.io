// The player's hero pool from Dota's hero grid file, and how the draft uses it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../src/settings.js';
import { roleOfCategory, parseHeroGrid, findHeroGridFile, loadHeroPool } from '../src/coach/heropool.js';
import { suggestHeroes, suggestBans } from '../src/coach/draft.js';

const heroList = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/heroes.json'), 'utf8')).heroes;
const id = (n) => heroList.find((h) => h.name === n).id;

const grid = {
  version: 3,
  configs: [
    { config_name: 'Tom', categories: [{ category_name: 'Strength', hero_ids: [id('axe')] }] },
    {
      config_name: 'Min grid',
      categories: [
        { category_name: 'CARRY', x_position: 0, y_position: 0, width: 900, height: 80, hero_ids: [id('juggernaut'), id('phantom_assassin'), 99999] },
        { category_name: 'Offlane', hero_ids: [id('axe'), id('mars')] },
        { category_name: 'MID', hero_ids: [id('lina')] },
        { category_name: 'Bans', hero_ids: [id('meepo'), id('techies')] },
        { category_name: 'Strength', hero_ids: [id('pudge')] },
      ],
    },
  ],
};

test('category names map to positions; attribute rows and the rest are ignored', () => {
  assert.deepEqual(roleOfCategory('Carry'), [1]);
  assert.deepEqual(roleOfCategory('Pos 5'), [5]);
  assert.deepEqual(roleOfCategory('Supports'), [4, 5]);
  assert.deepEqual(roleOfCategory('Soft support'), [4]);
  assert.equal(roleOfCategory('BANS'), 'bans');
  assert.equal(roleOfCategory('Strength'), null);
  assert.equal(roleOfCategory('Agility'), null);
});

test('the config with the most role heroes is used; unknown ids are dropped', () => {
  const p = parseHeroGrid(grid, heroList);
  assert.equal(p.config, 'Min grid');
  assert.deepEqual(p.roles[1], ['juggernaut', 'phantom_assassin']);
  assert.deepEqual(p.roles[3], ['axe', 'mars']);
  assert.deepEqual(p.bans, ['meepo', 'techies']);
  assert.equal(parseHeroGrid({ configs: 'x' }, heroList), null);
  assert.equal(parseHeroGrid(null, heroList), null);
});

test('the newest hero_grid_config.json under Steam/userdata is found', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steam-'));
  const dir = path.join(root, 'userdata', '12345', '570', 'remote', 'cfg');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'hero_grid_config.json');
  fs.writeFileSync(file, JSON.stringify(grid));
  assert.equal(findHeroGridFile([path.join(root, 'nope'), root]), file);
  assert.equal(loadHeroPool(file, heroList).roles[2][0], 'lina');
  assert.equal(loadHeroPool(path.join(root, 'missing.json'), heroList), null);
});

test('own heroes get a bonus and a reason; usual bans are favoured', () => {
  const flat = new Map(heroList.map((h) => [h.name, { '5_pick': 1000, '5_win': 500 }]));
  const res = suggestHeroes({ heroes: heroList, stats: flat, role: 1, bracket: 5, kb: {}, pool: new Set(['juggernaut']) });
  const jug = res.picks.find((p) => p.name === 'juggernaut');
  assert.ok(jug.mine);
  assert.equal(jug.parts.pool, 2);
  assert.ok(jug.reasons.some((r) => r.text === 'En av dine heroer'));
  assert.equal(res.picks[0].name, 'juggernaut', 'with a flat meta the own hero comes first');
  const stats = new Map(heroList.map((h) => [h.name, { '5_pick': 2000, '5_win': h.name === 'invoker' ? 1150 : h.name === 'meepo' ? 1100 : 1000 }]));
  const bans = suggestBans({ heroes: heroList, stats, role: 2, bracket: 5, usualBans: new Set(['meepo']) });
  const meepo = bans.find((b) => b.name === 'meepo');
  assert.ok(meepo && meepo.reasons.includes('På ban-lista di'));
});

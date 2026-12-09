// Quick check that the app starts and the coach works. Run by the updater on freshly installed code
// (in a separate process); exits with code 0 when everything is fine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg) => {
  console.error(`Selvtest feilet: ${msg}`);
  process.exit(1);
};

// Files that are not imported below (browser code, the Electron main file, rollback) are at least
// syntax-checked, so a release can never break the UI or the «Angre» button unnoticed.
const toCheck = [path.join(root, 'overlay', 'main.cjs'), path.join(root, 'tools', 'rollback.js')];
for (const dir of ['public/js', 'overlay']) {
  for (const f of fs.readdirSync(path.join(root, dir))) if (/\.(c?js|mjs)$/.test(f)) toCheck.push(path.join(root, dir, f));
}
for (const file of new Set(toCheck)) {
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (check.status !== 0) fail(`${path.relative(root, file)}: ${(check.stderr || '').trim().split('\n').slice(0, 4).join(' ')}`);
}
// Inline module scripts in the HTML pages: check they still import what exists.
for (const page of ['public/index.html', 'public/overlay.html']) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  for (const m of html.matchAll(/(?:src|from)\s*=?\s*["'](\.?\/?js\/[^"']+)["']/g)) {
    if (!fs.existsSync(path.join(root, 'public', m[1].replace(/^\.\//, '')))) fail(`${page} viser til ${m[1]}, som ikke finnes`);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dotacoach-selftest-'));
try {
  await import('./setup.js');
  await import('./updater.js');
  await import('./vision/detect.js');
  await import('./vision/picks.js');
  await import('./vision/draftslots.js');
  const { startServer } = await import('./server.js');
  const srv = await startServer({ port: 0, quiet: true, noWarmup: true, noUpdate: true, matchesDir: tmp });
  const ok = srv.handleGsi({
    auth: { token: (await import('./settings.js')).loadSettings().token },
    map: { matchid: 'selftest', game_state: 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', clock_time: 300, game_time: 390, daytime: true },
    player: { team_name: 'radiant', gold: 500, gpm: 400, xpm: 400, last_hits: 30, deaths: 0 },
    hero: { name: 'npc_dota_hero_antimage', level: 6, alive: true, health_percent: 90, max_health: 900, xpos: 4000, ypos: -6000 },
    abilities: { ability0: { name: 'antimage_mana_break', level: 2 }, ability1: { name: 'antimage_blink', level: 2 }, ability2: { name: 'antimage_counterspell', level: 1 }, ability3: { name: 'antimage_mana_void', level: 0, ultimate: true } },
    items: { teleport0: { name: 'item_tpscroll' } },
    neutralitems: { team2: { player0: { current_madstone: 10, tier0: { tier: 0, trinket_choices: { choice0: { item_name: 'item_chipped_vest', item_level: 1 } }, enchantment_choices: { choice0: { item_name: 'item_enhancement_mystical', item_level: 1 } } } } } },
  });
  const state = srv.getState();
  if (!ok || !state || state.phase !== 'laning' || !state.hero) fail('coachen ga ingen gyldig tilstand');
  if (!state.skills?.neutral?.artifacts?.length) fail('rådene for nøytrale items mangler');
  // The counter knowledge base: items against a known lineup, for a carry.
  const { counterItems } = await import('./coach/counters.js');
  const { HERO_COUNTERS } = await import('../data/counters.js');
  const { ItemDb } = await import('./coach/items.js');
  const db = new ItemDb(JSON.parse(fs.readFileSync(path.join(root, 'data/items.json'), 'utf8')).items);
  const am = { name: 'antimage', dname: 'Anti-Mage', attr: 'agi', roles: ['Carry', 'Escape', 'Nuker'] };
  const vsPa = counterItems({ enemies: [{ name: 'phantom_assassin', dname: 'Phantom Assassin' }], hero: am, role: 1, db });
  if (Object.keys(HERO_COUNTERS).length < 100 || !vsPa.length) fail('kunnskapsbasen for counters mangler');
  // Matchups from public matches: the snapshot loads and gives numbers for a common pair.
  const { buildMatchupIndex, pairStats } = await import('./coach/matchups.js');
  const mu = buildMatchupIndex(JSON.parse(fs.readFileSync(path.join(root, 'data/matchups.json'), 'utf8')));
  if (!mu || mu.ids.length < 100 || !(pairStats(mu, 1, 44, 5)?.games > 0)) fail('matchup-dataene mangler');
  // The win-chance model: synergy numbers, fitted weights, and a sensible answer for a real draft.
  const { bracketModel, winChance } = await import('./coach/winmodel.js');
  const wm = bracketModel(mu, 5);
  const wc = wm && winChance(wm, [1, 2], [44, 5]);
  if (!wm?.hasSynergy || !mu.model?.weights || !(wc?.p > 0.05 && wc.p < 0.95)) fail('vinnersjanse-modellen mangler');
  for (const page of ['/', '/overlay.html', '/js/dashboard.js', '/api/status']) {
    const res = await fetch(`http://127.0.0.1:${srv.port}${page}`);
    if (!res.ok) fail(`${page} svarte ${res.status}`);
  }
  await srv.close();
} catch (err) {
  // The message goes last: the updater shows the last line of the output.
  console.error(err.stack);
  fail(err.message);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('Selvtest OK');
process.exit(0);

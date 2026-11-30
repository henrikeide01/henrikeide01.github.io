// The player's own hero pool from Dota's hero grid (Steam/userdata/<id>/570/remote/cfg/hero_grid_config.json):
// categories named after a role (Carry, Mid, Offlane, Support …) give the heroes he plays there, and a category
// named "Bans" his usual bans. Pick suggestions put these heroes first.
import fs from 'node:fs';
import path from 'node:path';

// Category name -> positions (or 'bans'). Attribute rows and anything else are ignored.
export function roleOfCategory(name) {
  const n = String(name || '').toLowerCase().trim();
  if (!n) return null;
  if (/\bban/.test(n)) return 'bans';
  if (/hard\s*sup|pos(ition)?\s*5|\b5\b/.test(n)) return [5];
  if (/soft\s*sup|roam|pos(ition)?\s*4|\b4\b/.test(n)) return [4];
  if (/sup/.test(n)) return [4, 5];
  if (/off|pos(ition)?\s*3|\b3\b/.test(n)) return [3];
  if (/mid|pos(ition)?\s*2|\b2\b/.test(n)) return [2];
  if (/carry|safe|pos(ition)?\s*1|\b1\b/.test(n)) return [1];
  return null;
}

// raw: the parsed hero_grid_config.json. heroes: [{ id, name }]. Returns
// { config, roles: { 1: [names], … }, bans: [names], count } for the config with the most role heroes, or null.
export function parseHeroGrid(raw, heroes) {
  const byId = new Map(heroes.map((h) => [Number(h.id), h.name]));
  let best = null;
  for (const cfg of Array.isArray(raw?.configs) ? raw.configs : []) {
    const roles = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    const bans = [];
    for (const cat of Array.isArray(cfg?.categories) ? cfg.categories : []) {
      const r = roleOfCategory(cat?.category_name);
      if (!r) continue;
      const names = (Array.isArray(cat.hero_ids) ? cat.hero_ids : []).map((id) => byId.get(Number(id))).filter(Boolean);
      if (r === 'bans') bans.push(...names);
      else for (const p of r) roles[p].push(...names);
    }
    for (const p of Object.keys(roles)) roles[p] = [...new Set(roles[p])];
    const count = Object.values(roles).reduce((s, l) => s + l.length, 0);
    if (count && (!best || count > best.count)) best = { config: String(cfg.config_name || ''), roles, bans: [...new Set(bans)], count };
  }
  return best;
}

// The newest hero_grid_config.json under the Steam folders.
export function findHeroGridFile(steamRoots) {
  let newest = null;
  for (const root of steamRoots) {
    const ud = path.join(root, 'userdata');
    let users = [];
    try {
      users = fs.readdirSync(ud);
    } catch {
      continue;
    }
    for (const u of users) {
      const f = path.join(ud, u, '570', 'remote', 'cfg', 'hero_grid_config.json');
      try {
        const st = fs.statSync(f);
        if (!newest || st.mtimeMs > newest.mtime) newest = { file: f, mtime: st.mtimeMs };
      } catch {}
    }
  }
  return newest?.file || null;
}

export function loadHeroPool(file, heroes) {
  if (!file) return null;
  try {
    const pool = parseHeroGrid(JSON.parse(fs.readFileSync(file, 'utf8')), heroes);
    return pool ? { ...pool, file } : null;
  } catch {
    return null;
  }
}

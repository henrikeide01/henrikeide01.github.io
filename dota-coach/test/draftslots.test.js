// The 7.42 draft screen: ten fixed slots, rank text over the portraits, grey portraits for heroes only looked at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftSlots, prepareDraftTemplates, detectDraftSlots } from '../src/vision/draftslots.js';

// Deterministic "hero pictures": soft colour blobs, different for every seed.
function hero(seed) {
  const w = 256;
  const h = 144;
  const data = new Uint8Array(w * h * 4);
  let s = seed * 9973 + 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const blobs = Array.from({ length: 6 }, () => ({ x: rnd() * w, y: rnd() * h, r: 20 + rnd() * 50, c: [rnd() * 255, rnd() * 255, rnd() * 255] }));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = [40, 40, 60];
      for (const b of blobs) if ((x - b.x) ** 2 + (y - b.y) ** 2 < b.r ** 2) c = b.c;
      const i = (y * w + x) * 4;
      data.set([c[0], c[1], c[2], 255], i);
    }
  }
  return { width: w, height: h, data, format: 'rgba' };
}

// Pastes `img` scaled into rect r of the screen; grey: desaturated (a hero only looked at).
function paste(screen, img, r, { grey = false } = {}) {
  for (let y = Math.floor(r.y); y < r.y + r.h; y++) {
    for (let x = Math.floor(r.x); x < r.x + r.w; x++) {
      const sx = Math.min(img.width - 1, Math.floor(((x - r.x) / r.w) * img.width));
      const sy = Math.min(img.height - 1, Math.floor(((y - r.y) / r.h) * img.height));
      const si = (sy * img.width + sx) * 4;
      let [cr, cg, cb] = img.data.slice(si, si + 3);
      if (grey) cr = cg = cb = (cr + cg + cb) / 3;
      screen.data.set([cr, cg, cb, 255], (y * screen.width + x) * 4);
    }
  }
}

test('draft slots: picked heroes are found under the rank text; grey and empty slots are not', () => {
  const heroes = Array.from({ length: 30 }, (_, i) => ({ name: `h${i}`, image: hero(i + 1) }));
  const templates = prepareDraftTemplates(heroes);
  const W = 1280;
  const H = 720;
  const screen = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(30), format: 'rgba' };
  const slots = draftSlots(W, H);
  assert.equal(slots.length, 10);
  const at = (side, slot) => slots.find((s) => s.side === side && s.slot === slot);
  paste(screen, heroes[4].image, at('left', 1));
  paste(screen, heroes[9].image, at('right', 3));
  paste(screen, heroes[12].image, at('left', 3), { grey: true });
  // The rank band across the lower part of every slot.
  for (const s of slots) for (let y = Math.floor(s.y + s.h * 0.65); y < s.y + s.h * 0.85; y++) for (let x = Math.floor(s.x); x < s.x + s.w; x++) screen.data.set([110, 60, 60, 255], (y * W + x) * 4);
  const r = detectDraftSlots(screen, templates);
  assert.deepEqual(r.heroes.map((h) => [h.name, h.side, h.slot]).sort(), [['h4', 'left', 1], ['h9', 'right', 3]]);
});

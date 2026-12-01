// The draft screen (patch 7.42): ten fixed portrait slots in the top bar, five left and five right of the clock,
// scaled with the screen height. A picked hero shows in colour; a hero a teammate is only looking at shows in grey,
// and an empty slot shows the rank. Each portrait has the player's rank written across its lower half and a small
// badge on the right, so only the upper middle of the portrait is compared with the hero pictures.
//
// Pure functions on { width, height, data, format } images (4 bytes per pixel, 'rgba' or 'bgra').

// Geometry measured on a 1280x720 screenshot of the 7.42 draft, as fractions of the screen height.
export const DRAFT_GEOMETRY = {
  first: 0.182, // centre of the innermost slot, from the screen centre
  pitch: 0.114, // distance between slot centres
  w: 0.108, // slot width
  h: 0.061, // slot height (from the top of the screen)
  // The compared part of a portrait (fractions of the slot): above the rank, away from the slanted edges.
  region: { x0: 0.2, x1: 0.8, y0: 0.12, y1: 0.58 },
};

const CH = { rgba: [0, 1, 2], bgra: [2, 1, 0] };

// The ten slot rectangles for a screen: [{ side, slot, x, y, w, h }], slot 0 = leftmost of its side.
export function draftSlots(width, height, g = DRAFT_GEOMETRY) {
  const out = [];
  for (const side of ['left', 'right']) {
    for (let k = 0; k < 5; k++) {
      const off = (g.first + (side === 'left' ? 4 - k : k) * g.pitch) * height;
      const cx = side === 'left' ? width / 2 - off : width / 2 + off;
      out.push({ side, slot: k, x: cx - (g.w * height) / 2, y: 0, w: g.w * height, h: g.h * height });
    }
  }
  return out;
}

// Bilinear sample of one channel set; returns [r, g, b].
function sample(img, x, y) {
  const [ri, gi, bi] = CH[img.format] || CH.rgba;
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(y)));
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  const d = img.data;
  const px = (xx, yy, c) => d[(yy * img.width + xx) * 4 + c];
  const mix = (c) => (px(x0, y0, c) * (1 - fx) + px(x1, y0, c) * fx) * (1 - fy) + (px(x0, y1, c) * (1 - fx) + px(x1, y1, c) * fx) * fy;
  return [mix(ri), mix(gi), mix(bi)];
}

// The compared region of a rectangle as a normalised colour vector (zero mean, unit length), plus its saturation
// and contrast. gw x gh sample points.
const GW = 24;
const GH = 12;
// Zero mean, unit length (in place); returns the standard deviation before.
function normalise(v) {
  let mean = 0;
  for (const x of v) mean += x;
  mean /= v.length;
  let ss = 0;
  for (let k = 0; k < v.length; k++) {
    v[k] -= mean;
    ss += v[k] * v[k];
  }
  const norm = Math.sqrt(ss) || 1;
  for (let k = 0; k < v.length; k++) v[k] /= norm;
  return Math.sqrt(ss / v.length);
}

// Colour and brightness of the region: colour tells the hero's palette, brightness its shapes (a blue glow and a
// blue face have the same colours but not the same shapes).
function regionVector(img, rx, ry, rw, rh) {
  const v = new Float32Array(GW * GH * 3);
  const l = new Float32Array(GW * GH);
  let sat = 0;
  let i = 0;
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const [r, g, b] = sample(img, rx + ((gx + 0.5) / GW) * rw, ry + ((gy + 0.5) / GH) * rh);
      l[i / 3] = 0.299 * r + 0.587 * g + 0.114 * b;
      v[i++] = r;
      v[i++] = g;
      v[i++] = b;
      sat += Math.max(r, g, b) - Math.min(r, g, b);
    }
  }
  const contrast = normalise(v);
  normalise(l);
  return { v, l, sat: sat / (GW * GH), contrast };
}

// templates: [{ name, image }] (the official hero pictures, 256x144). Precomputes the compared region of every hero.
export function prepareDraftTemplates(heroes, g = DRAFT_GEOMETRY) {
  const r = g.region;
  return heroes.map((h) => ({ name: h.name, ...regionVector(h.image, r.x0 * h.image.width, r.y0 * h.image.height, (r.x1 - r.x0) * h.image.width, (r.y1 - r.y0) * h.image.height) }));
}

const dot = (a, b) => {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += a[k] * b[k];
  return s;
};

export const DRAFT_DEFAULTS = {
  minSat: 28, // mean colour saturation (0..255) of a picked portrait; grey (only looked at) and empty slots are lower
  minContrast: 18,
  minScore: 0.6, // NCC of the best hero
  minLead: 0.06, // ... and how far ahead of the second best
  scales: [0.8, 0.9, 1, 1.1, 1.2, 1.3],
  shifts: [-0.1, -0.05, 0, 0.05, 0.1],
  shiftsY: [-0.06, 0, 0.06],
  refine: 4, // heroes per slot that get the fine framing steps
};

// Classifies the ten draft slots. Returns { heroes: [{ name, side, slot, score, lead, x, y, w, h }], slots: [...] }
// where slots has what was seen in every slot (for the debug output).
export function detectDraftSlots(screen, templates, opts = {}) {
  const o = { ...DRAFT_DEFAULTS, ...opts };
  const g = o.geometry || DRAFT_GEOMETRY;
  const r = g.region;
  const heroes = [];
  const seen = [];
  for (const s of draftSlots(screen.width, screen.height, g)) {
    // The compared region of the slot framed one way (null when the slot is grey, empty or flat).
    const frame = (scale, dx, dy) => {
      const w = s.w * scale;
      const h = s.h * scale;
      const x = s.x + s.w / 2 - w / 2 + dx * s.w;
      const y = s.y + dy * s.h;
      const reg = regionVector(screen, x + r.x0 * w, y + r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
      return reg.sat < o.minSat || reg.contrast < o.minContrast ? null : { reg, x, y, w, h, scale, dx, dy };
    };
    const score = (reg, t) => 0.5 * dot(reg.v, t.v) + 0.5 * dot(reg.l, t.l);
    // Coarse: every hero against a grid of framings (some heroes' portraits are framed tighter or looser in the
    // draft than in the hero picture), keeping each hero's best framing.
    const perHero = new Map();
    for (const scale of o.scales) {
      for (const dx of o.shifts) {
        for (const dy of o.shiftsY) {
          const f = frame(scale, dx, dy);
          if (!f) continue;
          for (const t of templates) {
            const sc = score(f.reg, t);
            const cur = perHero.get(t.name);
            if (!cur || sc > cur.score) perHero.set(t.name, { t, score: sc, f });
          }
        }
      }
    }
    // Fine: the few best heroes each get small steps around their own best framing.
    const ranked = [...perHero.values()].sort((a, b) => b.score - a.score);
    for (const c of ranked.slice(0, o.refine)) {
      const f0 = c.f;
      for (const ds of [-0.05, 0, 0.05]) {
        for (const ex of [-0.025, 0, 0.025]) {
          for (const ey of [-0.03, 0, 0.03]) {
            if (!ds && !ex && !ey) continue;
            const f = frame(f0.scale + ds, f0.dx + ex, f0.dy + ey);
            if (!f) continue;
            const sc = score(f.reg, c.t);
            if (sc > c.score) Object.assign(c, { score: sc, f });
          }
        }
      }
    }
    ranked.sort((a, b) => b.score - a.score);
    const best = ranked[0] ? { name: ranked[0].t.name, score: ranked[0].score, lead: ranked[0].score - (ranked[1]?.score ?? -1), sat: ranked[0].f.reg.sat, ...ranked[0].f } : null;
    const entry = { side: s.side, slot: s.slot, ...(best ? { name: best.name, score: +best.score.toFixed(3), lead: +best.lead.toFixed(3), sat: Math.round(best.sat) } : { empty: true }) };
    seen.push(entry);
    if (best && best.score >= o.minScore && best.lead >= o.minLead) heroes.push({ name: best.name, side: s.side, slot: s.slot, score: best.score, lead: best.lead, x: best.x, y: best.y, w: best.w, h: best.h });
  }
  return { heroes, slots: seen, width: screen.width, height: screen.height };
}

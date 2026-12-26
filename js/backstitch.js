// Backstitch outlines: straight stitches from hole to hole, drawn as lines on the chart.
// Pure functions, no DOM, so they can be unit tested.
//
// Holes are the grid corners: (0,0) to (W,H) for a W×H chart. A line is made of
// unit segments, each joining a hole to a neighbouring hole:
//   dir 0: (x,y) → (x+1,y)     along the top of a square
//   dir 1: (x,y) → (x,y+1)     down the left of a square
//   dir 2: (x,y) → (x+1,y+1)   diagonal, down-right
//   dir 3: (x,y) → (x-1,y+1)   diagonal, down-left
// A segment's key is ((y·(W+1) + x)·4 + dir).
//
// Settings (saved with the chart, shared by all three Aida counts):
//   { on: boolean, level: 0–100, thread: DMC number,
//     strokes: [{ type: "draw" | "erase", pts: [fx, fy, …], r?: number }] }
// level 0 = outline only (around the subject); higher levels add detail lines
// where colours change. Off hides every line but keeps the settings.
// Stroke points are fractions of the chart's width and height (0–1), so the
// user's own lines land in the same place on every count and survive remakes.

import { DMC } from "./dmc.js";
import { rgbToLab, deltaE2000 } from "./color.js";
import { EMPTY } from "./palette.js";
import { CM_PER_INCH } from "./sizing.js";

/** Threads offered for backstitch (DMC numbers). */
export const BACKSTITCH_THREADS = ["310", "3371", "3799", "838", "3781", "939", "902", "895", "B5200"];
export const BACKSTITCH_STRANDS = 1;

export const DEFAULT_SETTINGS = Object.freeze({ on: false, level: 30, thread: "310", strokes: [] });

/** Fill in any missing settings (older saved charts have none). */
export function normaliseSettings(s) {
  return {
    on: s?.on === true,
    level: Number.isFinite(s?.level) ? Math.min(100, Math.max(0, s.level)) : 30,
    thread: BACKSTITCH_THREADS.includes(s?.thread) || DMC.some((d) => d[0] === s?.thread) ? s.thread : "310",
    strokes: Array.isArray(s?.strokes) ? s.strokes : [],
  };
}

export const segKey = (W, x, y, dir) => ((y * (W + 1) + x) * 4 + dir);

/** [x0, y0, x1, y1] for a segment key. */
export function segEnds(W, key) {
  const dir = key & 3;
  const h = key >>> 2;
  const x = h % (W + 1), y = Math.floor(h / (W + 1));
  if (dir === 0) return [x, y, x + 1, y];
  if (dir === 1) return [x, y, x, y + 1];
  if (dir === 2) return [x, y, x + 1, y + 1];
  return [x, y, x - 1, y + 1];
}

/** Key for the unit segment joining two neighbouring holes, or -1. */
export function keyBetween(W, H, ax, ay, bx, by) {
  if (by < ay || (by === ay && bx < ax)) [ax, ay, bx, by] = [bx, by, ax, ay];
  const dx = bx - ax, dy = by - ay;
  if (ax < 0 || ay < 0 || bx < 0 || by < 0 || ax > W || bx > W || by > H) return -1;
  if (dy === 0 && dx === 1) return segKey(W, ax, ay, 0);
  if (dy === 1 && dx === 0) return segKey(W, ax, ay, 1);
  if (dy === 1 && dx === 1) return segKey(W, ax, ay, 2);
  if (dy === 1 && dx === -1) return segKey(W, ax, ay, 3);
  return -1;
}

// --- Automatic lines -----------------------------------------------------------

/**
 * Colour difference (ΔE2000) above which an edge between two colours gets a
 * line, from the slider: level 1 → 55 (only the strongest), 100 → 10 (lots).
 * Level 0 means no detail lines at all (outline only).
 */
export function detailThreshold(level) {
  if (level <= 0) return Infinity;
  return 55 - ((Math.min(100, level) - 1) / 99) * 45;
}

/**
 * Lines along the edges between squares.
 * - Outline (always): between stitched squares and fabric, and along the
 *   chart's edge where the subject touches it (only when some of the chart is fabric).
 * - Details (level > 0): also between stitched squares whose colours differ a lot.
 * @returns {Set<number>} segment keys
 */
export function autoSegments(pattern, level) {
  const out = new Set();
  const { width: W, height: H, grid, palette } = pattern;
  let hasFabric = false;
  for (let i = 0; i < grid.length; i++) if (grid[i] === EMPTY) { hasFabric = true; break; }

  const labs = palette.map((p) => rgbToLab(...p.rgb));
  const T = detailThreshold(level);
  const diffCache = new Map();
  const differs = (a, b) => {
    const k = a < b ? a * 65536 + b : b * 65536 + a;
    let d = diffCache.get(k);
    if (d === undefined) { d = deltaE2000(labs[a], labs[b]) > T; diffCache.set(k, d); }
    return d;
  };
  const edge = (a, b) => {
    if (a === b) return false;
    if (a === EMPTY || b === EMPTY) return true;
    return T !== Infinity && differs(a, b);
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = grid[y * W + x];
      // Edge to the right neighbour: vertical segment at x+1.
      if (x + 1 < W) { if (edge(v, grid[y * W + x + 1])) out.add(segKey(W, x + 1, y, 1)); }
      else if (hasFabric && v !== EMPTY) out.add(segKey(W, W, y, 1));
      // Edge to the neighbour below: horizontal segment at y+1.
      if (y + 1 < H) { if (edge(v, grid[(y + 1) * W + x])) out.add(segKey(W, x, y + 1, 0)); }
      else if (hasFabric && v !== EMPTY) out.add(segKey(W, x, H, 0));
      // Top and left chart edges.
      if (hasFabric && v !== EMPTY) {
        if (x === 0) out.add(segKey(W, 0, y, 1));
        if (y === 0) out.add(segKey(W, x, 0, 0));
      }
    }
  }
  return out;
}

/** Segments meeting at each hole: Map<holeIndex, key[]> */
function holeIndex(W, segs) {
  const at = new Map();
  const add = (h, k) => { const a = at.get(h); if (a) a.push(k); else at.set(h, [k]); };
  for (const k of segs) {
    const [x0, y0, x1, y1] = segEnds(W, k);
    add(y0 * (W + 1) + x0, k);
    add(y1 * (W + 1) + x1, k);
  }
  return at;
}

/**
 * Turn stair-steps into diagonals: where exactly two segments meet at a hole
 * and form a right-angle corner of one square, replace them with that square's
 * diagonal. Repeats until nothing changes.
 */
export function smoothCorners(segs, W, H) {
  const out = new Set(segs);
  for (let pass = 0; pass < 3; pass++) {
    const at = holeIndex(W, out);
    let changed = false;
    for (const [h, keys] of at) {
      if (keys.length !== 2 || !keys.every((k) => out.has(k))) continue;
      const hx = h % (W + 1), hy = Math.floor(h / (W + 1));
      // Each segment's far end from this hole.
      const ends = keys.map((k) => {
        const [x0, y0, x1, y1] = segEnds(W, k);
        return x0 === hx && y0 === hy ? [x1, y1] : [x0, y0];
      });
      const [a, b] = ends;
      // A corner: one end differs only in x, the other only in y, both by 1.
      const isCorner =
        (a[1] === hy && b[0] === hx && Math.abs(a[0] - hx) === 1 && Math.abs(b[1] - hy) === 1) ||
        (b[1] === hy && a[0] === hx && Math.abs(b[0] - hx) === 1 && Math.abs(a[1] - hy) === 1);
      if (!isCorner) continue;
      const diag = keyBetween(W, H, a[0], a[1], b[0], b[1]);
      if (diag < 0) continue;
      // Leave boxes alone: if the square's other two sides are lines too,
      // this corner is part of a closed square, not a stair-step.
      const ox = a[0] + b[0] - hx, oy = a[1] + b[1] - hy;
      if (out.has(keyBetween(W, H, ox, oy, a[0], a[1])) && out.has(keyBetween(W, H, ox, oy, b[0], b[1]))) continue;
      // Leave the corner alone if the far ends are corners too (a 1×1 box or a
      // tight zig-zag): only smooth where the line runs on in both directions.
      const degA = (at.get(a[1] * (W + 1) + a[0]) || []).length;
      const degB = (at.get(b[1] * (W + 1) + b[0]) || []).length;
      if (degA < 2 || degB < 2) continue;
      out.delete(keys[0]);
      out.delete(keys[1]);
      out.add(diag);
      changed = true;
      // Update the index for the far ends so later corners see the change.
      at.set(h, []);
    }
    if (!changed) break;
  }
  return out;
}

/** Drop lines made of fewer than `min` connected segments (specks of noise). */
export function removeShort(segs, W, min) {
  if (min <= 1) return new Set(segs);
  const at = holeIndex(W, segs);
  const seen = new Set();
  const out = new Set();
  for (const start of segs) {
    if (seen.has(start)) continue;
    const comp = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const k = stack.pop();
      comp.push(k);
      const [x0, y0, x1, y1] = segEnds(W, k);
      for (const h of [y0 * (W + 1) + x0, y1 * (W + 1) + x1]) {
        for (const n of at.get(h) || []) if (!seen.has(n)) { seen.add(n); stack.push(n); }
      }
    }
    if (comp.length >= min) for (const k of comp) out.add(k);
  }
  return out;
}

// --- The user's own lines ------------------------------------------------------

/** Holes from (ax,ay) to (bx,by), one neighbouring step at a time. */
export function holeSteps(ax, ay, bx, by) {
  const pts = [[ax, ay]];
  let x = ax, y = ay;
  while (x !== bx || y !== by) {
    const dx = bx - x, dy = by - y;
    // Step diagonally while both directions remain, as far as the line's slope allows.
    const ax2 = Math.abs(dx), ay2 = Math.abs(dy);
    if (ax2 && ay2 && Math.min(ax2, ay2) * 2 >= Math.max(ax2, ay2)) { x += Math.sign(dx); y += Math.sign(dy); }
    else if (ax2 >= ay2) x += Math.sign(dx);
    else y += Math.sign(dy);
    pts.push([x, y]);
  }
  return pts;
}

/** Apply "draw" and "erase" strokes, in order, to a set of segments. */
export function applyStrokes(segs, strokes, W, H) {
  const out = new Set(segs);
  for (const s of strokes) {
    const p = s.pts || [];
    if (s.type === "draw") {
      let prev = null;
      for (let i = 0; i + 1 < p.length; i += 2) {
        const hx = Math.min(W, Math.max(0, Math.round(p[i] * W)));
        const hy = Math.min(H, Math.max(0, Math.round(p[i + 1] * H)));
        if (prev && (prev[0] !== hx || prev[1] !== hy)) {
          const steps = holeSteps(prev[0], prev[1], hx, hy);
          for (let j = 1; j < steps.length; j++) {
            const k = keyBetween(W, H, steps[j - 1][0], steps[j - 1][1], steps[j][0], steps[j][1]);
            if (k >= 0) out.add(k);
          }
        }
        prev = [hx, hy];
      }
    } else if (s.type === "erase") {
      const r = Math.max(0.5, (s.r ?? 0.01) * W); // radius in squares
      const pts = [];
      for (let i = 0; i + 1 < p.length; i += 2) pts.push([p[i] * W, p[i + 1] * H]);
      // Fill gaps between stroke points so fast swipes still erase everything.
      const dense = [];
      for (let i = 0; i < pts.length; i++) {
        if (i > 0) {
          const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
          const n = Math.ceil(Math.hypot(bx - ax, by - ay) / (r / 2));
          for (let t = 1; t < n; t++) dense.push([ax + ((bx - ax) * t) / n, ay + ((by - ay) * t) / n]);
        }
        dense.push(pts[i]);
      }
      for (const k of [...out]) {
        const [x0, y0, x1, y1] = segEnds(W, k);
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        if (dense.some(([px, py]) => (px - mx) ** 2 + (py - my) ** 2 <= r * r)) out.delete(k);
      }
    }
  }
  return out;
}

// --- Putting it together ---------------------------------------------------------

/** Length of the lines, in squares (a diagonal is √2). */
export function lineUnits(keys) {
  let u = 0;
  for (const k of keys) u += (k & 3) >= 2 ? Math.SQRT2 : 1;
  return u;
}

export function threadInfo(dmc) {
  const d = DMC.find((t) => t[0] === dmc) || DMC.find((t) => t[0] === "310");
  return { dmc: d[0], name: d[1], rgb: [d[2], d[3], d[4]] };
}

/**
 * The backstitch for one chart, or null when there is none.
 * @returns {{thread:{dmc,name,rgb}, strands:number, keys:Uint32Array, units:number}|null}
 */
export function buildBackstitch(pattern, settings) {
  const s = normaliseSettings(settings);
  if (!s.on) return null;
  const { width: W, height: H } = pattern;
  let segs = autoSegments(pattern, s.level);
  if (segs.size) segs = removeShort(smoothCorners(segs, W, H), W, s.level > 0 ? 3 : 1);
  segs = applyStrokes(segs, s.strokes, W, H);
  if (!segs.size) return null;
  const keys = Uint32Array.from(segs).sort();
  return { thread: threadInfo(s.thread), strands: BACKSTITCH_STRANDS, keys, units: lineUnits(keys) };
}

/** Length of backstitch line in cm for an Aida count. */
export function lineLengthCm(units, count) {
  return (units / count) * CM_PER_INCH;
}

/**
 * Approximate skeins for backstitch. Each stitch goes forward one length on
 * top and two along the back, plus tails.
 */
export function backstitchSkeins(units, count, strands = BACKSTITCH_STRANDS) {
  if (units <= 0) return 0;
  const threadCm = lineLengthCm(units, count) * 3 * 1.3 * strands;
  return Math.max(1, Math.ceil(threadCm / (800 * 6)));
}

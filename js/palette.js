// Turn a grid of averaged colours into a DMC thread pattern.

import { DMC } from "./dmc.js";
import { rgbToLab, deltaE2000 } from "./color.js";
import { kmeansLab } from "./quantize.js";
import { SYMBOLS } from "./symbols.js";

/** Grid value for a cell left as unstitched fabric. Not in the palette or the counts. */
export const EMPTY = 0xffff;

const DMC_LAB = DMC.map(([, , r, g, b]) => rgbToLab(r, g, b));

/** Index into DMC of the closest thread to a Lab colour (CIEDE2000). */
export function nearestDmc(lab, candidates = null) {
  let best = -1, bestD = Infinity;
  const list = candidates ?? DMC_LAB.keys();
  for (const i of list) {
    const d = deltaE2000(lab, DMC_LAB[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function cellsToLab(rgb) {
  const n = rgb.length / 3;
  const labs = new Float32Array(n * 3);
  const cache = new Map();
  for (let i = 0; i < n; i++) {
    const key = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2];
    let lab = cache.get(key);
    if (!lab) { lab = rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]); cache.set(key, lab); }
    labs.set(lab, i * 3);
  }
  return labs;
}

/** Only the cells that will be stitched. */
function stitchedCells(rgb, empty) {
  if (!empty) return rgb;
  const out = [];
  for (let i = 0; i < empty.length; i++) {
    if (!empty[i]) out.push(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  }
  return Uint8Array.from(out);
}

/**
 * Pick up to maxColors DMC threads that best represent the picture.
 * @param {Uint8Array} rgb cell colours (n*3)
 * @param {Uint8Array|null} empty 1 for cells left as fabric (ignored)
 * @returns {number[]} DMC indices, no duplicates
 */
export function choosePalette(rgb, maxColors, empty = null) {
  const labs = cellsToLab(stitchedCells(rgb, empty));
  if (!labs.length) return [];
  // Ask for a few extra clusters: some will snap to the same thread.
  const centroids = kmeansLab(labs, Math.min(maxColors + 4, 64));
  const picked = [];
  for (let c = 0; c < centroids.length / 3; c++) {
    const idx = nearestDmc([centroids[c * 3], centroids[c * 3 + 1], centroids[c * 3 + 2]]);
    if (!picked.includes(idx)) picked.push(idx);
  }
  if (picked.length <= maxColors) return picked;

  // Too many: keep the threads that cover the most cells.
  const usage = new Map(picked.map((i) => [i, 0]));
  const seen = new Map();
  for (let i = 0; i < labs.length; i += 3) {
    const key = `${labs[i]},${labs[i + 1]},${labs[i + 2]}`;
    let idx = seen.get(key);
    if (idx === undefined) {
      idx = nearestDmc([labs[i], labs[i + 1], labs[i + 2]], picked);
      seen.set(key, idx);
    }
    usage.set(idx, usage.get(idx) + 1);
  }
  return picked.sort((a, b) => usage.get(b) - usage.get(a)).slice(0, maxColors);
}

/**
 * Replace stitches that touch no stitch of their own colour with the most common neighbour.
 * Fabric (EMPTY) counts as a colour too: a lone stitch in the background is
 * removed, and a lone fabric hole in the subject is filled.
 */
export function removeStrays(grid, w, h) {
  const out = grid.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = grid[y * w + x];
      const same =
        (x > 0 && grid[y * w + x - 1] === v) ||
        (x < w - 1 && grid[y * w + x + 1] === v) ||
        (y > 0 && grid[(y - 1) * w + x] === v) ||
        (y < h - 1 && grid[(y + 1) * w + x] === v);
      if (same) continue;
      const tally = new Map();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = grid[ny * w + nx];
          tally.set(n, (tally.get(n) || 0) + 1);
        }
      }
      let best = v, bestN = 0;
      for (const [n, c] of tally) if (c > bestN) { best = n; bestN = c; }
      out[y * w + x] = best;
    }
  }
  return out;
}

/**
 * Map every cell to the nearest thread in the palette.
 * @returns {{width:number,height:number,grid:Uint16Array,
 *   palette:{dmc:string,name:string,rgb:number[],count:number,symbol:string}[]}}
 *   grid values index into palette, which is sorted most-used first;
 *   EMPTY marks a cell left as unstitched fabric.
 */
export function buildPattern(rgb, w, h, dmcIndices, { cleanup = true, empty = null } = {}) {
  const n = w * h;
  let grid = new Uint16Array(n);
  const cache = new Map();
  for (let i = 0; i < n; i++) {
    if (empty?.[i] || !dmcIndices.length) { grid[i] = EMPTY; continue; }
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const key = (r << 16) | (g << 8) | b;
    let p = cache.get(key);
    if (p === undefined) {
      const dmcIdx = nearestDmc(rgbToLab(r, g, b), dmcIndices);
      p = dmcIndices.indexOf(dmcIdx);
      cache.set(key, p);
    }
    grid[i] = p;
  }
  if (cleanup) grid = removeStrays(grid, w, h);

  // Count usage, drop unused threads, sort most-used first.
  const counts = new Array(dmcIndices.length).fill(0);
  for (let i = 0; i < n; i++) if (grid[i] !== EMPTY) counts[grid[i]]++;
  const order = dmcIndices
    .map((_, i) => i)
    .filter((i) => counts[i] > 0)
    .sort((a, b) => counts[b] - counts[a]);
  const remap = new Map(order.map((oldI, newI) => [oldI, newI]));
  for (let i = 0; i < n; i++) if (grid[i] !== EMPTY) grid[i] = remap.get(grid[i]);

  const palette = order.map((oldI, newI) => {
    const [dmc, name, r, g, b] = DMC[dmcIndices[oldI]];
    return { dmc, name, rgb: [r, g, b], count: counts[oldI], symbol: SYMBOLS[newI % SYMBOLS.length] };
  });
  return { width: w, height: h, grid, palette };
}

/** Number of stitched cells (fabric cells are not stitches). */
export function stitchCount(pattern) {
  return pattern.palette.reduce((sum, p) => sum + p.count, 0);
}

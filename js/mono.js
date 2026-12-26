// Black & white charts: dark parts are stitched in black, light parts are left
// as plain (white) fabric. Pure functions, no DOM, so they can be unit tested.

import { DMC } from "./dmc.js";
import { rgbToLab } from "./color.js";
import { buildPattern } from "./palette.js";

const BLACK = DMC.findIndex((d) => d[0] === "310");

/** Slider value for the automatic dark/light split. */
export const AUTO_BLACK = 50;
/** Where the slider starts: a little more black than the split, to show more outline and detail. */
export const START_BLACK = 60;

function lightness(rgb, i) {
  return rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])[0];
}

/**
 * The lightness (0–100) below which a square is stitched.
 * At 50 it's the split that best separates the picture's darks from its lights
 * (Otsu's method). Lower values move it towards the darkest square (less
 * black), higher values towards the lightest (more black).
 * @param {Uint8Array} rgb cell colours (n*3)
 * @param {Uint8Array|null} empty 1 for cells already left as fabric (ignored)
 */
export function blackThreshold(rgb, level = AUTO_BLACK, empty = null) {
  const BINS = 256;
  const hist = new Array(BINS).fill(0);
  let n = 0, sum = 0, min = 100, max = 0;
  for (let i = 0; i < rgb.length / 3; i++) {
    if (empty?.[i]) continue;
    const L = Math.min(100, Math.max(0, lightness(rgb, i)));
    const b = Math.round((L / 100) * (BINS - 1));
    hist[b]++;
    n++;
    sum += b;
    if (L < min) min = L;
    if (L > max) max = L;
  }
  if (!n || max - min < 1) return 50; // all one shade: black only if it's dark

  let below = 0, sumBelow = 0, best = -1, first = 0, last = 0;
  for (let t = 0; t < BINS - 1; t++) {
    below += hist[t];
    sumBelow += t * hist[t];
    if (!below) continue;
    if (below === n) break;
    const gap = sumBelow / below - (sum - sumBelow) / (n - below);
    const score = below * (n - below) * gap * gap;
    if (score > best) { best = score; first = last = t; }
    else if (score === best) last = t; // empty stretch between darks and lights: use its middle
  }
  const auto = (((first + last) / 2 + 0.5) / (BINS - 1)) * 100;
  const k = Math.min(100, Math.max(0, level)) / 50;
  return k <= 1 ? min + (auto - min) * k : auto + (max - auto) * (k - 1);
}

/**
 * Like buildPattern, but only black thread: every square at or above the
 * threshold is left as fabric. `mono: true` marks the pattern so that previews
 * and the fabric details use white Aida.
 */
export function buildMonoPattern(rgb, w, h, threshold, { cleanup = true, empty = null } = {}) {
  const light = new Uint8Array(w * h);
  for (let i = 0; i < light.length; i++) {
    light[i] = empty?.[i] || lightness(rgb, i) >= threshold ? 1 : 0;
  }
  return { ...buildPattern(rgb, w, h, [BLACK], { cleanup, empty: light }), mono: true };
}

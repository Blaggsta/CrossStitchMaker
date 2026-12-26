import { test } from "node:test";
import assert from "node:assert/strict";
import {
  maskFromAlpha, compose, placeRegionMask, paintLine, keptBounds, countKept, rleEncode, rleDecode,
  BRUSH_KEEP, BRUSH_REMOVE,
} from "../js/mask.js";
import { resampleMasked, resampleToGrid } from "../js/resample.js";
import { choosePalette, buildPattern, removeStrays, stitchCount, EMPTY } from "../js/palette.js";
import { migrateData } from "../js/store.js";

function rgba(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fn(x, y), (y * w + x) * 4);
  return { data, width: w, height: h };
}

test("mask from transparency", () => {
  const opaque = rgba(2, 2, () => [1, 2, 3, 255]);
  assert.equal(maskFromAlpha(opaque.data, 2, 2), null, "fully opaque → no mask");
  const img = rgba(2, 2, (x) => [0, 0, 0, x ? 255 : 0]);
  assert.deepEqual([...maskFromAlpha(img.data, 2, 2)], [0, 1, 0, 1]);
});

test("compose: brush beats AI beats base", () => {
  const base = Uint8Array.from([1, 1, 0, 0]);
  const ai = Uint8Array.from([0, 1, 1, 0]);
  const brush = Uint8Array.from([BRUSH_KEEP, 0, BRUSH_REMOVE, 0]);
  assert.deepEqual([...compose(4, base, ai, brush)], [1, 1, 0, 0]);
  assert.deepEqual([...compose(4, base, null, null)], [1, 1, 0, 0]);
  assert.deepEqual([...compose(4, base, ai, null)], [0, 1, 1, 0]);
  assert.equal(compose(4, null, null, null), null);
  assert.equal(compose(4, Uint8Array.from([1, 1, 1, 1]), null, null), null, "all kept → null");
});

test("AI result is placed inside the crop; outside is background", () => {
  const out = placeRegionMask(4, 4, { x: 1, y: 1, w: 2, h: 2 }, Uint8Array.from([1]), 1, 1);
  assert.deepEqual([...out], [0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
});

test("brush paints a continuous line", () => {
  const w = 20, h = 5, layer = new Uint8Array(w * h);
  paintLine(layer, w, h, 1, 2.5, 18, 2.5, 1, BRUSH_REMOVE);
  for (let x = 1; x < 18; x++) assert.equal(layer[2 * w + x], BRUSH_REMOVE, `gap at ${x}`);
  assert.equal(layer[0], 0);
});

test("kept bounds and counts", () => {
  const w = 5, m = new Uint8Array(25);
  m[1 * w + 2] = 1; m[3 * w + 3] = 1;
  const all = { x: 0, y: 0, w: 5, h: 5 };
  assert.deepEqual(keptBounds(m, w, all), { x: 2, y: 1, w: 2, h: 3 });
  assert.equal(keptBounds(new Uint8Array(25), w, all), null);
  assert.equal(countKept(m, w, all), 2);
  assert.equal(countKept(null, w, all), 25);
});

test("run-length encoding round trip", () => {
  const a = new Uint8Array(100000);
  a.fill(1, 2000, 70000); a[99999] = 2;
  const r = rleEncode(a);
  assert.equal(r.values.length, 4);
  assert.deepEqual(rleDecode(r), a);
  assert.deepEqual(rleDecode(rleEncode(new Uint8Array(0))), new Uint8Array(0));
});

test("resample with a mask: empty cells and clean edge colours", () => {
  // 4×2 picture: left half red (kept), right half blue (removed), one stitch per 2×2 block.
  const img = rgba(4, 2, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const mask = Uint8Array.from([1, 1, 0, 0, 1, 1, 0, 0]);
  const crop = { x: 0, y: 0, w: 4, h: 2 };
  const { rgb, empty } = resampleMasked(img, crop, 2, 1, mask);
  assert.deepEqual([...empty], [0, 1]);
  assert.deepEqual([...rgb.slice(0, 3)], [255, 0, 0]);

  // A stitch straddling the edge takes only the kept colour (no purple fringe).
  const half = resampleMasked(img, { x: 1, y: 0, w: 2, h: 2 }, 1, 1, mask);
  assert.deepEqual([...half.empty], [0], "exactly half kept still counts as stitched");
  assert.deepEqual([...half.rgb], [255, 0, 0]);

  // Without a mask nothing changes from before.
  assert.equal(resampleMasked(img, crop, 2, 1, null).empty, null);
  assert.deepEqual(resampleToGrid(img, crop, 2, 1), resampleMasked(img, crop, 2, 1, null).rgb);
});

test("patterns leave empty cells as fabric", () => {
  const w = 4, h = 4;
  const rgb = new Uint8Array(w * h * 3).fill(0); // black…
  const empty = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (i % w >= 2) { empty[i] = 1; rgb.set([255, 255, 255], i * 3); }
  const pal = choosePalette(rgb, 5, empty);
  assert.equal(pal.length, 1, "background colour isn't picked");
  const p = buildPattern(rgb, w, h, pal, { cleanup: false, empty });
  assert.equal(p.palette.length, 1);
  assert.equal(p.palette[0].count, 8);
  assert.equal(stitchCount(p), 8);
  assert.equal(p.grid[2], EMPTY);
  assert.equal(p.grid[0], 0);
  assert.deepEqual(choosePalette(rgb, 5, new Uint8Array(w * h).fill(1)), [], "nothing stitched → no threads");
});

test("tidy-up treats fabric like a colour", () => {
  const w = 5, h = 5;
  const g = new Uint16Array(w * h).fill(EMPTY);
  g[12] = 0; // lone stitch in the background
  assert.equal(removeStrays(g, w, h)[12], EMPTY);
  const g2 = new Uint16Array(w * h).fill(0);
  g2[12] = EMPTY; // lone hole in the subject
  assert.equal(removeStrays(g2, w, h)[12], 0);
});

test("v1 saved charts upgrade to v2 without losing anything", () => {
  const grid = new Uint16Array([0, 1]);
  const v1 = { v: 1, id: "a", crop: { x: 0, y: 0, w: 1, h: 1 }, settings: { value: 20 }, charts: { 14: { pattern: { grid } } } };
  const v2 = migrateData(v1);
  assert.equal(v2.v, 4);
  assert.equal(v2.mask, null);
  assert.equal(v2.charts[14].pattern.grid, grid);
  assert.deepEqual(v2.settings, { ...v1.settings, style: "colour", black: 60 });
  assert.equal(v1.v, 1, "stored object not changed in place");
});

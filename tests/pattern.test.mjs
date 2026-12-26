import { test } from "node:test";
import assert from "node:assert/strict";
import { DMC } from "../js/dmc.js";
import { rgbToLab } from "../js/color.js";
import { nearestDmc, choosePalette, buildPattern, removeStrays } from "../js/palette.js";
import { resampleToGrid } from "../js/resample.js";
import { kmeansLab } from "../js/quantize.js";
import { SYMBOLS } from "../js/symbols.js";

const dmcNum = (i) => DMC[i][0];

test("DMC table is complete and unique", () => {
  assert.equal(DMC.length, 454);
  assert.equal(new Set(DMC.map((d) => d[0])).size, DMC.length);
});

test("nearest thread for pure colours", () => {
  assert.equal(dmcNum(nearestDmc(rgbToLab(0, 0, 0))), "310");
  assert.equal(dmcNum(nearestDmc(rgbToLab(255, 255, 255))), "B5200");
  // a thread's own colour maps to itself (or an identical twin)
  const i = DMC.findIndex((d) => d[0] === "666");
  const [, , r, g, b] = DMC[i];
  const j = nearestDmc(rgbToLab(r, g, b));
  assert.deepEqual(DMC[j].slice(2), [r, g, b]);
});

test("resample averages a 2x2 block per stitch", () => {
  // 4x2 image: left half red, right half blue
  const data = new Uint8ClampedArray(4 * 2 * 4);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) {
    const p = (y * 4 + x) * 4;
    data.set(x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], p);
  }
  const out = resampleToGrid({ data, width: 4, height: 2 }, { x: 0, y: 0, w: 4, h: 2 }, 2, 1);
  assert.deepEqual([...out], [255, 0, 0, 0, 0, 255]);
});

test("resample treats transparent pixels as white", () => {
  const data = new Uint8ClampedArray([0, 0, 0, 0]);
  const out = resampleToGrid({ data, width: 1, height: 1 }, { x: 0, y: 0, w: 1, h: 1 }, 1, 1);
  assert.deepEqual([...out], [255, 255, 255]);
});

test("k-means finds two obvious clusters and is repeatable", () => {
  const labs = new Float32Array([10, 0, 0, 11, 0, 0, 12, 0, 0, 80, 0, 0, 81, 0, 0]);
  const a = kmeansLab(labs, 2);
  const b = kmeansLab(labs, 2);
  assert.deepEqual([...a], [...b]);
  const Ls = [a[0], a[3]].sort((x, y) => x - y);
  assert.ok(Math.abs(Ls[0] - 11) < 0.01 && Math.abs(Ls[1] - 80.5) < 0.01);
});

test("stray single stitch is replaced by its surroundings", () => {
  const g = new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual([...removeStrays(g, 3, 3)], [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const keep = new Uint16Array([0, 1, 1, 0, 1, 1, 0, 0, 0]);
  assert.deepEqual([...removeStrays(keep, 3, 3)], [...keep]);
});

test("pattern from a two-colour picture", () => {
  const w = 10, h = 10;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const black = (i % w) < 5;
    rgb.set(black ? [0, 0, 0] : [255, 255, 255], i * 3);
  }
  const pal = choosePalette(rgb, 10);
  const pat = buildPattern(rgb, w, h, pal);
  assert.equal(pat.palette.length, 2);
  assert.deepEqual(pat.palette.map((p) => p.dmc).sort(), ["310", "B5200"]);
  assert.equal(pat.palette[0].count + pat.palette[1].count, 100);
  assert.equal(pat.palette[0].symbol, SYMBOLS[0]);
  assert.equal(pat.grid.length, 100);
});

test("palette never exceeds the colour limit", () => {
  const w = 40, h = 40;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) rgb.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256], i * 3);
  for (const k of [2, 5, 12]) {
    const pal = choosePalette(rgb, k);
    assert.ok(pal.length <= k && pal.length > 0, `k=${k} got ${pal.length}`);
    const pat = buildPattern(rgb, w, h, pal);
    assert.ok(pat.palette.length <= k);
    assert.ok(new Set(pat.palette.map((p) => p.symbol)).size === pat.palette.length);
  }
});

test("enough distinct symbols for 40 colours", () => {
  assert.ok(new Set(SYMBOLS).size >= 40);
});

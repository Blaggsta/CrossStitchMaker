import { test } from "node:test";
import assert from "node:assert/strict";
import {
  segKey, segEnds, keyBetween, autoSegments, smoothCorners, removeShort, holeSteps, applyStrokes,
  buildBackstitch, normaliseSettings, detailThreshold, lineUnits, backstitchSkeins, lineLengthCm,
} from "../js/backstitch.js";
import { EMPTY } from "../js/palette.js";
import { migrateData } from "../js/store.js";

const pal = (...rgbs) => rgbs.map((rgb, i) => ({ dmc: String(i), name: "", rgb, count: 1, symbol: "x" }));
function pattern(rows, palette) {
  const H = rows.length, W = rows[0].length;
  const grid = new Uint16Array(W * H);
  rows.forEach((r, y) => [...r].forEach((c, x) => { grid[y * W + x] = c === "." ? EMPTY : Number(c); }));
  return { width: W, height: H, grid, palette };
}
const ends = (W, set) => [...set].map((k) => segEnds(W, k).join(",")).sort();

test("segment keys round-trip", () => {
  const W = 7;
  for (const [x, y, dir] of [[0, 0, 0], [3, 2, 1], [6, 5, 2], [7, 1, 3]]) {
    const k = segKey(W, x, y, dir);
    const e = segEnds(W, k);
    assert.equal(e[0], x); assert.equal(e[1], y);
    assert.equal(keyBetween(W, 9, e[0], e[1], e[2], e[3]), k);
    assert.equal(keyBetween(W, 9, e[2], e[3], e[0], e[1]), k, "either direction");
  }
  assert.equal(keyBetween(5, 5, 0, 0, 2, 0), -1, "not neighbours");
  assert.equal(keyBetween(5, 5, 5, 0, 6, 0), -1, "off the chart");
});

test("outline goes round a cut-out subject only", () => {
  // A 2×2 subject in the middle of a 4×4 chart.
  const p = pattern(["....", ".00.", ".00.", "...."], pal([200, 0, 0]));
  const segs = autoSegments(p, 0);
  assert.equal(segs.size, 8, "8 unit edges round a 2×2 square");
  assert.equal(lineUnits(segs), 8);
  // No fabric → outline only gives nothing.
  assert.equal(autoSegments(pattern(["00", "00"], pal([1, 2, 3])), 0).size, 0);
});

test("outline closes along the chart edge when the subject touches it", () => {
  const p = pattern(["00.", "00.", "..."], pal([200, 0, 0]));
  assert.equal(autoSegments(p, 0).size, 8);
});

test("the slider adds detail lines between contrasting colours", () => {
  // Left half black, right half white: one strong edge. Slight shade change on one row.
  const p = pattern(["0011", "0011", "2211"], pal([0, 0, 0], [255, 255, 255], [20, 20, 20]));
  assert.equal(autoSegments(p, 0).size, 0, "level 0: outline only");
  const few = autoSegments(p, 10), many = autoSegments(p, 100);
  assert.equal(few.size, 3, "low level: just the black/white edge");
  assert.ok(many.size >= few.size, "more detail never means fewer lines");
  assert.ok(detailThreshold(1) > detailThreshold(50) && detailThreshold(50) > detailThreshold(100));
  assert.equal(detailThreshold(0), Infinity);
});

test("stair-steps become diagonals", () => {
  const W = 4, H = 4;
  // (0,0)→(1,0)→(1,1)→(2,1)→(2,2)→(3,2)
  const path = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [3, 2]];
  const segs = new Set();
  for (let i = 1; i < path.length; i++) segs.add(keyBetween(W, H, ...path[i - 1], ...path[i]));
  const out = smoothCorners(segs, W, H);
  assert.ok(lineUnits(out) < lineUnits(segs), "shorter after smoothing");
  assert.ok([...out].some((k) => (k & 3) === 2), "has diagonals");
  // A 1×1 box is left as a box.
  const box = new Set([segKey(W, 1, 1, 0), segKey(W, 1, 1, 1), segKey(W, 2, 1, 1), segKey(W, 1, 2, 0)]);
  assert.deepEqual(ends(W, smoothCorners(box, W, H)), ends(W, box));
});

test("short specks are removed", () => {
  const W = 10;
  const segs = new Set([segKey(W, 0, 0, 0), segKey(W, 1, 0, 0), segKey(W, 2, 0, 0), segKey(W, 5, 5, 1)]);
  const out = removeShort(segs, W, 3);
  assert.equal(out.size, 3);
  assert.ok(!out.has(segKey(W, 5, 5, 1)));
});

test("drawn lines snap hole to hole; erase removes them", () => {
  assert.deepEqual(holeSteps(0, 0, 3, 0), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(holeSteps(0, 0, 2, 2), [[0, 0], [1, 1], [2, 2]]);
  const W = 10, H = 10;
  const drawn = applyStrokes(new Set(), [{ type: "draw", pts: [0, 0, 0.5, 0] }], W, H);
  assert.equal(drawn.size, 5);
  // Same stroke on a chart twice the size lands in the same place, twice as long.
  assert.equal(applyStrokes(new Set(), [{ type: "draw", pts: [0, 0, 0.5, 0] }], 20, 20).size, 10);
  const erased = applyStrokes(drawn, [{ type: "erase", pts: [0.1, 0, 0.2, 0], r: 0.06 }], W, H);
  assert.ok(erased.size < drawn.size && erased.size > 0);
});

test("buildBackstitch: off hides everything, on combines auto and drawn lines", () => {
  const p = pattern(["....", ".00.", ".00.", "...."], pal([200, 0, 0]));
  const drawn = { type: "draw", pts: [0, 0, 0, 1] };
  assert.equal(buildBackstitch(p, { on: false, level: 0, strokes: [drawn] }), null);
  const bs = buildBackstitch(p, { on: true, level: 0, thread: "3371", strokes: [drawn] });
  assert.equal(bs.thread.dmc, "3371");
  assert.equal(bs.strands, 1);
  assert.ok(bs.keys instanceof Uint32Array);
  // A 2×2 square's outline smooths to a diamond (4 diagonals), plus the 4-unit drawn line.
  assert.ok(Math.abs(bs.units - (4 * Math.SQRT2 + 4)) < 1e-9, `units ${bs.units}`);
  assert.equal(buildBackstitch(pattern(["00"], pal([1, 1, 1])), { on: true, level: 0 }), null, "nothing to draw");
});

test("settings default safely", () => {
  assert.deepEqual(normaliseSettings(null), { on: false, level: 30, thread: "310", strokes: [] });
  assert.equal(normaliseSettings({ on: true, level: 500, thread: "nope" }).level, 100);
  assert.equal(normaliseSettings({ thread: "nope" }).thread, "310");
});

test("backstitch thread estimate", () => {
  assert.equal(backstitchSkeins(0, 14), 0);
  assert.equal(backstitchSkeins(100, 14), 1);
  assert.ok(Math.abs(lineLengthCm(14, 14) - 2.54) < 1e-9);
});

test("v2 saved charts upgrade to v3", () => {
  const v2 = { v: 2, id: "a", mask: null, charts: {} };
  const v3 = migrateData(v2);
  assert.equal(v3.v, 4);
  assert.equal(v3.backstitch, null);
  const fromV1 = migrateData({ v: 1, id: "b", charts: {} });
  assert.equal(fromV1.v, 4);
  assert.equal(fromV1.mask, null);
});

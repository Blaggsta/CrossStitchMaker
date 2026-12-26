import { test } from "node:test";
import assert from "node:assert/strict";
import { blackThreshold, buildMonoPattern } from "../js/mono.js";
import { EMPTY, stitchCount } from "../js/palette.js";

const grey = (vals) => Uint8Array.from(vals.flatMap((v) => [v, v, v]));
const ramp = grey(Array.from({ length: 256 }, (_, i) => i));

test("dark brown is stitched black, light brown is left as fabric", () => {
  const rgb = Uint8Array.from([70, 40, 20, 70, 40, 20, 200, 170, 130, 200, 170, 130]);
  const p = buildMonoPattern(rgb, 4, 1, blackThreshold(rgb));
  assert.deepEqual([...p.grid], [0, 0, EMPTY, EMPTY]);
  assert.deepEqual(p.palette.map((t) => t.dmc), ["310"]);
  assert.equal(stitchCount(p), 2);
  assert.equal(p.mono, true);
});

test("more black on the slider never gives fewer stitches", () => {
  let last = -1;
  for (const level of [0, 5, 25, 50, 75, 95, 100]) {
    const n = stitchCount(buildMonoPattern(ramp, 16, 16, blackThreshold(ramp, level), { cleanup: false }));
    assert.ok(n > last, `level ${level}: ${n} after ${last}`);
    last = n;
  }
});

test("removed background stays fabric and doesn't affect the split", () => {
  const rgb = grey([0, 0, 100, 100, 160, 160]);
  const empty = Uint8Array.from([1, 1, 0, 0, 0, 0]);
  const p = buildMonoPattern(rgb, 6, 1, blackThreshold(rgb, 50, empty), { empty });
  assert.deepEqual([...p.grid], [EMPTY, EMPTY, 0, 0, EMPTY, EMPTY]);
});

test("a picture of one shade is all black or all fabric", () => {
  const dark = grey([20, 20, 20, 20]), light = grey([240, 240, 240, 240]);
  assert.equal(stitchCount(buildMonoPattern(dark, 2, 2, blackThreshold(dark))), 4);
  assert.equal(stitchCount(buildMonoPattern(light, 2, 2, blackThreshold(light))), 0);
});

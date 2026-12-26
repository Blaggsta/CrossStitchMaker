import { test } from "node:test";
import assert from "node:assert/strict";
import { finishedSize, stitchCounts, chartDetails, skeinsNeeded, toInches } from "../js/sizing.js";

test("cm converts to inches", () => {
  assert.equal(toInches(2.54, "cm"), 1);
  assert.equal(toInches(5, "in"), 5);
});

test("width given: height follows the picture shape", () => {
  const s = finishedSize({ value: 20, unit: "cm", side: "width", aspect: 4 / 3 });
  assert.ok(Math.abs(s.widthIn - 20 / 2.54) < 1e-9);
  assert.ok(Math.abs(s.heightIn - 15 / 2.54) < 1e-9);
});

test("height given: width follows the picture shape", () => {
  const s = finishedSize({ value: 6, unit: "in", side: "height", aspect: 0.5 });
  assert.equal(s.heightIn, 6);
  assert.equal(s.widthIn, 3);
});

test("20 x 15 cm gives the expected stitch counts", () => {
  const s = finishedSize({ value: 20, unit: "cm", side: "width", aspect: 4 / 3 });
  assert.deepEqual(stitchCounts(s, 12), { w: 94, h: 71 });
  assert.deepEqual(stitchCounts(s, 14), { w: 110, h: 83 });
  assert.deepEqual(stitchCounts(s, 16), { w: 126, h: 94 });
});

test("invalid input gives null", () => {
  assert.equal(finishedSize({ value: 0, unit: "cm", side: "width", aspect: 1 }), null);
  assert.equal(finishedSize({ value: NaN, unit: "cm", side: "width", aspect: 1 }), null);
});

test("details: actual size, fabric margin and strands", () => {
  const d = chartDetails({ widthIn: 5, heightIn: 5 }, 14);
  assert.equal(d.stitchesW, 70);
  assert.equal(d.actualWIn, 5);
  assert.equal(d.fabricWIn, 11);
  assert.equal(d.strands, 2);
  assert.equal(chartDetails({ widthIn: 5, heightIn: 5 }, 12).strands, 3);
  assert.equal(chartDetails({ widthIn: 40, heightIn: 5 }, 16).tooLarge, true);
});

test("skeins: at least one, grows with stitches", () => {
  assert.equal(skeinsNeeded(0, 14, 2), 0);
  assert.equal(skeinsNeeded(10, 14, 2), 1);
  assert.ok(skeinsNeeded(10000, 14, 2) > skeinsNeeded(1000, 14, 2));
  // roughly 1,500–2,500 stitches per skein at 14-count, 2 strands
  assert.equal(skeinsNeeded(1500, 14, 2), 1);
  assert.equal(skeinsNeeded(2500, 14, 2), 2);
});

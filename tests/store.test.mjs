import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateMeta, migrateData, summarise, defaultName, RECORD_VERSION } from "../js/store.js";

const details = { actualWCm: 20, actualHCm: 15.04, actualWIn: 7.874, actualHIn: 5.92 };
const charts = { 14: { details, pattern: { palette: new Array(18).fill({}) } } };

test("summary uses the unit the user chose", () => {
  assert.equal(summarise({ unit: "cm" }, charts), "20.0 × 15.0 cm · 18 colours");
  assert.equal(summarise({ unit: "in" }, charts), "7.9 × 5.9 in · 18 colours");
  const one = { 14: { details, pattern: { palette: [{}] } } };
  assert.equal(summarise({ unit: "cm" }, one), "20.0 × 15.0 cm · 1 colour");
  assert.equal(summarise({ unit: "cm" }, {}), "");
});

test("migrations keep every field and stamp a version", () => {
  const meta = { id: "a", name: "Cat", created: 1, updated: 2, summary: "s" };
  const m = migrateMeta(meta);
  assert.equal(m.v, RECORD_VERSION);
  for (const k of Object.keys(meta)) assert.equal(m[k], meta[k]);
  assert.notEqual(m, meta, "does not change the stored object in place");

  const grid = new Uint16Array([0, 1, 1, 0]);
  const data = { v: 1, id: "a", crop: { x: 0, y: 0, w: 2, h: 2 }, charts: { 14: { pattern: { grid } } } };
  const d = migrateData(data);
  assert.equal(d.v, RECORD_VERSION);
  assert.equal(d.charts[14].pattern.grid, grid);
});

test("current records are already at the latest version", () => {
  assert.equal(migrateMeta({ v: RECORD_VERSION, id: "x" }).v, RECORD_VERSION);
  assert.equal(migrateData({ v: RECORD_VERSION, id: "x" }).v, RECORD_VERSION);
});

test("default name includes the date", () => {
  const n = defaultName(new Date(2026, 11, 21));
  assert.match(n, /^Chart – /);
  assert.match(n, /2026/);
});

test("v3 charts upgrade as colour charts, keeping their settings", () => {
  const old = { v: 3, id: "a", settings: { side: "width", unit: "cm", value: 20, colours: 12, tidy: true }, charts };
  const d = migrateData(old);
  assert.deepEqual(d.settings, { ...old.settings, style: "colour", black: 60 });
  assert.equal(d.charts, charts);
  assert.equal(old.settings.style, undefined, "does not change the stored object in place");
});

test("black & white charts say so in the summary", () => {
  const mono = { 14: { details, pattern: { mono: true, palette: [{}] } } };
  assert.equal(summarise({ unit: "cm" }, mono), "20.0 × 15.0 cm · black & white");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPdf } from "../js/pdf.js";

test("PDF has a valid structure and correct xref offsets", () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const bytes = buildPdf([
    { jpeg: fakeJpeg, width: 100, height: 140 },
    { jpeg: fakeJpeg, width: 100, height: 140 },
  ], { title: "Test (1)" });
  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.match(text, /\/Count 2/);
  assert.match(text, /\/Title \(Test \\\(1\\\)\)/);

  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(startxref).startsWith("xref"));
  const entries = text.slice(startxref).split("\n").slice(3).filter((l) => / n $/.test(l));
  entries.forEach((line, i) => {
    const off = Number(line.slice(0, 10));
    assert.ok(text.slice(off).startsWith(`${i + 1} 0 obj`), `object ${i + 1} offset`);
  });
});

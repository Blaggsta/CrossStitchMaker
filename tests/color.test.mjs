import { test } from "node:test";
import assert from "node:assert/strict";
import { rgbToLab, deltaE2000 } from "../js/color.js";

const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("sRGB to Lab reference values", () => {
  const w = rgbToLab(255, 255, 255);
  close(w[0], 100, 0.01); close(w[1], 0, 0.01); close(w[2], 0, 0.01);
  const k = rgbToLab(0, 0, 0);
  close(k[0], 0, 0.01);
  const r = rgbToLab(255, 0, 0);
  close(r[0], 53.24, 0.05); close(r[1], 80.09, 0.05); close(r[2], 67.20, 0.05);
});

// Sharma, Wu & Dalal (2005) CIEDE2000 test data
const SHARMA = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
  [[50, 2.8361, -74.0200], [50, 0, -82.7485], 3.4412],
  [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0000],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[50, 2.5, 0], [56, -27, -3], 31.9030],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[22.7233, 20.0904, -46.6940], [23.0331, 14.9730, -42.5619], 2.0373],
  [[90.8027, -2.0831, 1.4410], [91.1528, -1.6435, 0.0447], 1.4441],
  [[2.0776, 0.0795, -1.1350], [0.9033, -0.0636, -0.5514], 0.9082],
];

test("CIEDE2000 matches published test data", () => {
  for (const [a, b, want] of SHARMA) {
    close(deltaE2000(a, b), want, 1e-4);
    close(deltaE2000(b, a), want, 1e-4);
  }
});

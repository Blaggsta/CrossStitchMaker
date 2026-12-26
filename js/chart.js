// Canvas drawing for charts, previews and PDF pages.

import { prefersWhiteText } from "./color.js";
import { EMPTY } from "./palette.js";

export const MAX_CANVAS_AREA = 15_000_000; // iOS Safari limit is ~16.7M pixels
const FONT = '-apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif';
const SYMBOL_FONT = '"Apple Symbols", "Arial Unicode MS", -apple-system, sans-serif';

/** Margins (in px) around the stitch grid for numbers and centre arrows. */
export function chartMargins(cell) {
  const lead = Math.max(26, Math.round(cell * 2.4));
  const tail = Math.max(14, Math.round(cell * 1.2));
  return { left: lead, top: lead, right: tail, bottom: tail };
}

/** Largest cell size (px) not above `wanted` that keeps the canvas under the area limit. */
export function fitCell(cols, rows, wanted) {
  for (let cell = wanted; cell > 1; cell--) {
    const m = chartMargins(cell);
    const area = (cols * cell + m.left + m.right) * (rows * cell + m.top + m.bottom);
    if (area <= MAX_CANVAS_AREA) return cell;
  }
  return 1;
}

/**
 * Draw part (or all) of a pattern as a chart with symbols.
 * @param {HTMLCanvasElement} canvas resized to fit
 * @param {object} pattern from buildPattern
 * @param {{x0?:number,y0?:number,cols?:number,rows?:number,cell:number,colour?:boolean}} o
 */
export function drawChart(canvas, pattern, o) {
  const { width: W, height: H, grid, palette } = pattern;
  const x0 = o.x0 ?? 0, y0 = o.y0 ?? 0;
  const cols = Math.min(o.cols ?? W, W - x0);
  const rows = Math.min(o.rows ?? H, H - y0);
  const cell = o.cell;
  const colour = o.colour ?? true;
  const m = chartMargins(cell);

  canvas.width = cols * cell + m.left + m.right;
  canvas.height = rows * cell + m.top + m.bottom;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(m.left, m.top);

  // Cells and symbols
  const showSymbols = cell >= 7;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.round(cell * 0.72)}px ${SYMBOL_FONT}`;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const v = grid[(y0 + y) * W + (x0 + x)];
      if (v === EMPTY) continue; // unstitched fabric: plain square
      const p = palette[v];
      // Black & white charts: light grey squares, so the counting lines and
      // backstitch still show (and printing uses less ink).
      const [r, g, b] = pattern.mono ? [205, 205, 205] : p.rgb;
      if (colour) {
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
      if (showSymbols) {
        ctx.fillStyle = colour && prefersWhiteText(r, g, b) ? "#fff" : "#000";
        ctx.fillText(p.symbol, x * cell + cell / 2, y * cell + cell / 2 + cell * 0.03);
      }
    }
  }

  // Grid: thin every stitch, thick every 10 (counted from the whole pattern's edge)
  const thin = Math.max(1, cell / 16);
  const thick = Math.max(2, cell / 6);
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = thin;
  ctx.beginPath();
  for (let x = 0; x <= cols; x++) if ((x0 + x) % 10) { ctx.moveTo(x * cell, 0); ctx.lineTo(x * cell, rows * cell); }
  for (let y = 0; y <= rows; y++) if ((y0 + y) % 10) { ctx.moveTo(0, y * cell); ctx.lineTo(cols * cell, y * cell); }
  ctx.stroke();
  ctx.strokeStyle = "#111";
  ctx.lineWidth = thick;
  ctx.beginPath();
  for (let x = 0; x <= cols; x++) if ((x0 + x) % 10 === 0 || x === 0 || x === cols) { ctx.moveTo(x * cell, 0); ctx.lineTo(x * cell, rows * cell); }
  for (let y = 0; y <= rows; y++) if ((y0 + y) % 10 === 0 || y === 0 || y === rows) { ctx.moveTo(0, y * cell); ctx.lineTo(cols * cell, y * cell); }
  ctx.stroke();

  drawBackstitch(ctx, pattern, x0, y0, cols, rows, cell, Math.max(2, cell * 0.17));

  // Numbers every 10
  ctx.fillStyle = "#111";
  const numSize = Math.max(10, Math.round(cell * 0.85));
  ctx.font = `600 ${numSize}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  for (let x = 0; x <= cols; x++) {
    const n = x0 + x;
    if (n % 10 === 0 && n > 0) ctx.fillText(String(n), x * cell, -cell * 0.9);
  }
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let y = 0; y <= rows; y++) {
    const n = y0 + y;
    if (n % 10 === 0 && n > 0) ctx.fillText(String(n), -cell * 0.9, y * cell);
  }

  // Centre arrows (on whichever pages contain the centre lines)
  const a = Math.max(5, cell * 0.6);
  ctx.fillStyle = "#c0392b";
  const cx = (W / 2 - x0) * cell;
  const cy = (H / 2 - y0) * cell;
  const tri = (pts) => { ctx.beginPath(); ctx.moveTo(...pts[0]); ctx.lineTo(...pts[1]); ctx.lineTo(...pts[2]); ctx.fill(); };
  if (cx >= 0 && cx <= cols * cell) {
    tri([[cx - a, -a * 1.6], [cx + a, -a * 1.6], [cx, -a * 0.2]]);
    tri([[cx - a, rows * cell + a * 1.6], [cx + a, rows * cell + a * 1.6], [cx, rows * cell + a * 0.2]]);
  }
  if (cy >= 0 && cy <= rows * cell) {
    tri([[-a * 1.6, cy - a], [-a * 1.6, cy + a], [-a * 0.2, cy]]);
    tri([[cols * cell + a * 1.6, cy - a], [cols * cell + a * 1.6, cy + a], [cols * cell + a * 0.2, cy]]);
  }
  ctx.restore();
}

/**
 * Backstitch lines for the part of the chart from (x0,y0), cols × rows squares.
 * Lines are drawn hole to hole on top of the squares.
 */
export function drawBackstitch(ctx, pattern, x0, y0, cols, rows, cell, width) {
  const bs = pattern.backstitch;
  if (!bs || !bs.keys?.length) return;
  const W = pattern.width;
  const [r, g, b] = bs.thread.rgb;
  ctx.save();
  ctx.strokeStyle = `rgb(${r},${g},${b})`;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const key of bs.keys) {
    const dir = key & 3, h = key >>> 2;
    const x = h % (W + 1), y = Math.floor(h / (W + 1));
    const xe = dir === 0 || dir === 2 ? x + 1 : dir === 3 ? x - 1 : x;
    const ye = dir === 0 ? y : y + 1;
    if (Math.min(x, xe) < x0 || Math.max(x, xe) > x0 + cols || y < y0 || ye > y0 + rows) continue;
    ctx.moveTo((x - x0) * cell, (y - y0) * cell);
    ctx.lineTo((xe - x0) * cell, (ye - y0) * cell);
  }
  ctx.stroke();
  ctx.restore();
}

/** A "stitched look" preview: each stitch drawn as a coloured cross on Aida. */
export function drawPreview(canvas, pattern, cell) {
  const { width: W, height: H, grid, palette } = pattern;
  canvas.width = W * cell;
  canvas.height = H * cell;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = pattern.mono ? "#fdfdfb" : "#f4f0e6"; // black & white charts use white Aida
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const styles = palette.map((p) => `rgb(${p.rgb[0]},${p.rgb[1]},${p.rgb[2]})`);
  if (cell < 4) {
    for (let i = 0; i < W * H; i++) {
      if (grid[i] === EMPTY) continue;
      ctx.fillStyle = styles[grid[i]];
      ctx.fillRect((i % W) * cell, Math.floor(i / W) * cell, cell, cell);
    }
    drawBackstitch(ctx, pattern, 0, 0, W, H, cell, Math.max(1, cell * 0.5));
    return;
  }
  ctx.lineCap = "round";
  ctx.lineWidth = cell * 0.38;
  const inset = cell * 0.2;
  for (let i = 0; i < W * H; i++) {
    if (grid[i] === EMPTY) continue;
    const x = (i % W) * cell, y = Math.floor(i / W) * cell;
    ctx.strokeStyle = styles[grid[i]];
    ctx.beginPath();
    ctx.moveTo(x + inset, y + inset); ctx.lineTo(x + cell - inset, y + cell - inset);
    ctx.moveTo(x + cell - inset, y + inset); ctx.lineTo(x + inset, y + cell - inset);
    ctx.stroke();
  }
  drawBackstitch(ctx, pattern, 0, 0, W, H, cell, Math.max(1.5, cell * 0.22));
}

/** Draw one key swatch (colour square with its symbol). */
export function drawSwatch(ctx, p, x, y, size) {
  const [r, g, b] = p.rgb;
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = "#333";
  ctx.lineWidth = Math.max(1, size / 20);
  ctx.strokeRect(x, y, size, size);
  ctx.fillStyle = prefersWhiteText(r, g, b) ? "#fff" : "#000";
  ctx.font = `${Math.round(size * 0.7)}px ${SYMBOL_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(p.symbol, x + size / 2, y + size / 2 + size * 0.03);
}

export { FONT };

// Build a printable PDF (A4) for one chart and hand it to the iOS Share sheet.

import { drawChart, drawPreview, drawSwatch, FONT } from "./chart.js";
import { buildPdf } from "./pdf.js";
import { skeinsNeeded } from "./sizing.js";
import { stitchCount } from "./palette.js";
import { lineLengthCm, backstitchSkeins } from "./backstitch.js";

const DPI = 200;
const PW = Math.round(8.27 * DPI);  // A4 at 200 dpi
const PH = Math.round(11.69 * DPI);
const PAD = 40;
const PAGE_COLS = 60; // stitches per chart page, multiples of 10
const PAGE_ROWS = 80;

// One page canvas, reused for every page: large canvases are memory-hungry on iPhone.
let pageCanvas = null;

function newPage() {
  if (!pageCanvas) pageCanvas = document.createElement("canvas");
  const c = pageCanvas;
  c.width = PW; c.height = PH; // also clears it
  const ctx = c.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.textAlign = "left";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, PW, PH);
  ctx.fillStyle = "#111";
  ctx.textBaseline = "top";
  return { c, ctx };
}

function releasePage() {
  if (pageCanvas) { pageCanvas.width = pageCanvas.height = 0; pageCanvas = null; }
}

// toDataURL is synchronous, so it can't stall the way toBlob callbacks sometimes do.
// Yield between pages so the "Making PDF…" spinner keeps turning.
async function toJpeg(canvas) {
  const url = canvas.toDataURL("image/jpeg", 0.92);
  const bin = atob(url.slice(url.indexOf(",") + 1));
  const jpeg = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
  await new Promise((r) => setTimeout(r, 0));
  return { jpeg, width: canvas.width, height: canvas.height };
}

function fmt(n, dp = 1) { return n.toFixed(dp); }

function detailLines(d, stitches, mono) {
  return [
    `Fabric: ${d.count}-count ${mono ? "white " : ""}Aida   ·   Strands: ${d.strands} for cross stitch`,
    `Stitch count: ${d.stitchesW} wide × ${d.stitchesH} high (${stitches.toLocaleString()} stitches)`,
    `Finished size: ${fmt(d.actualWCm)} × ${fmt(d.actualHCm)} cm  (${fmt(d.actualWIn, 2)} × ${fmt(d.actualHIn, 2)} in)`,
    `Fabric to buy (3 in / 7.5 cm margin each side): ${fmt(d.fabricWCm)} × ${fmt(d.fabricHCm)} cm  (${fmt(d.fabricWIn)} × ${fmt(d.fabricHIn)} in)`,
  ];
}

/** Region list for chart pages: left-to-right, then top-to-bottom. */
export function chartRegions(W, H, cols = PAGE_COLS, rows = PAGE_ROWS) {
  const out = [];
  for (let y0 = 0; y0 < H; y0 += rows) {
    for (let x0 = 0; x0 < W; x0 += cols) {
      out.push({ x0, y0, cols: Math.min(cols, W - x0), rows: Math.min(rows, H - y0) });
    }
  }
  return out;
}

export async function makeChartPdf(pattern, details) {
  const pages = [];
  const title = `Cross stitch chart – ${details.count}-count Aida`;

  // Page 1: details and preview
  {
    const { c, ctx } = newPage();
    ctx.font = `700 56px ${FONT}`;
    ctx.fillText(title, PAD, PAD);
    ctx.font = `30px ${FONT}`;
    detailLines(details, stitchCount(pattern), pattern.mono).forEach((l, i) => ctx.fillText(l, PAD, PAD + 90 + i * 46));
    ctx.fillText(pattern.mono ? "Colours: black only (DMC 310 stranded cotton). Blank squares are left unstitched." : `Colours: ${pattern.palette.length} DMC stranded cotton`, PAD, PAD + 90 + 4 * 46);
    const bs = pattern.backstitch;
    if (bs) {
      ctx.fillText(`Backstitch: DMC ${bs.thread.dmc} ${bs.thread.name}, ${bs.strands} strand (lines on the chart)`, PAD, PAD + 90 + 5 * 46);
    }

    const top = PAD + 90 + (bs ? 6 : 5) * 46 + 30;
    const boxW = PW - 2 * PAD, boxH = PH - top - PAD - 60;
    const cell = Math.max(1, Math.floor(Math.min(boxW / pattern.width, boxH / pattern.height)));
    const prev = document.createElement("canvas");
    drawPreview(prev, pattern, cell);
    ctx.drawImage(prev, PAD + (boxW - prev.width) / 2, top);
    ctx.font = `24px ${FONT}`;
    ctx.fillStyle = "#555";
    ctx.fillText("Preview. Thread colours on screen and paper are approximate.", PAD, PH - PAD - 30);
    pages.push(await toJpeg(c));
  }

  // Key pages: one row per thread, then the backstitch thread (if any).
  const rowH = 64, sw = 48;
  const headerH = 150;
  const perPage = Math.floor((PH - headerH - PAD) / rowH);
  const colX = { sym: PAD, dmc: PAD + 140, name: PAD + 300, st: PW - PAD - 330, sk: PW - PAD - 130 };
  const rows = pattern.palette.map((p) => (ctx, y) => {
    drawSwatch(ctx, p, colX.sym, y, sw);
    ctx.fillStyle = "#111";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `28px ${FONT}`;
    ctx.fillText(p.dmc, colX.dmc, y + sw / 2);
    ctx.fillText(p.name, colX.name, y + sw / 2);
    ctx.fillText(p.count.toLocaleString(), colX.st, y + sw / 2);
    ctx.fillText(`≈ ${skeinsNeeded(p.count, details.count, details.strands)}`, colX.sk, y + sw / 2);
  });
  const bs = pattern.backstitch;
  if (bs) {
    rows.push((ctx, y) => {
      ctx.fillStyle = "#111";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `600 28px ${FONT}`;
      ctx.fillText(`Backstitch (${bs.strands} strand)`, colX.sym, y + sw / 2);
      ctx.font = `600 26px ${FONT}`;
      ctx.fillText("Line length", colX.st, y + sw / 2);
    });
    rows.push((ctx, y) => {
      const [r, g, b] = bs.thread.rgb;
      ctx.fillStyle = "#fff";
      ctx.fillRect(colX.sym, y, sw, sw);
      ctx.strokeStyle = "#333";
      ctx.lineWidth = 2;
      ctx.strokeRect(colX.sym, y, sw, sw);
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.lineWidth = 7;
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(colX.sym + 8, y + sw - 8); ctx.lineTo(colX.sym + sw - 8, y + 8); ctx.stroke();
      ctx.fillStyle = "#111";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `28px ${FONT}`;
      ctx.fillText(bs.thread.dmc, colX.dmc, y + sw / 2);
      ctx.fillText(bs.thread.name, colX.name, y + sw / 2);
      ctx.fillText(`${Math.round(lineLengthCm(bs.units, details.count))} cm`, colX.st, y + sw / 2);
      ctx.fillText(`≈ ${backstitchSkeins(bs.units, details.count)}`, colX.sk, y + sw / 2);
    });
  }
  for (let start = 0; start < rows.length; start += perPage) {
    const { c, ctx } = newPage();
    ctx.font = `700 44px ${FONT}`;
    ctx.fillText(start === 0 ? "Colour key" : "Colour key (continued)", PAD, PAD);
    ctx.font = `600 26px ${FONT}`;
    const hy = PAD + 80;
    ctx.fillText("Symbol", colX.sym, hy);
    ctx.fillText("DMC", colX.dmc, hy);
    ctx.fillText("Colour name", colX.name, hy);
    ctx.fillText("Stitches", colX.st, hy);
    ctx.fillText("Skeins", colX.sk, hy);
    rows.slice(start, start + perPage).forEach((draw, i) => draw(ctx, headerH + i * rowH));
    pages.push(await toJpeg(c));
  }

  // Chart pages
  const regions = chartRegions(pattern.width, pattern.height);
  const maxCols = Math.min(PAGE_COLS, pattern.width);
  const maxRows = Math.min(PAGE_ROWS, pattern.height);
  let cell = Math.floor(Math.min((PW - 2 * PAD) / (maxCols + 3.6), (PH - 2 * PAD - 70) / (maxRows + 3.6)));
  cell = Math.min(cell, 48);
  const region = document.createElement("canvas");
  for (const [i, r] of regions.entries()) {
    const { c, ctx } = newPage();
    ctx.font = `600 30px ${FONT}`;
    ctx.fillText(
      `${details.count}-count  ·  Chart page ${i + 1} of ${regions.length}  ·  ` +
      `columns ${r.x0 + 1}–${r.x0 + r.cols}, rows ${r.y0 + 1}–${r.y0 + r.rows}`,
      PAD, PAD
    );
    drawChart(region, pattern, { ...r, cell, colour: true });
    ctx.drawImage(region, PAD, PAD + 60);
    pages.push(await toJpeg(c));
  }

  releasePage();
  region.width = region.height = 0;
  return buildPdf(pages, { margin: 0, title });
}

/** Offer the PDF through the Share sheet (Save to Files, Print, AirDrop), or download it. */
/** Save the PDF straight to the device (Downloads on Android and computers). */
export function downloadFile(bytes, filename) {
  const file = new File([bytes], filename, { type: "application/pdf" });
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Open the system Share sheet; download instead if sharing files isn't possible. */
export async function shareOrDownload(bytes, filename) {
  const file = new File([bytes], filename, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if (e.name === "AbortError") return; // user closed the sheet
    }
  }
  downloadFile(bytes, filename);
}

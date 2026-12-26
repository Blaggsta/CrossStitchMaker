// App flow: Picture → Crop → Background → Size → Charts, plus My Charts (saved charts).

import { Cropper } from "./crop.js";
import {
  AIDA_COUNTS, finishedSize, chartDetails, fromInches, skeinsNeeded, MAX_STITCHES_PER_SIDE,
} from "./sizing.js";
import { resampleMasked } from "./resample.js";
import { choosePalette, buildPattern, stitchCount, EMPTY } from "./palette.js";
import { blackThreshold, buildMonoPattern, START_BLACK } from "./mono.js";
import {
  buildBackstitch, normaliseSettings, BACKSTITCH_THREADS, threadInfo, lineLengthCm, backstitchSkeins,
} from "./backstitch.js";
import { Cleaner, MAX_ZOOM } from "./clean.js";
import { maskFromAlpha, rleEncode, rleDecode } from "./mask.js";
import { drawChart, drawPreview, fitCell, chartMargins } from "./chart.js";
import { prefersWhiteText } from "./color.js";
import { makeChartPdf, shareOrDownload, downloadFile } from "./export.js";
import { listCharts, loadChart, saveChart, updateMeta, duplicateChart, deleteChart } from "./store.js";

const MAX_SOURCE_SIDE = 2000; // downscale big photos on load; plenty for 500 stitches
const STEPS = ["upload", "crop", "clean", "size", "results"];

const $ = (sel) => document.querySelector(sel);

const state = {
  source: null,      // canvas with the picture
  picture: null,     // the same picture as a Blob, for saving
  chartId: null,     // id in My Charts of the chart being worked on, if saved
  lastStep: "upload",
  pixels: null,      // ImageData of source
  cropper: null,
  results: null,     // { [count]: { pattern, details } }
  pdf: null,         // last exported PDF, ready to share
  current: 16,
  backstitch: normaliseSettings(null), // settings shared by all three charts
  zoom: 3,           // index into ZOOMS
};
const ZOOMS = [4, 7, 10, 14, 20, 28]; // CSS px per stitch in the viewer

// --- Navigation --------------------------------------------------------------

/** Can this step be shown yet? Each needs the one before it to be done. */
function canReach(step) {
  if (step === "crop") return !!state.source;
  if (step === "clean" || step === "size") return !!state.cropper;
  if (step === "results") return !!state.results;
  return true;
}

function go(step) {
  if (step === "results" && !state.results) step = "size";
  if ((step === "size" || step === "clean") && !state.cropper) step = "upload";
  if (step === "crop" && !state.source) step = "upload";
  for (const s of [...STEPS, "library"]) $(`#step-${s}`).hidden = s !== step;
  if (STEPS.includes(step)) state.lastStep = step;
  state.step = step;
  refreshTabs();
  if (step === "crop") requestAnimationFrame(() => state.cropper?.layout());
  if (step === "clean") requestAnimationFrame(() => { cleaner.show(state.cropper.getCrop()); refreshCleanButtons(); });
  else cleaner.hide();
  monoGrid = null; // the crop or background may have changed
  if (step === "size") updateSizeHints();
  if (step === "upload") renderRecent();
  if (step === "library") renderLibrary();
  window.scrollTo(0, 0);
}

/** The step bar doubles as tabs: any step that's ready can be tapped. */
function refreshTabs() {
  const idx = STEPS.indexOf(state.step); // -1 on My Charts: no tab current
  document.querySelectorAll(".steps button").forEach((b, i) => {
    const step = b.dataset.go;
    b.disabled = !canReach(step);
    b.classList.toggle("done", idx >= 0 && i < idx);
    if (i === idx) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  });
}

/** The picture, crop or settings changed: the charts no longer match. */
function invalidateResults() {
  if (!state.results) return;
  state.results = null;
  refreshTabs();
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-go]");
  if (t) go(t.dataset.go);
});

let toastTimer = 0;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function busy(on, text = "Working…") {
  $("#busy").hidden = !on;
  $("#busy-text").textContent = text;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

// --- 1. Picture --------------------------------------------------------------

async function loadImage(file) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    img = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const el = new Image();
      el.onload = () => { URL.revokeObjectURL(url); resolve(el); };
      el.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read that picture.")); };
      el.src = url;
    });
  }
  const w0 = img.width, h0 = img.height;
  const s = Math.min(1, MAX_SOURCE_SIDE / Math.max(w0, h0));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w0 * s));
  c.height = Math.max(1, Math.round(h0 * s));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  return c;
}

async function onPicked(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  busy(true, "Opening picture…");
  try {
    const original = await loadImage(file);
    const picture = await encodePicture(original);
    original.width = original.height = 0; // free memory
    // Work from the saved copy, so remaking a reopened chart gives the same result.
    const canvas = await loadImage(picture);
    setPicture(canvas, picture);
    state.chartId = null; // a new picture starts a new chart
    go("crop");
  } catch (err) {
    alert(err.message || "Could not open that picture.");
  } finally {
    busy(false);
  }
}

/** Make the downscaled picture into a Blob for My Charts. PNG keeps transparency. */
function encodePicture(canvas) {
  const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  let alpha = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) { alpha = true; break; }
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not store that picture."))),
      alpha ? "image/png" : "image/jpeg", 0.92);
  });
}

/**
 * Start working on a picture, optionally with a saved crop and background mask.
 * Without a saved mask, transparent areas (e.g. an iPhone "Lift subject"
 * cut-out) start as removed.
 */
function setPicture(canvas, picture, crop = null, mask = null) {
  state.source = canvas;
  state.picture = picture;
  state.pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  cleaner.setPicture(canvas, mask ?? maskFromAlpha(state.pixels.data, canvas.width, canvas.height));
  // Drawn lines belong to the old picture; keep the on/off, slider and thread choices.
  state.backstitch = { ...state.backstitch, strokes: [] };
  state.results = null;
  state.pdf = null;
  state.cropper?.destroy();
  state.cropper = new Cropper($("#crop-canvas"), canvas, onCropChanged, crop);
  showCropInfo();
}

// "Take a photo" opens the camera; "Choose a picture" opens Photos / Files.
document.querySelectorAll(".file-input").forEach((el) => el.addEventListener("change", onPicked));

// --- 2. Crop -----------------------------------------------------------------

function showCropInfo() {
  const c = state.cropper.getCrop();
  const ratio = c.w / c.h;
  $("#crop-info").textContent = `Shape: ${ratio >= 1 ? ratio.toFixed(2) + " : 1 (wide)" : "1 : " + (1 / ratio).toFixed(2) + " (tall)"}`;
}

function onCropChanged() {
  showCropInfo();
  invalidateResults();
}

$("#crop-reset").addEventListener("click", () => state.cropper?.reset());

// --- 3. Background -----------------------------------------------------------

const TOOL_HINTS = {
  keep: "Tap the thing you want to stitch. Tap again to add parts it missed.",
  remove: "Tap a part that was kept by mistake.",
  erase: "Paint over areas to leave as fabric.",
  restore: "Paint over areas to stitch again.",
};

const cleaner = new Cleaner({
  canvas: $("#clean-canvas"),
  onChange: () => { invalidateResults(); refreshCleanButtons(); },
  busy,
  toast: (t) => toast(t),
  onZoom: showZoom,
});

function showZoom(z) {
  $("#zoom-label").textContent = z > 1.01
    ? `Zoomed ${z.toFixed(1)}×${cleaner.mode === "keep" || cleaner.mode === "remove" ? " · drag to move" : " · two fingers to move"}`
    : "Pinch to zoom in";
  $("#clean-zoom-out").disabled = z <= 1.01;
  $("#clean-zoom-in").disabled = z >= MAX_ZOOM - 0.01;
  $("#clean-zoom-fit").disabled = z <= 1.01;
}
$("#clean-zoom-in").addEventListener("click", () => cleaner.zoomStep(1.6));
$("#clean-zoom-out").addEventListener("click", () => cleaner.zoomStep(1 / 1.6));
$("#clean-zoom-fit").addEventListener("click", () => cleaner.fit());

function refreshCleanButtons() {
  $("#clean-undo").disabled = !cleaner.canUndo();
  $("#clean-fit").disabled = !cleaner.subjectBounds();
}

function setTool(tool) {
  cleaner.setMode(tool);
  $("#tool-hint").textContent = TOOL_HINTS[tool];
  $("#brush-field").hidden = !(tool === "erase" || tool === "restore");
  showBrushDot();
  showZoom(cleaner.zoom);
}

document.querySelectorAll('input[name="tool"]').forEach((el) =>
  el.addEventListener("change", () => setTool(el.value)));
/** The example dot is the brush's real size on screen (the slider value is its radius in CSS px). */
function showBrushDot() {
  const r = Number($("#brush-size").value);
  const dot = $("#brush-dot");
  dot.style.width = dot.style.height = `${r * 2}px`;
  dot.classList.toggle("restore", cleaner.mode === "restore");
}

$("#brush-size").addEventListener("input", (e) => {
  cleaner.setBrush(Number(e.target.value));
  showBrushDot();
});
cleaner.setBrush(Number($("#brush-size").value));
$("#clean-undo").addEventListener("click", () => { cleaner.undo(); refreshCleanButtons(); });
$("#clean-reset").addEventListener("click", () => { cleaner.reset(); refreshCleanButtons(); });
$("#clean-fit").addEventListener("click", () => {
  const b = cleaner.subjectBounds();
  if (!b) return;
  state.cropper.setRect(b); // fires onCropChanged
  cleaner.show(state.cropper.getCrop());
  refreshCleanButtons();
  toast("Crop now fits the subject");
});
setTool("keep");

// --- 4. Size -----------------------------------------------------------------

const form = $("#size-form");

function readForm() {
  const fd = new FormData(form);
  const crop = state.cropper.getCrop();
  return {
    side: fd.get("side"),
    unit: fd.get("unit"),
    value: parseFloat(String(fd.get("value")).replace(",", ".")),
    colours: parseInt(fd.get("colours"), 10),
    style: fd.get("style"), // "colour" or "mono" (black & white)
    black: parseInt(fd.get("black"), 10),
    tidy: $("#tidy").checked,
    aspect: crop.w / crop.h,
    crop,
  };
}

function updateSizeHints() {
  if (!state.cropper) return;
  const f = readForm();
  $("#colours-out").textContent = f.colours;
  $("#colours-field").hidden = f.style === "mono";
  $("#mono-field").hidden = f.style !== "mono";
  updateMonoPreview(f);
  $("#size-error").textContent = "";
  const size = finishedSize(f);
  const tbody = $("#count-table tbody");
  tbody.textContent = "";
  if (!size) {
    $("#other-side").textContent = "";
    $("#count-table").hidden = true;
    return;
  }
  const otherIn = f.side === "width" ? size.heightIn : size.widthIn;
  const otherName = f.side === "width" ? "Height" : "Width";
  $("#other-side").textContent = `${otherName} will be about ${fromInches(otherIn, f.unit).toFixed(1)} ${f.unit}.`;
  for (const count of AIDA_COUNTS) {
    const d = chartDetails(size, count);
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${count}-count</td><td>${d.stitchesW} × ${d.stitchesH}${d.tooLarge ? " (too big)" : ""}</td>`;
    tbody.appendChild(tr);
  }
  $("#count-table").hidden = false;
}

// Live black & white preview, so the picture can be watched while sliding.
// Averaging the photo down to squares is the slow part, so that's kept until
// the size or picture changes. The split comes from the 16-count grid, as in makeCharts.
let monoGrid = null; // { key, d, rgb, empty }
let monoTimer = 0;

function updateMonoPreview(f) {
  clearTimeout(monoTimer);
  if (f.style !== "mono") return;
  const size = finishedSize(f);
  const d = size && chartDetails(size, Math.max(...AIDA_COUNTS));
  if (!d || d.tooLarge) {
    $("#mono-wrap").hidden = true;
    $("#mono-hint").textContent = d ? "That size is too big to preview." : "Enter a size above to see a preview.";
    return;
  }
  const key = JSON.stringify([f.crop, d.stitchesW, d.stitchesH]);
  const ready = monoGrid?.key === key;
  monoTimer = setTimeout(() => {
    if (state.step !== "size") return;
    if (!ready) monoGrid = { key, d, ...resampleMasked(state.pixels, f.crop, d.stitchesW, d.stitchesH, cleaner.getMask()) };
    const { rgb, empty } = monoGrid;
    const pattern = buildMonoPattern(rgb, d.stitchesW, d.stitchesH, blackThreshold(rgb, f.black, empty), { cleanup: f.tidy, empty });
    $("#mono-wrap").hidden = false;
    drawPreview($("#mono-preview"), pattern, Math.max(1, Math.floor(800 / Math.max(d.stitchesW, d.stitchesH))));
    const n = stitchCount(pattern);
    $("#mono-hint").textContent = n
      ? `Preview at ${d.count}-count: ${n.toLocaleString()} black stitches.`
      : "Nothing to stitch yet. Slide towards More.";
  }, ready ? 0 : 250); // wait for typing to pause before averaging again
}

// Looking at the Size tab keeps the charts; changing a setting means remaking them.
function onSettingsChanged() {
  updateSizeHints();
  invalidateResults();
}
form.addEventListener("input", onSettingsChanged);
form.addEventListener("change", onSettingsChanged);

function writeForm(settings) {
  if (!settings) return;
  const set = (name, value) => {
    const el = form.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
  };
  set("side", settings.side);
  set("unit", settings.unit);
  $("#size-value").value = Number.isFinite(settings.value) ? String(settings.value) : "";
  $("#colours").value = String(settings.colours);
  $("#tidy").checked = !!settings.tidy;
  set("style", settings.style ?? "colour");
  $("#black").value = String(settings.black ?? START_BLACK);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = readForm();
  const size = finishedSize(f);
  if (!size) {
    $("#size-error").textContent = "Please enter a size greater than zero.";
    $("#size-value").focus();
    return;
  }
  if (!hasStitches(f.crop)) {
    $("#size-error").textContent = "The whole picture is set as background. Go back to Background and keep something to stitch.";
    return;
  }
  const big = chartDetails(size, Math.max(...AIDA_COUNTS));
  if (big.tooLarge) {
    $("#size-error").textContent =
      `That would need more than ${MAX_STITCHES_PER_SIDE} stitches on a side at 16-count. Please choose a smaller size.`;
    return;
  }
  busy(true, "Making your charts…");
  await nextFrame();
  try {
    state.results = makeCharts(size, f);
    applyBackstitch();
    state.current = 14;
    go("results");
    renderResults();
  } catch (err) {
    if (err === NO_BLACK) {
      $("#size-error").textContent = "There's nothing dark enough to stitch. Slide “How much black” towards More.";
      return;
    }
    console.error(err);
    $("#size-error").textContent = "Something went wrong making the charts. Please try again.";
    return;
  } finally {
    busy(false);
  }
  saveCurrent(f);
});

/** Save the charts to My Charts: a new entry, or update the one that was opened. */
async function saveCurrent(f, { quiet = false } = {}) {
  const results = state.results;
  const wasSaved = !!state.chartId;
  const mask = cleaner.getMask();
  try {
    const id = await saveChart({
      id: state.chartId ?? undefined,
      picture: state.picture,
      crop: f.crop,
      mask: mask ? rleEncode(mask) : null,
      backstitch: state.backstitch,
      settings: { side: f.side, unit: f.unit, value: f.value, colours: f.colours, tidy: f.tidy, style: f.style, black: f.black },
      charts: Object.fromEntries(AIDA_COUNTS.map((c) => [c, results[c]])),
      current: state.current,
      thumb: await makeThumb(results[14].pattern),
    });
    if (state.results === results) state.chartId = id;
    if (!quiet || !wasSaved) toast(wasSaved ? "Updated in My Charts" : "Saved to My Charts");
  } catch (err) {
    console.error(err);
    toast(`Couldn't save to My Charts. ${err?.message ?? ""}`.trim());
  }
}

function makeThumb(pattern) {
  const c = document.createElement("canvas");
  drawPreview(c, pattern, Math.max(1, Math.floor(160 / Math.max(pattern.width, pattern.height))));
  return new Promise((resolve) => c.toBlob(resolve, "image/png"));
}

function hasStitches(crop) {
  const m = cleaner.getMask();
  if (!m) return true;
  const W = state.source.width;
  for (let y = crop.y; y < crop.y + crop.h; y++) {
    for (let x = crop.x; x < crop.x + crop.w; x++) if (m[y * W + x]) return true;
  }
  return false;
}

const NO_BLACK = new Error("Nothing dark enough to stitch");

function makeCharts(size, f) {
  // Choose one thread palette from the most detailed grid, so all three keys match.
  const mask = cleaner.getMask();
  const counts = [...AIDA_COUNTS].sort((a, b) => b - a);
  const grids = {};
  for (const count of counts) {
    const d = chartDetails(size, count);
    grids[count] = { d, ...resampleMasked(state.pixels, f.crop, d.stitchesW, d.stitchesH, mask) };
  }
  const top = grids[counts[0]];
  if (f.style === "mono") {
    const threshold = blackThreshold(top.rgb, f.black, top.empty);
    const out = {};
    for (const count of AIDA_COUNTS) {
      const { d, rgb, empty } = grids[count];
      out[count] = { details: d, pattern: buildMonoPattern(rgb, d.stitchesW, d.stitchesH, threshold, { cleanup: f.tidy, empty }) };
      if (!out[count].pattern.palette.length) throw NO_BLACK;
    }
    return out;
  }
  const palette = choosePalette(top.rgb, f.colours, top.empty);
  if (!palette.length) throw new Error("Nothing to stitch");
  const out = {};
  for (const count of AIDA_COUNTS) {
    const { d, rgb, empty } = grids[count];
    out[count] = { details: d, pattern: buildPattern(rgb, d.stitchesW, d.stitchesH, palette, { cleanup: f.tidy, empty }) };
  }
  return out;
}

// --- 4. Results --------------------------------------------------------------

function renderResults() {
  const strip = $("#compare");
  strip.textContent = "";
  for (const count of AIDA_COUNTS) {
    const { pattern, details } = state.results[count];
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(count === state.current));
    const c = document.createElement("canvas");
    drawPreview(c, pattern, Math.max(1, Math.floor(240 / Math.max(pattern.width, pattern.height))));
    const cap = document.createElement("div");
    cap.className = "cap";
    cap.innerHTML = `<strong>${count}-count</strong>${details.stitchesW} × ${details.stitchesH}`;
    b.append(c, cap);
    b.addEventListener("click", () => {
      state.current = count;
      renderResults();
      if (state.chartId) updateMeta(state.chartId, { current: count }).catch(() => {});
    });
    strip.appendChild(b);
  }
  renderPanel();
}

function renderPanel() {
  const { pattern, details: d } = state.results[state.current];
  const pdfReady = state.pdf && state.pdf.count === state.current && state.pdf.results === state.results;
  showPdfButtons(!!pdfReady);

  const prev = $("#preview");
  const wantPx = Math.min(1200, (prev.parentElement.clientWidth || 340) * (window.devicePixelRatio || 1));
  drawPreview(prev, pattern, Math.max(2, Math.floor(wantPx / Math.max(pattern.width, pattern.height))));

  const rows = [
    ["Fabric", `${d.count}-count ${pattern.mono ? "white " : ""}Aida`],
    ["Stitches", `${d.stitchesW} × ${d.stitchesH}`],
    ["Total stitches", stitchCount(pattern).toLocaleString()],
    ["Finished size", `${d.actualWCm.toFixed(1)} × ${d.actualHCm.toFixed(1)} cm\n(${d.actualWIn.toFixed(2)} × ${d.actualHIn.toFixed(2)} in)`],
    ["Fabric to buy", `${d.fabricWCm.toFixed(1)} × ${d.fabricHCm.toFixed(1)} cm\n(${d.fabricWIn.toFixed(1)} × ${d.fabricHIn.toFixed(1)} in)`],
    ["Strands", `${d.strands} for cross stitch`],
    ["Colours", pattern.mono ? "Black only" : String(pattern.palette.length)],
  ];
  const dl = $("#details");
  dl.textContent = "";
  for (const [k, v] of rows) {
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v; dd.style.whiteSpace = "pre-line";
    dl.append(dt, dd);
  }

  const body = $("#key-body");
  body.textContent = "";
  for (const p of pattern.palette) {
    const tr = document.createElement("tr");
    const [r, g, b] = p.rgb;
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = `rgb(${r},${g},${b})`;
    sw.style.color = prefersWhiteText(r, g, b) ? "#fff" : "#000";
    sw.textContent = p.symbol;
    const cells = [sw, p.dmc, p.name, p.count.toLocaleString(), `≈ ${skeinsNeeded(p.count, d.count, d.strands)}`];
    cells.forEach((v, i) => {
      const td = document.createElement("td");
      if (i >= 3) td.className = "num";
      if (v instanceof Node) td.appendChild(v); else td.textContent = v;
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }

  const bs = pattern.backstitch;
  if (bs) {
    const head = document.createElement("tr");
    head.className = "key-section";
    head.innerHTML = `<td colspan="3">Backstitch (${bs.strands} strand)</td><td class="num">Line</td><td></td>`;
    body.appendChild(head);
    const tr = document.createElement("tr");
    const sw = document.createElement("span");
    sw.className = "line-swatch";
    sw.style.setProperty("--line-colour", `rgb(${bs.thread.rgb.join(",")})`);
    const cells = [sw, bs.thread.dmc, bs.thread.name, `${Math.round(lineLengthCm(bs.units, d.count))} cm`, `≈ ${backstitchSkeins(bs.units, d.count)}`];
    cells.forEach((v, i) => {
      const td = document.createElement("td");
      if (i >= 3) td.className = "num";
      if (v instanceof Node) td.appendChild(v); else td.textContent = v;
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }
  showBackstitchControls();
}

// --- Backstitch ----------------------------------------------------------------

const bsThread = $("#bs-thread");
for (const n of BACKSTITCH_THREADS) {
  const t = threadInfo(n);
  const o = document.createElement("option");
  o.value = n;
  o.textContent = `${t.dmc} ${t.name}`;
  bsThread.appendChild(o);
}

/** Work out the lines for all three charts from the current settings. */
function applyBackstitch() {
  if (!state.results) return;
  for (const count of AIDA_COUNTS) {
    const r = state.results[count];
    r.pattern = { ...r.pattern, backstitch: buildBackstitch(r.pattern, state.backstitch) };
  }
  state.pdf = null; // the PDF no longer matches
}

function showBackstitchControls() {
  const s = state.backstitch;
  $("#bs-on").checked = s.on;
  $("#bs-controls").hidden = !s.on;
  $("#bs-about").hidden = s.on; // keep the slider close to the picture
  $("#bs-level").value = String(s.level);
  bsThread.value = s.thread;
  $("#bs-clear").hidden = !s.strokes.length;
  if (!state.results) return;
  const { pattern, details } = state.results[state.current];
  let hint = "";
  if (s.on) {
    const bs = pattern.backstitch;
    const hasFabric = pattern.grid.includes(EMPTY);
    if (!bs && s.level === 0 && !hasFabric) {
      hint = "“Outline only” goes round a subject with its background removed. This chart has no background removed, so slide right for detail lines, or draw your own.";
    } else if (!bs) {
      hint = "No lines yet. Slide right for more, or draw your own.";
    } else {
      hint = `About ${Math.round(lineLengthCm(bs.units, details.count))} cm of backstitch on this chart.`;
    }
  }
  $("#bs-hint").textContent = hint;
}

let saveTimer = 0;
/** Save backstitch changes a moment after the last one. */
function scheduleSave() {
  if (!state.results) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (state.results) saveCurrent(readForm(), { quiet: true }); }, 800);
}

let levelFrame = 0;
function backstitchChanged() {
  cancelAnimationFrame(levelFrame);
  levelFrame = requestAnimationFrame(() => {
    applyBackstitch();
    renderResults();
    scheduleSave();
  });
}

$("#bs-on").addEventListener("change", (e) => {
  state.backstitch = { ...state.backstitch, on: e.target.checked };
  backstitchChanged();
});
$("#bs-level").addEventListener("input", (e) => {
  state.backstitch = { ...state.backstitch, level: Number(e.target.value) };
  backstitchChanged();
});
bsThread.addEventListener("change", () => {
  state.backstitch = { ...state.backstitch, thread: bsThread.value };
  backstitchChanged();
});
$("#bs-clear").addEventListener("click", () => {
  if (!confirm("Remove the lines you drew or erased yourself? The automatic lines stay.")) return;
  state.backstitch = { ...state.backstitch, strokes: [] };
  backstitchChanged();
});
$("#bs-edit").addEventListener("click", () => openViewer(true));

function startNew() {
  state.results = null;
  state.chartId = null;
  go("upload");
}
$("#start-over").addEventListener("click", startNew);

// --- My Charts ---------------------------------------------------------------

let thumbUrls = [];

function formatDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function chartItem(meta, withActions) {
  const li = document.createElement("li");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "chart-open";
  open.addEventListener("click", () => openChart(meta.id));
  const img = document.createElement("img");
  img.className = "chart-thumb";
  img.alt = "";
  if (meta.thumb instanceof Blob) {
    const url = URL.createObjectURL(meta.thumb);
    thumbUrls.push(url);
    img.src = url;
  }
  const text = document.createElement("div");
  text.className = "chart-text";
  const name = document.createElement("strong");
  name.textContent = meta.name;
  const sub = document.createElement("span");
  sub.textContent = meta.summary;
  const when = document.createElement("span");
  when.textContent = `Changed ${formatDate(meta.updated)}`;
  text.append(name, sub, when);
  open.append(img, text);
  li.appendChild(open);

  if (withActions) {
    const actions = document.createElement("div");
    actions.className = "chart-actions";
    const add = (label, fn, cls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn btn-small ${cls}`;
      b.textContent = label;
      b.addEventListener("click", fn);
      actions.appendChild(b);
    };
    add("Rename", () => renameChart(meta));
    add("Duplicate", () => libraryAction(() => duplicateChart(meta.id), "Copy made"));
    add("Delete", () => removeChart(meta), "btn-danger");
    li.appendChild(actions);
  }
  return li;
}

async function fetchList() {
  try {
    return await listCharts();
  } catch (err) {
    console.error(err);
    return null;
  }
}

async function renderRecent() {
  const list = await fetchList();
  if (state.step !== "upload") return;
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
  const ul = $("#recent-list");
  ul.textContent = "";
  $("#recent").hidden = !list?.length;
  for (const meta of (list ?? []).slice(0, 3)) ul.appendChild(chartItem(meta, false));
}

async function renderLibrary() {
  const list = await fetchList();
  if (state.step !== "library") return;
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
  const ul = $("#library-list");
  ul.textContent = "";
  $("#library-error").textContent = list ? "" : "Saved charts can't be opened in this browser (private browsing can block saving).";
  $("#library-empty").hidden = !list || list.length > 0;
  for (const meta of list ?? []) ul.appendChild(chartItem(meta, true));
}

async function libraryAction(fn, message) {
  try {
    await fn();
    if (message) toast(message);
  } catch (err) {
    console.error(err);
    toast("Sorry, that didn't work.");
  }
  renderLibrary();
}

function renameChart(meta) {
  const name = prompt("Chart name", meta.name);
  if (name === null || !name.trim() || name.trim() === meta.name) return;
  libraryAction(() => updateMeta(meta.id, { name: name.trim().slice(0, 80) }));
}

function removeChart(meta) {
  if (!confirm(`Delete “${meta.name}”? This can't be undone.`)) return;
  libraryAction(async () => {
    await deleteChart(meta.id);
    if (state.chartId === meta.id) state.chartId = null;
  }, "Chart deleted");
}

async function openChart(id) {
  busy(true, "Opening chart…");
  try {
    const found = await loadChart(id);
    if (!found) throw new Error("That chart couldn't be found.");
    const { meta, data } = found;
    const canvas = await loadImage(data.picture);
    let mask = null;
    if (data.mask) {
      try { mask = rleDecode(data.mask); } catch { mask = null; }
      if (mask && mask.length !== canvas.width * canvas.height) mask = null;
    }
    setPicture(canvas, data.picture, data.crop, mask);
    writeForm(data.settings);
    state.results = data.charts;
    state.backstitch = normaliseSettings(data.backstitch);
    state.chartId = id;
    state.current = AIDA_COUNTS.includes(meta.current) ? meta.current : 14;
    go("results");
    renderResults();
  } catch (err) {
    console.error(err);
    alert(err.message || "Sorry, that chart couldn't be opened.");
  } finally {
    busy(false);
  }
}

$("#open-library").addEventListener("click", () => go("library"));
$("#library-back").addEventListener("click", () => go(state.lastStep));
$("#library-new").addEventListener("click", startNew);

// --- Chart viewer ------------------------------------------------------------

function renderViewer() {
  const { pattern } = state.results[state.current];
  const dpr = window.devicePixelRatio || 1;
  const want = Math.round(ZOOMS[state.zoom] * dpr);
  const cell = fitCell(pattern.width, pattern.height, want);
  const canvas = $("#chart-canvas");
  drawChart(canvas, pattern, { cell, colour: true });
  canvas.style.width = canvas.width / dpr + "px";
  canvas.style.height = canvas.height / dpr + "px";
  state.viewerCell = cell;
  $("#zoom-out").disabled = state.zoom === 0;
  $("#zoom-in").disabled = state.zoom === ZOOMS.length - 1 || cell < want;
  $("#line-undo").disabled = !state.backstitch.strokes.length;
}

function openViewer(editLines) {
  $("#viewer-title").textContent = editLines ? `Backstitch – ${state.current}-count` : `${state.current}-count chart`;
  $("#viewer").hidden = false;
  $("#viewer-tools").hidden = !editLines;
  state.editLines = editLines;
  if (editLines) {
    // Drawing needs the lines visible.
    if (!state.backstitch.on) { state.backstitch = { ...state.backstitch, on: true }; applyBackstitch(); }
    if (state.zoom < 3) state.zoom = 3; // big enough squares to aim at holes
    setLineTool(document.querySelector('input[name="line-tool"]:checked').value);
  } else {
    $("#chart-canvas").style.touchAction = "auto";
  }
  document.body.style.overflow = "hidden";
  renderViewer();
}

$("#view-chart").addEventListener("click", () => openViewer(false));
$("#viewer-close").addEventListener("click", () => {
  $("#viewer").hidden = true;
  document.body.style.overflow = "";
  if (state.editLines) {
    state.editLines = false;
    renderResults(); // previews and key show the new lines
  }
});

// Drawing and erasing lines. Strokes are stored as fractions of the chart's
// size, so they apply to all three counts (see backstitch.js).
const LINE_HINTS = {
  draw: "Drag along the holes to draw a line.",
  erase: "Drag over lines to remove them.",
  move: "Drag to move around the chart.",
};
let lineTool = "draw";
let lineDrag = null;

function setLineTool(tool) {
  lineTool = tool;
  $("#line-hint").textContent = LINE_HINTS[tool];
  $("#chart-canvas").style.touchAction = state.editLines && tool !== "move" ? "none" : "auto";
}
document.querySelectorAll('input[name="line-tool"]').forEach((el) =>
  el.addEventListener("change", () => setLineTool(el.value)));

/** Position on the chart in squares (holes are whole numbers). */
function chartPos(e) {
  const canvas = $("#chart-canvas");
  const b = canvas.getBoundingClientRect();
  const k = canvas.width / b.width;
  const cell = state.viewerCell;
  const m = chartMargins(cell);
  return {
    x: ((e.clientX - b.left) * k - m.left) / cell,
    y: ((e.clientY - b.top) * k - m.top) / cell,
  };
}

const chartCanvas = $("#chart-canvas");
chartCanvas.addEventListener("pointerdown", (e) => {
  if (!state.editLines || lineTool === "move") return;
  e.preventDefault();
  chartCanvas.setPointerCapture(e.pointerId);
  const p = chartPos(e);
  lineDrag = { pts: [p], type: lineTool };
  drawStrokePreview();
});
chartCanvas.addEventListener("pointermove", (e) => {
  if (!lineDrag) return;
  lineDrag.pts.push(chartPos(e));
  drawStrokePreview();
});
const endLine = () => {
  const d = lineDrag;
  lineDrag = null;
  if (!d) return;
  const { pattern } = state.results[state.current];
  const W = pattern.width, H = pattern.height;
  const pts = [];
  if (d.type === "draw") {
    // Snap to holes; skip repeats.
    let last = "";
    for (const p of d.pts) {
      const hx = Math.round(p.x), hy = Math.round(p.y), k = hx + "," + hy;
      if (k !== last) { pts.push(+(hx / W).toFixed(5), +(hy / H).toFixed(5)); last = k; }
    }
    if (pts.length < 4) { renderViewer(); return; } // a tap, not a line
  } else {
    for (const p of d.pts) pts.push(+(p.x / W).toFixed(5), +(p.y / H).toFixed(5));
  }
  const stroke = d.type === "draw" ? { type: "draw", pts } : { type: "erase", pts, r: +(0.8 / W).toFixed(5) };
  state.backstitch = { ...state.backstitch, on: true, strokes: [...state.backstitch.strokes, stroke] };
  applyBackstitch();
  renderViewer();
  scheduleSave();
};
chartCanvas.addEventListener("pointerup", endLine);
chartCanvas.addEventListener("pointercancel", () => { lineDrag = null; renderViewer(); });

/** Show the stroke being drawn, before it's snapped to holes. */
function drawStrokePreview() {
  const d = lineDrag;
  const canvas = $("#chart-canvas");
  const ctx = canvas.getContext("2d");
  const cell = state.viewerCell;
  const m = chartMargins(cell);
  const n = d.pts.length;
  const a = d.pts[Math.max(0, n - 2)], b = d.pts[n - 1];
  ctx.save();
  ctx.translate(m.left, m.top);
  ctx.lineCap = "round";
  if (d.type === "draw") {
    const [r, g, bl] = threadInfo(state.backstitch.thread).rgb;
    ctx.strokeStyle = `rgba(${r},${g},${bl},0.6)`;
    ctx.lineWidth = Math.max(2, cell * 0.17);
  } else {
    ctx.strokeStyle = "rgba(179, 38, 30, 0.35)";
    ctx.lineWidth = cell * 1.6;
  }
  ctx.beginPath();
  ctx.moveTo(a.x * cell, a.y * cell);
  ctx.lineTo(b.x * cell, b.y * cell);
  ctx.stroke();
  ctx.restore();
}

$("#line-undo").addEventListener("click", () => {
  if (!state.backstitch.strokes.length) return;
  state.backstitch = { ...state.backstitch, strokes: state.backstitch.strokes.slice(0, -1) };
  applyBackstitch();
  renderViewer();
  scheduleSave();
});
$("#zoom-in").addEventListener("click", () => { state.zoom = Math.min(ZOOMS.length - 1, state.zoom + 1); renderViewer(); });
$("#zoom-out").addEventListener("click", () => { state.zoom = Math.max(0, state.zoom - 1); renderViewer(); });

// --- PDF ---------------------------------------------------------------------

// iOS only opens the Share sheet straight after a tap, so making the PDF
// and sharing it are two taps: "Export PDF", then "Share / save PDF".
// Android and computers also get "Save PDF", a straight download. iPhone
// doesn't: a download from a Home Screen web app can open a viewer with no way
// back, and the Share sheet already has "Save to Files".
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

if (!IS_IOS) $("#share-pdf").textContent = "Share PDF";

function showPdfButtons(ready) {
  $("#export-pdf").hidden = ready;
  $("#share-pdf").hidden = !ready;
  $("#save-pdf").hidden = !ready || IS_IOS;
}

$("#export-pdf").addEventListener("click", async () => {
  const { pattern, details } = state.results[state.current];
  busy(true, "Making PDF…");
  await nextFrame();
  try {
    const bytes = await makeChartPdf(pattern, details);
    state.pdf = {
      count: state.current,
      results: state.results,
      bytes,
      name: `cross-stitch-${details.count}ct-${details.stitchesW}x${details.stitchesH}.pdf`,
    };
    showPdfButtons(true);
  } catch (err) {
    console.error(err);
    alert("Sorry, the PDF could not be made.");
  } finally {
    busy(false);
  }
});

$("#share-pdf").addEventListener("click", () => {
  if (state.pdf) shareOrDownload(state.pdf.bytes, state.pdf.name);
});

$("#save-pdf").addEventListener("click", () => {
  if (state.pdf) downloadFile(state.pdf.bytes, state.pdf.name);
});

// --- Start -------------------------------------------------------------------

go("upload");

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

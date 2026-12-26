// The Background step: choose what to stitch and leave the rest as plain fabric.
//
// Tools:
//   Keep    – tap the subject; the AI cuts it out (taps add up)
//   Remove  – tap something the AI kept by mistake
//   Erase   – paint areas away by hand
//   Restore – paint areas back
// The mask is the size of the whole picture; this screen shows the cropped part.
// Zoom: pinch with two fingers (any tool), the −/+/Fit buttons, or the mouse
// wheel. When zoomed in, Keep/Remove also pan with a one-finger drag.

import {
  compose, placeRegionMask, paintLine, keptBounds, rleEncode, rleDecode, BRUSH_KEEP, BRUSH_REMOVE,
} from "./mask.js";
import { aiSupported, loadSegmenter, setSegmentImage, segment, DOWNLOAD_MB } from "./segment.js";

const MAX_UNDO = 15;
export const MAX_ZOOM = 8;
const TAP_SLOP = 10; // CSS px a finger can move and still count as a tap
const FABRIC = [[244, 240, 230], [226, 220, 206]]; // checkerboard for removed areas

export class Cleaner {
  /**
   * @param {object} o
   * @param {HTMLCanvasElement} o.canvas
   * @param {() => void} o.onChange the mask changed
   * @param {(on:boolean, text?:string) => void} o.busy
   * @param {(text:string) => void} o.toast
   * @param {(zoom:number) => void} [o.onZoom] the zoom level changed
   */
  constructor({ canvas, onChange, busy, toast, onZoom = () => {} }) {
    this.canvas = canvas;
    this.onChange = onChange;
    this.busy = busy;
    this.toast = toast;
    this.onZoom = onZoom;
    this.zoom = 1;
    this.view = { x: 0, y: 0 }; // top-left of the visible part, in picture pixels
    this.pointers = new Map(); // finger id → {x, y} in CSS px
    this.pinch = null;
    this.mode = "keep";
    this.brushCss = 24; // brush radius in CSS px
    this.source = null;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", (e) => this._down(e));
    canvas.addEventListener("pointermove", (e) => this._move(e));
    canvas.addEventListener("pointerup", (e) => this._up(e));
    canvas.addEventListener("pointercancel", (e) => this._cancel(e));
    canvas.addEventListener("wheel", (e) => {
      if (!this.source) return;
      e.preventDefault();
      // Trackpad pinch arrives as ctrl+wheel; plain wheel zooms more gently.
      this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
    }, { passive: false });
    window.addEventListener("resize", () => { if (this.visible) this.layout(); });
  }

  /** A new picture (or an opened chart). `base` comes from transparency or the saved chart. */
  setPicture(source, base = null) {
    this.source = source;
    this.W = source.width;
    this.H = source.height;
    this.base = base && base.length === this.W * this.H ? base : null;
    this.ai = null;
    this.brush = null;
    this.taps = []; // { x, y, keep } in picture pixels
    this.undoStack = [];
    this.imageKey = null;
    this.plain = null;
    this._recompose();
  }

  /** Final mask (1 = stitch), or null when the whole picture is kept. */
  getMask() { return this.mask; }

  hasChanges() { return !!(this.ai || this.brush || this.base); }

  /** Show the step for this crop. */
  show(crop) {
    this.visible = true;
    if (!this.crop || crop.x !== this.crop.x || crop.y !== this.crop.y || crop.w !== this.crop.w || crop.h !== this.crop.h) {
      this.crop = { ...crop };
      this.plain = null;
      this.zoom = 1;
      this.view = { x: crop.x, y: crop.y };
      this.onZoom(this.zoom);
    }
    this.layout();
  }

  hide() { this.visible = false; }

  layout() {
    if (!this.source || !this.crop) return;
    const parent = this.canvas.parentElement;
    const maxW = parent.clientWidth || 320;
    const maxH = Math.max(240, window.innerHeight * 0.55);
    const s = Math.min(maxW / this.crop.w, maxH / this.crop.h);
    this.scale = s; // CSS px per picture px
    const cssW = Math.round(this.crop.w * s), cssH = Math.round(this.crop.h * s);
    const dpr = Math.min(2, window.devicePixelRatio || 1); // 2 is plenty and keeps redraws fast
    this.canvas.style.width = cssW + "px";
    this.canvas.style.height = cssH + "px";
    if (this.canvas.width !== Math.round(cssW * dpr) || this.canvas.height !== Math.round(cssH * dpr)) {
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
      this.plain = null;
    }
    this.dpr = dpr;
    this.draw();
  }

  setMode(mode) { this.mode = mode; }

  // --- Zoom --------------------------------------------------------------------

  /** CSS px per picture pixel at the current zoom. */
  get k() { return this.scale * this.zoom; }

  _clampView() {
    const vw = this.crop.w / this.zoom, vh = this.crop.h / this.zoom;
    this.view.x = Math.min(Math.max(this.crop.x, this.view.x), this.crop.x + this.crop.w - vw);
    this.view.y = Math.min(Math.max(this.crop.y, this.view.y), this.crop.y + this.crop.h - vh);
  }

  /** Zoom by `factor`, keeping the picture point under (clientX, clientY) still. */
  zoomAt(factor, clientX, clientY) {
    if (!this.crop) return;
    const b = this.canvas.getBoundingClientRect();
    const px = this.view.x + (clientX - b.left) / this.k;
    const py = this.view.y + (clientY - b.top) / this.k;
    this._setZoom(this.zoom * factor, px, py, clientX - b.left, clientY - b.top);
  }

  /** Zoom in or out around the middle of the picture (the −/+ buttons). */
  zoomStep(factor) {
    const b = this.canvas.getBoundingClientRect();
    this.zoomAt(factor, b.left + b.width / 2, b.top + b.height / 2);
  }

  fit() {
    if (!this.crop) return;
    this.zoom = 1;
    this.view = { x: this.crop.x, y: this.crop.y };
    this.plain = null;
    this.onZoom(this.zoom);
    this._scheduleDraw();
  }

  /** Set the zoom so picture point (px,py) shows at canvas position (cssX,cssY). */
  _setZoom(z, px, py, cssX, cssY) {
    const zoom = Math.min(MAX_ZOOM, Math.max(1, z));
    this.zoom = zoom;
    this.view.x = px - cssX / this.k;
    this.view.y = py - cssY / this.k;
    this._clampView();
    this.plain = null;
    this.onZoom(this.zoom);
    this._scheduleDraw();
  }
  setBrush(cssRadius) { this.brushCss = cssRadius; } // stays this size on screen at any zoom

  // --- Drawing ---------------------------------------------------------------

  draw() {
    if (!this.source || !this.crop || !this.canvas.width) return;
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    const cw = this.canvas.width, ch = this.canvas.height;
    if (!this.plain) {
      const vw = this.crop.w / this.zoom, vh = this.crop.h / this.zoom;
      const { x: vx, y: vy } = this.view;
      // Zoomed right in, show picture pixels as crisp squares so edges are easy to judge.
      ctx.imageSmoothingEnabled = this.zoom * this.scale * this.dpr < 4;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(this.source, vx, vy, vw, vh, 0, 0, cw, ch);
      this.plain = ctx.getImageData(0, 0, cw, ch);
      // Picture pixel for each display column / row, worked out once per view.
      this.colMap = new Int32Array(cw);
      this.rowMap = new Int32Array(ch);
      for (let x = 0; x < cw; x++) this.colMap[x] = Math.min(this.W - 1, Math.floor(vx + (x + 0.5) * vw / cw));
      for (let y = 0; y < ch; y++) this.rowMap[y] = Math.min(this.H - 1, Math.floor(vy + (y + 0.5) * vh / ch));
    }
    const out = new ImageData(new Uint8ClampedArray(this.plain.data), cw, ch);
    const m = this.mask;
    if (m) {
      const d = out.data;
      const sq = Math.max(4, Math.round(8 * this.dpr));
      for (let y = 0; y < ch; y++) {
        const row = this.rowMap[y] * this.W;
        const cy = Math.floor(y / sq);
        for (let x = 0; x < cw; x++) {
          if (m[row + this.colMap[x]]) continue;
          const f = FABRIC[(cy + Math.floor(x / sq)) & 1];
          const p = (y * cw + x) * 4;
          // Removed: mostly fabric, with a faint ghost of the photo
          // (none where the picture itself is transparent).
          const g = 0.15 * (d[p + 3] / 255);
          d[p] = d[p] * g + f[0] * (1 - g);
          d[p + 1] = d[p + 1] * g + f[1] * (1 - g);
          d[p + 2] = d[p + 2] * g + f[2] * (1 - g);
          d[p + 3] = 255;
        }
      }
    }
    ctx.putImageData(out, 0, 0);

    // Tap markers
    const k = this.k * this.dpr;
    const r = 11 * this.dpr;
    for (const t of this.taps) {
      const x = (t.x - this.view.x) * k, y = (t.y - this.view.y) * k;
      if (x < 0 || y < 0 || x > cw || y > ch) continue;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = t.keep ? "#1e7d3a" : "#b3261e";
      ctx.fill();
      ctx.lineWidth = 2 * this.dpr;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.5, y); ctx.lineTo(x + r * 0.5, y);
      if (t.keep) { ctx.moveTo(x, y - r * 0.5); ctx.lineTo(x, y + r * 0.5); }
      ctx.stroke();
    }
  }

  _scheduleDraw() {
    if (this.drawPending) return;
    this.drawPending = true;
    requestAnimationFrame(() => { this.drawPending = false; this.draw(); });
  }

  // --- Mask layers -------------------------------------------------------------

  _recompose() {
    this.mask = compose(this.W * this.H, this.base, this.ai, this.brush);
  }

  /** Recompose only the pixels in a box (fast path while brushing). */
  _recomposeBox(box) {
    const { W, base, ai, brush } = this;
    if (!this.mask) this.mask = new Uint8Array(W * this.H).fill(1);
    const m = this.mask;
    for (let y = box.y; y < box.y1; y++) {
      for (let x = box.x; x < box.x1; x++) {
        const i = y * W + x;
        const b = brush ? brush[i] : 0;
        m[i] = b === BRUSH_KEEP ? 1 : b === BRUSH_REMOVE ? 0 : ai ? ai[i] : base ? base[i] : 1;
      }
    }
  }

  _snapshot() {
    return {
      ai: this.ai && rleEncode(this.ai),
      brush: this.brush && rleEncode(this.brush),
      taps: this.taps.slice(),
    };
  }

  _pushUndo() {
    this.undoStack.push(this._snapshot());
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  _restore(s) {
    this.ai = s.ai && rleDecode(s.ai);
    this.brush = s.brush && rleDecode(s.brush);
    this.taps = s.taps;
    this._recompose();
    this.draw();
    this.onChange();
  }

  canUndo() { return this.undoStack.length > 0; }

  undo() {
    const s = this.undoStack.pop();
    if (s) this._restore(s);
  }

  /** Back to the picture as it came in (keeps the undo history). */
  reset() {
    if (!this.ai && !this.brush && !this.taps.length) return;
    this._pushUndo();
    this.ai = null;
    this.brush = null;
    this.taps = [];
    this._recompose();
    this.draw();
    this.onChange();
  }

  /** The crop box that just fits what's kept, or null if nothing is removed. */
  subjectBounds() {
    if (!this.mask || !this.crop) return null;
    return keptBounds(this.mask, this.W, this.crop);
  }

  // --- Pointer input -----------------------------------------------------------

  _toPicture(e) {
    const b = this.canvas.getBoundingClientRect();
    return {
      x: this.view.x + (e.clientX - b.left) / this.k,
      y: this.view.y + (e.clientY - b.top) / this.k,
      cssX: e.clientX, cssY: e.clientY,
    };
  }

  _isBrush() { return this.mode === "erase" || this.mode === "restore"; }

  _down(e) {
    if (!this.source || this.working) return;
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // A second finger: this is a pinch, not a brush stroke or a tap.
      this._abandonDrag();
      this._startPinch();
      return;
    }
    if (this.pointers.size > 2 || this.pinch) return;
    const p = this._toPicture(e);
    this.drag = { start: p, last: p, panning: false, painted: false };
    if (this._isBrush()) {
      this._pushUndo();
      if (!this.brush) this.brush = new Uint8Array(this.W * this.H);
      this._paint(p, p);
      this.drag.painted = true;
    }
  }

  _move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch) { this._updatePinch(); return; }
    const d = this.drag;
    if (!d) return;
    const p = this._toPicture(e);
    if (this._isBrush()) {
      this._paint(d.last, p);
    } else if (this.zoom > 1 && (d.panning || Math.hypot(p.cssX - d.start.cssX, p.cssY - d.start.cssY) > TAP_SLOP)) {
      // Keep / Remove: a drag moves the zoomed-in picture.
      d.panning = true;
      this.view.x -= (p.cssX - d.last.cssX) / this.k;
      this.view.y -= (p.cssY - d.last.cssY) / this.k;
      this._clampView();
      this.plain = null;
      this._scheduleDraw();
    }
    d.last = this._toPicture(e);
  }

  _up(e) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      // Ignore the finger left on the screen after a pinch.
      if (this.pointers.size < 2) this.pinch = null;
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (this._isBrush()) {
      this.onChange();
      return;
    }
    if (d.panning) return;
    const p = this._toPicture(e);
    if (Math.hypot(p.cssX - d.start.cssX, p.cssY - d.start.cssY) > TAP_SLOP) return;
    this.tap(p.x, p.y, this.mode === "keep");
  }

  _cancel(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.drag?.painted) this.onChange();
    this.drag = null;
  }

  /** The first finger of a pinch may have painted a dot: take it back. */
  _abandonDrag() {
    const d = this.drag;
    this.drag = null;
    if (d?.painted) {
      const s = this.undoStack.pop();
      if (s) {
        this.ai = s.ai && rleDecode(s.ai);
        this.brush = s.brush && rleDecode(s.brush);
        this.taps = s.taps;
        this._recompose();
      }
    }
  }

  _pinchInfo() {
    const [a, b] = [...this.pointers.values()];
    return { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  _startPinch() {
    const { dist, mx, my } = this._pinchInfo();
    const r = this.canvas.getBoundingClientRect();
    this.pinch = {
      d0: dist, z0: this.zoom,
      // The picture point between the fingers stays between them.
      px: this.view.x + (mx - r.left) / this.k,
      py: this.view.y + (my - r.top) / this.k,
    };
  }

  _updatePinch() {
    const { dist, mx, my } = this._pinchInfo();
    const r = this.canvas.getBoundingClientRect();
    const pz = this.pinch;
    this._setZoom(pz.z0 * (dist / pz.d0), pz.px, pz.py, mx - r.left, my - r.top);
  }

  _paint(a, b) {
    const r = Math.max(0.5, this.brushCss / this.k); // finer when zoomed in
    const value = this.mode === "erase" ? BRUSH_REMOVE : BRUSH_KEEP;
    const box = paintLine(this.brush, this.W, this.H, a.x, a.y, b.x, b.y, r, value);
    this._recomposeBox(box);
    this._scheduleDraw();
  }

  // --- AI cut-out --------------------------------------------------------------

  async tap(x, y, keep) {
    if (!aiSupported()) {
      this.toast("The cut-out tool doesn't work in this browser. Use Erase instead.");
      return;
    }
    if (!keep && !this.taps.some((t) => t.keep)) {
      this.toast("First tap what you want to keep, using Keep.");
      return;
    }
    const before = this._snapshot();
    this._pushUndo();
    this.taps.push({ x, y, keep });
    this.draw();
    try {
      await this._runAi();
    } catch (err) {
      console.error(err);
      this.undoStack.pop();
      this._restore(before);
      this.toast(err.message || "Sorry, the cut-out didn't work.");
    }
  }

  async _runAi() {
    this.working = true;
    const crop = { ...this.crop };
    try {
      this.busy(true, `Getting the cut-out tool ready (about ${DOWNLOAD_MB} MB, first time only)…`);
      await loadSegmenter((f) => this.busy(true, `Downloading the cut-out tool… ${Math.round(f * 100)}%`));
      const key = `${crop.x},${crop.y},${crop.w},${crop.h}`;
      if (this.imageKey !== key) {
        this.busy(true, "Looking at your picture…");
        await setSegmentImage(this.source, crop);
        this.imageKey = key;
      }
      const taps = this.taps
        .filter((t) => t.x >= crop.x && t.y >= crop.y && t.x < crop.x + crop.w && t.y < crop.y + crop.h)
        .map((t) => ({ x: (t.x - crop.x) / crop.w, y: (t.y - crop.y) / crop.h, keep: t.keep }));
      if (!taps.some((t) => t.keep)) {
        this.ai = null;
      } else {
        this.busy(true, "Finding the subject… this can take 10 seconds or so.");
        const res = await segment(taps);
        // Erase / Restore touch-ups stay on top of the new cut-out.
        this.ai = placeRegionMask(this.W, this.H, crop, res.mask, res.width, res.height);
      }
      this._recompose();
      this.draw();
      this.onChange();
      if (this.mask && !keptBounds(this.mask, this.W, crop)) {
        this.toast("Nothing was kept. Try tapping the middle of the subject.");
      }
    } finally {
      this.working = false;
      this.busy(false);
    }
  }
}

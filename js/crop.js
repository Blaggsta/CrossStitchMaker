// Touch-friendly crop box: drag inside to move, drag a corner to resize.

const HANDLE = 28; // touch radius in CSS px
const MIN_SIZE = 16; // image px

export class Cropper {
  /**
   * @param {HTMLCanvasElement} canvas display canvas
   * @param {HTMLCanvasElement} source canvas holding the (downscaled) picture
   * @param {() => void} onChange called whenever the user changes the crop
   * @param {{x:number,y:number,w:number,h:number}|null} initial saved crop to start from
   */
  constructor(canvas, source, onChange = () => {}, initial = null) {
    this.canvas = canvas;
    this.source = source;
    this.onChange = onChange;
    this.rect = { x: 0, y: 0, w: source.width, h: source.height };
    if (initial) {
      const W = source.width, H = source.height;
      const x = Math.min(Math.max(0, initial.x), W - MIN_SIZE);
      const y = Math.min(Math.max(0, initial.y), H - MIN_SIZE);
      const w = Math.min(Math.max(MIN_SIZE, initial.w), W - x);
      const h = Math.min(Math.max(MIN_SIZE, initial.h), H - y);
      if ([x, y, w, h].every(Number.isFinite)) this.rect = { x, y, w, h };
    }
    this.drag = null;
    this._bind();
    this.layout();
  }

  _bind() {
    const c = this.canvas;
    c.style.touchAction = "none";
    this._down = (e) => this.pointerDown(e);
    this._move = (e) => this.pointerMove(e);
    this._up = () => { this.drag = null; };
    this._resize = () => this.layout();
    c.addEventListener("pointerdown", this._down);
    c.addEventListener("pointermove", this._move);
    c.addEventListener("pointerup", this._up);
    c.addEventListener("pointercancel", this._up);
    window.addEventListener("resize", this._resize);
  }

  destroy() {
    const c = this.canvas;
    c.removeEventListener("pointerdown", this._down);
    c.removeEventListener("pointermove", this._move);
    c.removeEventListener("pointerup", this._up);
    c.removeEventListener("pointercancel", this._up);
    window.removeEventListener("resize", this._resize);
  }

  /** Fit the picture into the available width and a max height. */
  layout() {
    const parent = this.canvas.parentElement;
    const maxW = parent.clientWidth || 320;
    const maxH = Math.max(240, window.innerHeight * 0.55);
    const s = Math.min(maxW / this.source.width, maxH / this.source.height);
    this.scale = s; // CSS px per image px
    const cssW = Math.round(this.source.width * s);
    const cssH = Math.round(this.source.height * s);
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = cssW + "px";
    this.canvas.style.height = cssH + "px";
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.dpr = dpr;
    this.draw();
  }

  reset() {
    this.rect = { x: 0, y: 0, w: this.source.width, h: this.source.height };
    this.draw();
    this.onChange();
  }

  /** Set the crop box (e.g. "Fit crop to subject"). */
  setRect(r) {
    const W = this.source.width, H = this.source.height;
    const x = Math.min(Math.max(0, r.x), W - MIN_SIZE);
    const y = Math.min(Math.max(0, r.y), H - MIN_SIZE);
    this.rect = { x, y, w: Math.min(Math.max(MIN_SIZE, r.w), W - x), h: Math.min(Math.max(MIN_SIZE, r.h), H - y) };
    this.draw();
    this.onChange();
  }

  getCrop() {
    const r = this.rect;
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
  }

  _toImage(e) {
    const b = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - b.left) / this.scale, y: (e.clientY - b.top) / this.scale };
  }

  pointerDown(e) {
    const p = this._toImage(e);
    const r = this.rect;
    const tol = HANDLE / this.scale;
    const corners = { nw: [r.x, r.y], ne: [r.x + r.w, r.y], sw: [r.x, r.y + r.h], se: [r.x + r.w, r.y + r.h] };
    let mode = null;
    for (const [k, [cx, cy]] of Object.entries(corners)) {
      if (Math.abs(p.x - cx) < tol && Math.abs(p.y - cy) < tol) { mode = k; break; }
    }
    if (!mode && p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) mode = "move";
    if (!mode) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { mode, start: p, rect: { ...r } };
    e.preventDefault();
  }

  pointerMove(e) {
    if (!this.drag) return;
    const p = this._toImage(e);
    const { mode, start, rect: o } = this.drag;
    const dx = p.x - start.x, dy = p.y - start.y;
    const W = this.source.width, H = this.source.height;
    let { x, y, w, h } = o;
    if (mode === "move") {
      x = Math.min(Math.max(0, o.x + dx), W - o.w);
      y = Math.min(Math.max(0, o.y + dy), H - o.h);
    } else {
      let left = o.x, top = o.y, right = o.x + o.w, bottom = o.y + o.h;
      if (mode.includes("w")) left = Math.min(Math.max(0, left + dx), right - MIN_SIZE);
      if (mode.includes("e")) right = Math.max(Math.min(W, right + dx), left + MIN_SIZE);
      if (mode.includes("n")) top = Math.min(Math.max(0, top + dy), bottom - MIN_SIZE);
      if (mode.includes("s")) bottom = Math.max(Math.min(H, bottom + dy), top + MIN_SIZE);
      x = left; y = top; w = right - left; h = bottom - top;
    }
    this.rect = { x, y, w, h };
    this.draw();
    this.onChange();
  }

  draw() {
    const ctx = this.canvas.getContext("2d");
    const k = this.scale * this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.source, 0, 0, this.canvas.width, this.canvas.height);
    const r = this.rect;
    const rx = r.x * k, ry = r.y * k, rw = r.w * k, rh = r.h * k;
    // dim outside the crop
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.rect(0, 0, this.canvas.width, this.canvas.height);
    ctx.rect(rx, ry, rw, rh);
    ctx.fill("evenodd");
    // Every line is white over a wider dark one, so it shows on any picture.
    const d = this.dpr;
    const twoTone = (path, width, light, dark) => {
      for (const [style, w] of [[dark, width + 2], [light, width]]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = w * d;
        ctx.beginPath();
        path();
        ctx.stroke();
      }
    };
    twoTone(() => {
      for (let i = 1; i < 3; i++) {
        ctx.moveTo(rx + (rw * i) / 3, ry); ctx.lineTo(rx + (rw * i) / 3, ry + rh);
        ctx.moveTo(rx, ry + (rh * i) / 3); ctx.lineTo(rx + rw, ry + (rh * i) / 3);
      }
    }, 1, "rgba(255,255,255,0.7)", "rgba(0,0,0,0.2)");
    // Keep the border and handles whole when the box is at the picture's edge.
    const W = this.canvas.width, H = this.canvas.height;
    const inside = (v, max, pad) => Math.min(Math.max(v, pad), max - pad);
    const bx = inside(rx, W, 2 * d), by = inside(ry, H, 2 * d);
    twoTone(() => ctx.rect(bx, by, inside(rx + rw, W, 2 * d) - bx, inside(ry + rh, H, 2 * d) - by), 2, "#fff", "rgba(0,0,0,0.65)");
    // corner handles: maroon, white ring, thin dark edge
    const half = 9 * d;
    for (const [cx, cy] of [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]]) {
      const hx = inside(cx, W, half), hy = inside(cy, H, half);
      for (const [style, inset] of [["#2b2522", 0], ["#fff", 1], ["#8b2e3c", 3]]) {
        const r = half - inset * d;
        ctx.fillStyle = style;
        ctx.fillRect(hx - r, hy - r, r * 2, r * 2);
      }
    }
  }
}

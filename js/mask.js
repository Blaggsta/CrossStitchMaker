// Background masks: which source pixels to stitch (1) and which to leave as fabric (0).
// Pure functions, no DOM, so they can be unit tested.
//
// The Background step keeps three layers, all the size of the source picture:
//   base  – from the picture's transparency or a saved chart (null = keep all)
//   ai    – from the AI cut-out (null = not used)
//   brush – Erase / Restore strokes: 0 = untouched, 1 = keep, 2 = remove
// compose() merges them: a brush stroke wins, then the AI, then the base.

export const BRUSH_KEEP = 1;
export const BRUSH_REMOVE = 2;

/** Mask from alpha (pixels at least half opaque are kept), or null if nothing is transparent. */
export function maskFromAlpha(data, w, h) {
  const n = w * h;
  let any = false;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 128) { any = true; break; }
  if (!any) return null;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = data[i * 4 + 3] >= 128 ? 1 : 0;
  return m;
}

/** Merge the layers. Returns null when everything is kept. */
export function compose(n, base, ai, brush) {
  if (!base && !ai && !brush) return null;
  const out = new Uint8Array(n);
  let allKept = true;
  for (let i = 0; i < n; i++) {
    const b = brush ? brush[i] : 0;
    let v;
    if (b === BRUSH_KEEP) v = 1;
    else if (b === BRUSH_REMOVE) v = 0;
    else if (ai) v = ai[i];
    else if (base) v = base[i];
    else v = 1;
    out[i] = v;
    if (!v) allKept = false;
  }
  return allKept ? null : out;
}

/**
 * Write an AI result into a full-size layer. Inside `region` the result is
 * scaled up (nearest pixel); outside it everything counts as background.
 * @param {Uint8Array} result 1 = subject, length rw*rh
 */
export function placeRegionMask(w, h, region, result, rw, rh) {
  const out = new Uint8Array(w * h);
  const x1 = Math.min(w, region.x + region.w), y1 = Math.min(h, region.y + region.h);
  for (let y = Math.max(0, region.y); y < y1; y++) {
    const ry = Math.min(rh - 1, Math.floor(((y - region.y) * rh) / region.h));
    for (let x = Math.max(0, region.x); x < x1; x++) {
      const rx = Math.min(rw - 1, Math.floor(((x - region.x) * rw) / region.w));
      out[y * w + x] = result[ry * rw + rx];
    }
  }
  return out;
}

/** Paint a round brush along a line from (x0,y0) to (x1,y1). Returns the touched box. */
export function paintLine(layer, w, h, x0, y0, x1, y1, r, value) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(1, r / 2)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    paintCircle(layer, w, h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, value);
  }
  return {
    x: Math.max(0, Math.floor(Math.min(x0, x1) - r)),
    y: Math.max(0, Math.floor(Math.min(y0, y1) - r)),
    x1: Math.min(w, Math.ceil(Math.max(x0, x1) + r) + 1),
    y1: Math.min(h, Math.ceil(Math.max(y0, y1) + r) + 1),
  };
}

export function paintCircle(layer, w, h, cx, cy, r, value) {
  const r2 = r * r;
  const ya = Math.max(0, Math.floor(cy - r)), yb = Math.min(h - 1, Math.ceil(cy + r));
  const xa = Math.max(0, Math.floor(cx - r)), xb = Math.min(w - 1, Math.ceil(cx + r));
  for (let y = ya; y <= yb; y++) {
    const dy = y + 0.5 - cy;
    for (let x = xa; x <= xb; x++) {
      const dx = x + 0.5 - cx;
      if (dx * dx + dy * dy <= r2) layer[y * w + x] = value;
    }
  }
}

/** Smallest box inside `region` holding every kept pixel, or null if none are kept. */
export function keptBounds(mask, w, region) {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  const x1 = region.x + region.w, y1 = region.y + region.h;
  for (let y = region.y; y < y1; y++) {
    for (let x = region.x; x < x1; x++) {
      if (!mask || mask[y * w + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** How many pixels inside `region` are kept. */
export function countKept(mask, w, region) {
  if (!mask) return region.w * region.h;
  let n = 0;
  for (let y = region.y; y < region.y + region.h; y++) {
    for (let x = region.x; x < region.x + region.w; x++) n += mask[y * w + x];
  }
  return n;
}

/**
 * Run-length encode a layer for storage and undo: a photo mask shrinks from
 * megabytes to a few kilobytes.
 * @returns {{n:number, values:Uint8Array, lengths:Uint32Array}}
 */
export function rleEncode(arr) {
  const values = [], lengths = [];
  let i = 0;
  while (i < arr.length) {
    const v = arr[i];
    let j = i + 1;
    while (j < arr.length && arr[j] === v) j++;
    values.push(v);
    lengths.push(j - i);
    i = j;
  }
  return { n: arr.length, values: Uint8Array.from(values), lengths: Uint32Array.from(lengths) };
}

export function rleDecode(rle) {
  const out = new Uint8Array(rle.n);
  let p = 0;
  for (let k = 0; k < rle.values.length; k++) {
    out.fill(rle.values[k], p, p + rle.lengths[k]);
    p += rle.lengths[k];
  }
  return out;
}

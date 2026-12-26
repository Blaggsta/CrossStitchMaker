// Box-filter downscale: average the pixels under each stitch.

/**
 * @param {{data:Uint8ClampedArray|number[], width:number, height:number}} img RGBA pixels
 * @param {{x:number,y:number,w:number,h:number}} crop region in image pixels
 * @param {number} outW stitches across
 * @param {number} outH stitches down
 * @returns {Uint8Array} RGB triples, outW*outH*3. Transparent pixels count as white.
 */
export function resampleToGrid(img, crop, outW, outH) {
  return resampleMasked(img, crop, outW, outH, null).rgb;
}

/**
 * Like resampleToGrid, but only kept pixels (mask = 1) are averaged, so the
 * background doesn't bleed into the subject's edge colours. A stitch with less
 * than half of its area kept is left as fabric.
 * @param {Uint8Array|null} mask one byte per image pixel, or null to keep all
 * @returns {{rgb:Uint8Array, empty:Uint8Array|null}} empty[i] = 1 for fabric cells
 */
export function resampleMasked(img, crop, outW, outH, mask) {
  const { data, width } = img;
  const out = new Uint8Array(outW * outH * 3);
  const empty = mask ? new Uint8Array(outW * outH) : null;
  const sx = crop.w / outW;
  const sy = crop.h / outH;

  for (let gy = 0; gy < outH; gy++) {
    const y0 = crop.y + gy * sy;
    const y1 = y0 + sy;
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(Math.ceil(y1), img.height);
    for (let gx = 0; gx < outW; gx++) {
      const x0 = crop.x + gx * sx;
      const x1 = x0 + sx;
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(Math.ceil(x1), width);
      let r = 0, g = 0, b = 0, wsum = 0, area = 0;
      for (let y = iy0; y < iy1; y++) {
        // fractional coverage of this pixel row
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        let p = (y * width + ix0) * 4;
        for (let x = ix0; x < ix1; x++, p += 4) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          area += w;
          if (mask && !mask[y * width + x]) continue;
          const a = data[p + 3] / 255;
          // composite over white
          r += (data[p] * a + 255 * (1 - a)) * w;
          g += (data[p + 1] * a + 255 * (1 - a)) * w;
          b += (data[p + 2] * a + 255 * (1 - a)) * w;
          wsum += w;
        }
      }
      const o = (gy * outW + gx) * 3;
      if (empty && wsum < area / 2) empty[gy * outW + gx] = 1;
      if (wsum > 0) {
        out[o] = Math.round(r / wsum);
        out[o + 1] = Math.round(g / wsum);
        out[o + 2] = Math.round(b / wsum);
      } else {
        out[o] = out[o + 1] = out[o + 2] = 255;
      }
    }
  }
  return { rgb: out, empty };
}

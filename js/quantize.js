// K-means colour reduction in CIELAB, with k-means++ seeding.
// Deterministic: a fixed-seed RNG gives the same result for the same picture.

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist2(p, i, c, j) {
  const dl = p[i] - c[j], da = p[i + 1] - c[j + 1], db = p[i + 2] - c[j + 2];
  return dl * dl + da * da + db * db;
}

/**
 * Collapse identical colours so the work scales with distinct colours, not cells.
 * @param {Float32Array} labs n*3
 * @returns {{points:Float32Array, weights:Float32Array}}
 */
function uniqueWeighted(labs) {
  const map = new Map();
  for (let i = 0; i < labs.length; i += 3) {
    const key = `${labs[i].toFixed(1)},${labs[i + 1].toFixed(1)},${labs[i + 2].toFixed(1)}`;
    const e = map.get(key);
    if (e) e.w++;
    else map.set(key, { i, w: 1 });
  }
  const points = new Float32Array(map.size * 3);
  const weights = new Float32Array(map.size);
  let k = 0;
  for (const { i, w } of map.values()) {
    points[k * 3] = labs[i];
    points[k * 3 + 1] = labs[i + 1];
    points[k * 3 + 2] = labs[i + 2];
    weights[k++] = w;
  }
  return { points, weights };
}

/**
 * @param {Float32Array} labs Lab triples, n*3
 * @param {number} k number of colours wanted
 * @param {{maxIter?:number, seed?:number}} [opts]
 * @returns {Float32Array} centroids, m*3 (m <= k)
 */
export function kmeansLab(labs, k, opts = {}) {
  const { maxIter = 25, seed = 12345 } = opts;
  const { points, weights } = uniqueWeighted(labs);
  const n = weights.length;
  if (n === 0) return new Float32Array(0);
  k = Math.min(k, n);
  const rand = mulberry32(seed);

  // k-means++ seeding (weighted)
  const cent = new Float32Array(k * 3);
  const d2 = new Float64Array(n).fill(Infinity);
  let totalW = 0;
  for (let i = 0; i < n; i++) totalW += weights[i];
  let pick = 0;
  {
    let r = rand() * totalW;
    for (let i = 0; i < n; i++) { r -= weights[i]; if (r <= 0) { pick = i; break; } }
  }
  cent.set(points.subarray(pick * 3, pick * 3 + 3), 0);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const d = dist2(points, i * 3, cent, (c - 1) * 3);
      if (d < d2[i]) d2[i] = d;
      sum += d2[i] * weights[i];
    }
    let r = rand() * sum;
    pick = n - 1;
    for (let i = 0; i < n; i++) { r -= d2[i] * weights[i]; if (r <= 0) { pick = i; break; } }
    cent.set(points.subarray(pick * 3, pick * 3 + 3), c * 3);
  }

  // Lloyd iterations
  const assign = new Int32Array(n).fill(-1);
  const sums = new Float64Array(k * 3);
  const counts = new Float64Array(k);
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = 0;
    for (let i = 0; i < n; i++) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = dist2(points, i * 3, cent, c * 3);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (assign[i] !== best) { assign[i] = best; changed++; }
    }
    sums.fill(0); counts.fill(0);
    for (let i = 0; i < n; i++) {
      const c = assign[i], w = weights[i];
      sums[c * 3] += points[i * 3] * w;
      sums[c * 3 + 1] += points[i * 3 + 1] * w;
      sums[c * 3 + 2] += points[i * 3 + 2] * w;
      counts[c] += w;
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        cent[c * 3] = sums[c * 3] / counts[c];
        cent[c * 3 + 1] = sums[c * 3 + 1] / counts[c];
        cent[c * 3 + 2] = sums[c * 3 + 2] / counts[c];
      }
    }
    if (changed === 0) break;
  }

  // drop empty clusters
  const keep = [];
  for (let c = 0; c < k; c++) if (counts[c] > 0) keep.push(c);
  const out = new Float32Array(keep.length * 3);
  keep.forEach((c, j) => out.set(cent.subarray(c * 3, c * 3 + 3), j * 3));
  return out;
}

// Page side of the AI cut-out: downloads the model (once, then it's cached for
// offline use) and talks to the worker.

const MODEL_URL = new URL("../vendor/mediapipe/interactive_segmentation.task", import.meta.url).href;
export const DOWNLOAD_MB = 45; // model + runtime, first use only
const MAX_SIDE = 1024; // the model works at 768 px; more only costs memory

let worker = null;
let readyPromise = null;
let nextId = 1;
const pending = new Map();

export function aiSupported() {
  return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" &&
    typeof WebAssembly !== "undefined" && typeof createImageBitmap !== "undefined";
}

function call(type, data = {}, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...data }, transfer);
  });
}

// Size of interactive_segmentation.task once unpacked. Servers such as GitHub
// Pages send it compressed, so Content-Length can't be used for progress or
// checking: this can. Update it if the model file changes (see vendor/mediapipe/README.md).
export const MODEL_BYTES = 30525312;

async function fetchModel(onProgress) {
  let res;
  try {
    res = await fetch(MODEL_URL);
  } catch {
    throw new Error("The cut-out tool needs an internet connection the first time it's used.");
  }
  if (!res.ok) throw new Error("The cut-out tool couldn't be downloaded. Please try again.");
  let model;
  if (res.body) {
    const chunks = [];
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress?.(Math.min(1, got / MODEL_BYTES));
    }
    model = new Uint8Array(got);
    let p = 0;
    for (const c of chunks) { model.set(c, p); p += c.length; }
  } else {
    model = new Uint8Array(await res.arrayBuffer());
  }
  if (model.length !== MODEL_BYTES) {
    // Don't let the service worker keep serving a bad copy.
    try {
      for (const k of await caches.keys()) if (k.startsWith("csm-ai-")) await (await caches.open(k)).delete(MODEL_URL);
    } catch { /* no cache access (e.g. not https) */ }
    throw new Error("The cut-out tool download was incomplete. Please check your connection and try again.");
  }
  return model;
}

/** Load the model and start the worker (only the first call does the work). */
export function loadSegmenter(onProgress) {
  if (readyPromise) return readyPromise;
  readyPromise = (async () => {
    const model = await fetchModel(onProgress);
    worker = new Worker(new URL("./segment-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || "The cut-out tool stopped."));
      pending.clear();
    };
    await call("init", { model: model.buffer }, [model.buffer]);
  })();
  readyPromise.catch(() => {
    worker?.terminate();
    worker = null;
    readyPromise = null; // allow another try
  });
  return readyPromise;
}

/** Give the model the (cropped) picture. This must come before segment(). */
export async function setSegmentImage(source, region) {
  const s = Math.min(1, MAX_SIDE / Math.max(region.w, region.h));
  const bitmap = await createImageBitmap(source, region.x, region.y, region.w, region.h, {
    resizeWidth: Math.max(1, Math.round(region.w * s)),
    resizeHeight: Math.max(1, Math.round(region.h * s)),
    resizeQuality: "high",
  });
  await call("image", { bitmap }, [bitmap]);
}

/**
 * Cut out the subject marked by taps.
 * @param {{x:number,y:number,keep:boolean}[]} taps positions from 0 to 1 within the picture
 * @returns {Promise<{width:number,height:number,mask:Uint8Array}>} 1 = subject
 */
export async function segment(taps) {
  const strokes = taps.map((t) => ({ brushMode: t.keep ? 1 : 2, point: [{ x: t.x, y: t.y }], isCompleted: true }));
  return call("segment", { strokes });
}

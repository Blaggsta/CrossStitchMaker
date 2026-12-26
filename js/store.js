// "My Charts": saved charts, kept on this device in IndexedDB.
//
// Data rule: updates must never lose saved charts.
// - Every record carries a schema version (`v`). When the format changes, bump
//   RECORD_VERSION and add a step to migrateMeta / migrateData that converts the
//   old shape. Never clear or recreate the stores.
// - Bump DB_VERSION only to ADD stores or indexes, inside onupgradeneeded.
// - The finished patterns are stored, not just the settings, so a later change
//   to the colour matching can't alter a chart someone is already stitching.
// - The service worker cache never holds user data.

const DB_NAME = "csm";
const DB_VERSION = 1;
export const RECORD_VERSION = 4;

// Two stores so the list loads fast: "meta" is small (name, dates, thumbnail),
// "data" holds the picture and the full charts.
const META = "meta";
const DATA = "data";

/**
 * Upgrade a meta record from any older version to RECORD_VERSION.
 * Shape (v1–v4): { v, id, name, created, updated, current, summary, thumb }
 */
export function migrateMeta(rec) {
  if (!rec || typeof rec !== "object") return rec;
  const r = { ...rec };
  if (!r.v) r.v = 1; // records written before versioning (none exist, but be safe)
  if (r.v === 1) r.v = 2; // v2 to v4 changed only the data record
  if (r.v === 2) r.v = 3;
  if (r.v === 3) r.v = 4;
  return r;
}

/**
 * Upgrade a data record from any older version to RECORD_VERSION.
 * Version 1 shape: { v, id, picture: Blob, crop: {x,y,w,h},
 *   settings: {side, unit, value, colours, tidy},
 *   charts: { [count]: { details, pattern: {width, height, grid: Uint16Array, palette} } } }
 * Version 2 adds `mask`: the background mask, run-length encoded
 *   ({n, values, lengths}, see mask.js), or null if nothing was removed. Grids
 *   may contain EMPTY (0xFFFF) for cells left as fabric.
 * Version 3 adds `backstitch`: settings {on, level, thread, strokes} (see
 *   backstitch.js), or null. Each pattern may have `backstitch`:
 *   {thread: {dmc, name, rgb}, strands, keys: Uint32Array, units} or null.
 * Version 4 adds black & white charts: settings gain `style` ("colour" or
 *   "mono") and `black` (0–100, see mono.js), and mono patterns have `mono: true`.
 */
export function migrateData(rec) {
  if (!rec || typeof rec !== "object") return rec;
  const r = { ...rec };
  if (!r.v) r.v = 1;
  if (r.v === 1) { r.mask = null; r.v = 2; }
  if (r.v === 2) { r.backstitch = null; r.v = 3; }
  if (r.v === 3) { r.settings = { ...r.settings, style: "colour", black: 60 }; r.v = 4; }
  return r;
}

/** One-line description shown in the list, e.g. "20 × 15 cm · 18 colours". */
export function summarise(settings, charts) {
  const any = charts[14] || Object.values(charts)[0];
  if (!any) return "";
  const d = any.details;
  const metric = settings?.unit !== "in";
  const size = metric
    ? `${d.actualWCm.toFixed(1)} × ${d.actualHCm.toFixed(1)} cm`
    : `${d.actualWIn.toFixed(1)} × ${d.actualHIn.toFixed(1)} in`;
  if (any.pattern.mono) return `${size} · black & white`;
  const colours = any.pattern.palette.length;
  return `${size} · ${colours} colour${colours === 1 ? "" : "s"}`;
}

/** Default name for a new chart, e.g. "Chart – 21 Dec 2026". */
export function defaultName(date = new Date()) {
  return `Chart – ${date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
}

export function newId() {
  return (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
}

// --- IndexedDB -----------------------------------------------------------------

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) { reject(new Error("Saving isn't available in this browser.")); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Only ever add what's missing. Never delete a store.
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "id" });
      if (!db.objectStoreNames.contains(DATA)) db.createObjectStore(DATA, { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab opened a newer version: let it upgrade, reconnect next time.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error("Close other copies of the app and try again.")); };
  });
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Saving was cancelled."));
  });
}

const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

/** Ask the browser not to clear our data when space runs low (best effort). */
let persistAsked = false;
async function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  try { await navigator.storage?.persist?.(); } catch { /* not supported */ }
}

/** All saved charts' meta records, newest change first. */
export async function listCharts() {
  const db = await openDb();
  const tx = db.transaction(META, "readonly");
  const all = await result(tx.objectStore(META).getAll());
  return all.map(migrateMeta).sort((a, b) => b.updated - a.updated);
}

/** { meta, data } for one chart, or null. */
export async function loadChart(id) {
  const db = await openDb();
  const tx = db.transaction([META, DATA], "readonly");
  const [meta, data] = await Promise.all([
    result(tx.objectStore(META).get(id)),
    result(tx.objectStore(DATA).get(id)),
  ]);
  if (!meta || !data) return null;
  return { meta: migrateMeta(meta), data: migrateData(data) };
}

/**
 * Create or replace a chart. Pass id to update an existing one (its name and
 * created date are kept).
 * @returns {Promise<string>} the id
 */
export async function saveChart({ id, picture, crop, mask = null, backstitch = null, settings, charts, current, thumb, name }) {
  const db = await openDb();
  const now = Date.now();
  id ??= newId();
  const tx = db.transaction([META, DATA], "readwrite");
  const metaStore = tx.objectStore(META);
  const old = migrateMeta(await result(metaStore.get(id)));
  const meta = {
    v: RECORD_VERSION,
    id,
    name: old?.name ?? name ?? defaultName(new Date(now)),
    created: old?.created ?? now,
    updated: now,
    current,
    summary: summarise(settings, charts),
    thumb,
  };
  metaStore.put(meta);
  tx.objectStore(DATA).put({ v: RECORD_VERSION, id, picture, crop, mask, backstitch, settings, charts });
  await done(tx);
  askPersist();
  return id;
}

/** Change a few meta fields (name, current) without touching the chart. */
export async function updateMeta(id, changes) {
  const db = await openDb();
  const tx = db.transaction(META, "readwrite");
  const store = tx.objectStore(META);
  const meta = migrateMeta(await result(store.get(id)));
  if (!meta) return;
  store.put({ ...meta, ...changes, v: RECORD_VERSION });
  await done(tx);
}

export async function duplicateChart(id) {
  const found = await loadChart(id);
  if (!found) return null;
  const db = await openDb();
  const now = Date.now();
  const copyId = newId();
  const tx = db.transaction([META, DATA], "readwrite");
  tx.objectStore(META).put({ ...found.meta, v: RECORD_VERSION, id: copyId, name: `${found.meta.name} (copy)`, created: now, updated: now });
  tx.objectStore(DATA).put({ ...found.data, v: RECORD_VERSION, id: copyId });
  await done(tx);
  return copyId;
}

export async function deleteChart(id) {
  const db = await openDb();
  const tx = db.transaction([META, DATA], "readwrite");
  tx.objectStore(META).delete(id);
  tx.objectStore(DATA).delete(id);
  await done(tx);
}

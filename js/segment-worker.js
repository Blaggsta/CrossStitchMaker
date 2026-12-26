// Runs the MagicTouch cut-out model off the main thread, so the page doesn't
// freeze for the several seconds each tap takes.

import { FilesetResolver, InteractiveSegmenter } from "../vendor/mediapipe/vision_bundle.mjs";

let segmenter = null;

const reply = (id, data = {}, transfer = []) => self.postMessage({ id, ok: true, ...data }, transfer);

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    if (type === "init") {
      if (!segmenter) {
        const wasm = new URL("../vendor/mediapipe/wasm", import.meta.url).href;
        const fileset = await FilesetResolver.forVisionTasks(wasm, true);
        segmenter = await InteractiveSegmenter.createFromOptions(fileset, {
          // The GPU delegate gave broken masks in testing, so stay on the CPU.
          baseOptions: { modelAssetBuffer: new Uint8Array(e.data.model), delegate: "CPU" },
          canvas: new OffscreenCanvas(1, 1),
        });
      }
      reply(id);
    } else if (type === "image") {
      segmenter.setImage(e.data.bitmap);
      e.data.bitmap.close?.();
      reply(id);
    } else if (type === "segment") {
      const result = segmenter.segment(e.data.strokes);
      const probs = result.getAsFloat32Array();
      const mask = new Uint8Array(probs.length);
      for (let i = 0; i < probs.length; i++) mask[i] = probs[i] >= 0.5 ? 1 : 0;
      const { width, height } = result;
      result.close?.();
      reply(id, { width, height, mask }, [mask.buffer]);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};

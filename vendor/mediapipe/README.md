# MediaPipe (background removal)

Used by the Background step to cut out the subject the user taps. It runs on the phone, so pictures are never uploaded.

| File | Source | Licence |
|---|---|---|
| `vision_bundle.mjs`, `wasm/vision_wasm_module_internal.*` | npm `@mediapipe/tasks-vision` 1.5.0 (source-map comment removed) | Apache 2.0, see `LICENSE` and `NOTICE` |
| `interactive_segmentation.task` | MagicTouch interactive segmenter, int8: `https://storage.googleapis.com/mediapipe-models/interactive_segmenter_v2/magic_touch/int8/latest/interactive_segmentation.task` (SHA-256 `38431bc66b883404e8397f74c3579404315b9b52b04a46c6346fe906a7309b03`) | Apache 2.0 (model card: https://huggingface.co/litert-community/MediaPipe-InteractiveSegmenter-MagicTouch) |

These files are downloaded only the first time someone uses the Background step (about 45 MB). After that they're kept in their own cache (`csm-ai-…` in `sw.js`), which app updates don't clear. If any file here changes, change `AI_CACHE` in `sw.js` so phones fetch the new copy.

Notes from testing (Chrome on a 2018 Intel Mac):
- About 8 seconds per tap on the processor, whatever the picture size. The WASM build is single-threaded.
- The GPU delegate returned a broken mask (values never above 0.34), so the app uses the CPU.

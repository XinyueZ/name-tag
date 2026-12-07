# 017 — Distance Control Card (DepthPro2-S) Overriding Scope Filters

- **Date**: 2026-12-07
- **Requirements**:
  1. Add a new **「距离控制 / Distance Control」** card directly above the Granularity card (`GranularityCard`).
  2. Powered by client-side **DepthPro2-S ONNX (FP16, `384×672` / auto-detected `480×640`)** via `onnxruntime-web` (WebGPU/WASM), serialized with `FastSAM-s` via `OrtExecutionMutex`, with 3-tier local-first caching (IndexedDB → Host read-only mirror `~/.dsh/cache/name-tag/depthpro2-s-fp16.onnx` → HF remote) + manual `.onnx` import, loaded together with FastSAM-s and EmbeddingGemma 2 on camera start / Preload.
  3. Slider controls max retained distance (`0.2 m ~ 10.0 m`, rightmost `10.0 m` = `∞ Unlimited`, **default middle value `5.0 m`**, persisted in `localStorage` alongside card collapse state). Pulling left filters out SAM segments farther than that distance, **overriding** `All`, `Human Face`, `glass`, and all custom scope filters.
  4. Show the same repeated non-dismissible warm golden-amber **Tips bubble** (`CameraTipsScheduler`: 5s on camera start, repeats every 60s) reminding users that distance filtering is active.
  5. Include an optional **Depth Overlay** toggle (session-only, default OFF) rendering a translucent Turbo depth heatmap on `CameraViewport`, live kept/filtered/ms stats, and append real metric distance (`· 0.62m`) to recognized CV BBox tags.
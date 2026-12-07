# Map Replay Video Export Feasibility Study (`STORY-05`)

**Status:** `DEFERRED` (Phase 5 architecture & feasibility deliverable)

## 1. Objective & Non-Negotiable Constraints

Evaluate client-side or local self-hosted animated video export (MP4 / WebM) for **Replay 2.0** under WanderGrid's privacy, licensing, and infrastructure rules:

1. **Zero external/cloud rendering:** Personal travel coordinates, itineraries, and timestamps must never leave the NAS or user's browser for remote encoding.
2. **No global `preserveDrawingBuffer: true` penalty:** Standard interactive map panning/zooming must retain full GPU frame throughput.
3. **Attribution & license compliance:** Any video frame exported from MapLibre must display required OpenStreetMap / tile provider attribution and never circumvent cross-origin canvas tainting.

---

## 2. Technical Architecture & Bottlenecks Identified

### 2.1 Dual-Canvas WebGL Compositing (`MapLibre` + non-interleaved `deck.gl`)
WanderGrid's `RpMapCanvas.tsx` runs MapLibre GL JS `6.4` with a non-interleaved `MapboxOverlay` (`@deck.gl/mapbox 9.4`) because interleaved mode breaks MapLibre 6's globe transform. Generating one crisp video frame requires synchronously waiting for:
1. MapLibre tile fetch + glyph/sprite rasterization at the target camera frame (`map.once('render', ...)` after `jumpTo`).
2. `deck.gl` `TripsLayer` / `PathLayer` redraw at the matching replay timestamp.
3. Compositing both canvases plus crisp HUD overlays (date badge, distance/country counters, attribution footer) onto a single offscreen `CanvasRenderingContext2D` or `VideoFrame`.

At 1080p (`1920×1080`) × 30 fps × 20 seconds = **600 synchronized MapLibre + deck.gl repaints**. On multi-continent replays where camera `follow` mode pans rapidly, awaiting remote vector tile loads mid-frame can pause capture for `100–600 ms/frame` or drop missing basemap tiles if offline tiles are absent.

### 2.2 Basemap CORS Tainting
Of the 8 built-in basemaps:
- **Exportable (CORS clean):** `liberty`, `bright`, `positron`, `dark`, `fiord` (OpenFreeMap open styles) or locally hosted self-hosted PMTiles (`docs/LOCAL_MAP_LIBRARY.md`).
- **Tainted (blocked by `SecurityError` on canvas readback):** `satellite`, `ocean` (Esri raster servers without permissive pixel CORS for derivative media), and `citylights` (NASA GIBS). Video capture must enforce the same open-basemap gate already implemented in `checkBasemapExportable()`.

### 2.3 Browser Encoding APIs (`MediaRecorder` vs `WebCodecs`)
- **`HTMLCanvasElement.captureStream() + MediaRecorder`:** Produces variable-framerate, dropped frames during tile stalls, poor hardware bitrate consistency across Safari/Firefox/Chrome, and produces WebM (VP8/VP9) only in Chromium (unsupported in some iOS Safari container pipelines for MP4 download).
- **WebCodecs (`VideoEncoder`) + `mp4-muxer` (pure WASM/TS):** Deterministic frame-by-frame timestamping (`timestamp = i * 33_333 µs`), decouples encoding speed from tile fetch jitter, outputs standard H.264 MP4 playable across iOS, macOS, Android, and desktop. Requires ~1–2 MB client muxer dependency or dynamic chunk and strict frame `close()` lifecycle management to prevent WebGL OOM on 4 GB mobile devices.

### 2.4 Memory & CPU Budget
- Offscreen `1920×1080` WebGL backing buffer + encoder pipeline peaks at ~350–500 MB RAM on Chromium desktop; can crash iOS Safari tabs if resolution exceeds `1280×720` (`max 720p` cap needed on mobile Safari).
- Cancellation via `AbortController` must release `VideoEncoder.close()`, stop any active replay step timer, and restore user camera + appearance immediately.

---

## 3. Recommended Future Implementation Design (Post-v2.0)

When prioritized as a post-v2.0 enhancement:
1. **Preflight gate:** Require CORS-clean basemap (`liberty`/`dark`/local `.pmtiles`), duration cap (`15–45s`), resolution picker (`720p` default on mobile, `1080p` desktop), and explicit content redaction options.
2. **Preload tiles along keyframes** on an isolated hidden offscreen container (not touching user's interactive viewport) while a cancellable progress modal runs.
3. **Use WebCodecs `VideoEncoder` (`avc1.42001f`) + lazy dynamic-imported MIT muxer** with backpressure (`encoder.encodeQueueSize < 4`) and zero silent dropped-frame tolerance.
4. **Honest fallback:** On browsers lacking `VideoEncoder` (or on canvas taint), clearly guide the user to static **PNG snapshot** (`STORY-03`) or OS screen recording of **Presentation mode (`P`)**.

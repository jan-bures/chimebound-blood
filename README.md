# Chimebound (Blood + WebAssembly)

Playable browser port of **Chimebound**, built with a pure [Blood](https://github.com/anomalyco/blood) (`wasm32-unknown-unknown`) core and a zero-dependency browser shell, packaged into a single offline standalone HTML file.

**Play online:** [janbures.dev/chimebound](https://janbures.dev/chimebound)

## Architecture

- **`core/`** — Pure Blood WASM core (`148 KB` raw / `62 KB` gzipped, zero `unsafe`, zero host imports, zero mutable globals):
  - `layout.blood` — flat linear-memory `ibuf` / `fbuf` ABI layout
  - `rng.blood` — bit-exact 48-bit LCG PRNG, hashing, and rounding
  - `shapes.blood` — planar mesh builder for all 18 shape families × 3 variations × 4 sizes
  - `generator.blood` — region growth, Tier 1/2/3 deductive solver, bounded uniqueness search, clue removal, Fireflies, Eclipse, nudge hints
  - `play_guide.blood` — play state machine, 256-frame undo/redo preserving closures, path tints, conflict detection, edge picker
  - `music.blood` — deterministic music composer, edge-to-note mapping, 10 landscape arrangements, Upbeat/Relaxed styles, Rainy Quarter After hours/Upright piano, percussion, finish score timing
  - `world.blood` — Journey & Daily progression, scene palettes, camera limits/pinch math, layout geometry, 10-landscape celebration physics
  - `api.blood` — `@export("cb_*")` C-ABI exports
- **`src/`** — Zero-dependency vanilla JS/HTML shell (`wasm-abi.js`, `audio.js`, `renderer.js`, `input.js`, `ui.js`, `storage.js`, `app.js`, `index.html`) for Canvas2D rendering, Web Audio playback, `localStorage` saves, and desktop/touch controls.
- **`assets/`** — Embedded game assets (`icon.svg`, 72 note WAVs, 10 stereo ambience loops, 10 landscape WebPs).
- **`prebuilt/chimebound_core.wasm`** — Precompiled Blood WASM binary so you can bundle the HTML with just Node and `ffmpeg` without installing the Blood compiler.
- **`tools/`** — Build, bundler, and automated headless Chrome QA scripts.

See [CONTRACT.md](CONTRACT.md) for the exact WASM memory layout and ABI specification.

## Build & Run

### Bundle standalone offline HTML (Node 20+ and `ffmpeg`)

Uses `build/chimebound_core.wasm` if present, otherwise falls back to `prebuilt/chimebound_core.wasm`:

```bash
node tools/bundle.mjs
```

Open `dist/chimebound.html` directly in any modern browser — works completely offline (`file://`, zero network requests).

### Recompile the Blood WASM core (optional)

Requires [Blood](https://github.com/anomalyco/blood) (`0.0.19+`) and LLVM 23 (`clang-23`, `wasm-ld`):

```bash
./tools/build-wasm.sh build
./tools/build-wasm.sh lint
```

Pass `--update-prebuilt` to also refresh `prebuilt/chimebound_core.wasm`.

### Run automated browser QA (Node 22+ and Chrome)

```bash
node tools/qa-browser.mjs
```

Verifies offline `file://` boot, desktop and touch gameplay through level completion, Web Audio playback, `localStorage` persistence across reloads, layout metrics, and screenshots.

## Audio Credits

Instrument recordings and field ambience loops are derived from CC0 sources (VSCO 2 CE, Ganjo, and Freesound CC0 field recordings).

© 2026 Jan Bureš · [janbures.dev](https://janbures.dev)

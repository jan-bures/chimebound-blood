# Chimebound (Blood + WebAssembly)

The main version of **Chimebound** for the web, Windows and Android, built with a pure [Blood](https://github.com/anomalyco/blood) (`wasm32-unknown-unknown`) core and a zero-dependency browser shell, packaged into a single offline standalone HTML file. The web page is that file. The Windows and Android apps are thin native windows around it. They replace the earlier Java app and carry over its progress.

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
- **`android/`** — Android app: one WebView activity. Same app ID as the Java version, so it installs as an update.
- **`windows/`** — Windows app: a small C launcher around WebView2, packaged as MSIX. Same package identity as the Java version.
- **`shells/native-shell.js`** — Runs before the game in both apps. Imports the Java version's save once and handles Back.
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

Two quick checks run in Node alone:

```bash
node tools/verify-shapes.mjs        # every cell of every shape has room for its number
node tools/verify-legacy-save.mjs   # progress from the Java version carries over
```

### Android app

Bundle the HTML first. Requires JDK 21 and the Android SDK with platform 36:

```bash
cd android && ./gradlew assembleDebug lintDebug
```

An update only installs over the Java version when both are signed with the same key.

### Windows app

Bundle the HTML first. Builds on Linux with Docker:

```bash
windows/package-msix.sh           # signed test package and install script in windows/build/msix/
windows/package-msix.sh --store   # Microsoft Store upload, identity from windows/store.properties
```

The first build creates a test certificate in `windows/build/certs/`. Keep that folder: a PC that trusts the certificate needs no new approval for later builds. The version comes from `versionCode` in `android/app/build.gradle`.

The app uses the WebView2 runtime that comes with Windows 11 and current Windows 10. Progress, the window position and `chimebound.log` live in `%LOCALAPPDATA%\Chimebound`, which Windows keeps private to the installed app. `CHIMEBOUND_DEVTOOLS=1` turns on the developer tools.

Shortcuts: F11 or Alt+Enter for full screen, Escape to go back and then leave it.

## Audio Credits

Instrument recordings and field ambience loops are derived from CC0 sources (VSCO 2 CE, Ganjo, and Freesound CC0 field recordings).

© 2026 Jan Bureš · [janbures.dev](https://janbures.dev)

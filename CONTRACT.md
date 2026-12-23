# Chimebound Web Port — Blood WASM Core & Browser Shell Contract

## 1. Architecture Rules
- Blood WASM core (`core/`, namespace `chimebound`) owns ALL deterministic logic: zero `unsafe`, zero host imports, zero mutable globals.
- State lives in two caller-allocated flat typed buffers (`ibuf: mut [i32]` len `IBUF_LEN = 688128`, `fbuf: mut [f32]` len `FBUF_LEN = 200704`), allocated once via `blood_alloc` in JS.
- Build/check Blood core via `tools/build-wasm.sh [check|test|lint|build]`.

## 2. Blood Module Ownership & Function Signatures (`namespace chimebound`)

All modules share `core/layout.blood` and `core/rng.blood`.

### 2.1 `shapes.blood` + `generator.blood` (Board Mesh, 18 Families, Generator, Solver, Nudge)
- `pub fn build_board_mesh(mut ibuf: [i32], mut fbuf: [f32], pattern: i32, variant: i32, size: i32, rule: i32, seed: i64, original: bool) -> i32`
  - Builds exact `Board` mesh (`Shapes` + `Board.Mesh` + `finish` largest edge-connected patch, vertex dedup `(round(x*10000)<<32)|(round(y*10000)&0xffffffff)`, edge dedup first-encounter order, bbox shift to `(0,0)`, `shortest`, `typical`, reverse-insertion `incident`, `faces`, `cx`, `cy`, `clearance`, `f0`/`f1` adjacent faces).
  - Writes counts into `H_V_COUNT`, `H_E_COUNT`, `H_F_COUNT`, `H_FACE_EDGES_LEN`, `H_INC_EDGES_LEN`, floats into `FH_WIDTH`, `FH_HEIGHT`, `FH_SHORTEST`, `FH_TYPICAL`, vertex/edge/face arrays into `OFF_*` / `FOFF_*`. Returns `0` on success.
- `pub fn board_allows(clue: i32, low: i32, high: i32) -> bool`
- `pub fn board_loop_into(ibuf: [i32], marks_off: u64, mut out_route: [i32]) -> i32` (returns route vertex count incl. closing vertex, or `0` if not a valid single loop covering all firefly stars).
- `pub fn board_solved(ibuf: [i32], marks_off: u64) -> bool`
- `pub fn generate_puzzle(mut ibuf: [i32], mut fbuf: [f32], pattern: i32, variant: i32, size: i32, rule: i32, difficulty: i32, seed: i64, original: bool) -> i32`
  - Calls `build_board_mesh`, then runs exact `Generator.make` (region growth with `splice`, `path.length < V*.48` retries, Tier 1/2/3 `Solver`, small-board `Search` uniqueness vs large-board `forced`, clue removal, Fireflies star placement, Eclipse parity clues, supplied `start` edges, `solution`, `sol_route` written to `OFF_SOL_ROUTE` & `H_SOL_ROUTE_LEN`).
- `pub fn compute_nudge(mut ibuf: [i32]) -> i32`
  - Runs exact `Generator.nudge(board, marks)` writing `H_NUDGE_EDGE`, `H_NUDGE_MARK`, `H_NUDGE_TIER` (or `-1` if none). Returns `H_NUDGE_EDGE`.

### 2.2 `play_guide.blood` (Play, Guide, EdgePicker, Keepsake)
- `pub fn play_init(mut ibuf: [i32], mut fbuf: [f32], opening: bool)`
  - Copies `OFF_E_START` -> `OFF_E_MARK`; if `opening`, applies `Play.java` opening pre-trace (`mx<=3 && my<=3 && (mx<=2 || my==0)`); clears history/closures/win/moves/hints; runs `guide_update`; sets `H_PEAK_TIER`.
- `pub fn guide_update(mut ibuf: [i32], mut fbuf: [f32])`
  - Recomputes `OFF_V_DEGREE`, `OFF_V_STRANDED`, `OFF_E_BLOCKED`, `OFF_E_TINT`, `OFF_F_CONFLICT`, `OFF_F_SATISFIED`, `H_PATH_COUNT`, `H_FIREFLIES_TOTAL`, `H_FIREFLIES_LIT`, `FH_PROGRESS` without mutating `OFF_E_MARK`.
- `pub fn play_next_mark(ibuf: [i32], edge: i32) -> i32`
- `pub fn play_apply_edge(mut ibuf: [i32], mut fbuf: [f32], edge: i32, mode: i32) -> i32`
  - `mode`: `0=cycle` (EMPTY->LINE->CROSS->EMPTY), `1=toggle_cross` (CROSS->EMPTY else CROSS), `2=set_line`, `3=set_cross`, `4=set_empty`.
  - Ignores fixed `start[edge] != 0`. Commits via exact `Play.commit` semantics (256-depth undo, clears redo, 4-pass `guide.closures`, win check, Living Solve flags `FLAG_CHANGED|FLAG_WON|FLAG_MERGED|FLAG_CONFLICT|FLAG_MILESTONE|FLAG_FIREFLY_LIT`, `H_LAST_FIREFLY_V`). Returns `H_LAST_FLAGS`.
- `pub fn play_undo(mut ibuf: [i32], mut fbuf: [f32]) -> i32`
- `pub fn play_redo(mut ibuf: [i32], mut fbuf: [f32]) -> i32`
- `pub fn play_clear(mut ibuf: [i32], mut fbuf: [f32]) -> i32` (resets non-fixed edges to EMPTY as one undoable commit)
- `pub fn play_hint(ibuf: [i32]) -> i32` (exact `Play.hint()`)
- `pub fn play_load_marks(mut ibuf: [i32], mut fbuf: [f32], marks_in: [i32], closures_in: [i32], moves: i32, hints: i32)`
- `pub fn pick_edge(ibuf: [i32], fbuf: [f32], px: f32, py: f32, cam_x: f32, cam_y: f32, zoom: f32, unit: f32, clip_l: f32, clip_t: f32, clip_r: f32, clip_b: f32) -> i32`
  - Exact `EdgePicker`: 10 logical px radius, segment clipped to rect, skips fixed edges, lowest eligible index wins ties.

### 2.3 `music.blood` (Music, Contour, Phrases, Arrangement, Instruments, Chimes, Volumes)
- `pub fn compose_music(mut ibuf: [i32], mut fbuf: [f32], scene: i32, style: i32, after_hours: bool) -> i32`
  - Deterministic composition from board in `ibuf`/`fbuf` + `(H_SEED_LO/HI, scene, style, after_hours)`.
  - Writes `H_MUSIC_*`, `OFF_M_ENSEMBLE`, `OFF_M_EDGES`, `OFF_M_EDGE_TIME`, `OFF_M_STEP_*`, `FOFF_M_STEP_*`, `OFF_M_TAP_*`, `FOFF_M_TAP_*`, `OFF_M_PERC_*`, `FOFF_M_PERC_*`.
  - Exact match to `Music.java`, `Contour.java`, `Phrases.java`, `Arrangement.java`, `Instruments.java`, `Chimes.java`.
- `pub fn emit_tap_cues(mut ibuf: [i32], mut fbuf: [f32], edge: i32, new_mark: i32, flags: i32) -> i32`
  - Populates `OFF_CUES_*` / `FOFF_CUES_*` and `H_TAP_CUE_COUNT` for drawing a line, placing X, erasing, unused edges, plus Living Solve merge/firefly/milestone/conflict accents matching `LakeView.java` + `Chimes.java`.
- `pub fn volume_gain(master: i32, channel: i32) -> f32` (exact `Volumes.java`: `clamp(master)*clamp(channel)/10000f`).

### 2.4 `world.blood` (Journey, Daily, SceneColors, BoardCamera, SceneLayout, Celebration)
- `pub fn journey_level_spec(level: i32, layout_ver: i32, mut out_i: [i32]) -> i32`
  - Writes `[pattern, variant, size, rule, difficulty, scene, original, seed_lo, seed_hi]` into `out_i[0..9]`.
- `pub fn daily_spec(epoch_day: i64, layout_ver: i32, mut out_i: [i32]) -> i32`
  - Writes `[pattern, variant, size, rule, difficulty, scene, original, seed_lo, seed_hi]` into `out_i[0..9]`.
- `pub fn scene_colors(scene: i32, mut out_i: [i32])`
  - Writes `[ground, grid, dots, panel, surface, border, accent]` (0xAARRGGBB) into `out_i[0..7]`.
- `pub fn theme_for(pattern: i32, variant: i32) -> i32`
- `pub fn camera_limit(offset: f32, base: f32, span: f32, center: f32) -> f32`
- `pub fn camera_pinch(offset: f32, base: f32, anchor: f32, focus: f32, ratio: f32) -> f32`
- `pub fn scene_layout_compute(width: f32, height: f32, board_w: f32, board_h: f32, complete: bool, hidden: f32, board_top: f32, mut out_f: [f32], mut out_i: [i32])`
  - Exact `SceneLayout.java`: writes `out_f[0..10]` = `[homeZoom, boardScale, homeCenterX, homeCenterY, artScale, artTop, artOpacity, captionOpacity, shadeTop, shadeOpacity]`, `out_i[0]` = `compactCaption (0/1)`.
- `pub fn celebration_step(mut ibuf: [i32], mut fbuf: [f32], scene: i32, elapsed_ms: f32, resolution_ms: f32, width: f32, height: f32, seed: i32) -> i32`
  - Deterministic particle frame matching `Celebration.java` for all 10 landscapes. Writes `H_CELEB_COUNT`, `H_CELEB_MOTIF`, and `FOFF_CELEB + i*8` (`x, y, vx, vy, size, angle, age, alpha`).

## 3. JS Browser Shell Contract (`web/src/`)

### `wasm-abi.js` exports `ChimeboundCore` class:
- `static async load(wasmBytes)` -> instantiates WASM, calls `__wasm_call_ctors()`, allocates `ibuf` & `fbuf`, verifies `ABI_MAGIC`/`ABI_VERSION`.
- `generate({ pattern, variant, size, rule, difficulty, seed, original, scene, style, afterHours, opening })`
- `recomposeMusic({ scene, style, afterHours })`
- `tapEdge(edge, mode)` -> returns `{ changed, won, merged, conflict, milestone, fireflyVertex, cues: [{ inst, midi, anchor, holdMs, delayMs, gain, pan, ratio }] }`
- `undo()`, `redo()`, `clear()`, `hint()`, `nudge()`, `loadMarks(marks, closures, moves, hints)`
- `pickEdge(px, py, camX, camY, zoom, unit, clipL, clipT, clipR, clipB)`
- `getBoardView()` -> zero-copy typed views + scalars `{ vCount, eCount, fCount, width, height, shortest, typical, vx, vy, ea, eb, eStart, eSolution, eMark, eBlocked, eTint, eClosure, fClue, fConflict, fSatisfied, fOff, fEdges, fCx, fCy, fClearance, vStars, vDegree, vStranded, winRoute, solRoute, moves, hints, undoLen, redoLen, progress, pathCount, firefliesTotal, firefliesLit }`
- `getMusicScore()` -> `{ lead, key, tempo, minor, grouped, stepCount, previewSize, resolutionMs, ensemble, edges, edgeTimes, steps: [{ firstEdge, edgeCount, onsetMs, notes }], percussion: [{ timeMs, kind, step, gain, pan }], edgeTapNotes(edge) }`
- `journeySpec(level, layoutVer)`, `dailySpec(epochDay, layoutVer)`, `sceneColors(scene)`, `themeFor(pattern, variant)`
- `cameraLimit(...)`, `cameraPinch(...)`, `sceneLayout(...)`, `volumeGain(master, ch)`, `celebrationStep(scene, elapsedMs, resolutionMs, w, h, seed)`

### Asset Bundle Interface (`window.__CHIMEBOUND_ASSETS__` in standalone HTML, or `fetch` in dev mode):
- `assets.wasm`: base64 string of `chimebound_core.wasm`
- `assets.prints`: `{ [sceneId 0..9]: dataUrlWebP }`
- `assets.notes`: `{ [`${voice}_${anchor}`]: base64Audio }` (all 12 voices × 6 anchors: `40,48,55,62,69,76`)
- `assets.ambience`: `{ [sceneId 0..9]: base64Audio }` (10 stereo loops mapped in exact landscape order 0..9)
- `assets.audioMime`: MIME type for encoded note/ambience blobs (e.g. `"audio/ogg"` or `"audio/webm"` or `"audio/mp4"`).

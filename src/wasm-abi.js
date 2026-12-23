// Thin zero-copy WASM linear-memory ABI bridge for Chimebound Blood Core.
// Mirrors web/core/layout.blood offsets verbatim.

export const ABI = {
  MAGIC: 0x4348494D,
  VERSION: 1,
  MAX_V: 8192,
  MAX_E: 16384,
  MAX_F: 8192,
  MAX_FACE_EDGES: 65536,
  MAX_INC_EDGES: 32768,
  MAX_STEPS: 64,
  MAX_STEP_NOTES: 2048,
  MAX_TAP_NOTES: 49152,
  MAX_PERC: 512,
  MAX_CUES: 64,
  MAX_PARTICLES: 128,

  MARK_EMPTY: 0,
  MARK_LINE: 1,
  MARK_CROSS: -1,
  CLUE_BLANK: -1,
  CLUE_EVEN: -2,
  CLUE_ODD: -3,

  FLAG_CHANGED: 1,
  FLAG_WON: 2,
  FLAG_MERGED: 4,
  FLAG_CONFLICT: 8,
  FLAG_MILESTONE: 16,
  FLAG_FIREFLY_LIT: 32,

  // ibuf header
  H_MAGIC: 0,
  H_VERSION: 1,
  H_PATTERN: 2,
  H_VARIANT: 3,
  H_SIZE: 4,
  H_RULE: 5,
  H_DIFFICULTY: 6,
  H_ORIGINAL: 7,
  H_SEED_LO: 8,
  H_SEED_HI: 9,
  H_SCENE: 10,
  H_STYLE: 11,
  H_AFTER_HOURS: 12,
  H_V_COUNT: 13,
  H_E_COUNT: 14,
  H_F_COUNT: 15,
  H_FACE_EDGES_LEN: 16,
  H_INC_EDGES_LEN: 17,
  H_SOL_ROUTE_LEN: 18,
  H_WIN_ROUTE_LEN: 19,
  H_MOVES: 20,
  H_HINTS: 21,
  H_UNDO_LEN: 22,
  H_REDO_LEN: 23,
  H_PATH_COUNT: 24,
  H_FIREFLIES_TOTAL: 25,
  H_FIREFLIES_LIT: 26,
  H_CLOSURES_COUNT: 27,
  H_PEAK_TIER: 28,
  H_LAST_FLAGS: 29,
  H_LAST_FIREFLY_V: 30,
  H_NUDGE_EDGE: 31,
  H_NUDGE_MARK: 32,
  H_NUDGE_TIER: 33,
  H_MUSIC_LEAD: 34,
  H_MUSIC_KEY: 35,
  H_MUSIC_TEMPO: 36,
  H_MUSIC_MINOR: 37,
  H_MUSIC_GROUPED: 38,
  H_MUSIC_STEPS: 39,
  H_MUSIC_PREVIEW_SIZE: 40,
  H_MUSIC_RES_MS: 41,
  H_MUSIC_EDGE_COUNT: 42,
  H_MUSIC_PERC_COUNT: 43,
  H_MUSIC_ENS_COUNT: 44,
  H_TAP_CUE_COUNT: 45,
  H_CELEB_COUNT: 46,
  H_CELEB_MOTIF: 47,
  H_HIST_BATCH_SEQ: 48,
  H_PHRASE_SEED_LO: 49,
  H_PHRASE_SEED_HI: 50,
  H_SOL_EDGE_COUNT: 51,
  H_MUSIC_ROUTE_LEN: 52,
  H_HIST_UNDO_TOP: 53,
  H_HIST_REDO_TOP: 54,
  H_TAP_NOTE_TOTAL: 55,
  H_STEP_NOTE_TOTAL: 56,
  H_ERROR_CODE: 57,

  // ibuf offsets
  OFF_V_STARS: 64,
  OFF_V_DEGREE: 8256,
  OFF_V_STRANDED: 16448,
  OFF_V_INC_OFF: 24640,
  OFF_V_INC_EDGES: 32840,

  OFF_E_A: 65608,
  OFF_E_B: 81992,
  OFF_E_START: 98376,
  OFF_E_SOLUTION: 114760,
  OFF_E_MARK: 131144,
  OFF_E_BLOCKED: 147528,
  OFF_E_TINT: 163912,
  OFF_E_CLOSURE: 180296,
  OFF_E_F0: 196680,
  OFF_E_F1: 213064,

  OFF_F_CLUE: 229448,
  OFF_F_CONFLICT: 237640,
  OFF_F_SATISFIED: 245832,
  OFF_F_OFF: 254024,
  OFF_F_EDGES: 262224,

  OFF_SOL_ROUTE: 327760,
  OFF_WIN_ROUTE: 344152,

  OFF_M_ENSEMBLE: 360544,
  OFF_M_EDGES: 360552,
  OFF_M_EDGE_TIME: 376936,
  OFF_M_STEP_FIRST_EDGE: 393320,
  OFF_M_STEP_EDGE_COUNT: 393384,
  OFF_M_STEP_ONSET: 393448,
  OFF_M_STEP_NOTE_OFF: 393520,
  OFF_M_STEP_NOTE_INST: 393592,
  OFF_M_STEP_NOTE_MIDI: 395640,
  OFF_M_STEP_NOTE_ANCHOR: 397688,
  OFF_M_STEP_NOTE_HOLD: 399736,

  OFF_M_TAP_NOTE_OFF: 401784,
  OFF_M_TAP_NOTE_INST: 418176,
  OFF_M_TAP_NOTE_MIDI: 467328,
  OFF_M_TAP_NOTE_ANCHOR: 516480,
  OFF_M_TAP_NOTE_HOLD: 565632,

  OFF_M_PERC_TIME: 614784,
  OFF_M_PERC_KIND: 615296,
  OFF_M_PERC_STEP: 615808,

  OFF_CUES_INST: 616320,
  OFF_CUES_MIDI: 616384,
  OFF_CUES_ANCHOR: 616448,
  OFF_CUES_HOLD: 616512,
  OFF_CUES_DELAY: 616576,

  OFF_OUT: 682176,
  IBUF_LEN: 688128,

  // fbuf header
  FH_WIDTH: 0,
  FH_HEIGHT: 1,
  FH_SHORTEST: 2,
  FH_TYPICAL: 3,
  FH_PROGRESS: 4,
  FH_CAM_HOME_ZOOM: 5,
  FH_CAM_BOARD_SCALE: 6,

  // fbuf offsets
  FOFF_V_X: 32,
  FOFF_V_Y: 8224,
  FOFF_F_CX: 16416,
  FOFF_F_CY: 24608,
  FOFF_F_CLEARANCE: 32800,

  FOFF_M_STEP_NOTE_GAIN: 40992,
  FOFF_M_STEP_NOTE_PAN: 43040,
  FOFF_M_STEP_NOTE_RATIO: 45088,

  FOFF_M_TAP_NOTE_GAIN: 47136,
  FOFF_M_TAP_NOTE_PAN: 96288,
  FOFF_M_TAP_NOTE_RATIO: 145440,

  FOFF_M_PERC_GAIN: 194592,
  FOFF_M_PERC_PAN: 195104,

  FOFF_CUES_GAIN: 195616,
  FOFF_CUES_PAN: 195680,
  FOFF_CUES_RATIO: 195744,

  FOFF_CELEB: 195808,
  FOFF_OUT: 196832,
  FBUF_LEN: 200704,
};

export const ANCHOR_MIDIS = [40, 48, 55, 62, 69, 76];
export const VOICE_NAMES = [
  'harp', 'flute', 'celesta', 'pizz', 'strings', 'marimba',
  'electric', 'synth', 'reef', 'banjo', 'piano', 'swell',
];
export const SCENE_NAMES = [
  'Lantern Lake', 'Moonlit Shrine', 'Winter Hollow', 'Clover Garden',
  'Starfall Ridge', 'Sunlit Cove', 'Rainy Quarter', 'Outer Orbit',
  'Midnight Reef', 'Ember Canyon',
];
export const PATTERN_NAMES = [
  'Squares', 'Honeycomb', 'Prism', 'Weave', 'Crystal', 'Mosaic',
  'Ripple', 'Courtyard', 'Bloom', 'Clover', 'Torii', 'Pagoda',
  'Snowflake', 'Penrose', 'Starfall', 'Cairo', 'Kites', 'Diagonals',
];
export const VARIANT_NAMES = [
  ['Classic', 'Terrace', 'Cross'],
  ['Hive', 'Halo', 'Lozenge'],
  ['Cubes', 'Stripes', 'Spiral'],
  ['Classic', 'Basket', 'Bamboo'],
  ['Hexagon', 'Diamond', 'Hollow'],
  ['Classic', 'Steps', 'Atrium'],
  ['Pond', 'Twist', 'Waves'],
  ['Classic', 'Window', 'Lantern'],
  ['Buds', 'Petals', 'Floret'],
  ['Lucky', 'Shamrock', 'Lace'],
  ['Shrine', 'Twin bars', 'Timber'],
  ['Temple', 'Tower', 'Eaves'],
  ['Frost', 'Rime', 'Glacier'],
  ['Sun', 'Rosette', 'Drift'],
  ['Nova', 'Orbit', 'Compass'],
  ['Plaza', 'Diamond', 'Oasis'],
  ['Pinwheel', 'Dahlia', 'Wings'],
  ['Butterfly', 'Chevron', 'Gem'],
];
export const RULE_NAMES = ['Classic', 'Fireflies', 'Eclipse'];
export const DIFFICULTY_NAMES = ['Gentle', 'Tricky', 'Expert'];
export const SIZE_NAMES = ['Small', 'Medium', 'Large', 'Huge'];

function splitSeed(seed) {
  const b = typeof seed === 'bigint' ? seed : BigInt(Math.trunc(seed));
  const lo = Number(BigInt.asIntN(32, b & 0xffffffffn));
  const hi = Number(BigInt.asIntN(32, (b >> 32n) & 0xffffffffn));
  return [lo, hi];
}

function joinSeed(lo, hi) {
  const u = (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
  return BigInt.asIntN(64, u);
}

export function argbToCss(argb) {
  const u = argb >>> 0;
  const r = (u >>> 16) & 255;
  const g = (u >>> 8) & 255;
  const b = u & 255;
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

export class ChimeboundCore {
  constructor(instance) {
    this.instance = instance;
    this.e = instance.exports;
    if (typeof this.e.__wasm_call_ctors === 'function') {
      this.e.__wasm_call_ctors();
    }
    const magic = this.e.cb_abi_magic();
    const version = this.e.cb_abi_version();
    if (magic !== ABI.MAGIC || version !== ABI.VERSION) {
      throw new Error(`Chimebound WASM ABI mismatch: magic=${magic.toString(16)} ver=${version}`);
    }
    this.ibufLen = this.e.cb_ibuf_len();
    this.fbufLen = this.e.cb_fbuf_len();
    this.ibufPtr = this.e.blood_alloc(this.ibufLen * 4, 16) >>> 0;
    this.fbufPtr = this.e.blood_alloc(this.fbufLen * 4, 16) >>> 0;
    this.previewIbufPtr = this.e.blood_alloc(this.ibufLen * 4, 16) >>> 0;
    this.previewFbufPtr = this.e.blood_alloc(this.fbufLen * 4, 16) >>> 0;
    this.scratchIPtr = this.e.blood_alloc(ABI.MAX_E * 4, 16) >>> 0;
    this.scratchI2Ptr = this.e.blood_alloc(ABI.MAX_E * 4, 16) >>> 0;
    this.scratchFPtr = this.e.blood_alloc(64 * 4, 16) >>> 0;
    if (!this.ibufPtr || !this.fbufPtr || !this.previewIbufPtr || !this.previewFbufPtr) {
      throw new Error('blood_alloc failed for Chimebound core buffers');
    }
    this._buffer = null;
    this._refreshViews();
  }

  static async load(wasmBytes) {
    const bytes = wasmBytes instanceof Uint8Array ? wasmBytes : new Uint8Array(wasmBytes);
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new ChimeboundCore(instance);
  }

  _refreshViews() {
    const buf = this.e.memory.buffer;
    if (buf === this._buffer) return;
    this._buffer = buf;
    this.ibuf = new Int32Array(buf, this.ibufPtr, this.ibufLen);
    this.fbuf = new Float32Array(buf, this.fbufPtr, this.fbufLen);
    this.previewIbuf = new Int32Array(buf, this.previewIbufPtr, this.ibufLen);
    this.previewFbuf = new Float32Array(buf, this.previewFbufPtr, this.fbufLen);
    this.scratchI = new Int32Array(buf, this.scratchIPtr, ABI.MAX_E);
    this.scratchI2 = new Int32Array(buf, this.scratchI2Ptr, ABI.MAX_E);
    this.scratchF = new Float32Array(buf, this.scratchFPtr, 64);
  }

  generate({
    pattern = 0,
    variant = 0,
    size = 0,
    rule = 0,
    difficulty = 0,
    seed = 18n,
    original = false,
    scene = 0,
    style = 0,
    afterHours = true,
    opening = false,
  }) {
    const [lo, hi] = splitSeed(seed);
    const rc = this.e.cb_generate(
      this.ibufPtr, this.ibufLen,
      this.fbufPtr, this.fbufLen,
      pattern | 0, variant | 0, size | 0, rule | 0, difficulty | 0,
      lo, hi, original ? 1 : 0, scene | 0, style | 0,
      afterHours ? 1 : 0, opening ? 1 : 0,
    );
    this._refreshViews();
    if (rc !== 0) {
      throw new Error(`cb_generate failed with code ${rc}`);
    }
    return this.getBoardView();
  }

  buildPreviewMesh(pattern, variant, size, original = false) {
    const rc = this.e.cb_build_preview_mesh(
      this.previewIbufPtr, this.ibufLen,
      this.previewFbufPtr, this.fbufLen,
      pattern | 0, variant | 0, size | 0, original ? 1 : 0,
    );
    this._refreshViews();
    if (rc !== 0) return null;
    const ib = this.previewIbuf;
    const fb = this.previewFbuf;
    const vCount = ib[ABI.H_V_COUNT];
    const eCount = ib[ABI.H_E_COUNT];
    const fCount = ib[ABI.H_F_COUNT];
    return {
      vCount,
      eCount,
      fCount,
      width: fb[ABI.FH_WIDTH],
      height: fb[ABI.FH_HEIGHT],
      vx: fb.subarray(ABI.FOFF_V_X, ABI.FOFF_V_X + vCount),
      vy: fb.subarray(ABI.FOFF_V_Y, ABI.FOFF_V_Y + vCount),
      ea: ib.subarray(ABI.OFF_E_A, ABI.OFF_E_A + eCount),
      eb: ib.subarray(ABI.OFF_E_B, ABI.OFF_E_B + eCount),
    };
  }

  recomposeMusic({ scene, style, afterHours }) {
    const steps = this.e.cb_recompose_music(
      this.ibufPtr, this.ibufLen,
      this.fbufPtr, this.fbufLen,
      scene | 0, style | 0, afterHours ? 1 : 0,
    );
    this._refreshViews();
    return steps;
  }

  _readTapCues() {
    this._refreshViews();
    const ib = this.ibuf;
    const fb = this.fbuf;
    const count = ib[ABI.H_TAP_CUE_COUNT];
    const cues = [];
    for (let i = 0; i < count; i++) {
      cues.push({
        inst: ib[ABI.OFF_CUES_INST + i],
        midi: ib[ABI.OFF_CUES_MIDI + i],
        anchor: ib[ABI.OFF_CUES_ANCHOR + i],
        holdMs: ib[ABI.OFF_CUES_HOLD + i],
        delayMs: ib[ABI.OFF_CUES_DELAY + i],
        gain: fb[ABI.FOFF_CUES_GAIN + i],
        pan: fb[ABI.FOFF_CUES_PAN + i],
        ratio: fb[ABI.FOFF_CUES_RATIO + i],
      });
    }
    return cues;
  }

  tapEdge(edge, mode = 0) {
    const flags = this.e.cb_tap_edge(
      this.ibufPtr, this.ibufLen,
      this.fbufPtr, this.fbufLen,
      edge | 0, mode | 0,
    );
    this._refreshViews();
    return {
      flags,
      changed: (flags & ABI.FLAG_CHANGED) !== 0,
      won: (flags & ABI.FLAG_WON) !== 0,
      merged: (flags & ABI.FLAG_MERGED) !== 0,
      conflict: (flags & ABI.FLAG_CONFLICT) !== 0,
      milestone: (flags & ABI.FLAG_MILESTONE) !== 0,
      fireflyVertex: this.ibuf[ABI.H_LAST_FIREFLY_V],
      cues: this._readTapCues(),
    };
  }

  emitPianoPreview() {
    this.e.cb_emit_piano_preview(this.ibufPtr, this.ibufLen, this.fbufPtr, this.fbufLen);
    return this._readTapCues();
  }

  undo() {
    const res = this.e.cb_undo(this.ibufPtr, this.ibufLen, this.fbufPtr, this.fbufLen);
    this._refreshViews();
    return res !== 0;
  }

  redo() {
    const res = this.e.cb_redo(this.ibufPtr, this.ibufLen, this.fbufPtr, this.fbufLen);
    this._refreshViews();
    return res !== 0;
  }

  clear() {
    const res = this.e.cb_clear(this.ibufPtr, this.ibufLen, this.fbufPtr, this.fbufLen);
    this._refreshViews();
    return res !== 0;
  }

  hint() {
    return this.e.cb_hint(this.ibufPtr, this.ibufLen);
  }

  nudge() {
    const edge = this.e.cb_nudge(this.ibufPtr, this.ibufLen);
    this._refreshViews();
    if (edge < 0) return null;
    return {
      edge,
      mark: this.ibuf[ABI.H_NUDGE_MARK],
      tier: this.ibuf[ABI.H_NUDGE_TIER],
    };
  }

  loadMarks(marks, closures = [], moves = 0, hints = 0) {
    this._refreshViews();
    const eCount = this.ibuf[ABI.H_E_COUNT];
    const mLen = Math.min(eCount, marks.length);
    for (let i = 0; i < mLen; i++) this.scratchI[i] = marks[i] | 0;
    for (let i = mLen; i < eCount; i++) this.scratchI[i] = 0;
    this.scratchI2.fill(0, 0, eCount);
    for (let i = 0; i < closures.length; i++) {
      const idx = closures[i] | 0;
      if (idx >= 0 && idx < eCount) this.scratchI2[idx] = 1;
    }
    const winLen = this.e.cb_load_marks(
      this.ibufPtr, this.ibufLen,
      this.fbufPtr, this.fbufLen,
      this.scratchIPtr, eCount,
      this.scratchI2Ptr, eCount,
      moves | 0, hints | 0,
    );
    this._refreshViews();
    return winLen > 0;
  }

  pickEdge(px, py, camX, camY, zoom, unit, clipL, clipT, clipR, clipB) {
    return this.e.cb_pick_edge(
      this.ibufPtr, this.ibufLen,
      this.fbufPtr, this.fbufLen,
      px, py, camX, camY, zoom, unit, clipL, clipT, clipR, clipB,
    );
  }

  getBoardView() {
    this._refreshViews();
    const ib = this.ibuf;
    const fb = this.fbuf;
    const vCount = ib[ABI.H_V_COUNT];
    const eCount = ib[ABI.H_E_COUNT];
    const fCount = ib[ABI.H_F_COUNT];
    const fEdgesLen = ib[ABI.H_FACE_EDGES_LEN];
    const solRouteLen = ib[ABI.H_SOL_ROUTE_LEN];
    const winRouteLen = ib[ABI.H_WIN_ROUTE_LEN];
    return {
      pattern: ib[ABI.H_PATTERN],
      variant: ib[ABI.H_VARIANT],
      size: ib[ABI.H_SIZE],
      rule: ib[ABI.H_RULE],
      difficulty: ib[ABI.H_DIFFICULTY],
      original: ib[ABI.H_ORIGINAL] !== 0,
      seed: joinSeed(ib[ABI.H_SEED_LO], ib[ABI.H_SEED_HI]),
      scene: ib[ABI.H_SCENE],
      style: ib[ABI.H_STYLE],
      afterHours: ib[ABI.H_AFTER_HOURS] !== 0,
      vCount,
      eCount,
      fCount,
      width: fb[ABI.FH_WIDTH],
      height: fb[ABI.FH_HEIGHT],
      shortest: fb[ABI.FH_SHORTEST],
      typical: fb[ABI.FH_TYPICAL],
      progress: fb[ABI.FH_PROGRESS],
      vx: fb.subarray(ABI.FOFF_V_X, ABI.FOFF_V_X + vCount),
      vy: fb.subarray(ABI.FOFF_V_Y, ABI.FOFF_V_Y + vCount),
      vStars: ib.subarray(ABI.OFF_V_STARS, ABI.OFF_V_STARS + vCount),
      vDegree: ib.subarray(ABI.OFF_V_DEGREE, ABI.OFF_V_DEGREE + vCount),
      vStranded: ib.subarray(ABI.OFF_V_STRANDED, ABI.OFF_V_STRANDED + vCount),
      ea: ib.subarray(ABI.OFF_E_A, ABI.OFF_E_A + eCount),
      eb: ib.subarray(ABI.OFF_E_B, ABI.OFF_E_B + eCount),
      eStart: ib.subarray(ABI.OFF_E_START, ABI.OFF_E_START + eCount),
      eSolution: ib.subarray(ABI.OFF_E_SOLUTION, ABI.OFF_E_SOLUTION + eCount),
      eMark: ib.subarray(ABI.OFF_E_MARK, ABI.OFF_E_MARK + eCount),
      eBlocked: ib.subarray(ABI.OFF_E_BLOCKED, ABI.OFF_E_BLOCKED + eCount),
      eTint: ib.subarray(ABI.OFF_E_TINT, ABI.OFF_E_TINT + eCount),
      eClosure: ib.subarray(ABI.OFF_E_CLOSURE, ABI.OFF_E_CLOSURE + eCount),
      fClue: ib.subarray(ABI.OFF_F_CLUE, ABI.OFF_F_CLUE + fCount),
      fConflict: ib.subarray(ABI.OFF_F_CONFLICT, ABI.OFF_F_CONFLICT + fCount),
      fSatisfied: ib.subarray(ABI.OFF_F_SATISFIED, ABI.OFF_F_SATISFIED + fCount),
      fOff: ib.subarray(ABI.OFF_F_OFF, ABI.OFF_F_OFF + fCount + 1),
      fEdges: ib.subarray(ABI.OFF_F_EDGES, ABI.OFF_F_EDGES + fEdgesLen),
      fCx: fb.subarray(ABI.FOFF_F_CX, ABI.FOFF_F_CX + fCount),
      fCy: fb.subarray(ABI.FOFF_F_CY, ABI.FOFF_F_CY + fCount),
      fClearance: fb.subarray(ABI.FOFF_F_CLEARANCE, ABI.FOFF_F_CLEARANCE + fCount),
      solRoute: ib.subarray(ABI.OFF_SOL_ROUTE, ABI.OFF_SOL_ROUTE + solRouteLen),
      winRoute: ib.subarray(ABI.OFF_WIN_ROUTE, ABI.OFF_WIN_ROUTE + winRouteLen),
      won: winRouteLen > 0,
      moves: ib[ABI.H_MOVES],
      hints: ib[ABI.H_HINTS],
      undoLen: ib[ABI.H_UNDO_LEN],
      redoLen: ib[ABI.H_REDO_LEN],
      pathCount: ib[ABI.H_PATH_COUNT],
      firefliesTotal: ib[ABI.H_FIREFLIES_TOTAL],
      firefliesLit: ib[ABI.H_FIREFLIES_LIT],
      closuresCount: ib[ABI.H_CLOSURES_COUNT],
    };
  }

  getMusicScore() {
    this._refreshViews();
    const ib = this.ibuf;
    const fb = this.fbuf;
    const stepCount = ib[ABI.H_MUSIC_STEPS];
    const edgeCount = ib[ABI.H_MUSIC_EDGE_COUNT];
    const percCount = ib[ABI.H_MUSIC_PERC_COUNT];
    const ensCount = ib[ABI.H_MUSIC_ENS_COUNT];
    const eTotal = ib[ABI.H_E_COUNT];

    const ensemble = [];
    for (let i = 0; i < ensCount; i++) ensemble.push(ib[ABI.OFF_M_ENSEMBLE + i]);

    const edges = Array.from(ib.subarray(ABI.OFF_M_EDGES, ABI.OFF_M_EDGES + edgeCount));
    const edgeTimes = Array.from(ib.subarray(ABI.OFF_M_EDGE_TIME, ABI.OFF_M_EDGE_TIME + eTotal));
    const onsets = Array.from(ib.subarray(ABI.OFF_M_STEP_ONSET, ABI.OFF_M_STEP_ONSET + stepCount + 1));

    const steps = [];
    for (let s = 0; s < stepCount; s++) {
      const n0 = ib[ABI.OFF_M_STEP_NOTE_OFF + s];
      const n1 = ib[ABI.OFF_M_STEP_NOTE_OFF + s + 1];
      const notes = [];
      for (let k = n0; k < n1; k++) {
        notes.push({
          inst: ib[ABI.OFF_M_STEP_NOTE_INST + k],
          midi: ib[ABI.OFF_M_STEP_NOTE_MIDI + k],
          anchor: ib[ABI.OFF_M_STEP_NOTE_ANCHOR + k],
          holdMs: ib[ABI.OFF_M_STEP_NOTE_HOLD + k],
          gain: fb[ABI.FOFF_M_STEP_NOTE_GAIN + k],
          pan: fb[ABI.FOFF_M_STEP_NOTE_PAN + k],
          ratio: fb[ABI.FOFF_M_STEP_NOTE_RATIO + k],
        });
      }
      steps.push({
        firstEdge: ib[ABI.OFF_M_STEP_FIRST_EDGE + s],
        edgeCount: ib[ABI.OFF_M_STEP_EDGE_COUNT + s],
        onsetMs: onsets[s],
        notes,
      });
    }

    const percussion = [];
    for (let p = 0; p < percCount; p++) {
      percussion.push({
        timeMs: ib[ABI.OFF_M_PERC_TIME + p],
        kind: ib[ABI.OFF_M_PERC_KIND + p],
        step: ib[ABI.OFF_M_PERC_STEP + p],
        gain: fb[ABI.FOFF_M_PERC_GAIN + p],
        pan: fb[ABI.FOFF_M_PERC_PAN + p],
      });
    }

    const edgeTapNotes = (edge) => {
      this._refreshViews();
      const t0 = this.ibuf[ABI.OFF_M_TAP_NOTE_OFF + edge];
      const t1 = this.ibuf[ABI.OFF_M_TAP_NOTE_OFF + edge + 1];
      const out = [];
      for (let k = t0; k < t1; k++) {
        out.push({
          inst: this.ibuf[ABI.OFF_M_TAP_NOTE_INST + k],
          midi: this.ibuf[ABI.OFF_M_TAP_NOTE_MIDI + k],
          anchor: this.ibuf[ABI.OFF_M_TAP_NOTE_ANCHOR + k],
          holdMs: this.ibuf[ABI.OFF_M_TAP_NOTE_HOLD + k],
          gain: this.fbuf[ABI.FOFF_M_TAP_NOTE_GAIN + k],
          pan: this.fbuf[ABI.FOFF_M_TAP_NOTE_PAN + k],
          ratio: this.fbuf[ABI.FOFF_M_TAP_NOTE_RATIO + k],
        });
      }
      return out;
    };

    return {
      scene: ib[ABI.H_SCENE],
      style: ib[ABI.H_STYLE],
      afterHours: ib[ABI.H_AFTER_HOURS] !== 0,
      lead: ib[ABI.H_MUSIC_LEAD],
      key: ib[ABI.H_MUSIC_KEY],
      tempo: ib[ABI.H_MUSIC_TEMPO],
      minor: ib[ABI.H_MUSIC_MINOR] !== 0,
      grouped: ib[ABI.H_MUSIC_GROUPED] !== 0,
      phraseSeed: joinSeed(ib[ABI.H_PHRASE_SEED_LO], ib[ABI.H_PHRASE_SEED_HI]),
      stepCount,
      previewSize: ib[ABI.H_MUSIC_PREVIEW_SIZE],
      resolutionMs: ib[ABI.H_MUSIC_RES_MS],
      edgeCount,
      ensemble,
      edges,
      edgeTimes,
      onsets,
      steps,
      percussion,
      edgeTapNotes,
    };
  }

  journeySpec(level, layoutVer = 3) {
    this.e.cb_journey_spec(level | 0, layoutVer | 0, this.scratchIPtr, 16);
    this._refreshViews();
    const o = this.scratchI;
    return {
      pattern: o[0], variant: o[1], size: o[2], rule: o[3],
      difficulty: o[4], scene: o[5], original: o[6] !== 0,
      seed: joinSeed(o[7], o[8]),
    };
  }

  dailySpec(epochDay, layoutVer = 3) {
    this.e.cb_daily_spec(BigInt(Math.trunc(epochDay)), layoutVer | 0, this.scratchIPtr, 16);
    this._refreshViews();
    const o = this.scratchI;
    return {
      pattern: o[0], variant: o[1], size: o[2], rule: o[3],
      difficulty: o[4], scene: o[5], original: o[6] !== 0,
      seed: joinSeed(o[7], o[8]),
    };
  }

  sceneColors(scene) {
    this.e.cb_scene_colors(scene | 0, this.scratchIPtr, 16);
    this._refreshViews();
    const o = this.scratchI;
    return {
      groundInt: o[0] >>> 0,
      gridInt: o[1] >>> 0,
      dotsInt: o[2] >>> 0,
      panelInt: o[3] >>> 0,
      surfaceInt: o[4] >>> 0,
      borderInt: o[5] >>> 0,
      accentInt: o[6] >>> 0,
      ground: argbToCss(o[0]),
      grid: argbToCss(o[1]),
      dots: argbToCss(o[2]),
      panel: argbToCss(o[3]),
      surface: argbToCss(o[4]),
      border: argbToCss(o[5]),
      accent: argbToCss(o[6]),
    };
  }

  themeFor(pattern, variant) {
    return this.e.cb_theme_for(pattern | 0, variant | 0);
  }

  volumeGain(master, channel) {
    return this.e.cb_volume_gain(master | 0, channel | 0);
  }

  cameraLimit(offset, base, span, center) {
    return this.e.cb_camera_limit(offset, base, span, center);
  }

  cameraPinch(offset, base, anchor, focus, ratio) {
    return this.e.cb_camera_pinch(offset, base, anchor, focus, ratio);
  }

  sceneLayout(width, height, boardW, boardH, complete, hidden, boardTop) {
    const compact = this.e.cb_scene_layout(
      width, height, boardW, boardH,
      complete ? 1 : 0, hidden, boardTop,
      this.scratchFPtr, 16,
      this.scratchIPtr, 4,
    );
    this._refreshViews();
    const f = this.scratchF;
    return {
      homeZoom: f[0],
      boardScale: f[1],
      homeCenterX: f[2],
      homeCenterY: f[3],
      artScale: f[4],
      artTop: f[5],
      artOpacity: f[6],
      captionOpacity: f[7],
      shadeTop: f[8],
      shadeOpacity: f[9],
      compactCaption: compact !== 0,
    };
  }

  celebrationStep(scene, elapsedMs, resolutionMs, width, height, seed = 1) {
    const count = this.e.cb_celebration_step(
      this.ibufPtr, this.ibufLen,
      this.fbufPtr, this.fbufLen,
      scene | 0, elapsedMs, resolutionMs, width, height, seed | 0,
    );
    this._refreshViews();
    return {
      count,
      motif: this.ibuf[ABI.H_CELEB_MOTIF],
      data: this.fbuf.subarray(ABI.FOFF_CELEB, ABI.FOFF_CELEB + count * 8),
    };
  }
}

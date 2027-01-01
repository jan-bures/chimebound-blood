// Chimebound Web Application Shell
// Thin browser orchestrator connecting the deterministic Blood WASM core with
// Canvas2D rendering, Web Audio playback, unified desktop/touch input, UI, and storage.

import { ChimeboundCore, ABI, SCENE_NAMES } from './wasm-abi.js';
import { ChimeboundStorage, MODES, localEpochDay } from './storage.js';
import { ChimeboundAudio } from './audio.js';
import { ChimeboundRenderer, MAX_ZOOM } from './renderer.js';
import { ChimeboundInput } from './input.js';
import { ChimeboundUI } from './ui.js';
import { ChimeboundSync, generateSyncCode } from './sync.js';

function decodeBase64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadWasmBytes() {
  const assets = typeof window !== 'undefined' ? window.__CHIMEBOUND_ASSETS__ : null;
  if (assets && typeof assets.wasm === 'string' && assets.wasm.length > 0) {
    return decodeBase64ToBytes(assets.wasm);
  }
  const resp = await fetch('../build/chimebound_core.wasm');
  if (!resp.ok) throw new Error(`Failed to fetch chimebound_core.wasm: ${resp.status}`);
  return new Uint8Array(await resp.arrayBuffer());
}

function getPrintUrl(scene) {
  const assets = typeof window !== 'undefined' ? window.__CHIMEBOUND_ASSETS__ : null;
  if (assets && assets.prints && assets.prints[scene]) {
    return assets.prints[scene];
  }
  return null;
}

function createFreshSeed() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(2);
    crypto.getRandomValues(arr);
    const val = (BigInt(arr[0] & 0x7fffffff) << 32n) | BigInt(arr[1]);
    return val === 0n ? 100003n : val;
  }
  return BigInt(Math.floor(Date.now() * 131 + Math.random() * 999983));
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class ChimeboundApp {
  constructor() {
    this.canvas = document.getElementById('board-canvas');
    this.uiRoot = document.getElementById('ui-root');
    this.storage = new ChimeboundStorage();
    this.core = null;
    this.audio = null;
    this.renderer = null;
    this.input = null;
    this.ui = null;
    this.sync = null;

    this.mode = MODES.TRAIL;
    this.level = 1;
    this.pattern = 0;
    this.variant = 0;
    this.size = 0;
    this.rule = 0;
    this.difficulty = 0;
    this.seed = 18n;
    this.original = false;
    this.scene = 0;
    this.viewingKeepsake = false;
    this.keepsakeStyle = null;
    this.keepsakeAfterHours = null;

    this.board = null;
    this.score = null;
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.camAnim = null;
    this.controlsHidden = 0;
    this.zenTarget = 0;
    this.panelOpen = false;
    this.hoverEdge = -1;

    this.flash = null;
    this.bloomAt = 0;
    this.fireflyVertex = -1;
    this.fireflyAt = 0;
    this.nudge = null;

    this.finishPlaying = false;
    this.finishStartMs = 0;
    this.finishStep = -1;
    this.finishDurationMs = 0;
    this.celebrationStartMs = 0;
    this.celebrationActive = false;

    this.dirty = true;
    this.rafId = null;
    this._frame = (now) => this._renderFrame(now);
    this._cameraTimer = null;
    this.lastFrameMs = 0;
    this.desktop = typeof window !== 'undefined'
      ? (window.innerWidth >= 760 || !!(window.matchMedia && window.matchMedia('(pointer: fine)').matches))
      : true;
  }

  async init() {
    const wasmBytes = await loadWasmBytes();
    this.core = await ChimeboundCore.load(wasmBytes);

    this.audio = new ChimeboundAudio({
      assets: typeof window !== 'undefined' ? window.__CHIMEBOUND_ASSETS__ : null,
      volumes: this.storage.getVolumes(),
    });

    this.renderer = new ChimeboundRenderer(this.canvas, this.core, {
      drawCompactCaption: false,
      onPrintReady: (scene) => { if (scene === this.scene) this.requestRender(); },
      ctxAlpha: true, // An opaque canvas gets coloured ClearType fringes on Windows.
    });

    this.ui = new ChimeboundUI({
      root: this.uiRoot,
      storage: this.storage,
      artForScene: (scene) => getPrintUrl(scene),
      keyboard: false, // Coordinated via ChimeboundInput + UI modal handler
      handlers: this._buildUIHandlers(),
    });

    this.sync = new ChimeboundSync({
      storage: this.storage,
      onStatus: (status) => this.ui?.setSyncStatus(status),
      onRemoteApplied: () => this._handleRemoteProgress(),
    });
    this.ui.setSyncStatus(this.sync.getStatus());

    this.input = new ChimeboundInput(this.canvas, this.core, {
      getState: () => ({ desktop: this.desktop, controlsHidden: this.controlsHidden }),
      getCam: () => this.cam,
      getBoard: () => this.board,
      isPanelOpen: () => this.panelOpen,
      isComplete: () => !!(this.board && this.board.won),
      keyboard: true,
      getSettings: () => ({ motion: this.storage.getMotion(), haptics: this.storage.getHaptics(), swipeDraw: this.storage.getSwipeDraw() }),
      requestRender: () => this.requestRender(),
      onUserGesture: () => this._handleUserGesture(),
      onHover: (edge) => {
        if (this.hoverEdge !== edge) {
          this.hoverEdge = edge;
          this.requestRender();
        }
      },
      onCameraChange: (cam) => {
        this.camAnim = null;
        this.cam.x = cam.x;
        this.cam.y = cam.y;
        this.cam.zoom = cam.zoom;
        // Pointer events can arrive much faster than the display refreshes.
        clearTimeout(this._cameraTimer);
        this._cameraTimer = setTimeout(() => this._persistCameraView(), 150);
        this.requestRender();
      },
      onTapEdge: (edge, mode) => this._handleEdgeTap(edge, mode),
      onPluck: (edge) => this._handlePluck(edge),
      onUndo: () => this._handleUndo(),
      onRedo: () => this._handleRedo(),
      onHint: () => this._handleHint(),
      onReplayCelebration: () => this._replayFinish(),
      onClosePanel: () => {
        if (this.panelOpen) this.ui.back();
      },
      onShowControls: () => this._setZen(false),
      onEscape: () => this._handleEscape(),
    });

    // Global keyboard forwarding when a UI panel is open (Escape/sliders)
    window.addEventListener('keydown', (e) => {
      if (this.panelOpen) {
        this.ui.handleKeyDown(e);
      }
    });

    window.addEventListener('resize', () => {
      this._handleResize();
    });

    window.addEventListener('pagehide', () => this._flushCamera());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this._flushCamera();
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        this.rafId = null;
        this.lastFrameMs = 0;
        this.audio.pause();
        this.renderer.releaseSolvedBoard();
        this._stopFinishPlayback();
        this.ui.setMusicPreviewPlaying(false);
        this._syncUI();
      } else {
        this.audio?.resume?.();
        this.sync?.syncNow?.().catch(() => {});
        this.requestRender();
      }
    });

    // Load initial saved mode and puzzle
    const savedMode = this.storage.getMode();
    this._loadMode(savedMode, { advance: false });

    // Background sync on startup only if the user explicitly enabled it.
    if (this.sync?.isEnabled()) {
      this.sync.syncNow().catch(() => {});
    }

    // Expose deterministic QA & debugging handle
    this._exposeDiagnostics();
  }

  _handleUserGesture() {
    this.ui.markInteracted();
    if (this.audio.needsUnlock()) this.audio.unlock({ waitAll: false }).catch(() => {});
  }

  /** Light tap feedback in the Android app. The website stays silent. */
  _tick() {
    if (this.storage.getHaptics()) window.ChimeboundNative?.haptic?.();
  }

  _getEffectiveStyle() {
    return this.viewingKeepsake && this.keepsakeStyle !== null
      ? this.keepsakeStyle
      : this.storage.getStyle();
  }

  _getEffectiveAfterHours() {
    return this.viewingKeepsake && this.keepsakeAfterHours !== null
      ? this.keepsakeAfterHours
      : this.storage.getAfterHours();
  }

  _loadMode(targetMode, { advance = false } = {}) {
    this._flushCamera();
    this._stopFinishPlayback();
    this.viewingKeepsake = false;
    this.keepsakeStyle = null;
    this.keepsakeAfterHours = null;
    this.mode = targetMode;
    this.storage.setMode(targetMode);

    let level = this.storage.getLevel();
    if (targetMode === MODES.TRAIL && advance) {
      level += 1;
      this.storage.setLevel(level);
      this.sync?.notifyLocalChange();
    }
    this.level = level;

    const existingSave = this.storage.getSave(targetMode);
    let spec;
    let opening = false;

    if (targetMode === MODES.TRAIL) {
      const expectedSeed = level === 1 ? 18n : BigInt(32452843) * BigInt(level);
      const layoutVer = (existingSave && existingSave.seed === expectedSeed && existingSave.layoutVer)
        ? existingSave.layoutVer
        : 3;
      spec = this.core.journeySpec(level, layoutVer);
      opening = level === 1 && !(existingSave && existingSave.seed === spec.seed);
    } else if (targetMode === MODES.DAILY) {
      const epochDay = localEpochDay();
      const layoutVer = (existingSave && existingSave.seed === BigInt(epochDay) && existingSave.layoutVer)
        ? existingSave.layoutVer
        : 3;
      spec = this.core.dailySpec(epochDay, layoutVer);
    } else {
      // Free play
      if (existingSave && !advance) {
        spec = {
          pattern: existingSave.pattern,
          variant: existingSave.variant,
          size: existingSave.size,
          rule: existingSave.rule,
          difficulty: existingSave.difficulty,
          scene: existingSave.scene,
          original: existingSave.original,
          seed: existingSave.seed,
        };
      } else {
        const fp = this.storage.getFreeParams();
        const scene = fp.autoTheme ? this.core.themeFor(fp.pattern, fp.variant) : fp.scene;
        spec = {
          pattern: fp.pattern,
          variant: fp.variant,
          size: fp.size,
          rule: fp.rule,
          difficulty: fp.difficulty,
          scene,
          original: false,
          seed: createFreshSeed(),
        };
        this.storage.clearSave(MODES.FREE);
        this.storage.clearView(MODES.FREE);
      }
    }

    const matchingSave = existingSave && existingSave.seed === spec.seed ? existingSave : null;
    const activeScene = matchingSave && Number.isInteger(matchingSave.scene)
      ? clamp(matchingSave.scene, 0, 9)
      : spec.scene;

    this._activatePuzzle({
      pattern: spec.pattern,
      variant: spec.variant,
      size: spec.size,
      rule: spec.rule,
      difficulty: spec.difficulty,
      seed: spec.seed,
      original: spec.original,
      scene: activeScene,
      opening,
      savedState: matchingSave,
    });
  }

  _startFreePuzzle(config) {
    this._flushCamera();
    this._stopFinishPlayback();
    this.viewingKeepsake = false;
    this.keepsakeStyle = null;
    this.keepsakeAfterHours = null;
    this.mode = MODES.FREE;
    this.storage.setMode(MODES.FREE);

    const pattern = clamp(config.pattern ?? 0, 0, 17);
    const variant = clamp(config.variant ?? 0, 0, 2);
    const size = clamp(config.size ?? 0, 0, 3);
    const rule = clamp(config.rule ?? 0, 0, 2);
    const difficulty = clamp(config.difficulty ?? 0, 0, 2);
    const autoTheme = config.autoTheme ?? (config.scene === -1 || config.scene === undefined);
    const scene = autoTheme ? this.core.themeFor(pattern, variant) : clamp(config.scene, 0, 9);
    const seed = config.seed !== undefined ? BigInt(config.seed) : createFreshSeed();
    const original = !!config.original;

    this.storage.setFreeParams({ pattern, variant, size, rule, difficulty, scene, autoTheme, seed });
    this.storage.clearSave(MODES.FREE);
    this.storage.clearView(MODES.FREE);

    this._activatePuzzle({
      pattern,
      variant,
      size,
      rule,
      difficulty,
      seed,
      original,
      scene,
      opening: false,
      savedState: null,
    });
  }

  _openKeepsake(k) {
    this._flushCamera();
    this._stopFinishPlayback();
    this.viewingKeepsake = true;
    this.keepsakeStyle = k.style;
    this.keepsakeAfterHours = !!k.afterHours;

    this._activatePuzzle({
      pattern: k.pattern,
      variant: k.variant,
      size: k.size,
      rule: k.rule,
      difficulty: k.difficulty,
      seed: BigInt(k.seed),
      original: !!k.original,
      scene: clamp(k.scene, 0, 9),
      opening: false,
      savedState: null,
      fillSolution: true,
    });
    this._startFinishPlayback();
  }

  _activatePuzzle({
    pattern, variant, size, rule, difficulty, seed, original, scene,
    opening = false, savedState = null, fillSolution = false,
  }) {
    this.pattern = pattern;
    this.variant = variant;
    this.size = size;
    this.rule = rule;
    this.difficulty = difficulty;
    this.seed = BigInt(seed);
    this.original = !!original;
    this.scene = clamp(scene, 0, 9);
    this.flash = null;
    this.bloomAt = this.fireflyAt = 0;
    this.fireflyVertex = -1;
    this.nudge = null;
    this.hoverEdge = -1;

    this.board = this.core.generate({
      pattern: this.pattern,
      variant: this.variant,
      size: this.size,
      rule: this.rule,
      difficulty: this.difficulty,
      seed: this.seed,
      original: this.original,
      scene: this.scene,
      style: this._getEffectiveStyle(),
      afterHours: this._getEffectiveAfterHours(),
      opening: opening && !savedState && !fillSolution,
    });

    if (fillSolution) {
      const solMarks = Array.from(this.board.eSolution, (v) => (v === 1 ? ABI.MARK_LINE : ABI.MARK_EMPTY));
      this.core.loadMarks(solMarks, [], 0, 0);
      this.board = this.core.getBoardView();
    } else if (savedState && savedState.marks && savedState.marks.length === this.board.eCount) {
      this.core.loadMarks(
        savedState.marks,
        savedState.closures || [],
        savedState.moves || 0,
        savedState.hints || 0,
      );
      this.board = this.core.getBoardView();
    }

    this.score = this.core.getMusicScore();

    // Camera restore: unfinished saved puzzle keeps manual view; new/solved puzzle opens at full header home view
    const savedView = (!this.viewingKeepsake && !this.board.won)
      ? this.storage.getViewFor(this.mode, this.seed)
      : null;
    if (savedView && Number.isFinite(savedView.zoom) && savedView.zoom > 0) {
      this.cam = { x: savedView.x || 0, y: savedView.y || 0, zoom: savedView.zoom };
    } else {
      const homeGeom = this.renderer.getGeometry(this._buildRenderState(performance.now()));
      const homeZoom = homeGeom?.layout?.homeZoom ?? 1;
      this.cam = { x: 0, y: 0, zoom: homeZoom };
    }
    this.camAnim = null;

    // Apply landscape palette & ambience
    const colors = this.core.sceneColors(this.scene);
    this.ui.applyPalette(colors);
    document.body.style.background = colors.ground;
    this.audio.setAmbience(this.scene);

    if (!this.viewingKeepsake) {
      this._persistPuzzleState();
    }

    this._syncUI();
    this.requestRender();
  }

  _handleEdgeTap(edge, mode) {
    if (!this.board || edge < 0 || edge >= this.board.eCount) return;
    if (this.board.won) return;
    this._handleUserGesture();
    this.nudge = null;

    const res = this.core.tapEdge(edge, mode);
    if (!res.changed) return;
    this._tick();

    this.board = this.core.getBoardView();
    const now = performance.now();
    this.flash = {
      edge,
      mark: this.board.eMark[edge],
      tint: this.board.eTint[edge],
      at: now,
    };
    if (res.merged || res.milestone) {
      this.bloomAt = now;
    }
    if (res.fireflyVertex >= 0) {
      this.fireflyVertex = res.fireflyVertex;
      this.fireflyAt = now;
    }

    if (res.cues && res.cues.length > 0 && this.audio) {
      this.audio.playTapCues(res.cues);
    }

    if (!this.viewingKeepsake) this._persistPuzzleState();

    if (res.won) {
      this._onPuzzleSolved();
    }

    this._syncUI();
    this.requestRender();
  }

  _handlePluck(edge) {
    if (!this.board || !this.board.won || edge < 0 || edge >= this.board.eCount) return;
    if (this.board.eMark[edge] !== ABI.MARK_LINE) return;
    this._handleUserGesture();
    if (this.finishPlaying) this._stopFinishPlayback();
    this._tick();
    this.flash = {
      edge,
      mark: ABI.MARK_LINE,
      tint: Math.max(0, this.board.eTint[edge]),
      at: performance.now(),
    };
    const raw = this.score ? this.score.edgeTapNotes(edge) : [];
    if (raw.length > 0 && this.audio) {
      const cues = raw.map((n) => {
        const level = raw.length === 1 ? Math.max(0.35, n.gain) / n.gain : 1;
        return {
          inst: n.inst,
          midi: n.midi,
          anchor: n.anchor,
          holdMs: n.holdMs,
          delayMs: 0,
          gain: n.gain * level,
          pan: n.pan,
          ratio: n.ratio,
        };
      });
      this.audio.playTapCues(cues);
    }
    this.requestRender();
  }

  _onPuzzleSolved() {
    if (!this.viewingKeepsake) {
      this.storage.clearView(this.mode);
    }
    // Smoothly return camera to home fit so the full header & celebration shine
    const homeGeom = this.renderer.getGeometry(this._buildRenderState(performance.now()));
    this._animateCameraTo(0, 0, homeGeom?.layout?.homeZoom ?? 1);
    this._startFinishPlayback();
  }

  _startFinishPlayback() {
    this._stopFinishPlayback();
    this.score = this.core.getMusicScore();
    const now = performance.now();
    this.finishStartMs = now;
    this.celebrationStartMs = now;
    this.celebrationActive = true;
    this.finishPlaying = true;
    this.finishStep = -1;
    this.finishDurationMs = (this.score.resolutionMs || 0) + 180 + 1500;

    if (this.audio) {
      this.finishPlaying = this.audio.playFinish(this.score, {
        onStep: (stepIdx) => {
          this.finishStep = stepIdx;
        },
        onEnd: () => {
          this.finishPlaying = false;
          this._syncUI();
          this.requestRender();
        },
      });
    }
    this._syncUI();
    this.requestRender();
  }

  _replayFinish() {
    if (!this.board || !this.board.won) return;
    this._handleUserGesture();
    this._startFinishPlayback();
  }

  _stopFinishPlayback() {
    this.finishPlaying = false;
    this.celebrationActive = false;
    this.finishStep = -1;
    this.audio?.stopFinish?.();
    if (this.board) this.requestRender();
  }

  _handleUndo() {
    if (!this.board || this.board.undoLen === 0) return;
    this._handleUserGesture();
    const wasWon = this.board.won;
    if (this.core.undo()) {
      this.board = this.core.getBoardView();
      if (wasWon && !this.board.won) this._stopFinishPlayback();
      this.nudge = null;
      if (!this.viewingKeepsake) this._persistPuzzleState();
      this._syncUI();
      this.requestRender();
    }
  }

  _handleRedo() {
    if (!this.board || this.board.redoLen === 0) return;
    this._handleUserGesture();
    if (this.core.redo()) {
      this.board = this.core.getBoardView();
      this.nudge = null;
      if (!this.viewingKeepsake) this._persistPuzzleState();
      if (this.board.won) this._onPuzzleSolved();
      this._syncUI();
      this.requestRender();
    }
  }

  _handleClearBoard() {
    if (!this.board) return;
    this._handleUserGesture();
    this._stopFinishPlayback();
    if (this.core.clear()) {
      this.board = this.core.getBoardView();
      this.nudge = null;
      if (!this.viewingKeepsake) this._persistPuzzleState();
      this._syncUI();
      this.requestRender();
    }
  }

  _handleHint() {
    if (!this.board || this.board.won) return;
    this._handleUserGesture();
    const n = this.core.nudge();
    let edge = n ? n.edge : this.core.hint();
    if (edge < 0) return;
    this._tick();
    const mark = n ? n.mark : (this.board.eSolution[edge] === 1 ? ABI.MARK_LINE : ABI.MARK_EMPTY);
    const tier = n ? n.tier : 1;
    this.flash = null;
    this.nudge = {
      edge,
      mark,
      tier,
      at: performance.now(),
    };
    this._focusEdge(edge);
    this._syncUI();
    this.requestRender();
  }

  _focusEdge(edge) {
    if (!this.board || edge < 0 || edge >= this.board.eCount) return;
    const geom = this.renderer.getGeometry(this._buildRenderState(performance.now()));
    if (!geom) return;
    const u = this.board.ea[edge];
    const v = this.board.eb[edge];
    const mx = (this.board.vx[u] + this.board.vx[v]) * 0.5;
    const my = (this.board.vy[u] + this.board.vy[v]) * 0.5;
    const targetZoom = Math.max(this.cam.zoom, Math.min(3.0, Math.max(1.6, 26 / Math.max(1, this.board.typical * geom.baseScale))));
    const scale = geom.baseScale * targetZoom;
    const dx = (this.board.width * 0.5 - mx) * scale;
    const dy = (this.board.height * 0.5 - my) * scale;
    const restCy = geom.restY ? geom.restY(targetZoom) : geom.cy;
    const limX = this.core.cameraLimit(dx, geom.cx, this.board.width * scale, geom.w * 0.5);
    const limY = this.core.cameraLimit(dy, restCy, this.board.height * scale, geom.h * 0.5);
    this._animateCameraTo(limX, limY, targetZoom);
  }

  _animateCameraTo(x, y, zoom) {
    if (!this.storage.getMotion()) {
      this.cam = { x, y, zoom };
      this.camAnim = null;
      this._persistCameraView();
      this._syncUI();
      this.requestRender();
      return;
    }
    this.camAnim = {
      fromX: this.cam.x,
      fromY: this.cam.y,
      fromZoom: this.cam.zoom,
      toX: x,
      toY: y,
      toZoom: zoom,
      startMs: performance.now(),
      durationMs: 240,
    };
    this.requestRender();
  }

  _isAtHome(geom = this.renderer.getGeometry(this._buildRenderState(performance.now()))) {
    const homeZoom = geom?.layout?.homeZoom ?? 1;
    return Math.abs(this.cam.x) < 1.5 && Math.abs(this.cam.y) < 1.5 && Math.abs(this.cam.zoom - homeZoom) < 0.03;
  }

  _toggleZoom() {
    this._handleUserGesture();
    const geom = this.renderer?.getGeometry?.(this._buildRenderState(performance.now()));
    const homeZoom = geom?.layout?.homeZoom ?? 1;
    if (this._isAtHome(geom)) {
      // Large boards need more than a fixed step before single sides are easy to hit.
      const spacing = (geom?.baseScale ?? 0) * (this.board?.typical ?? 0);
      this._animateCameraTo(0, 0, Math.min(MAX_ZOOM, Math.max(homeZoom * 2.2, 2.2, spacing > 0 ? 50 / spacing : 0)));
    } else {
      this._animateCameraTo(0, 0, homeZoom);
    }
  }

  _setZen(hidden) {
    this.zenTarget = hidden ? 1 : 0;
    if (!this.storage.getMotion()) {
      this.controlsHidden = this.zenTarget;
    }
    this.ui?.setZen(hidden, { notify: false });
    this.requestRender();
  }

  _handleEscape() {
    if (this.panelOpen) {
      this.ui.back();
      return;
    }
    if (this.zenTarget > 0.5) {
      this._setZen(false);
      return;
    }
    if (!this._isAtHome()) {
      const geom = this.renderer?.getGeometry?.(this._buildRenderState(performance.now()));
      this._animateCameraTo(0, 0, geom?.layout?.homeZoom ?? 1);
    }
  }

  _handleResize() {
    const wasAtHome = this._isAtHome();
    const prevDesktop = this.desktop;
    this.desktop = window.innerWidth >= 760 || !!(window.matchMedia && window.matchMedia('(pointer: fine)').matches);
    if (this.board && (wasAtHome || prevDesktop !== this.desktop)) {
      const homeGeom = this.renderer?.getGeometry?.(this._buildRenderState(performance.now()));
      if (homeGeom?.layout?.homeZoom) {
        this.cam = { x: 0, y: 0, zoom: homeGeom.layout.homeZoom };
        this.camAnim = null;
      }
    }
    this.requestRender();
    this._syncUI();
  }

  _persistPuzzleState() {
    if (!this.board) return;
    const closures = [];
    for (let e = 0; e < this.board.eCount; e++) {
      if (this.board.eClosure[e]) closures.push(e);
    }
    this.storage.savePuzzle(this.mode, {
      seed: this.seed,
      pattern: this.pattern,
      variant: this.variant,
      size: this.size,
      rule: this.rule,
      difficulty: this.difficulty,
      scene: this.scene,
      original: this.original,
      layoutVer: 3,
      marks: this.board.eMark,
      closures,
      moves: this.board.moves,
      hints: this.board.hints,
      won: this.board.won,
    });
    this.sync?.notifyLocalChange();
  }

  _handleRemoteProgress() {
    const newLevel = this.storage.getLevel();
    const levelChanged = newLevel !== this.level;
    this.level = newLevel;
    if (this.viewingKeepsake) {
      this._syncUI();
      return;
    }
    const save = this.storage.getSave(this.mode);
    const seedChanged = save && save.seed !== this.seed;
    if ((this.mode === MODES.TRAIL && levelChanged) || seedChanged) {
      this._loadMode(this.mode, { advance: false });
      return;
    }
    if (save && save.seed === this.seed && this.board && save.marks.length === this.board.eCount) {
      const localMoves = this.board.moves || 0;
      const remoteMoves = save.moves || 0;
      if ((save.won && !this.board.won) || remoteMoves > localMoves) {
        this.core.loadMarks(save.marks, save.closures || [], remoteMoves, save.hints || 0);
        this.board = this.core.getBoardView();
        this.requestRender();
      }
    }
    this._syncUI();
  }

  _flushCamera() {
    if (this._cameraTimer !== null) this._persistCameraView();
  }

  _persistCameraView() {
    clearTimeout(this._cameraTimer);
    this._cameraTimer = null;
    if (this.viewingKeepsake || !this.board || this.board.won) return;
    if (this._isAtHome()) {
      this.storage.clearView(this.mode);
    } else {
      this.storage.rememberView(this.mode, this.seed, this.cam);
    }
  }

  _buildUIHandlers() {
    return {
      onUndo: () => this._handleUndo(),
      onRedo: () => this._handleRedo(),
      onHint: () => this._handleHint(),
      onZoomToggle: () => this._toggleZoom(),
      onZenChange: (hidden) => this._setZen(hidden),
      onRestoreControls: () => this._setZen(false),
      onPanelChange: (name) => {
        this.panelOpen = name !== null;
        if (!this.panelOpen) {
          this.audio?.stopPreview?.();
          this.ui?.setMusicPreviewPlaying(false);
        }
        this.requestRender();
      },
      onResume: () => {
        this._handleUserGesture();
      },
      onClearBoard: () => this._handleClearBoard(),
      onSelectMode: (mode) => {
        this._handleUserGesture();
        this._loadMode(mode, { advance: false });
      },
      onGenerateFree: (config) => {
        this._handleUserGesture();
        this._startFreePuzzle(config);
      },
      onRequestPreview: (pattern, variant, size) => {
        const mesh = this.core.buildPreviewMesh(pattern, variant, size, false);
        this.ui.setPreview(mesh, { pattern, variant, size });
        return mesh;
      },
      onReplayFinish: () => this._replayFinish(),
      onStopFinish: () => this._stopFinishPlayback(),
      onNextPuzzle: () => {
        this._handleUserGesture();
        this._stopFinishPlayback();
        if (this.viewingKeepsake) {
          this._loadMode(this.storage.getMode(), { advance: false });
        } else if (this.mode === MODES.TRAIL) {
          this._loadMode(MODES.TRAIL, { advance: true });
        } else if (this.mode === MODES.DAILY) {
          this._loadMode(MODES.TRAIL, { advance: false });
        } else {
          this._loadMode(MODES.FREE, { advance: true });
        }
      },
      onSwitchSound: () => {
        this._handleUserGesture();
        this.scene = (this.scene + 1) % 10;
        this.core.recomposeMusic({
          scene: this.scene,
          style: this._getEffectiveStyle(),
          afterHours: this._getEffectiveAfterHours(),
        });
        this.score = this.core.getMusicScore();
        const colors = this.core.sceneColors(this.scene);
        this.ui.applyPalette(colors);
        document.body.style.background = colors.ground;
        this.audio?.setAmbience?.(this.scene);
        if (this.board && this.board.won) {
          this._startFinishPlayback();
        }
        this._syncUI();
        this.requestRender();
      },
      onToggleKeepsake: () => {
        // ui.toggleKeepsake() already persisted the toggle in storage; just sync UI state.
        this.sync?.notifyLocalChange();
        this._syncUI();
      },
      onProgressChanged: () => {
        this.sync?.notifyLocalChange();
      },
      onFavoritesChanged: () => {
        this.sync?.notifyLocalChange();
      },
      onSyncGenerate: () => generateSyncCode(),
      onSyncConnect: (rawCode) => {
        this.sync?.enable(rawCode).catch((err) => {
          this.ui?.setSyncStatus({
            ...this.sync.getStatus(),
            state: 'error',
            message: err?.message || 'Could not enable sync.',
          });
        });
      },
      onSyncNow: () => {
        this.sync?.syncNow().catch(() => {});
      },
      onSyncDisable: () => {
        this.sync?.disable();
      },
      onOpenKeepsake: (k) => {
        this._handleUserGesture();
        this._openKeepsake(k);
      },
      onPlayKeepsake: (k) => {
        this._handleUserGesture();
        this._startFreePuzzle({
          pattern: k.pattern,
          variant: k.variant,
          size: k.size,
          rule: k.rule,
          difficulty: k.difficulty,
          seed: BigInt(k.seed),
          original: !!k.original,
          scene: this.scene,
          autoTheme: false,
        });
      },
      onStyleChange: (style, { previewing } = {}) => {
        this._handleUserGesture();
        this.storage.setStyle(style);
        if (!this.viewingKeepsake) {
          this.core.recomposeMusic({
            scene: this.scene,
            style,
            afterHours: this._getEffectiveAfterHours(),
          });
          this.score = this.core.getMusicScore();
          if (previewing || this.audio?.getDiagnostics?.().previewPlaying) {
            this.audio.switchPreviewStyle(this.score);
          }
        }
        this._syncUI();
      },
      onPreviewMusic: () => {
        this._handleUserGesture();
        this.score = this.core.getMusicScore();
        this.ui.setMusicPreviewPlaying(true);
        this.audio.playPreview(this.score, {
          onEnd: () => {
            this.ui.setMusicPreviewPlaying(false);
          },
        });
      },
      onStopPreview: () => {
        this.audio?.stopPreview?.();
        this.ui?.setMusicPreviewPlaying(false);
      },
      onVolumeChange: (channel, value, { commit } = {}) => {
        this._handleUserGesture();
        this.storage.setVolume(channel, value);
        this.audio.setVolume(channel, value);
        if (!this.audio.finishPlaying) this.finishPlaying = false;
        if (!this.audio.previewPlaying) this.ui.setMusicPreviewPlaying(false);
        if (commit) this.storage.saveVolumes();
        this._syncUI();
      },
      onAfterHoursChange: (afterHours) => {
        this._handleUserGesture();
        this.storage.setAfterHours(afterHours);
        this.core.recomposeMusic({
          scene: this.scene,
          style: this._getEffectiveStyle(),
          afterHours,
        });
        this.score = this.core.getMusicScore();
        if (this.audio?.getDiagnostics?.().previewPlaying) {
          this.audio.switchPreviewStyle(this.score);
        }
        this._syncUI();
      },
      onPreviewChord: () => {
        this._handleUserGesture();
        if (this.audio?.getDiagnostics?.().previewPlaying) return;
        if (this.scene !== 6) return;
        this.audio?.silenceTouches?.();
        const cues = this.core.emitPianoPreview();
        if (cues && cues.length > 0) this.audio?.playTapCues?.(cues);
      },
      onFadeChange: () => this.requestRender(),
      onConflictsChange: () => this.requestRender(),
      onMotionChange: (motion) => {
        if (!motion) {
          this.controlsHidden = this.zenTarget;
          this.camAnim = null;
        }
        this.requestRender();
      },
      onEscape: () => this._handleEscape(),
    };
  }

  _getLevelLabel() {
    if (this.viewingKeepsake) return 'KEEPSAKE';
    if (this.mode === MODES.TRAIL) return `LEVEL ${this.level}`;
    if (this.mode === MODES.DAILY) return 'DAILY PUZZLE';
    return 'FREE PLAY';
  }

  _syncUI(geom = null) {
    if (!this.ui || !this.board) return;
    geom ??= this.renderer.getGeometry(this._buildRenderState(performance.now()));
    const compactCaption = !!(geom && geom.layout && geom.layout.compactCaption);
    const dailyState = this.storage.getDailyState();
    const freeSave = this.storage.getSave(MODES.FREE);

    this.ui.update({
      mode: this.mode,
      level: this.level,
      wins: this.storage.getWins(),
      scene: this.scene,
      palette: this.core.sceneColors(this.scene),
      pattern: this.pattern,
      variant: this.variant,
      size: this.size,
      rule: this.rule,
      difficulty: this.difficulty,
      seed: this.seed.toString(),
      original: this.original,
      solved: this.board.won,
      undoLen: this.board.undoLen,
      redoLen: this.board.redoLen,
      atHome: this._isAtHome(geom),
      compactCaption,
      hints: this.board.hints,
      sides: this.score ? this.score.edgeCount : 0,
      viewingKeepsake: this.viewingKeepsake,
      zen: this.zenTarget > 0.5,
      ready: true,
      musicPlaying: this.finishPlaying,
      dailySolved: dailyState.done,
      dailyInProgress: dailyState.inProgress,
      hasFreeSave: !!freeSave,
      freeSave,
      levelName: this._getLevelLabel(),
    });
  }

  _buildRenderState(now) {
    const motion = this.storage.getMotion();
    const elapsedFinish = this.celebrationActive ? Math.max(0, now - this.celebrationStartMs) : 0;
    const scoreRes = this.score ? this.score.resolutionMs : 0;

    return {
      now,
      scene: this.scene,
      levelName: this._getLevelLabel(),
      pattern: this.pattern,
      complete: !!(this.board && this.board.won),
      solved: !!(this.board && this.board.won),
      won: !!(this.board && this.board.won),
      board: this.board,
      cam: this.cam,
      controlsHidden: this.controlsHidden,
      desktop: this.desktop,
      settings: {
        motion,
        warnings: this.storage.getConflicts(),
        fade: this.storage.getFade(),
        haptics: this.storage.getHaptics(),
        swipeDraw: this.storage.getSwipeDraw(),
      },
      panelOpen: this.panelOpen,
      hoverEdge: this.hoverEdge,
      flash: this.flash,
      bloomAt: this.bloomAt,
      fireflyVertex: this.fireflyVertex,
      fireflyAt: this.fireflyAt,
      nudge: this.nudge,
      score: this.score,
      resolution: scoreRes,
      finish: this.celebrationActive ? {
        timeMs: Math.max(0, now - this.finishStartMs - 180),
        elapsedMs: elapsedFinish,
        step: this.finishStep,
        grouped: this.score ? this.score.grouped : false,
        steps: this.score ? this.score.steps : [],
        edgeTimes: this.score ? this.score.edgeTimes : [],
        resolutionMs: scoreRes,
        scoreResolution: scoreRes,
      } : null,
      celebration: (this.celebrationActive && motion) ? {
        elapsedMs: elapsedFinish,
        resolutionMs: Math.max(1, scoreRes),
        seed: Number(this.seed & 0x7fffffffn),
      } : null,
      seed: Number(this.seed & 0x7fffffffn),
      appName: 'Chimebound',
      drawCompactCaption: false,
    };
  }

  requestRender() {
    this.dirty = true;
    this._queueFrame();
  }

  _queueFrame() {
    if (this.rafId === null && !document.hidden) {
      this.rafId = requestAnimationFrame(this._frame);
    }
  }

  _renderFrame(now) {
    this.rafId = null;
    if (document.hidden) return;
    const dt = this.lastFrameMs ? Math.min(64, now - this.lastFrameMs) : 16;
    this.lastFrameMs = now;
    let animating = false;

    // Camera smooth easing
    if (this.camAnim) {
      const t = clamp((now - this.camAnim.startMs) / this.camAnim.durationMs, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      this.cam.x = this.camAnim.fromX + (this.camAnim.toX - this.camAnim.fromX) * e;
      this.cam.y = this.camAnim.fromY + (this.camAnim.toY - this.camAnim.fromY) * e;
      this.cam.zoom = this.camAnim.fromZoom + (this.camAnim.toZoom - this.camAnim.fromZoom) * e;
      if (t >= 1) {
        this.cam = { x: this.camAnim.toX, y: this.camAnim.toY, zoom: this.camAnim.toZoom };
        this.camAnim = null;
        this._persistCameraView();
      } else {
        animating = true;
      }
      this.dirty = true;
    }

    // Zen controls hide/show smoothing
    if (Math.abs(this.controlsHidden - this.zenTarget) > 0.005) {
      const step = Math.min(1, dt / 200);
      this.controlsHidden += (this.zenTarget - this.controlsHidden) * step;
      if (Math.abs(this.controlsHidden - this.zenTarget) <= 0.01) {
        this.controlsHidden = this.zenTarget;
      }
      animating = true;
      this.dirty = true;
    }

    const motion = this.storage.getMotion();
    if (this.celebrationActive) {
      const remaining = this.celebrationStartMs + (this.score?.resolutionMs || 0) + 4500 - now;
      if ((!motion || remaining <= 0) && !this.finishPlaying) {
        this.celebrationActive = false;
        this.dirty = true;
      } else if (remaining > 0 && motion && !this.panelOpen) {
        animating = true;
      }
    }

    const effects = motion && !this.panelOpen;
    const bloom = effects && this.bloomAt > 0 && now - this.bloomAt < 700 && !this.board.won;
    const firefly = effects && this.fireflyAt > 0 && now - this.fireflyAt < 720 && !this.board.won;
    const pulse = effects && ((this.flash && now - this.flash.at < 580) ||
      (this.nudge && now - this.nudge.at < 2600));
    // A scheduled frame always paints, including the final frame that clears an effect.
    if (this.dirty || !this.renderer.redrawPulse(now)) {
      const state = this._buildRenderState(now);
      // Only consecutive animation frames share the static solved layer.
      // All input, layout and settings changes go through requestRender().
      state.reuseSolvedBoard = !this.dirty && this.celebrationActive && effects && !pulse;
      this.dirty = false;
      if (pulse && !animating && !bloom && !firefly) {
        state.pulseEdge = this.nudge?.edge ?? this.flash.edge;
      }
      const geom = this.renderer.render(state);
      if (geom && (this.ui.state.compactCaption !== geom.layout.compactCaption ||
          this.ui.state.atHome !== this._isAtHome(geom))) {
        this._syncUI(geom);
      }
    }
    if (animating || bloom || firefly || pulse) this._queueFrame();
    else this.lastFrameMs = 0;
  }

  _exposeDiagnostics() {
    const app = this;
    window.__chimebound = {
      app,
      getState() {
        const b = app.board;
        return {
          ready: !!b,
          mode: app.mode,
          level: app.level,
          wins: app.storage.getWins(),
          scene: app.scene,
          sceneName: SCENE_NAMES[app.scene],
          pattern: app.pattern,
          variant: app.variant,
          size: app.size,
          rule: app.rule,
          difficulty: app.difficulty,
          seed: app.seed.toString(),
          original: app.original,
          won: b ? b.won : false,
          moves: b ? b.moves : 0,
          undoLen: b ? b.undoLen : 0,
          redoLen: b ? b.redoLen : 0,
          progress: b ? b.progress : 0,
          closuresCount: b ? b.closuresCount : 0,
          eCount: b ? b.eCount : 0,
          fCount: b ? b.fCount : 0,
          vCount: b ? b.vCount : 0,
          cam: { ...app.cam },
          zen: app.zenTarget > 0.5,
          panelOpen: app.panelOpen,
          finishPlaying: app.finishPlaying,
          celebrationActive: app.celebrationActive,
          audio: app.audio ? app.audio.getDiagnostics() : null,
          music: app.score ? {
            lead: app.score.lead,
            key: app.score.key,
            tempo: app.score.tempo,
            grouped: app.score.grouped,
            stepCount: app.score.stepCount,
            previewSize: app.score.previewSize,
            resolutionMs: app.score.resolutionMs,
            edgeCount: app.score.edgeCount,
          } : null,
        };
      },
      getSolutionActions() {
        if (!app.board) return [];
        const b = app.board;
        const needed = [];
        for (let e = 0; e < b.eCount; e++) {
          if (b.eStart[e] !== 0) continue;
          const want = b.eSolution[e] === 1 ? ABI.MARK_LINE : ABI.MARK_EMPTY;
          if (b.eMark[e] !== want) {
            needed.push({ edge: e, current: b.eMark[e], want });
          }
        }
        return needed;
      },
      getEdgeClientPoint(edge) {
        const b = app.board;
        if (!b || edge < 0 || edge >= b.eCount) return null;
        const geom = app.renderer.getGeometry(app._buildRenderState(performance.now()));
        if (!geom || !geom.px || !geom.py) return null;
        const u = b.ea[edge];
        const v = b.eb[edge];
        const dispX = (geom.px[u] + geom.px[v]) * 0.5;
        const dispY = (geom.py[u] + geom.py[v]) * 0.5;
        const rect = app.canvas.getBoundingClientRect();
        return {
          x: rect.left + dispX * geom.unit,
          y: rect.top + dispY * geom.unit,
          dispX,
          dispY,
        };
      },
      getNonSolutionEdge() {
        if (!app.board) return -1;
        const b = app.board;
        for (let e = 0; e < b.eCount; e++) {
          if (b.eStart[e] === 0 && b.eSolution[e] === 0 && b.eMark[e] === 0) return e;
        }
        return -1;
      },
    };
  }
}

async function boot() {
  const app = new ChimeboundApp();
  await app.init();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { boot().catch(console.error); });
  } else {
    boot().catch(console.error);
  }
}

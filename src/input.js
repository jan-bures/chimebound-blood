// Chimebound unified desktop + touch input controller.
// Mirrors GameSurface.java (mouse, wheel, right-click) and LakeView.java touch
// gesture semantics (tap cycle, long-press ×, pan, pinch, overview zoom, keys).
//
// Zero external dependencies.  Works with ChimeboundRenderer geometry.

import {
  computeGeometry,
  pickEdgeJS,
  cameraLimitJS,
  cameraPinchJS,
  PAN_SLOP,
  MAX_ZOOM,
} from './renderer.js';

const LONG_PRESS_MS = 380;
const WHEEL_STEP = 1.18;
const KEY_ZOOM_IN = 1.25;
const KEY_ZOOM_OUT = 0.8;

function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function isInteractiveElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION' ||
    tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || tag === 'VIDEO' || tag === 'AUDIO') {
    return true;
  }
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('input,textarea,select,option,button,a[href],summary,[contenteditable=""],[contenteditable="true"],[role="slider"],[role="textbox"],[role="button"],[role="checkbox"],[role="switch"],[role="combobox"],[role="spinbutton"],[role="menuitem"],[role="tab"],[role="radio"]')) {
        return true;
      }
    } catch { /* ignore */ }
  }
  return false;
}

function isInteractiveEvent(event) {
  if (isInteractiveElement(event.target)) return true;
  if (typeof document !== 'undefined' && document.activeElement && document.activeElement !== document.body) {
    if (isInteractiveElement(document.activeElement)) return true;
  }
  return false;
}

export class ChimeboundInput {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object|null} core ChimeboundCore instance
   * @param {object} [options]
   *   state | getState() -> app state (board, complete/solved, cam, settings,
   *     controlsHidden, panelOpen/modalOpen, zen, layout, scene, seed, won, ...)
   *   cam | getCam() -> { x, y, zoom } (aliases panX/panY accepted; mutated)
   *   getBoard(), isPanelOpen()/panelOpen, isComplete()/complete, desktop, haptics
   *   requestRender() | invalidate() | onChange()
   *   onUserGesture() (first pointer/key/wheel event)
   *   onTapEdge(edge, mode) / actions.tapEdge (mode 0 cycle, 1 toggle cross)
   *   onHover(edge), onCameraChange(cam), onFixedEdge(edge), onPluck(edge), onHaptic(ms)
   *   onUndo/undo, onRedo/redo, onHint/hint, onReplayCelebration/onReplayFinish,
   *   onEscape/onClosePanel/onShowControls/onZenChange, onChange
   *   keyboard (default true; set false if the host forwards keys)
   */
  constructor(canvas, core = null, options = {}) {
    if (core && typeof core === 'object' && !looksLikeCore(core) && Object.keys(core).length) {
      options = core;
      core = options.core || null;
    }
    this.canvas = canvas;
    this.core = core || options.core || null;
    this.options = options || {};
    this.state = this.options.state || null;
    this._fallbackCam = { x: 0, y: 0, zoom: 1 };
    this._pointers = new Map();
    this._pressed = false;
    this._mouseButton = -1;
    this._mouseId = null;
    this._panning = false;
    this._dragging = false;
    this._held = false;
    this._pinching = false;
    this._moved = false;
    this._overview = false;
    this._gliding = false;
    this._glideMode = 0;
    this._lastGlideEdge = -1;
    this._activeTouchId = null;
    this._downEdge = -1;
    this._downCssX = 0;
    this._downCssY = 0;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._lastMouseCss = null;
    this._hoverEdge = -1;
    this._pinchMidX = 0;
    this._pinchMidY = 0;
    this._pinchDist = 1;
    this._longPressTimer = null;
    this._animRaf = null;
    this._animIsTimeout = false;
    this._gestureNotified = false;
    this._lastPluckEdge = -1;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onContextMenu = this._onContextMenu.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);

    this._attach();
  }

  // ------------------------------------------------------------ lifecycle

  _attach() {
    const canvas = this.canvas;
    if (canvas && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('pointerdown', this._onPointerDown);
      canvas.addEventListener('pointermove', this._onPointerMove);
      canvas.addEventListener('pointerup', this._onPointerUp);
      canvas.addEventListener('pointercancel', this._onPointerUp);
      canvas.addEventListener('pointerleave', this._onPointerLeave);
      canvas.addEventListener('wheel', this._onWheel, { passive: false });
      canvas.addEventListener('contextmenu', this._onContextMenu);
      try {
        if (canvas.style) {
          if (!canvas.style.touchAction) canvas.style.touchAction = 'none';
          if (!canvas.style.userSelect) canvas.style.userSelect = 'none';
        }
        if (this.options.focusCanvas !== false && canvas.tabIndex < 0) canvas.tabIndex = 0;
      } catch { /* ignore */ }
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && this.options.keyboard !== false) {
      window.addEventListener('keydown', this._onKeyDown);
    }
  }

  destroy() {
    this._clearLongPress();
    this._cancelAnimation();
    const canvas = this.canvas;
    if (canvas && typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('pointerdown', this._onPointerDown);
      canvas.removeEventListener('pointermove', this._onPointerMove);
      canvas.removeEventListener('pointerup', this._onPointerUp);
      canvas.removeEventListener('pointercancel', this._onPointerUp);
      canvas.removeEventListener('pointerleave', this._onPointerLeave);
      canvas.removeEventListener('wheel', this._onWheel);
      canvas.removeEventListener('contextmenu', this._onContextMenu);
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this._onKeyDown);
    }
    this._pointers.clear();
    this._resetMouseFlags();
    this._resetTouchFlags();
  }

  setCore(core) {
    this.core = core;
  }

  // ------------------------------------------------------------ state access

  _getState() {
    const o = this.options;
    if (typeof o.getState === 'function') {
      try { const s = o.getState(); if (s && typeof s === 'object') return s; } catch { /* ignore */ }
    }
    if (o.state && typeof o.state === 'object') return o.state;
    if (this.state && typeof this.state === 'object') return this.state;
    if (o && typeof o === 'object' && ('board' in o || 'boardView' in o || 'cam' in o || 'camera' in o ||
      'settings' in o || 'controlsHidden' in o || 'panelOpen' in o || 'complete' in o || 'solved' in o ||
      'zen' in o || 'won' in o)) return o;
    return {};
  }

  _getBoard() {
    const o = this.options;
    if (typeof o.getBoard === 'function') {
      try { const b = o.getBoard(); if (b) return b; } catch { /* ignore */ }
    }
    const s = this._getState();
    if (s.board) return s.board;
    if (s.boardView) return s.boardView;
    if (this.core && typeof this.core.getBoardView === 'function') {
      try { return this.core.getBoardView(); } catch { return null; }
    }
    return null;
  }

  _getCamObj() {
    const o = this.options;
    if (typeof o.getCam === 'function') {
      try { const c = o.getCam(); if (c && typeof c === 'object') return c; } catch { /* ignore */ }
    }
    if (o.cam && typeof o.cam === 'object') return o.cam;
    if (o.state && o.state.cam && typeof o.state.cam === 'object') return o.state.cam;
    const s = this._getState();
    if (s.cam && typeof s.cam === 'object') return s.cam;
    if (s.camera && typeof s.camera === 'object') return s.camera;
    if (Number.isFinite(o.zoom) || Number.isFinite(o.panX) || Number.isFinite(o.panY)) return o;
    return this._fallbackCam;
  }

  _readCam() {
    const c = this._getCamObj();
    const x = Number.isFinite(c.x) ? c.x : Number.isFinite(c.panX) ? c.panX : 0;
    const y = Number.isFinite(c.y) ? c.y : Number.isFinite(c.panY) ? c.panY : 0;
    const zoom = Number.isFinite(c.zoom) ? c.zoom : 1;
    return { obj: c, x, y, zoom };
  }

  _writeCam(x, y, zoom) {
    const c = this._getCamObj();
    try {
      c.x = x;
      c.y = y;
      c.zoom = zoom;
      if ('panX' in c) c.panX = x;
      if ('panY' in c) c.panY = y;
    } catch { /* frozen camera */ }
    const fn = this._action('onCameraChange');
    if (fn) fn(c);
  }

  _getSettings() {
    if (this.options.getSettings) return this.options.getSettings();
    const s = this._getState();
    if (this.options.settings && typeof this.options.settings === 'object') return this.options.settings;
    if (s.settings && typeof s.settings === 'object') return s.settings;
    if (s.prefs && typeof s.prefs === 'object') return s.prefs;
    return s || {};
  }

  _motion() {
    return this._getSettings().motion !== false;
  }

  _haptics() {
    if (typeof this.options.haptics === 'boolean') return this.options.haptics;
    return this._getSettings().haptics !== false;
  }

  _desktop() {
    if (typeof this.options.desktop === 'boolean') return this.options.desktop;
    const s = this._getState();
    if (typeof s.desktop === 'boolean') return s.desktop;
    try {
      if (typeof matchMedia === 'function') return matchMedia('(hover: hover) and (pointer: fine)').matches;
    } catch { /* ignore */ }
    return false;
  }

  _isComplete() {
    const o = this.options;
    if (typeof o.isComplete === 'function') {
      try { return !!o.isComplete(); } catch { /* ignore */ }
    }
    if (typeof o.complete === 'boolean') return o.complete;
    const s = this._getState();
    if (typeof s.complete === 'boolean') return s.complete;
    if (typeof s.solved === 'boolean') return s.solved;
    const b = this._getBoard();
    if (b) {
      if (typeof b.won === 'boolean') return b.won;
      if (b.winRoute && b.winRoute.length > 1) return true;
    }
    return !!(s.won || s.winAt);
  }

  _isPanelOpen() {
    const o = this.options;
    if (typeof o.isPanelOpen === 'function') {
      try { return !!o.isPanelOpen(); } catch { /* ignore */ }
    }
    if (typeof o.panelOpen === 'function') {
      try { return !!o.panelOpen(); } catch { /* ignore */ }
    }
    if (typeof o.panelOpen === 'boolean') return o.panelOpen;
    const s = this._getState();
    if (typeof s.panelOpen === 'boolean') return s.panelOpen;
    if (typeof s.modalOpen === 'boolean') return s.modalOpen;
    if (s.panel && s.panel !== 'NONE' && s.panel !== 'none' && s.panel !== 0) return true;
    if (s.panelName && s.panelName !== 'NONE' && s.panelName !== 'none') return true;
    return false;
  }

  _controlsHidden() {
    const s = this._getState();
    const v = Number(s.controlsHidden);
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  }

  _action(...names) {
    const o = this.options;
    for (const n of names) {
      if (typeof o[n] === 'function') return o[n];
    }
    if (o.actions && typeof o.actions === 'object') {
      for (const n of names) {
        if (typeof o.actions[n] === 'function') return o.actions[n];
      }
    }
    return null;
  }

  _notifyGesture() {
    if (this._gestureNotified) return;
    this._gestureNotified = true;
    const fn = this._action('onUserGesture', 'onGesture', 'userGesture', 'unlockAudio');
    if (fn) {
      try { fn(); } catch { /* ignore */ }
    }
  }

  _invalidate() {
    const o = this.options;
    if (typeof o.requestRender === 'function') { o.requestRender(); return; }
    if (typeof o.invalidate === 'function') { o.invalidate(); return; }
    const s = this._getState();
    if (s && typeof s.requestRender === 'function') { s.requestRender(); return; }
    if (s && typeof s.invalidate === 'function') { s.invalidate(); return; }
    if (typeof o.onChange === 'function') o.onChange();
  }

  // ------------------------------------------------------------ geometry / camera

  _cssSize() {
    const canvas = this.canvas;
    if (!canvas) return { cssW: 0, cssH: 0 };
    let cssW = 0, cssH = 0;
    try {
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
      if (rect) { cssW = rect.width || 0; cssH = rect.height || 0; }
    } catch { /* ignore */ }
    if (!cssW) cssW = Number(canvas.clientWidth) || 0;
    if (!cssH) cssH = Number(canvas.clientHeight) || 0;
    if (!cssW || !cssH) {
      const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      if (!cssW) cssW = (Number(canvas.width) || 0) / dpr;
      if (!cssH) cssH = (Number(canvas.height) || 0) / dpr;
    }
    return { cssW, cssH };
  }

  _geom() {
    const board = this._getBoard();
    if (!board) return null;
    const { cssW, cssH } = this._cssSize();
    if (!(cssW > 0 && cssH > 0)) return null;
    const state = this._getState();
    const cam = this._readCam();
    return computeGeometry({
      cssW, cssH, board,
      complete: this._isComplete(),
      controlsHidden: this._controlsHidden(),
      cam: { x: cam.x, y: cam.y, zoom: cam.zoom },
      desktop: this._desktop(),
      core: this.core,
      layout: state.layout || null,
      useCoreLayout: false,
    });
  }

  _clampZoom(geom, zoom) {
    const homeZoom = geom?.layout?.homeZoom ?? 1;
    const minZoom = 0.4 * homeZoom;
    return Math.max(minZoom, Math.min(MAX_ZOOM, zoom));
  }

  _cameraLimit(geom, offset, home, screenCenter, boardSpan) {
    if (this.core && typeof this.core.cameraLimit === 'function') {
      try {
        // Blood signature: camera_limit(offset, base=home, span=boardSpan, center=screenCenter)
        const r = this.core.cameraLimit(offset, home, boardSpan, screenCenter);
        if (Number.isFinite(r)) return r;
      } catch { /* fall through */ }
    }
    return cameraLimitJS(offset, home, screenCenter, boardSpan);
  }

  _pinchOffset(offset, oldHome, newHome, oldFocus, newFocus, ratio) {
    if (this.core && typeof this.core.cameraPinch === 'function') {
      try {
        // Blood comment: base=oldHome, anchor=oldFocus, focus=newFocus-newHome
        const r = this.core.cameraPinch(offset, oldHome, oldFocus, newFocus - newHome, ratio);
        if (Number.isFinite(r)) return r;
      } catch { /* fall through */ }
    }
    return cameraPinchJS(offset, oldHome, newHome, oldFocus, newFocus, ratio);
  }

  _afterCameraChange() {
    if (this._lastMouseCss && !this._pressed && !this._pinching) {
      this._updateHover(this._lastMouseCss.x, this._lastMouseCss.y);
    }
    this._invalidate();
  }

  _panBy(dx, dy, geom = this._geom()) {
    if (!geom) return;
    const cam = this._readCam();
    const z = cam.zoom;
    const nx = this._cameraLimit(geom, cam.x + dx, geom.cx, geom.w / 2, geom.boardWidth * geom.baseScale * z);
    const ny = this._cameraLimit(geom, cam.y + dy, geom.restY(z), geom.h / 2, geom.boardHeight * geom.baseScale * z);
    if (nx === cam.x && ny === cam.y) return;
    this._writeCam(nx, ny, z);
    this._invalidate();
  }

  _clampAndWrite(x, y, zoom) {
    const geom = this._geom();
    if (!geom) return null;
    const nz = this._clampZoom(geom, zoom);
    const rest = geom.restY(nz);
    const nx = this._cameraLimit(geom, x, geom.cx, geom.w / 2, geom.boardWidth * geom.baseScale * nz);
    const ny = this._cameraLimit(geom, y, rest, geom.h / 2, geom.boardHeight * geom.baseScale * nz);
    this._writeCam(nx, ny, nz);
    return { geom, x: nx, y: ny, zoom: nz };
  }

  /** Zooms by factor around a display-unit point (used by wheel and keyboard). */
  zoomAround(factor, xDisp, yDisp, geom = this._geom()) {
    if (!(factor > 0) || factor === 1 || !Number.isFinite(factor)) return;
    if (this._isPanelOpen()) return;
    this._cancelAnimation();
    if (!geom) return;
    const cam = this._readCam();
    const oldZoom = cam.zoom;
    const newZoom = this._clampZoom(geom, oldZoom * factor);
    if (newZoom === oldZoom) return;
    const ratio = newZoom / oldZoom;
    const restOld = geom.restY(oldZoom);
    const restNew = geom.restY(newZoom);
    let nx = this._pinchOffset(cam.x, geom.cx, geom.cx, xDisp, xDisp, ratio);
    let ny = this._pinchOffset(cam.y, restOld, restNew, yDisp, yDisp, ratio);
    nx = this._cameraLimit(geom, nx, geom.cx, geom.w / 2, geom.boardWidth * geom.baseScale * newZoom);
    ny = this._cameraLimit(geom, ny, restNew, geom.h / 2, geom.boardHeight * geom.baseScale * newZoom);
    this._writeCam(nx, ny, newZoom);
    this._afterCameraChange();
  }

  zoomAtCenter(factor) {
    if (this._isPanelOpen()) return;
    const geom = this._geom();
    if (!geom) return;
    this.zoomAround(factor, geom.w / 2, geom.h / 2, geom);
  }

  _zoomToPoint(cssX, cssY) {
    const geom = this._geom();
    const board = this._getBoard();
    if (!geom || !board) return;
    const x = cssX / geom.unit, y = cssY / geom.unit;
    const cam = this._readCam();
    const typical = Number(board.typical) || 1;
    const target = Math.min(MAX_ZOOM, Math.max(1, 48 / (geom.baseScale * typical)));
    const endX = (geom.cx + geom.panX - x) * target / cam.zoom;
    const endY = geom.h / 2 - geom.restY(target) + (geom.cy + geom.panY - y) * target / cam.zoom;
    this._moveCamera(target, endX, endY, true);
  }

  _raf(fn) {
    if (typeof requestAnimationFrame === 'function') {
      this._animIsTimeout = false;
      return requestAnimationFrame(fn);
    }
    this._animIsTimeout = true;
    return setTimeout(() => fn(nowMs()), 16);
  }

  _cancelAnimation() {
    if (this._animRaf != null) {
      try {
        if (this._animIsTimeout) clearTimeout(this._animRaf);
        else if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._animRaf);
      } catch { /* ignore */ }
      this._animRaf = null;
    }
  }

  _moveCamera(targetZoom, endX, endY, animate = true) {
    const geom = this._geom();
    if (!geom) return;
    if (!animate || !this._motion()) {
      this._clampAndWrite(endX, endY, targetZoom);
      this._afterCameraChange();
      return;
    }
    this._cancelAnimation();
    const cam = this._readCam();
    const startZoom = cam.zoom, startX = cam.x, startY = cam.y;
    const tz = this._clampZoom(geom, targetZoom);
    const startTime = nowMs();
    const baseGeom = geom;
    const tick = (now) => {
      const t = Math.max(0, Math.min(1, (now - startTime) / 240));
      // Android ValueAnimator default AccelerateDecelerateInterpolator.
      const f = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const z = t === 1 ? tz : startZoom + (tz - startZoom) * f;
      const x = t === 1 ? endX : startX + (endX - startX) * f;
      const y = t === 1 ? endY : startY + (endY - startY) * f;
      const rest = baseGeom.restY(z);
      const nx = this._cameraLimit(baseGeom, x, baseGeom.cx, baseGeom.w / 2, baseGeom.boardWidth * baseGeom.baseScale * z);
      const ny = this._cameraLimit(baseGeom, y, rest, baseGeom.h / 2, baseGeom.boardHeight * baseGeom.baseScale * z);
      this._writeCam(nx, ny, z);
      this._invalidate();
      if (t < 1) {
        this._animRaf = this._raf(tick);
      } else {
        this._animRaf = null;
        this._afterCameraChange();
      }
    };
    this._animRaf = this._raf(tick);
  }

  fitBoard() {
    const geom = this._geom();
    if (!geom) return;
    const homeZoom = geom.layout?.homeZoom ?? 1;
    this._moveCamera(homeZoom, 0, 0, true);
  }

  isAtHome() {
    const geom = this._geom();
    if (!geom) return true;
    return Math.abs(geom.zoom - geom.layout.homeZoom) < 1e-4 &&
      Math.abs(geom.panX) < 1e-4 && Math.abs(geom.panY) < 1e-4;
  }

  // ------------------------------------------------------------ hover / picking

  _pickEdgeAt(cssX, cssY, geom) {
    const board = this._getBoard();
    if (!board || !geom) return -1;
    const x = cssX / geom.unit, y = cssY / geom.unit;
    if (x < geom.clipL || x > geom.clipR || y < geom.clipT || y > geom.clipB) return -1;
    const originX = geom.cx + geom.panX - geom.boardWidth * geom.scale * 0.5;
    const originY = geom.cy + geom.panY - geom.boardHeight * geom.scale * 0.5;
    // 1. Exact Blood WASM EdgePicker first (10 logical px, exact tie-breaking).
    let picked = -1;
    if (this.core && typeof this.core.pickEdge === 'function') {
      try {
        const e = this.core.pickEdge(x, y, originX, originY, geom.scale, geom.unit,
          geom.clipL, geom.clipT, geom.clipR, geom.clipB);
        if (Number.isFinite(e) && e >= 0) picked = e | 0;
      } catch { /* fall through */ }
    } else {
      picked = pickEdgeJS(x, y, geom.unit, geom.px, geom.py, board.ea, board.eb, board.eStart,
        geom.clipL, geom.clipT, geom.clipR, geom.clipB);
    }
    if (picked >= 0) return picked;

    // 2. Generous LakeView.nearestEdge fallback (up to min(24, spacing * 0.36) display units)
    //    so mouse hover and clicks feel effortless on larger cells without stealing dense grids.
    const ea = board.ea, eb = board.eb, start = board.eStart;
    const px = geom.px, py = geom.py;
    if (!ea || !eb || !px || !py) return -1;
    let best = Math.min(24, geom.spacing * 0.36);
    if (!(best > 0)) return -1;
    best = best * best;
    let bestEdge = -1;
    for (let i = 0; i < ea.length; i++) {
      if (start && start[i] !== 0) continue;
      const u = ea[i], v = eb[i];
      const ux = px[u], uy = py[u];
      const dx = px[v] - ux, dy = py[v] - uy;
      const len2 = dx * dx + dy * dy;
      if (!(len2 > 0)) continue;
      const t = ((x - ux) * dx + (y - uy) * dy) / len2;
      if (t < 0.06 || t > 0.94) continue;
      const cx = ux + t * dx, cy = uy + t * dy;
      if (cx < geom.clipL || cx > geom.clipR || cy < geom.clipT || cy > geom.clipB) continue;
      const rx = x - cx, ry = y - cy;
      const d2 = rx * rx + ry * ry;
      if (d2 < best) {
        best = d2;
        bestEdge = i;
      }
    }
    return bestEdge;
  }

  _setHover(edge) {
    const next = Number.isFinite(edge) ? edge | 0 : -1;
    if (this._hoverEdge === next) return;
    this._hoverEdge = next;
    if (!this._panning && this.canvas && this.canvas.style) {
      try { this.canvas.style.cursor = next >= 0 ? 'pointer' : ''; } catch { /* ignore */ }
    }
    const s = this._getState();
    if (s && typeof s === 'object') {
      try { s.hoverEdge = next; } catch { /* frozen */ }
    }
    const fn = this._action('onHover');
    if (fn) {
      try { fn(next); } catch { /* ignore */ }
    }
    this._invalidate();
  }

  getHoverEdge() {
    return this._hoverEdge;
  }

  setHover(edge) {
    this._setHover(edge);
  }

  _updateHover(cssX, cssY, geomArg) {
    if (this._isPanelOpen() || this._isComplete()) {
      this._setHover(-1);
      return;
    }
    const geom = geomArg || this._geom();
    if (!geom || geom.spacing < 22) {
      this._setHover(-1);
      return;
    }
    if (!(cssX >= 0 && cssY >= 0)) {
      this._setHover(-1);
      return;
    }
    this._setHover(this._pickEdgeAt(cssX, cssY, geom));
  }

  // ------------------------------------------------------------ actions

  _applyEdge(edge, mode) {
    if (!(edge >= 0) || this._isComplete() || this._isPanelOpen()) return false;
    const board = this._getBoard();
    if (board && board.eStart && board.eStart[edge] !== 0) {
      const fixed = this._action('onFixedEdge');
      if (fixed) fixed(edge);
      return false;
    }
    const fn = this._action('onTapEdge', 'onEdgeTap', 'tapEdge');
    if (fn) {
      fn(edge, mode);
    } else if (this.core && typeof this.core.tapEdge === 'function') {
      this.core.tapEdge(edge, mode);
      const changed = this._action('onChange');
      if (changed) changed(edge, mode);
    } else {
      return false;
    }
    this._invalidate();
    return true;
  }

  undo() {
    if (this._isPanelOpen()) return false;
    const board = this._getBoard();
    if (board && board.undoLen === 0) return false;
    const fn = this._action('onUndo', 'undo');
    if (fn) { fn(); this._invalidate(); return true; }
    if (this.core && typeof this.core.undo === 'function') {
      const changed = this.core.undo();
      const oc = this._action('onChange');
      if (oc) oc();
      this._invalidate();
      return !!changed;
    }
    return false;
  }

  redo() {
    if (this._isPanelOpen()) return false;
    const board = this._getBoard();
    if (board && board.redoLen === 0) return false;
    const fn = this._action('onRedo', 'redo');
    if (fn) { fn(); this._invalidate(); return true; }
    if (this.core && typeof this.core.redo === 'function') {
      const changed = this.core.redo();
      const oc = this._action('onChange');
      if (oc) oc();
      this._invalidate();
      return !!changed;
    }
    return false;
  }

  hint() {
    if (this._isPanelOpen() || this._isComplete()) return false;
    const fn = this._action('onHint', 'hint');
    if (fn) { fn(); this._invalidate(); return true; }
    if (this.core && typeof this.core.hint === 'function') {
      this.core.hint();
      const oc = this._action('onChange');
      if (oc) oc();
      this._invalidate();
      return true;
    }
    return false;
  }

  replayCelebration() {
    if (!this._isComplete()) return false;
    const fn = this._action('onReplayCelebration', 'onReplayFinish', 'replayCelebration', 'replayFinish', 'replay');
    if (fn) { fn(); this._invalidate(); return true; }
    const s = this._getState();
    if (s && typeof s === 'object') {
      try {
        s.won = nowMs();
        if (typeof s.resolved === 'boolean') s.resolved = false;
        s.replayToken = (s.replayToken || 0) + 1;
      } catch { /* frozen */ }
    }
    this._invalidate();
    return true;
  }

  handleEscape() {
    const s = this._getState();
    if (this._isPanelOpen()) {
      const close = this._action('onClosePanel', 'closePanel', 'onEscape', 'escape');
      if (close) close();
      else if (s && typeof s === 'object') {
        try {
          if ('panelOpen' in s) s.panelOpen = false;
          if ('modalOpen' in s) s.modalOpen = false;
          if ('panel' in s) s.panel = 'NONE';
          if ('panelName' in s) s.panelName = 'NONE';
        } catch { /* frozen */ }
      }
      this._invalidate();
      return true;
    }
    const hidden = this._controlsHidden();
    if ((s && s.zen) || hidden > 0) {
      const show = this._action('onShowControls', 'showControls', 'onZenChange', 'onEscape', 'escape');
      if (show) show(false);
      else if (s && typeof s === 'object') {
        try { s.zen = false; s.controlsHidden = 0; } catch { /* frozen */ }
      }
      this._invalidate();
      return true;
    }
    // Java back(): return to the home camera when zoomed or panned.
    if (!this.isAtHome()) {
      this.fitBoard();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ pointer plumbing

  _cssPoint(e) {
    const canvas = this.canvas;
    let left = 0, top = 0;
    try {
      const rect = canvas && canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
      if (rect) { left = rect.left || 0; top = rect.top || 0; }
    } catch { /* ignore */ }
    return { x: (Number(e.clientX) || 0) - left, y: (Number(e.clientY) || 0) - top };
  }

  _countPointers(type) {
    let n = 0;
    for (const p of this._pointers.values()) if (p.type === type) n++;
    return n;
  }

  _touchPoints(geom) {
    const out = [];
    for (const [id, p] of this._pointers) {
      if (p.type !== 'touch') continue;
      out.push({ id, cssX: p.x, cssY: p.y, x: p.x / geom.unit, y: p.y / geom.unit });
    }
    return out;
  }

  _onPointerDown(e) {
    this._notifyGesture();
    const type = e.pointerType || (e.touch ? 'touch' : 'mouse');
    if (type === 'touch') {
      try { e.preventDefault(); } catch { /* ignore */ }
    } else if (e.button === 0 || e.button === 1 || e.button === 2) {
      try { e.preventDefault(); } catch { /* ignore */ }
    }
    this._cancelAnimation();
    if (this._isPanelOpen()) return;
    if (type !== 'touch' && this._pressed) return;
    const css = this._cssPoint(e);
    this._pointers.set(e.pointerId, { x: css.x, y: css.y, type });
    try { this.canvas.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    try { this.canvas.focus?.({ preventScroll: true }); } catch { /* ignore */ }
    if (type === 'touch') this._onTouchDown(e, css);
    else this._onMouseDown(e, css);
  }

  _onPointerMove(e) {
    const type = e.pointerType || (e.touch ? 'touch' : 'mouse');
    const css = this._cssPoint(e);
    const entry = this._pointers.get(e.pointerId);
    if (entry) { entry.x = css.x; entry.y = css.y; }
    if (type === 'touch') this._onTouchMove(e, css);
    else this._onMouseMove(e, css);
  }

  _onPointerUp(e) {
    const type = e.pointerType || (e.touch ? 'touch' : 'mouse');
    const css = this._cssPoint(e);
    this._pointers.delete(e.pointerId);
    try { this.canvas.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
    const cancelled = e.type === 'pointercancel';
    if (type === 'touch') this._onTouchUp(e, css, cancelled);
    else this._onMouseUp(e, css, cancelled);
  }

  _onPointerLeave(e) {
    const type = e.pointerType || 'mouse';
    if (type === 'touch') return;
    if (this._pressed) return;
    this._lastMouseCss = null;
    this._setHover(-1);
  }

  _onContextMenu(e) {
    try { e.preventDefault(); } catch { /* ignore */ }
  }

  _onWheel(e) {
    this._notifyGesture();
    try { e.preventDefault(); } catch { /* ignore */ }
    if (this._isPanelOpen() || this._pressed) return;
    let dy = Number(e.deltaY) || 0;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= (this.canvas && this.canvas.clientHeight) || 800;
    if (!dy) return;
    const geom = this._geom();
    if (!geom) return;
    const css = this._cssPoint(e);
    this._lastMouseCss = { x: css.x, y: css.y };
    this._updateHover(css.x, css.y, geom);
    const factor = Math.pow(WHEEL_STEP, -dy / 100);
    this.zoomAround(factor, css.x / geom.unit, css.y / geom.unit, geom);
  }

  // ------------------------------------------------------------ mouse

  _onMouseDown(e, css) {
    if (this._pressed) return;
    const geom = this._geom();
    if (!geom) return;
    const button = Number.isFinite(e.button) ? e.button : 0;
    if (button !== 0 && button !== 1 && button !== 2) return;
    this._pressed = true;
    this._mouseButton = button;
    this._mouseId = e.pointerId;
    this._downCssX = css.x; this._downCssY = css.y;
    const x = css.x / geom.unit, y = css.y / geom.unit;
    this._downX = x; this._downY = y;
    this._lastX = x; this._lastY = y;
    this._moved = false;
    this._panning = false;
    this._held = false;
    this._lastPluckEdge = -1;
    this._lastMouseCss = { x: css.x, y: css.y };
    this._overview = geom.spacing < 22 && button !== 1 && !this._isComplete();
    const pickable = (button === 0 || button === 2) && !this._isComplete() && !this._overview;
    this._downEdge = pickable ? this._pickEdgeAt(css.x, css.y, geom) : -1;
    if (button === 0 || button === 2) this._setHover(this._downEdge);
    else this._setHover(-1);
    this._invalidate();
  }

  _onMouseMove(e, css) {
    const geom = this._geom();
    if (!geom) return;
    const x = css.x / geom.unit, y = css.y / geom.unit;
    if (this._pressed && e.pointerId === this._mouseId) {
      if (!this._moved && Math.hypot(css.x - this._downCssX, css.y - this._downCssY) > PAN_SLOP) {
        this._moved = true;
        this._panning = true;
        this._lastX = this._downX;
        this._lastY = this._downY;
        try { this.canvas.style.cursor = 'grabbing'; } catch { /* ignore */ }
        this._setHover(-1);
      }
      if (this._panning) {
        const dx = x - this._lastX, dy = y - this._lastY;
        this._lastX = x; this._lastY = y;
        if (dx || dy) this._panBy(dx, dy, geom);
      }
      return;
    }
    this._lastMouseCss = { x: css.x, y: css.y };
    if (!this._pressed && !this._pinching) this._updateHover(css.x, css.y, geom);
  }

  _onMouseUp(e, css, cancelled) {
    if (!this._pressed || e.pointerId !== this._mouseId) return;
    const geom = this._geom();
    const wasMoved = this._moved;
    const button = this._mouseButton;
    const edge = this._downEdge;
    const overview = this._overview;
    this._pressed = false;
    this._panning = false;
    this._mouseId = null;
    try { if (this.canvas.style) this.canvas.style.cursor = ''; } catch { /* ignore */ }
    if (!cancelled && !wasMoved) {
      if (button === 2) {
        if (!this._isComplete() && edge >= 0) this._applyEdge(edge, 1);
      } else if (button === 0) {
        if (this._isComplete()) {
          if (geom && this._action('onPluck')) this._pluck(css.x, css.y, geom);
        } else if (overview && geom) {
          this._zoomToPoint(css.x, css.y);
        } else if (edge >= 0) {
          this._applyEdge(edge, 0);
        }
      }
    }
    this._resetMouseFlags();
    const g2 = this._geom();
    if (g2) this._updateHover(css.x, css.y, g2);
    else this._setHover(-1);
    this._invalidate();
  }

  _resetMouseFlags() {
    this._pressed = false;
    this._panning = false;
    this._mouseButton = -1;
    this._mouseId = null;
    this._moved = false;
    this._held = false;
    this._overview = false;
    this._downEdge = -1;
  }

  // ------------------------------------------------------------ touch

  _onTouchDown(e, css) {
    const geom = this._geom();
    if (!geom) return;
    const x = css.x / geom.unit, y = css.y / geom.unit;
    const count = this._countPointers('touch');
    if (count === 1) {
      this._clearLongPress();
      this._dragging = false;
      this._held = false;
      this._pinching = false;
      this._moved = false;
      this._overview = false;
      this._activeTouchId = e.pointerId;
      this._downCssX = css.x; this._downCssY = css.y;
      this._downX = x; this._downY = y;
      this._lastX = x; this._lastY = y;
      this._lastPluckEdge = -1;
      this._setHover(-1);
      if (!this._isComplete() && geom.spacing < 22) this._overview = true;
      this._downEdge = (!this._isComplete() && !this._overview) ? this._pickEdgeAt(css.x, css.y, geom) : -1;
      if (this._downEdge >= 0 && !this._isComplete()) this._startLongPress();
    } else if (count === 2) {
      this._clearLongPress();
      this._held = false;
      this._gliding = false;
      this._dragging = false;
      this._moved = true;
      this._overview = false;
      this._downEdge = -1;
      this._pinching = true;
      this._activeTouchId = null;
      const pts = this._touchPoints(geom);
      if (pts.length >= 2) {
        const a = pts[0], b = pts[1];
        this._pinchMidX = (a.x + b.x) / 2;
        this._pinchMidY = (a.y + b.y) / 2;
        this._pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
  }

  _onTouchMove(e, css) {
    const geom = this._geom();
    if (!geom) return;
    if (this._pinching) {
      if (this._countPointers('touch') >= 2) {
        const pts = this._touchPoints(geom);
        if (pts.length >= 2) {
          const a = pts[0], b = pts[1];
          const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
          const newX = (a.x + b.x) / 2, newY = (a.y + b.y) / 2;
          const cam = this._readCam();
          const oldZoom = cam.zoom;
          const newZoom = this._clampZoom(geom, oldZoom * d / this._pinchDist);
          const ratio = newZoom / oldZoom;
          const restOld = geom.restY(oldZoom);
          const restNew = geom.restY(newZoom);
          let nx = this._pinchOffset(cam.x, geom.cx, geom.cx, this._pinchMidX, newX, ratio);
          let ny = this._pinchOffset(cam.y, restOld, restNew, this._pinchMidY, newY, ratio);
          nx = this._cameraLimit(geom, nx, geom.cx, geom.w / 2, geom.boardWidth * geom.baseScale * newZoom);
          ny = this._cameraLimit(geom, ny, restNew, geom.h / 2, geom.boardHeight * geom.baseScale * newZoom);
          this._writeCam(nx, ny, newZoom);
          this._pinchMidX = newX;
          this._pinchMidY = newY;
          this._pinchDist = d;
          this._invalidate();
        }
      }
      return;
    }
    if (e.pointerId !== this._activeTouchId) return;
    const x = css.x / geom.unit, y = css.y / geom.unit;
    if (this._held) return;
    if (this._gliding) {
      this._glide(e, css, geom);
      return;
    }
    if (!this._dragging) {
      if (Math.hypot(css.x - this._downCssX, css.y - this._downCssY) > PAN_SLOP) {
        this._clearLongPress();
        if (this._startGlide(geom)) {
          this._glide(e, css, geom);
          return;
        }
        this._dragging = true;
        this._moved = true;
        this._lastX = this._downX;
        this._lastY = this._downY;
      } else {
        return;
      }
    }
    const dx = x - this._lastX, dy = y - this._lastY;
    this._lastX = x; this._lastY = y;
    if (dx || dy) this._panBy(dx, dy, geom);
  }

  _onTouchUp(e, css, cancelled) {
    const geom = this._geom();
    this._clearLongPress();
    if (this._pinching) {
      const remaining = geom ? this._touchPoints(geom) : [];
      if (remaining.length === 1) {
        // One finger lifted mid-pinch: continue as a pan with the remaining finger.
        const p = remaining[0];
        this._pinching = false;
        this._dragging = true;
        this._moved = true;
        this._held = false;
        this._activeTouchId = p.id;
        this._downCssX = p.cssX; this._downCssY = p.cssY;
        this._downX = p.x; this._downY = p.y;
        this._lastX = p.x; this._lastY = p.y;
        this._downEdge = -1;
        this._overview = false;
        return;
      }
      if (remaining.length >= 2) {
        const a = remaining[0], b = remaining[1];
        this._pinchMidX = (a.x + b.x) / 2;
        this._pinchMidY = (a.y + b.y) / 2;
        this._pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        return;
      }
      if (remaining.length === 0) {
        this._pinching = false;
        this._resetTouchFlags();
      }
      return;
    }
    if (e.pointerId !== this._activeTouchId) return;
    if (cancelled) { this._resetTouchFlags(); return; }
    if (this._dragging || this._gliding) { this._resetTouchFlags(); return; }
    if (this._held) { this._resetTouchFlags(); return; }
    if (this._moved) { this._resetTouchFlags(); return; }
    if (geom) {
      if (this._isComplete()) {
        if (this._action('onPluck')) this._pluck(css.x, css.y, geom);
        this._resetTouchFlags();
        return;
      }
      if (this._overview) {
        this._zoomToPoint(css.x, css.y);
        this._resetTouchFlags();
        return;
      }
      if (this._downEdge >= 0) {
        this._applyEdge(this._downEdge, 0);
        this._resetTouchFlags();
        return;
      }
    }
    this._resetTouchFlags();
  }

  /** Swipe to draw: the first side decides whether the whole swipe draws or erases. */
  _startGlide(geom) {
    const board = this._getBoard();
    const edge = this._downEdge;
    if (!this._getSettings().swipeDraw || this._overview || geom.spacing < 28 || edge < 0) return false;
    if (!board || !board.eStart || board.eStart[edge] !== 0) return false;
    this._gliding = true;
    this._glideMode = board.eMark[edge] === 1 ? 4 : 2; // set_empty : set_line
    this._lastGlideEdge = edge;
    this._applyEdge(edge, this._glideMode);
    return true;
  }

  _glide(e, css, geom) {
    // Fast swipes arrive as several positions in one event.
    const steps = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const points = steps.length > 1 ? steps.map((p) => this._cssPoint(p)) : [css];
    for (const point of points) {
      const edge = this._nearestEdge(point.x, point.y, geom);
      const board = this._getBoard();
      if (edge < 0 || edge === this._lastGlideEdge || !board || board.eStart[edge] !== 0) continue;
      if (board.eMark[edge] === (this._glideMode === 2 ? 1 : 0)) continue;
      this._lastGlideEdge = edge;
      this._applyEdge(edge, this._glideMode);
    }
  }

  _resetTouchFlags() {
    this._gliding = false;
    this._lastGlideEdge = -1;
    this._clearLongPress();
    this._activeTouchId = null;
    this._dragging = false;
    this._held = false;
    this._pinching = false;
    this._moved = false;
    this._overview = false;
    this._downEdge = -1;
  }

  _startLongPress() {
    this._clearLongPress();
    if (this._downEdge < 0 || this._isComplete()) return;
    this._longPressTimer = setTimeout(() => {
      this._longPressTimer = null;
      if (this._dragging || this._pinching || this._moved || this._held || this._downEdge < 0) return;
      this._held = true;
      this._applyEdge(this._downEdge, 1);
      this._vibrate(8);
      this._invalidate();
    }, LONG_PRESS_MS);
  }

  _clearLongPress() {
    if (this._longPressTimer != null) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
  }

  _vibrate(ms) {
    if (!this._haptics()) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
    } catch { /* ignore */ }
    const fn = this._action('onHaptic');
    if (fn) { try { fn(ms); } catch { /* ignore */ } }
  }

  /** The side under a finger, ignoring its ends so a swipe through a dot stays on its path. */
  _nearestEdge(cssX, cssY, geom) {
    const board = this._getBoard();
    if (!board || !board.ea || !board.eb) return -1;
    const x = cssX / geom.unit, y = cssY / geom.unit;
    const ea = board.ea, eb = board.eb;
    let best = -1;
    let range = Math.min(24, geom.spacing * 0.36);
    for (let i = 0; i < ea.length; i++) {
      const a = ea[i], v = eb[i];
      const dx = geom.px[v] - geom.px[a], dy = geom.py[v] - geom.py[a];
      const len = dx * dx + dy * dy;
      if (len === 0) continue;
      const t = ((x - geom.px[a]) * dx + (y - geom.py[a]) * dy) / len;
      if (t < 0.06 || t > 0.94) continue;
      const d = Math.hypot(x - geom.px[a] - t * dx, y - geom.py[a] - t * dy);
      if (d < range) { range = d; best = i; }
    }
    return best;
  }

  _pluck(cssX, cssY, geom) {
    const best = this._nearestEdge(cssX, cssY, geom);
    const eMark = this._getBoard()?.eMark;
    if (best >= 0 && best !== this._lastPluckEdge && (!eMark || eMark[best] === 1)) {
      this._lastPluckEdge = best;
      const fn = this._action('onPluck');
      if (fn) fn(best);
    }
  }

  // ------------------------------------------------------------ keyboard

  _onKeyDown(e) {
    if (e.defaultPrevented || e.isComposing) return;
    this._notifyGesture();
    if (isInteractiveEvent(e)) return;
    const key = e.key;
    const lower = typeof key === 'string' && key.length === 1 ? key.toLowerCase() : key;
    const mod = e.ctrlKey || e.metaKey;
    const repeat = !!e.repeat;
    if (mod && !e.altKey) {
      if (lower === 'z') {
        if (this._isPanelOpen() || repeat) return;
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (lower === 'y') {
        if (this._isPanelOpen() || repeat) return;
        e.preventDefault();
        this.redo();
        return;
      }
      if (key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        if (!this._isPanelOpen()) this.fitBoard();
        return;
      }
      return;
    }
    if (e.altKey) return;
    if (key === 'Escape' || key === 'Esc') {
      if (repeat) return;
      if (this.handleEscape()) e.preventDefault();
      return;
    }
    if (this._isPanelOpen()) return;
    if (key === '+' || key === '=' || key === 'Add' || e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault();
      this.zoomAtCenter(KEY_ZOOM_IN);
      return;
    }
    if (key === '-' || key === '_' || key === 'Subtract' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      this.zoomAtCenter(KEY_ZOOM_OUT);
      return;
    }
    if (key === '0' || ((e.code === 'Digit0' || e.code === 'Numpad0') && !e.shiftKey)) {
      e.preventDefault();
      this.fitBoard();
      return;
    }
    if (lower === 'h') {
      if (repeat) return;
      e.preventDefault();
      this.hint();
      return;
    }
    if (lower === 'r') {
      if (repeat) return;
      if (this._isComplete()) {
        e.preventDefault();
        this.replayCelebration();
      }
    }
  }

  // ------------------------------------------------------------ public gesture helpers

  cancelGesture() {
    this._clearLongPress();
    this._cancelAnimation();
    this._resetMouseFlags();
    this._resetTouchFlags();
    this._pointers.clear();
    this._setHover(-1);
    this._invalidate();
  }
}

function looksLikeCore(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return ['getBoardView', 'sceneColors', 'sceneLayout', 'celebrationStep', 'getMusicScore', 'pickEdge', 'tapEdge']
    .some((name) => typeof obj[name] === 'function');
}

export default ChimeboundInput;

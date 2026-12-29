// Chimebound Canvas2D renderer — faithful browser port of LakeView.java drawing.
//
// Display units match LakeView: unit = min(cssW / 400, cssH / 740),
// w = cssW / unit, h = cssH / unit.  The backing store is devicePixelRatio crisp.
// Zero external dependencies.

import { SCENE_NAMES } from './wasm-abi.js';

export const SCENES = SCENE_NAMES;

// ---------------------------------------------------------------- constants

export const SIDE = 4, INSET = 11, TOP = 4, TOOLBAR = 53, FINISH = 103;
export const UNDER_BOARD = 0.12, MIN_ZOOM = 0.4, MAX_ZOOM = 28;
export const PRINTS_WIDTH = 720, PRINTS_HEIGHT = 240;
export const TAIL_MS = 4400;
export const PAN_SLOP = 9;
export const CELEBRATION_OFFSET = 195808; // FOFF_CELEB (fbuf index)
export const MAX_PARTICLES = 128;

export const COLORS = Object.freeze({
  CREAM: 0xfffff1d5,
  GOLD: 0xffffcc83,
  GRAY: 0xffaec2ca,
  INK: 0xff062031,
  MINT: 0xff79e6d3,
  RED: 0xffff8279,
  LINE_COLOR: 0xff537080,
  WHITE: 0xffffffff,
  PATH_LIGHT: Object.freeze([0xffffdf90, 0xff8cf3de, 0xffdac2ff, 0xffffb7cd, 0xff9edbff, 0xffd0ef9b]),
  PATH_EDGE: Object.freeze([0xffffac4f, 0xff35c8b3, 0xffac89f7, 0xffef76a5, 0xff57aaed, 0xff95c956]),
  ACCENT: Object.freeze([
    0xffffca76, 0xffffa7be, 0xffa6d8ff, 0xffa4de80, 0xffbcafff,
    0xff7ce6dc, 0xffffbe80, 0xffffd477, 0xff88e5ee, 0xffffa373,
  ]),
});

export const MARK_EMPTY = 0, MARK_LINE = 1, MARK_CROSS = -1;
export const CLUE_BLANK = -1, CLUE_EVEN = -2, CLUE_ODD = -3;

const SCENE_BASE = [
  [0xff381d26, 0xffa66d67, 0xfff6d5b6],
  [0xff47172f, 0xffbb6a8d, 0xffffcede],
  [0xff24364b, 0xff7897b6, 0xffd5e5fa],
  [0xff17331d, 0xff709259, 0xffd8ebbd],
  [0xff321e47, 0xff9274ae, 0xffead5fa],
  [0xff3d311d, 0xffab8d55, 0xffffe8ac],
  [0xff212334, 0xff888594, 0xffffdebe],
  [0xff171035, 0xff806bc6, 0xffffedc5],
  [0xff042a46, 0xff488eac, 0xffb4f7fc],
  [0xff442419, 0xffbd7950, 0xffffd3a6],
];

const SCENE_SLUGS = [
  'lantern_lake', 'moonlit_shrine', 'winter_hollow', 'clover_garden',
  'starfall_ridge', 'sunlit_cove', 'rainy_quarter', 'outer_orbit',
  'midnight_reef', 'ember_canyon',
];

const FONT_SERIF = 'serif';
const FONT_SANS = 'sans-serif';
const FONT_MED = 'sans-serif-medium';
const DEG = Math.PI / 180;

// ---------------------------------------------------------------- color utils

export function mixColor(a, b, fraction) {
  let color = 0xff000000;
  for (let shift = 0; shift <= 16; shift += 8) {
    const from = (a >>> shift) & 255;
    const to = (b >>> shift) & 255;
    color |= Math.round(from + (to - from) * fraction) << shift;
  }
  return color >>> 0;
}

export function withAlpha(color, a) {
  const alpha = Math.max(0, Math.min(255, Math.round(a * 255)));
  return (((alpha << 24) | (color & 0xffffff)) >>> 0);
}

export function rgba(color, alphaOverride) {
  const packed = alphaOverride === undefined ? color : withAlpha(color, alphaOverride);
  const a = ((packed >>> 24) & 255) / 255;
  return `rgba(${(packed >>> 16) & 255},${(packed >>> 8) & 255},${packed & 255},${a})`;
}

function cssColor(color) {
  return typeof color === 'number' ? rgba(color) : String(color);
}

export function fallbackSceneColors(scene) {
  const s = clampInt(scene, 0, 9);
  const [ground, grid, dots] = SCENE_BASE[s];
  return {
    groundInt: ground >>> 0,
    gridInt: grid >>> 0,
    dotsInt: dots >>> 0,
    panelInt: mixColor(ground, grid, 0.07),
    surfaceInt: mixColor(ground, grid, 0.22),
    borderInt: mixColor(ground, grid, 0.59),
    accentInt: COLORS.ACCENT[s],
    ground, grid, dots,
    panel: mixColor(ground, grid, 0.07),
    surface: mixColor(ground, grid, 0.22),
    border: mixColor(ground, grid, 0.59),
    accent: COLORS.ACCENT[s],
  };
}

/** Reads packed ARGB scene colors from core.sceneColors() or the Java table. */
export function getSceneColors(core, scene) {
  const fb = fallbackSceneColors(scene);
  if (!core || typeof core.sceneColors !== 'function') return fb;
  try {
    const r = core.sceneColors(clampInt(scene, 0, 9));
    if (!r) return fb;
    if (Array.isArray(r) || ArrayBuffer.isView(r)) {
      if (r.length >= 7) {
        return {
          groundInt: r[0] >>> 0, gridInt: r[1] >>> 0, dotsInt: r[2] >>> 0,
          panelInt: r[3] >>> 0, surfaceInt: r[4] >>> 0, borderInt: r[5] >>> 0,
          accentInt: r[6] >>> 0,
          ground: r[0] >>> 0, grid: r[1] >>> 0, dots: r[2] >>> 0,
          panel: r[3] >>> 0, surface: r[4] >>> 0, border: r[5] >>> 0,
          accent: r[6] >>> 0,
        };
      }
      return fb;
    }
    const out = { ...fb };
    if (Number.isFinite(r.groundInt)) out.groundInt = r.groundInt >>> 0;
    if (Number.isFinite(r.gridInt)) out.gridInt = r.gridInt >>> 0;
    if (Number.isFinite(r.dotsInt)) out.dotsInt = r.dotsInt >>> 0;
    if (Number.isFinite(r.panelInt)) out.panelInt = r.panelInt >>> 0;
    if (Number.isFinite(r.surfaceInt)) out.surfaceInt = r.surfaceInt >>> 0;
    if (Number.isFinite(r.borderInt)) out.borderInt = r.borderInt >>> 0;
    if (Number.isFinite(r.accentInt)) out.accentInt = r.accentInt >>> 0;
    // wasm-abi also exposes CSS strings; packed ints are authoritative for alpha work.
    out.ground = out.groundInt;
    out.grid = out.gridInt;
    out.dots = out.dotsInt;
    out.panel = out.panelInt;
    out.surface = out.surfaceInt;
    out.border = out.borderInt;
    out.accent = out.accentInt;
    return out;
  } catch {
    return fb;
  }
}

// ---------------------------------------------------------------- math helpers

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v, lo, hi) {
  const n = Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : lo;
  return n < lo ? lo : n > hi ? hi : n;
}

export function ease(start, end, value) {
  const t = clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

function detectDesktop() {
  try {
    if (typeof matchMedia === 'function') return matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch { /* ignore */ }
  return false;
}

export function cameraLimitJS(offset, home, screenCenter, boardSpan) {
  const shift = screenCenter - home;
  const low = Math.min(0, shift - boardSpan / 2);
  const high = Math.max(0, shift + boardSpan / 2);
  return Math.max(low, Math.min(high, offset));
}

export function cameraPinchJS(offset, oldHome, newHome, oldFocus, newFocus, ratio) {
  return (offset + oldHome - oldFocus) * ratio + newFocus - newHome;
}

function cameraLimit(core, offset, home, screenCenter, boardSpan) {
  if (core && typeof core.cameraLimit === 'function') {
    try {
      const r = core.cameraLimit(offset, home, boardSpan, screenCenter);
      if (Number.isFinite(r)) return r;
    } catch { /* fall through */ }
  }
  return cameraLimitJS(offset, home, screenCenter, boardSpan);
}

function cameraPinch(core, offset, oldHome, newHome, oldFocus, newFocus, ratio) {
  if (core && typeof core.cameraPinch === 'function') {
    try {
      const r = core.cameraPinch(offset, oldHome, oldFocus, newFocus - newHome, ratio);
      if (Number.isFinite(r)) return r;
    } catch { /* fall through */ }
  }
  return cameraPinchJS(offset, oldHome, newHome, oldFocus, newFocus, ratio);
}

// ---------------------------------------------------------------- scene layout (SceneLayout.java)

export function printScale(width, height) {
  return Math.max(width / PRINTS_WIDTH, Math.min(width / 400, height / 845));
}

export function boardScaleJS(width, bottom, meshW, meshH) {
  return Math.min((width - 2 * (SIDE + INSET)) / meshW, (bottom - TOP - 2 * INSET) / meshH);
}

function boardCenterJS(height, bottom, span, openingTop, sceneryWeight) {
  const extra = Math.max(0, bottom - TOP - 2 * INSET - span);
  const center = (TOP + bottom) / 2;
  const shift = Math.max(Math.min(extra * 0.30, height * 0.14), openingTop + span / 2 - center);
  return center + sceneryWeight * Math.min(extra / 2, shift);
}

function fitSceneLayout(w, h, boardW, boardH, complete, desktop) {
  const bottom = h - (complete ? FINISH : TOOLBAR);
  const scale = printScale(w, h);
  const baseScale = boardScaleJS(w, bottom, boardW, boardH);
  const span = boardH * baseScale;
  const artBottom = PRINTS_HEIGHT * scale;
  const withCaption = artBottom + 16 + 65;
  let compactCaption = (bottom - INSET - span) < withCaption;
  let openingTop = compactCaption ? artBottom + INSET : withCaption;
  const wide = desktop ? ease(0.68, 1.3, w / h) : 0;
  if (wide > 0) {
    compactCaption = true;
    openingTop += (Math.min(openingTop, h * 0.085) - openingTop) * wide;
  }
  const homeZoom = Math.max(MIN_ZOOM, Math.min(1, (bottom - INSET - openingTop) / span));
  return {
    scale, artScale: scale, baseScale, boardScale: baseScale,
    bottom, span, openingTop, compactCaption, wide, homeZoom,
    boardW, boardH,
  };
}

function updateSceneLayout(fit, w, h, top, hidden) {
  const scale = fit.scale;
  const room = top / scale;
  const artTop = -26 * scale * (1 - ease(70, PRINTS_HEIGHT, room));
  const artOpacity = UNDER_BOARD + (1 - UNDER_BOARD) * ease(4, 165, room) * (1 - hidden);
  const captionY = Math.min(scale * PRINTS_HEIGHT + 16, top - 65);
  const captionOpacity = ease(90, 145, top);
  let shadeEnd = top - 5;
  if (!fit.compactCaption) shadeEnd -= (shadeEnd - captionY + 8) * captionOpacity;
  const shadeHeight = 4 + (72 * scale - 4) * (1 - ease(165, PRINTS_HEIGHT, shadeEnd / scale));
  const shadeTop = shadeEnd - shadeHeight;
  const shadeOpacity = 1 - UNDER_BOARD / artOpacity;
  const homeCenterX = w / 2;
  const homeCenterY = boardCenterJS(h, fit.bottom, fit.span * fit.homeZoom, fit.openingTop, 1 - hidden);
  return {
    ...fit,
    width: w, height: h, puzzleTop: top, controlsHidden: hidden,
    scale, artScale: scale, artTop, artOpacity, captionY, captionOpacity,
    shadeTop, shadeHeight, shadeOpacity, homeCenterX, homeCenterY,
  };
}

/** Exact SceneLayout.java fit+update for one viewport state. */
export function computeSceneLayout(w, h, boardW, boardH, complete, hidden, top, desktop) {
  const hid = clamp(hidden ?? 0, 0, 1);
  const fit = fitSceneLayout(w, h, boardW || 1, boardH || 1, !!complete, !!desktop);
  return updateSceneLayout(fit, w, h, top, hid);
}

/**
 * Shared geometry for renderer + input.  Returns display-unit rects and projected
 * vertex positions for the current camera.
 */
export function computeGeometry(opts = {}) {
  const {
    cssW, cssH, board, complete = false, controlsHidden = 0, cam = {},
    desktop = false, core = null, layout = null, useCoreLayout = false,
  } = opts;
  if (!(cssW > 0 && cssH > 0)) return null;
  const unit = Math.min(cssW / 400, cssH / 740);
  if (!(unit > 0)) return null;
  const w = cssW / unit, h = cssH / unit, cx = w / 2;
  const hidden = clamp(controlsHidden ?? 0, 0, 1);
  const viewport = w - 2 * SIDE;
  const boardTop = TOP;
  const boardBottom = h - (complete ? FINISH : TOOLBAR - hidden * 38);
  const boardWidth = Number(board?.width) || 1;
  const boardHeight = Number(board?.height) || 1;
  const baseScale = boardScaleJS(w, boardBottom, boardWidth, boardHeight);
  const fit = fitSceneLayout(w, h, boardWidth, boardHeight, !!complete, !!desktop);
  // Only accept a supplied layout when it is a full SceneLayout (includes wide/openingTop).
  // The WASM sceneLayout() omits the desktop `wide` fit, so it must not override the JS replica.
  if (layout && typeof layout === 'object' && (Number.isFinite(layout.wide) || Number.isFinite(layout.openingTop))) {
    if (Number.isFinite(layout.homeZoom)) fit.homeZoom = layout.homeZoom;
    if (Number.isFinite(layout.boardScale)) fit.baseScale = layout.boardScale;
    if (Number.isFinite(layout.boardScale)) fit.boardScale = layout.boardScale;
    if (Number.isFinite(layout.artScale) && !Number.isFinite(layout.scale)) fit.scale = layout.artScale;
    if (Number.isFinite(layout.scale)) fit.scale = layout.scale;
    if (typeof layout.compactCaption === 'boolean') fit.compactCaption = layout.compactCaption;
    if (Number.isFinite(layout.wide)) fit.wide = layout.wide;
    if (Number.isFinite(layout.openingTop)) fit.openingTop = layout.openingTop;
    if (fit.wide > 0) fit.compactCaption = true;
  }
  if (useCoreLayout && core && typeof core.sceneLayout === 'function') {
    try {
      const r = core.sceneLayout(w, h, boardWidth, boardHeight, !!complete, hidden, 0);
      if (r && typeof r === 'object') {
        if (Number.isFinite(r.homeZoom)) fit.homeZoom = r.homeZoom;
        if (Number.isFinite(r.boardScale)) fit.baseScale = r.boardScale;
        if (Number.isFinite(r.boardScale)) fit.boardScale = r.boardScale;
        if (Number.isFinite(r.artScale)) fit.scale = r.artScale;
      }
    } catch { /* JS replica is authoritative */ }
  }
  const zoom = Number.isFinite(cam.zoom) ? cam.zoom : 1;
  const restY = (z) => boardCenterJS(h, boardBottom, boardHeight * baseScale * z, fit.openingTop, 1 - hidden);
  const cy = restY(zoom);
  const panX = cameraLimit(core, Number.isFinite(cam.x) ? cam.x : 0, cx, w / 2, boardWidth * baseScale * zoom);
  const panY = cameraLimit(core, Number.isFinite(cam.y) ? cam.y : 0, cy, h / 2, boardHeight * baseScale * zoom);
  const scale = baseScale * zoom;
  const spacing = scale * (Number(board?.typical) || 1);
  const top = cy + panY - boardHeight * scale / 2;
  const lay = updateSceneLayout(fit, w, h, top, hidden);
  const vCount = Number(board?.vCount) || (board?.vx ? board.vx.length : 0);
  const px = new Float64Array(vCount);
  const py = new Float64Array(vCount);
  const bx = board?.vx, by = board?.vy;
  if (bx && by) {
    for (let i = 0; i < vCount; i++) {
      px[i] = cx + panX + (bx[i] - boardWidth / 2) * scale;
      py[i] = cy + panY + (by[i] - boardHeight / 2) * scale;
    }
  }
  return {
    unit, w, h, cx, viewport, boardTop, boardBottom,
    boardWidth, boardHeight, baseScale, zoom, panX, panY, cy,
    scale, spacing, top, clipL: cx - viewport / 2, clipT: boardTop,
    clipR: cx + viewport / 2, clipB: boardBottom,
    layout: lay, px, py, restY, board, complete: !!complete,
    controlsHidden: hidden, desktop: !!desktop,
  };
}

// ---------------------------------------------------------------- edge picker

/** Exact EdgePicker.pick (display-unit coordinates, 10 logical px radius). */
export function pickEdgeJS(x, y, unit, px, py, ea, eb, eStart, left, top, right, bottom) {
  const RADIUS = 10;
  let best = RADIUS * RADIUS;
  let edge = -1;
  const count = ea ? ea.length : 0;
  for (let i = 0; i < count; i++) {
    if (eStart && eStart[i] !== 0) continue;
    const u = ea[i], v = eb[i];
    const dx = px[v] - px[u], dy = py[v] - py[u];
    const length = dx * dx + dy * dy;
    if (length === 0) continue;
    let lo = 0, hi = 1;
    if (dx === 0) {
      if (px[u] < left || px[u] > right) continue;
    } else {
      const a1 = ((dx > 0 ? left : right) - px[u]) / dx;
      if (a1 > lo) lo = a1;
      const a2 = ((dx > 0 ? right : left) - px[u]) / dx;
      if (a2 < hi) hi = a2;
    }
    if (dy === 0) {
      if (py[u] < top || py[u] > bottom) continue;
    } else {
      const b1 = ((dy > 0 ? top : bottom) - py[u]) / dy;
      if (b1 > lo) lo = b1;
      const b2 = ((dy > 0 ? bottom : top) - py[u]) / dy;
      if (b2 < hi) hi = b2;
    }
    if (lo >= hi) continue;
    const rx0 = x - px[u], ry0 = y - py[u];
    let t = (rx0 * dx + ry0 * dy) / length;
    if (t < lo) t = lo;
    if (t > hi) t = hi;
    const rx = rx0 - t * dx, ry = ry0 - t * dy;
    const distance = (rx * rx + ry * ry) * unit * unit;
    if (distance < best || (edge < 0 && distance === best)) {
      best = distance;
      edge = i;
    }
  }
  return edge;
}

// ---------------------------------------------------------------- canvas helpers

// Extra text weight in CSS pixels on low-density screens, and CSS pixels per display unit.
let thinText = 0, textUnit = 1;

function setFont(ctx, size, font) {
  if (font === FONT_MED) ctx.font = `500 ${size}px ${FONT_SANS}`;
  else ctx.font = `normal ${size}px ${font}`;
}

// Clues share a handful of fonts. Measure each once per frame so zooming
// doesn't retain a growing collection of fractional font sizes.
const baselineOffsets = new Map();
function verticalBaseline(ctx, size, y) {
  const key = ctx.font;
  let offset = baselineOffsets.get(key);
  if (offset === undefined) {
    const { fontBoundingBoxAscent: asc, fontBoundingBoxDescent: desc } = ctx.measureText('Mg');
    offset = Number.isFinite(asc) && Number.isFinite(desc) ? (asc - desc) / 2 : size * 0.34;
    baselineOffsets.set(key, offset);
  }
  return y + offset;
}

function fill(ctx, color) {
  ctx.fillStyle = cssColor(color);
  ctx.fill();
}

function stroke(ctx, color, width) {
  ctx.strokeStyle = cssColor(color);
  ctx.lineWidth = width;
  ctx.stroke();
}

function dot(ctx, x, y, r, color) {
  if (!(r > 0)) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  fill(ctx, color);
}

function ring(ctx, x, y, r, color, thickness) {
  if (!(r > 0) || !(thickness > 0)) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  stroke(ctx, color, thickness);
}

function line(ctx, x, y, u, v, color, thickness) {
  if (!(thickness > 0)) return;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(u, v);
  stroke(ctx, color, thickness);
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rr);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function box(ctx, x, y, width, height, radius, color, border) {
  ctx.beginPath();
  roundRectPath(ctx, x - width / 2, y - height / 2, width, height, radius);
  fill(ctx, color);
  if (border) {
    ctx.beginPath();
    roundRectPath(ctx, x - width / 2, y - height / 2, width, height, radius);
    stroke(ctx, border, 1);
  }
}

function label(ctx, s, x, y, size, color, font = FONT_SANS) {
  if (!s || !(size > 0)) return;
  setFont(ctx, size, font);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = cssColor(color);
  const baseline = verticalBaseline(ctx, size, y);
  ctx.fillText(String(s), x, baseline);
  // Strokes thinner than a screen pixel come out dim, so give small text a little more weight.
  const weight = thinText * clamp((20 - size * textUnit) / 6, 0, 1);
  if (weight > 0) {
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = weight / textUnit;
    ctx.strokeText(String(s), x, baseline);
  }
}

function cap(ctx, s, x, y, size, color) {
  if (!s || !(size > 0)) return;
  const text = String(s);
  setFont(ctx, size, FONT_MED);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = cssColor(color);
  const spacing = size * 0.19;
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
  const baseline = verticalBaseline(ctx, size, y);
  let cx = x - total / 2;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cx, baseline);
    cx += widths[i] + spacing;
  }
  ctx.textAlign = 'center';
}

function diamond(ctx, x, y, r, color) {
  if (!(r > 0)) return;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.75, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r * 0.75, y);
  ctx.closePath();
  fill(ctx, color);
}

function glow(ctx, x, y, r, color) {
  for (let i = 6; i > 0; i--) {
    dot(ctx, x, y, (r * i) / 6, withAlpha(color, 0.033 * (7 - i)));
  }
}

function oval(ctx, left, top, right, bottom, color) {
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.abs(right - left) / 2, Math.abs(bottom - top) / 2, 0, 0, Math.PI * 2);
  fill(ctx, color);
}

// ---------------------------------------------------------------- board helpers

function allowsClue(clue, low, high) {
  if (clue === CLUE_BLANK) return true;
  if (clue >= 0) return low <= clue && clue <= high;
  return low !== high || (low % 2 === (clue === CLUE_EVEN ? 0 : 1));
}

function isBoardWon(board) {
  if (!board) return false;
  if (typeof board.won === 'boolean') return board.won;
  return !!(board.winRoute && board.winRoute.length > 1);
}

function getLevelName(state) {
  if (state.levelName) return String(state.levelName);
  const mode = state.mode;
  if (mode === 'daily' || mode === 1 || mode === 'DAILY') return 'DAILY LOOP';
  if (mode === 'free' || mode === 2 || mode === 'FREE') return 'FREE PLAY';
  if (state.level != null) return `LEVEL ${String(Math.max(0, state.level | 0)).padStart(2, '0')}`;
  if (state.journey && state.journey.level != null) {
    return `LEVEL ${String(Math.max(0, state.journey.level | 0)).padStart(2, '0')}`;
  }
  return state.caption ?? 'LEVEL 01';
}

function readFlash(state) {
  const f = state.flash;
  if (f && typeof f === 'object') {
    return {
      edge: f.edge ?? -1,
      mark: f.mark ?? MARK_LINE,
      tint: f.tint ?? 0,
      at: f.at ?? state.flashAt ?? 0,
    };
  }
  if (typeof f === 'number') {
    return {
      edge: state.flashEdge ?? -1,
      mark: state.flashMark ?? MARK_LINE,
      tint: state.flashTint ?? 0,
      at: f,
    };
  }
  return {
    edge: state.flashEdge ?? -1,
    mark: state.flashMark ?? MARK_LINE,
    tint: state.flashTint ?? 0,
    at: state.flashAt ?? 0,
  };
}

function strokeBatched(ctx, batches) {
  for (const batch of batches.values()) {
    if (!batch.segs.length) continue;
    ctx.strokeStyle = rgba(batch.color);
    ctx.lineWidth = batch.width;
    ctx.beginPath();
    for (let i = 0; i < batch.segs.length; i += 4) {
      ctx.moveTo(batch.segs[i], batch.segs[i + 1]);
      ctx.lineTo(batch.segs[i + 2], batch.segs[i + 3]);
    }
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- celebration shapes (Celebration.java)

function drawLantern(ctx) {
  for (let layer = 6; layer > 0; layer--) {
    ctx.beginPath();
    ctx.arc(0, 0, 4.5 * layer, 0, Math.PI * 2);
    fill(ctx, withAlpha(0xffff9826, 0.033 * (7 - layer)));
  }
  ctx.beginPath(); roundRectPath(ctx, -7.5, -10, 15, 20, 5); fill(ctx, 0xffff913c);
  ctx.beginPath(); roundRectPath(ctx, -7.5, -10, 15, 20, 5); stroke(ctx, 0xffffd477, 1);
  ctx.beginPath(); roundRectPath(ctx, -5, -7, 10, 16, 4); fill(ctx, 0xffffce66);
  ctx.beginPath(); roundRectPath(ctx, -3, -0.5, 6, 9, 3); fill(ctx, COLORS.CREAM);
  line(ctx, -5, -10, 5, -10, 0xff963914, 2);
  line(ctx, -5, 10, 5, 10, 0xff963914, 2);
  line(ctx, 0, 11, 0, 15, COLORS.GOLD, 1);
}

function drawPetal(ctx, index) {
  ctx.beginPath();
  ctx.moveTo(0, 10);
  ctx.bezierCurveTo(-9, 3, -7, -7, -2, -9);
  ctx.lineTo(0, -6);
  ctx.lineTo(2, -9);
  ctx.bezierCurveTo(8, -6, 7, 5, 0, 10);
  fill(ctx, index % 3 === 0 ? 0xffffa4bc : 0xffffd5df);
  ctx.beginPath();
  ctx.moveTo(0, 10);
  ctx.quadraticCurveTo(-3, 4, 0, -6);
  ctx.quadraticCurveTo(3, 3, 0, 10);
  fill(ctx, 0x99ec689b);
}

function drawSnowflake(ctx) {
  ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); fill(ctx, 0x208be1ff);
  for (let arm = 0; arm < 6; arm++) {
    line(ctx, 0, 0, 0, -9, 0xffe6fbff, 1.35);
    line(ctx, -2.4, -7, 0, -4.5, 0xffe6fbff, 1.35);
    line(ctx, 2.4, -7, 0, -4.5, 0xffe6fbff, 1.35);
    ctx.rotate(Math.PI / 3);
  }
  ctx.rotate(-Math.PI * 2);
}

function drawButterfly(ctx, index, age) {
  const spread = 0.65 + 0.35 * Math.cos(48 * age + index);
  oval(ctx, -1.3, -5, 1.3, 7, 0xff4b293f);
  ctx.save();
  ctx.scale(spread, 1);
  for (let wing = 0; wing < 2; wing++) {
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.bezierCurveTo(4, -9, 16, -14, 13, -5);
    ctx.quadraticCurveTo(12, 0, 7, 1);
    ctx.bezierCurveTo(15, 9, 5, 14, 0, 4);
    fill(ctx, index % 2 === 0 ? 0xffffb34c : 0xffff84a4);
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.bezierCurveTo(4, -9, 16, -14, 13, -5);
    ctx.quadraticCurveTo(12, 0, 7, 1);
    ctx.bezierCurveTo(15, 9, 5, 14, 0, 4);
    stroke(ctx, 0xff693452, 1.1);
    oval(ctx, 6, -6, 10, -3, COLORS.CREAM);
    dot(ctx, 6, 5, 1.5, COLORS.CREAM);
    ctx.scale(-1, 1);
  }
  ctx.restore();
}

function drawSparkle(ctx, color) {
  ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); fill(ctx, 0x30ffdca7);
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.quadraticCurveTo(1, -1, 6, 0);
  ctx.quadraticCurveTo(1, 1, 0, 8);
  ctx.quadraticCurveTo(-1, 1, -6, 0);
  ctx.quadraticCurveTo(-1, -1, 0, -8);
  fill(ctx, color);
}

function drawMeteor(ctx, age) {
  const length = 82 * ease(0, 0.24, age) * (1 - ease(0.67, 1, age));
  ctx.beginPath();
  ctx.moveTo(-1, -1.7);
  ctx.lineTo(length, -length * 0.58);
  ctx.lineTo(1, 1.7);
  ctx.closePath();
  fill(ctx, 0xddffcf98);
  drawSparkle(ctx, COLORS.CREAM);
}

function drawGull(ctx, index, age) {
  const tip = -4 + 6 * Math.sin(index + age * 22);
  ctx.beginPath();
  ctx.moveTo(-18, tip);
  ctx.quadraticCurveTo(-6, -9, 0, 0);
  ctx.quadraticCurveTo(6, -9, 18, tip);
  ctx.quadraticCurveTo(7, -4, 0, 5);
  ctx.quadraticCurveTo(-7, -4, -18, tip);
  fill(ctx, 0xfffff9df);
  ctx.beginPath();
  ctx.moveTo(-18, tip);
  ctx.quadraticCurveTo(-6, -9, 0, 0);
  ctx.quadraticCurveTo(6, -9, 18, tip);
  ctx.quadraticCurveTo(7, -4, 0, 5);
  ctx.quadraticCurveTo(-7, -4, -18, tip);
  stroke(ctx, 0xff215164, 1.15);
}

function drawRain(ctx, age, index) {
  if (age < 0.32) {
    line(ctx, 0, 0, 4, -14, 0xffcaeaff, 2);
    return;
  }
  const spread = (age - 0.32) / 0.68;
  for (let ringIndex = 0; ringIndex < 2; ringIndex++) {
    const radius = 34 * (spread - 0.24 * ringIndex);
    if (radius <= 0) continue;
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, radius * 0.28, 0, 0, Math.PI * 2);
    stroke(ctx, index % 3 === 0 ? COLORS.GOLD : 0xffade4ff, 1.9);
  }
}

function drawBubble(ctx) {
  dot(ctx, 0, 0, 9, 0x353acbe6);
  ring(ctx, 0, 0, 9, 0xb596faff, 1.25);
  ctx.beginPath(); ctx.arc(0, 0, 6, 198 * DEG, 260 * DEG, false); stroke(ctx, 0xffefffff, 2.1);
  ctx.beginPath(); ctx.arc(0, 0, 7, 38 * DEG, 85 * DEG, false); stroke(ctx, 0xffa5aaff, 1.5);
  dot(ctx, 4, -4, 1.1, 0xffb3fcff);
}

function drawBalloon(ctx, index) {
  ctx.beginPath();
  ctx.moveTo(-4, 16);
  ctx.bezierCurveTo(-6, 10, -14, 8, -14, -2);
  ctx.bezierCurveTo(-14, -21, 14, -21, 14, -2);
  ctx.bezierCurveTo(14, 8, 6, 10, 4, 16);
  ctx.closePath();
  fill(ctx, 0xffb43834);
  stroke(ctx, 0xff742a38, 1);
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.quadraticCurveTo(-16, -9, -2, 16);
  ctx.lineTo(2, 16);
  ctx.quadraticCurveTo(16, -9, 0, -16);
  fill(ctx, COLORS.CREAM);
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.quadraticCurveTo(-6, -9, 0, 16);
  ctx.quadraticCurveTo(6, -9, 0, -16);
  fill(ctx, index % 2 === 0 ? 0xffef6137 : 0xffdb9433);
  line(ctx, -13, 2, 13, 2, 0xffffb749, 1.6);
  line(ctx, -3, 16, -2, 21, COLORS.GOLD, 1);
  line(ctx, 3, 16, 2, 21, COLORS.GOLD, 1);
  ctx.beginPath(); roundRectPath(ctx, -3, 20, 6, 4, 1); fill(ctx, 0xffcc7641);
}

// ---------------------------------------------------------------- celebration particles

const MOTIFS = [
  { count: 13, stagger: 100, duration: 3200 }, // Lantern Lake
  { count: 23, stagger: 65, duration: 2950 },  // Moonlit Shrine
  { count: 27, stagger: 50, duration: 3100 },  // Winter Hollow
  { count: 9, stagger: 145, duration: 3200 },  // Clover Garden
  { count: 13, stagger: 190, duration: 2100 }, // Starfall Ridge
  { count: 9, stagger: 135, duration: 3300 },  // Sunlit Cove
  { count: 18, stagger: 150, duration: 1850 }, // Rainy Quarter
  { count: 14, stagger: 65, duration: 3500 },  // Outer Orbit
  { count: 21, stagger: 70, duration: 3000 },  // Midnight Reef
  { count: 6, stagger: 200, duration: 3400 },  // Ember Canyon
];

function normalizeMotif(motif, scene) {
  if (typeof motif === 'string') {
    const idx = MOTIFS.findIndex((_, i) => SCENES[i].toUpperCase().replace(/\s+/g, '_') === motif.toUpperCase());
    if (idx >= 0) return idx;
    const simple = ['LANTERNS', 'PETALS', 'SNOW', 'BUTTERFLIES', 'METEORS', 'GULLS', 'RAIN', 'ORBITS', 'BUBBLES', 'BALLOONS'];
    const j = simple.indexOf(motif.toUpperCase());
    if (j >= 0) return j;
  }
  const n = Number(motif);
  return Number.isFinite(n) ? clampInt(n, 0, 9) : clampInt(scene, 0, 9);
}

function parseCelebrationResult(res, scene) {
  if (!res || typeof res !== 'object') return null;
  const count = Number.isFinite(res.count) ? Math.max(0, Math.min(MAX_PARTICLES, res.count | 0)) : null;
  const data = res.data || res.particles || res.buffer || null;
  if (count == null || !data) return null;
  const motif = normalizeMotif(res.motif, scene);
  if (count === 0) return { valid: true, motif, particles: [] };
  let base = 0;
  if (data.length >= CELEBRATION_OFFSET + 8 && data.length > 20000) base = CELEBRATION_OFFSET;
  let usable = count;
  if (base + usable * 8 > data.length) {
    if (usable * 8 <= data.length) base = 0;
    else usable = Math.floor(data.length / 8);
  }
  const particles = [];
  for (let i = 0; i < usable; i++) {
    const o = base + i * 8;
    const x = +data[o], y = +data[o + 1];
    const vx = +data[o + 2], vy = +data[o + 3];
    const size = +data[o + 4], angle = +data[o + 5];
    const age = +data[o + 6], alpha = +data[o + 7];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(size) || !Number.isFinite(alpha)) continue;
    if (!(size > 0) || !(alpha > 0)) continue;
    particles.push({
      x, y, vx: Number.isFinite(vx) ? vx : 0, vy: Number.isFinite(vy) ? vy : 0,
      size, angle: Number.isFinite(angle) ? angle : 0,
      age: Number.isFinite(age) ? age : 0, alpha: clamp(alpha, 0, 1), index: i,
    });
  }
  return { valid: true, motif, particles };
}

/** JS mirror of Celebration.java used if the WASM frame is unavailable. */
function buildCelebrationFallback(scene, elapsed, resolution, width, height, layout) {
  const s = clampInt(scene, 0, 9);
  const motif = MOTIFS[s];
  const bottom = height - FINISH;
  const scale = printScale(width, height);
  const sky = PRINTS_HEIGHT * scale;
  const lead = Math.min(950, resolution * 0.55);
  const ageOf = (i) => (elapsed - lead - i * motif.stagger) / motif.duration;
  if (ageOf(0) <= 0 || ageOf(motif.count - 1) >= 1) return [];
  const particles = [];
  const rot = -19 * DEG;
  const rotC = Math.cos(rot), rotS = Math.sin(rot);
  for (let index = 0; index < motif.count; index++) {
    const age = ageOf(index);
    if (age <= 0 || age >= 1) continue;
    const laneV = index * 0.618034 + 0.24;
    const lane = laneV - Math.floor(laneV);
    const left = width * (0.08 + 0.84 * lane);
    const sizeBase = 0.66 + 0.13 * (index % 5);
    const waveArg = index * 3.7 + age * 7;
    const wave = Math.sin(waveArg), waveCos = Math.cos(waveArg);
    const scaleEnv = sizeBase * ease(0, 0.12, age) * (1 - ease(0.84, 1, age));
    let x = 0, y = 0, vx = 0, vy = 0, sz = scaleEnv, ang = 0, alpha = 1;
    if (s === 0) {
      x = left + 13 * wave; y = bottom * (0.87 - 0.94 * age);
    } else if (s === 1) {
      x = left + 24 * wave + age * 28; y = sky * 0.18 + bottom * age * 0.75;
      ang = 55 * wave + age * 220 + index * 47;
    } else if (s === 2) {
      const drift = 0.66 + 0.065 * (index % 4);
      x = left + 14 * wave; y = bottom * (0.04 + age * drift);
      ang = index * 57 + age * (index % 2 === 0 ? 95 : -75);
    } else if (s === 3) {
      x = left + 26 * wave; y = bottom * (0.74 - 0.64 * age) + 12 * Math.sin(age * 16 + index);
      ang = -28 * Math.cos(age * 16 + index);
      sz = scaleEnv * 1.2;
    } else if (s === 4) {
      const speed = Math.min(width * 0.78, bottom * 0.56);
      const travel = age * speed;
      const start = width * (0.36 + 0.71 * lane);
      x = start - travel; y = bottom * (0.06 + 0.12 * ((index * 5) % 6)) + travel * 0.58;
      sz = scaleEnv * 1.25;
    } else if (s === 5) {
      x = width * (0.88 + 0.12 * (index % 3) - 1.12 * age);
      y = bottom * (0.35 + 0.57 * lane - 0.28 * age) + 14 * wave;
      ang = wave * 8;
      sz = scaleEnv * 1.26;
    } else if (s === 6) {
      const lane2 = (index * 0.37) % 1;
      const baseX = left;
      const baseY = sky * 0.78 + (bottom - sky) * (0.09 + 0.74 * lane2);
      sz = sizeBase;
      if (age < 0.32) {
        const fall = age / 0.32;
        x = baseX + sizeBase * 32 * (1 - fall);
        y = baseY + sizeBase * (-116) * (1 - fall);
        alpha = Math.round(235 * ease(0, 0.1, age)) / 255;
      } else {
        x = baseX; y = baseY;
        const spread = (age - 0.32) / 0.68;
        alpha = Math.round(240 * (1 - spread * spread)) / 255;
      }
    } else if (s === 7) {
      const planet = index % 3 === 0;
      const radiusX = planet ? 132 : width * 0.44;
      const radiusY = planet ? 27 : (bottom - sky) * 0.31;
      const rate = planet ? 1 : 0.56;
      const phase = 2 * Math.PI * (age * rate + index * 0.618);
      const hh = radiusX * Math.cos(phase), vv = radiusY * Math.sin(phase);
      const rx = hh * rotC - vv * rotS, ry = hh * rotS + vv * rotC;
      if (planet) {
        x = (width / 2 - 4 * scale) + scale * rx;
        y = ((layout?.artTop ?? 0) + 104 * scale) + scale * ry;
        sz = scale * scaleEnv;
        if (vv < 0 && Math.hypot(hh, vv) < 75) alpha = 0;
      } else {
        x = width / 2 + rx; y = (sky + bottom) / 2 + ry;
        sz = scaleEnv * 1.55;
      }
      ang = -19;
      const w = 2 * Math.PI * rate / motif.duration;
      const dh = radiusX * (-Math.sin(phase)) * w;
      const dv = radiusY * Math.cos(phase) * w;
      const drx = dh * rotC - dv * rotS, dry = dh * rotS + dv * rotC;
      vx = planet ? scale * drx : drx;
      vy = planet ? scale * dry : dry;
    } else if (s === 8) {
      x = left + 10 * wave; y = bottom * (0.94 - 0.95 * age);
    } else {
      x = left + age * 22; y = bottom * (0.72 - 0.76 * age);
      ang = 4 * wave;
    }
    if (alpha > 0) particles.push({ x, y, vx, vy, size: sz, angle: ang, age, alpha, index });
  }
  return particles;
}

function getCelebrationFrame(env) {
  const { core, geom, scene, now, state } = env;
  const cel = state.celebration && typeof state.celebration === 'object' ? state.celebration : {};
  const won = typeof state.won === 'number' ? state.won : state.winAt ?? state.wonAt;
  const elapsed = cel.elapsedMs ?? state.finish?.elapsedMs ?? (won != null ? now - won : null);
  if (elapsed == null || !(elapsed >= 0)) return null;
  const resolution = [state.resolution, cel.resolutionMs, state.finish?.resolutionMs, state.resolutionMs, env.score?.resolutionMs, state.score?.resolutionMs]
    .find((v) => Number.isFinite(v) && v > 0) ?? 0;
  if (resolution > 0 && elapsed > resolution + TAIL_MS) return null;
  if (resolution === 0 && elapsed > TAIL_MS) return null;
  const width = cel.width ?? geom.w;
  const height = cel.height ?? geom.h;
  let seed = cel.seed ?? state.seed ?? state.journey?.seed ?? env.board?.seed ?? 1;
  if (typeof seed === 'bigint') seed = Number(seed & 0xffffffffn) | 0;
  else seed = Number.isFinite(Number(seed)) ? (Number(seed) | 0) : 1;
  let parsed = null;
  if (core && typeof core.celebrationStep === 'function') {
    try {
      parsed = parseCelebrationResult(core.celebrationStep(scene, elapsed, resolution, width, height, seed), scene);
    } catch { parsed = null; }
  }
  if (parsed) {
    if (!parsed.particles.length) return null;
    return parsed;
  }
  const particles = buildCelebrationFallback(scene, elapsed, resolution, width, height, geom.layout);
  if (!particles.length) return null;
  return { motif: scene, particles };
}

function drawCelebrationParticles(ctx, frame, geom) {
  const motif = frame.motif;
  const particles = frame.particles;
  const bottom = geom.boardBottom;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, geom.w, bottom);
  ctx.clip();
  // Orbit trail circles behind the sparks (velocity is px/ms).
  if (motif === 7) {
    for (const p of particles) {
      if (!p.vx && !p.vy) continue;
      const planet = p.index % 3 === 0;
      // Java trail radius = scale_env*(9-trail)*.46 (planet additionally scaled by layout.scale).
      const baseScale = planet ? p.size : p.size / 1.55;
      const dt = planet ? 20 : 36;
      for (let trail = 8; trail >= 1; trail--) {
        const t = trail * dt;
        const tx = p.x - p.vx * t, ty = p.y - p.vy * t;
        dot(ctx, tx, ty, baseScale * (9 - trail) * 0.46, withAlpha(0xbde5ceff, p.alpha));
      }
    }
  }
  for (const p of particles) {
    const angle = p.angle * DEG;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.translate(p.x, p.y);
    if (angle) ctx.rotate(angle);
    const size = p.size;
    switch (motif) {
      case 0:
        ctx.scale(size, size); drawLantern(ctx); break;
      case 1: {
        const flap = 0.74 + 0.26 * Math.cos(p.age * 18 + p.index);
        ctx.scale(size * flap, size); drawPetal(ctx, p.index); break;
      }
      case 2:
        ctx.scale(size, size); drawSnowflake(ctx); break;
      case 3:
        ctx.scale(size, size); drawButterfly(ctx, p.index, p.age); break;
      case 4:
        ctx.scale(size, size); drawMeteor(ctx, p.age); break;
      case 5:
        ctx.scale(size, size); drawGull(ctx, p.index, p.age); break;
      case 6:
        ctx.scale(size, size); drawRain(ctx, p.age, p.index); break;
      case 7:
        ctx.scale(size, size); drawSparkle(ctx, p.index % 2 === 0 ? 0xffffe088 : 0xffd5ecff); break;
      case 8: {
        const wave = Math.sin(p.index * 3.7 + p.age * 7);
        ctx.scale(size, size * (1 + 0.07 * wave)); drawBubble(ctx); break;
      }
      default:
        ctx.scale(size, size); drawBalloon(ctx, p.index); break;
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- awakening (Celebration.drawAwakening)

function softGlow(ctx, x, y, radius, color, alpha) {
  if (!(alpha > 0.01)) return;
  for (let k = 3; k > 0; k--) {
    ctx.beginPath();
    ctx.arc(x, y, (radius * k) / 3, 0, Math.PI * 2);
    fill(ctx, withAlpha(color, Math.min(1, alpha * 0.22 * (4 - k))));
  }
}

function drawAwakening(ctx, scene, progress, bloomAge, width, layout) {
  if (!(progress >= 0.08) || layout.artOpacity < 0.22) return;
  const sky = PRINTS_HEIGHT * layout.scale;
  const strength = Math.min(1, progress) * layout.artOpacity;
  const pulse = bloomAge < 1 ? 1 + 0.36 * Math.sin(Math.PI * bloomAge) : 1;
  const drift = bloomAge < 1 ? bloomAge : 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, layout.artTop + sky * 0.92);
  ctx.clip();
  const count = Math.max(2, Math.round(3 + 7 * progress));
  const scale = layout.scale;
  for (let i = 0; i < count; i++) {
    const lane = (i * 0.618034 + 0.17) % 1;
    const x = width * (0.10 + 0.80 * lane);
    const y = layout.artTop + sky * (0.16 + 0.58 * ((i * 0.37 + 0.11) % 1));
    const a = Math.min(1, strength * (0.42 + 0.38 * (i % 3) / 2) * pulse);
    switch (scene) {
      case 0: {
        const ly = layout.artTop + sky * (0.66 + 0.16 * (i % 3) / 2) - drift * 5 * (i % 2 === 0 ? 1 : 0);
        softGlow(ctx, x, ly, 14 * scale, 0xffffb44c, a * 0.55);
        softGlow(ctx, x, ly, 4.2 * scale, COLORS.CREAM, a * 0.75);
        break;
      }
      case 1: {
        const py = y + drift * 7;
        softGlow(ctx, x, py, 9 * scale, 0xffffb4c9, a * 0.50);
        dot(ctx, x, py, 2.1 * scale, withAlpha(0xffffd8e4, (200 * a) / 255));
        break;
      }
      case 2: {
        const r = (1.4 + (i % 3) * 0.65) * scale;
        softGlow(ctx, x, y, r * 5, 0xffb7ecff, a * 0.42);
        dot(ctx, x, y, r, withAlpha(0xffeafbff, (220 * a) / 255));
        break;
      }
      case 3: {
        const fy = layout.artTop + sky * (0.45 + 0.35 * ((i * 0.43) % 1)) - drift * 6;
        softGlow(ctx, x, fy, 11 * scale, 0xffffe37a, a * 0.58);
        dot(ctx, x, fy, 1.9 * scale, withAlpha(COLORS.CREAM, (225 * a) / 255));
        break;
      }
      case 4: {
        const sy = layout.artTop + sky * (0.10 + 0.44 * ((i * 0.53) % 1));
        softGlow(ctx, x, sy, 10 * scale, 0xffffdca7, a * 0.50);
        const s = (0.42 + 0.22 * (i % 3)) * scale;
        dot(ctx, x, sy, 4 * s, withAlpha(COLORS.CREAM, (230 * a) / 255));
        break;
      }
      case 5: {
        const wy = layout.artTop + sky * (0.54 + 0.22 * (i % 3) / 2);
        const half = (5 + 4 * (i % 3)) * scale;
        line(ctx, x - half, wy, x + half, wy, withAlpha(COLORS.CREAM, (190 * a) / 255), 1.5 * scale);
        break;
      }
      case 6: {
        const ry = layout.artTop + sky * (0.52 + 0.22 * (i % 2));
        softGlow(ctx, x, ry, 16 * scale, 0xffffb969, a * 0.46);
        line(ctx, x, y, x - 3 * scale, y + 11 * scale, withAlpha(0xffbfe4ff, (145 * a) / 255), 1.2 * scale);
        break;
      }
      case 7: {
        const ox = width * 0.5 + (lane - 0.5) * width * 0.65;
        const oy = layout.artTop + sky * (0.24 + 0.42 * ((i * 0.39) % 1));
        softGlow(ctx, ox, oy, 11 * scale, i % 2 === 0 ? 0xffffdf88 : 0xffcce4ff, a * 0.55);
        dot(ctx, ox, oy, 1.8 * scale, withAlpha(COLORS.CREAM, (220 * a) / 255));
        break;
      }
      case 8: {
        const by = layout.artTop + sky * (0.22 + 0.58 * ((i * 0.47) % 1)) - drift * 8;
        softGlow(ctx, x, by, 12 * scale, 0xff70e8ff, a * 0.48);
        ring(ctx, x, by, (2.2 + (i % 3) * 0.8) * scale, withAlpha(0xffd2fbff, (195 * a) / 255), 1.2 * scale);
        break;
      }
      default: {
        const cy = layout.artTop + sky * (0.26 + 0.48 * ((i * 0.41) % 1)) - drift * 5;
        softGlow(ctx, x, cy, 13 * scale, 0xffffb45c, a * 0.52);
        dot(ctx, x, cy, 1.8 * scale, withAlpha(COLORS.CREAM, (215 * a) / 255));
        break;
      }
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------- backdrop

function drawBackdrop(ctx, env) {
  const { renderer, state, board, colors, geom, scene, complete, motion, controlsHidden, panelOpen, now } = env;
  const lay = geom.layout;
  const { w, cx, panX } = geom;
  const wide = lay.wide || 0;
  const half = (PRINTS_WIDTH * lay.scale) / 2;
  const artBottom = lay.artTop + PRINTS_HEIGHT * lay.scale;
  const artAlpha = clamp(lay.artOpacity + wide * (0.78 - lay.artOpacity) * (1 - controlsHidden), 0, 1);
  const print = renderer._printFor(scene);
  if (print) {
    ctx.save();
    ctx.globalAlpha = artAlpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(print, cx - half, lay.artTop, PRINTS_WIDTH * lay.scale, PRINTS_HEIGHT * lay.scale);
    ctx.restore();
  }
  // Bottom fade into the playfield (baked in Prints.load on Android; equivalent live gradient here).
  const shadeAlpha = clamp((Number.isFinite(lay.shadeOpacity) ? lay.shadeOpacity : 1 - UNDER_BOARD / lay.artOpacity) * (1 - wide), 0, 1);
  if (shadeAlpha > 0 && lay.shadeHeight > 0) {
    const grad = ctx.createLinearGradient(0, lay.shadeTop, 0, lay.shadeTop + lay.shadeHeight);
    grad.addColorStop(0, rgba(withAlpha(colors.groundInt, 0)));
    grad.addColorStop(0.32, rgba(withAlpha(colors.groundInt, 0.22)));
    grad.addColorStop(0.74, rgba(withAlpha(colors.groundInt, 0.75)));
    grad.addColorStop(1, rgba(colors.groundInt));
    ctx.save();
    ctx.globalAlpha = shadeAlpha;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, artBottom);
    ctx.restore();
  }
  if (!complete && motion && !panelOpen && board) {
    const bloomAt = state.bloomAt ?? state.bloom?.at ?? 0;
    const bloomAge = bloomAt > 0 ? Math.min(1, (now - bloomAt) / 2400) : 1;
    drawAwakening(ctx, scene, Number(board.progress) || 0, bloomAge, w, lay);
  }
  if (wide > 0) {
    const halfBoard = (geom.boardWidth * geom.baseScale * geom.zoom) / 2 + 16;
    const radius = halfBoard + Math.min(w * 0.17, 230);
    const stop = (radius - halfBoard) / (2 * radius);
    const solid = withAlpha(colors.groundInt, wide);
    const clear = withAlpha(colors.groundInt, 0);
    const soft = withAlpha(colors.groundInt, 0.18 * wide);
    const deep = withAlpha(colors.groundInt, 0.82 * wide);
    const grad = ctx.createLinearGradient(cx + panX - radius, 0, cx + panX + radius, 0);
    const stops = [
      [0, clear], [0.3 * stop, soft], [0.7 * stop, deep], [stop, solid],
      [1 - stop, solid], [1 - 0.7 * stop, deep], [1 - 0.3 * stop, soft], [1, clear],
    ];
    for (const [pos, col] of stops) grad.addColorStop(clamp(pos, 0, 1), rgba(col));
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, artBottom);
    ctx.restore();
  }
  let celebrationActive = false;
  if (complete && motion && !panelOpen) {
    const frame = getCelebrationFrame(env);
    if (frame) {
      celebrationActive = true;
      drawCelebrationParticles(ctx, frame, geom);
    }
  }
  if (celebrationActive && !lay.compactCaption && lay.captionOpacity > 0) {
    const middle = lay.captionY + 16;
    ctx.save();
    ctx.translate(cx, middle);
    ctx.scale(188, 49);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, rgba(colors.groundInt));
    grad.addColorStop(0.58, rgba(colors.groundInt));
    grad.addColorStop(1, rgba(withAlpha(colors.groundInt, 0)));
    ctx.globalAlpha = 0.88 * lay.captionOpacity;
    ctx.fillStyle = grad;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  if (!lay.compactCaption && lay.captionOpacity > 0) {
    const opacity = lay.captionOpacity * (1 - controlsHidden);
    if (opacity > 0) {
      cap(ctx, complete ? 'LOOP COMPLETE' : getLevelName(state), cx, lay.captionY, 11, withAlpha(COLORS.GOLD, opacity));
      label(ctx, SCENES[scene], cx, lay.captionY + 30, 27, withAlpha(COLORS.CREAM, opacity), FONT_SERIF);
    }
  }
}

function drawCompactCaption(ctx, env) {
  const { geom, state, scene, complete, controlsHidden } = env;
  const lay = geom.layout;
  if (!lay.compactCaption || complete) return;
  const gap = Math.min(164, geom.w - 308);
  if (!(gap > 0)) return;
  const opacity = 1 - controlsHidden;
  if (!(opacity > 0)) return;
  const y = geom.h - 28 + controlsHidden * 26;
  cap(ctx, getLevelName(state), geom.cx, y - 10, 10, withAlpha(COLORS.GOLD, opacity));
  setFont(ctx, 17, FONT_SERIF);
  const measure = ctx.measureText(SCENES[scene]).width;
  const size = 17 * Math.min(1, gap / Math.max(1, measure));
  label(ctx, SCENES[scene], geom.cx, y + 9, size, withAlpha(COLORS.CREAM, opacity), FONT_SERIF);
}

// ---------------------------------------------------------------- puzzle

function drawPuzzle(ctx, env) {
  const { board, colors, geom, complete: done, motion, warnings, fade, now, state, pattern } = env;
  const { px, py, spacing, scale, cx, panX, cy, panY, clipL, clipR, clipT, clipB } = geom;
  const eCount = Number(board.eCount) || (board.ea ? board.ea.length : 0);
  const vCount = Number(board.vCount) || (board.vx ? board.vx.length : 0);
  const fCount = Number(board.fCount) || (board.fClue ? board.fClue.length : 0);
  const ea = board.ea, eb = board.eb;
  const eMark = board.eMark, eStart = board.eStart, eBlocked = board.eBlocked;
  const eTint = board.eTint, eClosure = board.eClosure;
  const fClue = board.fClue, fConflict = board.fConflict;
  const fOff = board.fOff, fEdges = board.fEdges;
  const fCx = board.fCx, fCy = board.fCy, fClearance = board.fClearance;
  const outside = (u, v) => (
    Math.max(px[u], px[v]) < clipL - 18 || Math.min(px[u], px[v]) > clipR + 18 ||
    Math.max(py[u], py[v]) < clipT - 18 || Math.min(py[u], py[v]) > clipB + 18
  );
  const outsideVertex = (i) => (
    px[i] < clipL - 18 || px[i] > clipR + 18 || py[i] < clipT - 18 || py[i] > clipB + 18
  );
  const weight = Math.min(5, spacing * 0.105);
  const r = Math.min(4.3, spacing * 0.112);

  // 1. Grid edges, blocked-side fade, and manual crosses.
  {
    const batches = new Map();
    const add = (key, x1, y1, x2, y2, color, width) => {
      let b = batches.get(key);
      if (!b) { b = { color, width, segs: [] }; batches.set(key, b); }
      b.segs.push(x1, y1, x2, y2);
    };
    for (let e = 0; e < eCount; e++) {
      const u = ea[e], v = eb[e];
      if (outside(u, v)) continue;
      if (eMark[e] === MARK_LINE) continue;
      const x = px[u], y = py[u], tx = px[v], ty = py[v];
      const dim = fade && eBlocked[e];
      const inkLine = done ? withAlpha(colors.gridInt, 0.21) : dim ? withAlpha(colors.gridInt, 0.33) : colors.gridInt;
      add(dim ? 1 : 0, x, y, tx, ty, inkLine, Math.min(dim ? 0.95 : 1.35, spacing * 0.055));
      if (eMark[e] === MARK_CROSS && !done) {
        const mx = (x + tx) / 2, my = (y + ty) / 2, d = Math.min(4.5, spacing * 0.15);
        const ink = withAlpha(colors.dotsInt, fade ? 0.51 : 0.78);
        const cw = Math.min(1.7, spacing * 0.07);
        add(2, mx - d, my - d, mx + d, my + d, ink, cw);
        add(mx + d, my - d, mx - d, my + d, ink, cw);
      }
    }
    strokeBatched(ctx, batches);
  }

  // 2. Face clues.
  for (let i = 0; i < fCount; i++) {
    const clue = fClue[i];
    if (clue === CLUE_BLANK) continue;
    const x = cx + panX + (fCx[i] - geom.boardWidth / 2) * scale;
    const y = cy + panY + (fCy[i] - geom.boardHeight / 2) * scale;
    if (x < clipL - 20 || x > clipR + 20 || y < clipT - 20 || y > clipB + 20) continue;
    const start = fOff ? fOff[i] : 0, end = fOff ? fOff[i + 1] : 0;
    const len = end - start;
    let lines = 0;
    for (let k = start; k < end; k++) if (eMark[fEdges[k]] === MARK_LINE) lines++;
    const full = allowsClue(clue, lines, lines);
    const bad = !!fConflict[i];
    const size = spacing * (len === 3 ? 0.34 : (len === 6 || len === 8) ? 0.67 : (pattern === 2 ? 0.43 : 0.45));
    const s = clue === CLUE_EVEN ? 'E' : clue === CLUE_ODD ? 'O' : String(clue);
    let color = (bad && warnings) ? COLORS.RED : (full && (lines > 0 || done)) ? COLORS.GOLD : (clue < 0 ? COLORS.MINT : COLORS.CREAM);
    if (fade && !done && !bad && clue >= 0 && full) color = withAlpha(color, 0.68);
    const fontSize = Math.min(Math.min(28, size), 1.2 * fClearance[i] * scale);
    const drawColor = done ? withAlpha(color, 0.45) : color;
    label(ctx, s, x, y, fontSize, drawColor, clue < 0 ? FONT_MED : FONT_SANS);
    if (clue < 0 && !done) {
      line(ctx, x - fontSize * 0.25, y + fontSize * 0.48, x + fontSize * 0.25, y + fontSize * 0.48, color, fontSize * 0.075);
    }
    if (bad && warnings && !done) {
      const dy = y + fontSize * (clue < 0 ? 0.66 : 0.52);
      const spread = Math.max(2.5, fontSize * 0.18);
      dot(ctx, x - spread, dy, Math.max(1.2, fontSize * 0.07), COLORS.RED);
      dot(ctx, x + spread, dy, Math.max(1.2, fontSize * 0.07), COLORS.RED);
    }
  }

  // Vertex tints are derived from per-edge tint (eTint[e] == tint[a[e]]).
  let vertexTint = null;
  if (!done && eTint && eTint.length >= vCount && eTint.length >= eCount) {
    vertexTint = new Int8Array(vCount).fill(-1);
    for (let e = 0; e < eCount; e++) {
      if (eMark[e] !== MARK_LINE) continue;
      const t = eTint[e];
      if (t < 0) continue;
      const u = ea[e], v = eb[e];
      if (vertexTint[u] < 0) vertexTint[u] = t;
      if (vertexTint[v] < 0) vertexTint[v] = t;
    }
  }
  const tintOfEdge = (e) => {
    if (!eTint || eTint.length < eCount) return 0;
    const t = eTint[e];
    if (t >= 0) return t % 6;
    return 0;
  };
  const tintOfVertex = (i) => {
    if (!vertexTint) return 0;
    const t = vertexTint[i];
    return t >= 0 ? t % 6 : 0;
  };

  // 3. Build the visible path once per tint and reuse it for all four strokes.
  const paths = new Map();
  for (let e = 0; e < eCount; e++) {
    if (eMark[e] !== MARK_LINE) continue;
    const u = ea[e], v = eb[e];
    if (outside(u, v)) continue;
    const tint = warnings && eClosure?.[e] ? -1 : done ? 0 : tintOfEdge(e);
    let path = paths.get(tint);
    if (!path) {
      path = new Path2D();
      paths.set(tint, path);
    }
    path.moveTo(px[u], py[u]);
    path.lineTo(px[v], py[v]);
  }
  for (let layer = 3; layer >= 0; layer--) {
    ctx.lineWidth = weight * (layer === 3 ? 4 : layer === 2 ? 2.4 : layer === 1 ? 1.15 : 0.72);
    for (const [tint, path] of paths) {
      const edge = tint === -1 ? 0xffef3649 : COLORS.PATH_EDGE[tint];
      const col = layer === 3 ? withAlpha(edge, 0.065)
        : layer === 2 ? withAlpha(edge, 0.16)
          : layer === 1 ? edge
            : tint === -1 ? COLORS.RED : COLORS.PATH_LIGHT[tint];
      ctx.strokeStyle = rgba(col);
      ctx.stroke(path);
    }
  }

  // 4. Conflict "!" markers on premature closures.
  if (warnings && spacing >= 20 && eClosure) {
    for (let e = 0; e < eCount; e++) {
      if (!eClosure[e] || eMark[e] !== MARK_LINE) continue;
      const u = ea[e], v = eb[e];
      if (outside(u, v)) continue;
      const x = (px[u] + px[v]) / 2, y = (py[u] + py[v]) / 2, size = Math.min(8, spacing * 0.24);
      dot(ctx, x, y, size, COLORS.RED);
      label(ctx, '!', x, y, size * 1.6, COLORS.INK, FONT_MED);
    }
  }

  // 5. Vertices, fireflies, and stranded markers.
  let incident = null;
  const availableAt = (i) => {
    if (board.vAvailable) return board.vAvailable[i];
    if (!incident) {
      incident = Array.from({ length: vCount }, () => []);
      for (let e = 0; e < eCount; e++) {
        if (ea[e] < vCount) incident[ea[e]].push(e);
        if (eb[e] < vCount) incident[eb[e]].push(e);
      }
    }
    let n = 0;
    for (const e of incident[i]) if (eMark[e] === MARK_EMPTY && !eBlocked[e]) n++;
    return n;
  };
  for (let i = 0; i < vCount; i++) {
    if (outsideVertex(i)) continue;
    const x = px[i], y = py[i];
    const lines = board.vDegree ? board.vDegree[i] : 0;
    const tint = !done && lines > 0 ? tintOfVertex(i) : 0;
    const error = warnings && !!board.vStranded?.[i];
    const edge = error ? COLORS.RED : COLORS.PATH_EDGE[tint];
    if (lines === 1 && !done && spacing >= 20) {
      glow(ctx, x, y, 16, edge);
      ring(ctx, x, y, r + 4.4, withAlpha(edge, 0.65), 1.2);
    }
    if (board.vStars && board.vStars[i]) {
      const visited = lines === 2;
      glow(ctx, x, y, visited ? 15 : 12, error ? COLORS.RED : visited ? COLORS.GOLD : COLORS.MINT);
      diamond(ctx, x, y, r * 2.15, error ? COLORS.RED : visited ? COLORS.GOLD : COLORS.MINT);
      if (visited && !error) {
        diamond(ctx, x, y, r * 1.05, COLORS.CREAM);
      } else {
        diamond(ctx, x, y, r, colors.groundInt);
        if (error) {
          const d = r * 0.52;
          line(ctx, x - d, y - d, x + d, y + d, COLORS.RED, 1.3);
          line(ctx, x + d, y - d, x - d, y + d, COLORS.RED, 1.3);
        }
      }
    } else if (lines > 0) {
      dot(ctx, x, y, r * 1.3, edge);
      dot(ctx, x, y, r * 0.84, error ? COLORS.RED : COLORS.CREAM);
      if (error) {
        const d = r * 0.5;
        line(ctx, x - d, y - d, x + d, y + d, COLORS.INK, 1.3);
        line(ctx, x + d, y - d, x - d, y + d, COLORS.INK, 1.3);
      }
    } else if (done || (fade && availableAt(i) === 0)) {
      dot(ctx, x, y, r * 0.78, withAlpha(colors.dotsInt, 0.29));
    } else {
      dot(ctx, x, y, r, colors.dotsInt);
    }
  }

  // 6. Fixed starting sides: dark diamond centered on the edge.
  if (eStart) {
    for (let e = 0; e < eCount; e++) {
      if (eStart[e] !== MARK_LINE) continue;
      diamond(ctx, (px[ea[e]] + px[eb[e]]) / 2, (py[ea[e]] + py[eb[e]]) / 2, weight, colors.groundInt);
    }
  }

  // 7. Firefly lit burst.
  const fireflyVertex = state.fireflyVertex ?? state.lastFireflyVertex ?? -1;
  const fireflyAt = state.fireflyAt ?? 0;
  if (motion && fireflyVertex >= 0 && fireflyVertex < vCount && now - fireflyAt < 720 && !done) {
    const t = (now - fireflyAt) / 720;
    const fx = px[fireflyVertex], fy = py[fireflyVertex];
    ring(ctx, fx, fy, r * 2 + t * 22, withAlpha(COLORS.GOLD, 1 - t), 1.8);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      const d = r * 2 + t * 18;
      diamond(ctx, fx + Math.cos(a) * d, fy + Math.sin(a) * d, (1 - t) * 3.2, k % 2 === 0 ? COLORS.CREAM : COLORS.GOLD);
    }
  }

  // 8. Edge-of-viewport wayfinders when zoomed/panned.
  const atHome = Math.abs(geom.zoom - geom.layout.homeZoom) < 1e-4 && Math.abs(geom.panX) < 1e-4 && Math.abs(geom.panY) < 1e-4;
  if (!done && !atHome) {
    const left = clipL + 7, right = clipR - 7, top = clipT + 7, bot = clipB - 7;
    let shown = 0;
    if (warnings && fConflict) {
      for (let f = 0; f < fCount && shown < 6; f++) {
        if (!fConflict[f]) continue;
        const fx = cx + panX + (fCx[f] - geom.boardWidth / 2) * scale;
        const fy = cy + panY + (fCy[f] - geom.boardHeight / 2) * scale;
        if (fx >= left && fx <= right && fy >= top && fy <= bot) continue;
        dot(ctx, Math.max(left, Math.min(right, fx)), Math.max(top, Math.min(bot, fy)), 4.2, withAlpha(COLORS.RED, 0.85));
        shown++;
      }
    }
    const remaining = (Number(board.firefliesTotal) || 0) - (Number(board.firefliesLit) || 0);
    if (remaining > 0 && remaining <= 8) {
      for (let i = 0; i < vCount && shown < 10; i++) {
        if (!board.vStars?.[i] || (board.vDegree?.[i] ?? 0) === 2) continue;
        const fx = px[i], fy = py[i];
        if (fx >= left && fx <= right && fy >= top && fy <= bot) continue;
        diamond(ctx, Math.max(left, Math.min(right, fx)), Math.max(top, Math.min(bot, fy)), 4.8, withAlpha(COLORS.MINT, 0.9));
        shown++;
      }
    }
  }

  env.renderer._capturePulse(ctx, env);
  drawPulse(ctx, env);
}

function drawPulse(ctx, env) {
  const { board, colors, geom, complete: done, motion, now, state } = env;
  const { px, py, spacing, scale, cx, panX, cy, panY } = geom;
  const { ea, eb, fCx, fCy, fClearance } = board;
  const eCount = board.eCount ?? ea.length;
  // 9. Hint / nudge target pulse.
  const nudge = state.nudge ?? state.activeNudge;
  if (nudge && !done) {
    const nudgeAt = nudge.at ?? state.nudgeAt ?? now;
    const pulse = motion ? 0.55 + 0.45 * Math.sin((now - nudgeAt) / 260) : 0.85;
    const ne = nudge.edge;
    const nf = nudge.face ?? -1, nv = nudge.vertex ?? -1;
    if ((ne != null && ne >= 0) || nf >= 0 || nv >= 0) {
      let nx = 0, ny = 0, nr = 0;
      if (nf >= 0 && fCx && fCy) {
        nx = cx + panX + (fCx[nf] - geom.boardWidth / 2) * scale;
        ny = cy + panY + (fCy[nf] - geom.boardHeight / 2) * scale;
        nr = Math.max(16, Math.min(34, fClearance[nf] * scale * 1.35));
      } else if (nv >= 0) {
        nx = px[nv]; ny = py[nv]; nr = Math.max(14, Math.min(26, spacing * 0.42));
      } else if (ne != null && ne >= 0) {
        const u = ea[ne], v = eb[ne];
        nx = (px[u] + px[v]) / 2; ny = (py[u] + py[v]) / 2;
        nr = Math.max(14, Math.min(26, spacing * 0.42));
      }
      if (nr > 0) {
        const halo = nudge.tier === 0 ? COLORS.RED : COLORS.GOLD;
        ring(ctx, nx, ny, nr * (1 + 0.08 * pulse), withAlpha(halo, 0.35 + 0.45 * pulse), 2.4);
        ring(ctx, nx, ny, nr * 1.26, withAlpha(halo, 0.22 * pulse), 1.3);
      }
    }
  }

  // 10. Living Solve edit flash pulse.
  const flash = readFlash(state);
  if (motion && flash.edge >= 0 && flash.edge < eCount && now - flash.at < 580) {
    const u = ea[flash.edge], v = eb[flash.edge];
    const t = (now - flash.at) / 580;
    const mx = (px[u] + px[v]) / 2, my = (py[u] + py[v]) / 2;
    if (done || flash.mark === MARK_LINE) {
      const ringColor = done ? COLORS.CREAM : COLORS.PATH_LIGHT[((flash.tint % 6) + 6) % 6];
      ring(ctx, mx, my, 4 + t * 19, withAlpha(ringColor, 1 - t), 1.7);
    } else if (flash.mark === MARK_CROSS) {
      const d = 3 + t * 7;
      const ink = withAlpha(colors.dotsInt, 0.75 * (1 - t));
      line(ctx, mx - d, my - d, mx + d, my + d, ink, 1.4);
      line(ctx, mx + d, my - d, mx - d, my + d, ink, 1.4);
    } else {
      ring(ctx, mx, my, Math.max(2, 12 * (1 - t)), withAlpha(COLORS.GRAY, 0.55 * (1 - t)), 1.3);
    }
  }
}

// ---------------------------------------------------------------- finish traveling light

function drawCelebrate(ctx, env) {
  const { state, core, board, geom, complete, motion, now } = env;
  if (!complete || !motion) return;
  const winRoute = board.winRoute;
  if (!winRoute || winRoute.length < 2) return;
  const n = winRoute.length - 1;
  const won = typeof state.won === 'number' ? state.won : state.winAt ?? state.wonAt;
  const finish = state.finish && typeof state.finish === 'object' ? state.finish : {};
  const cel = state.celebration && typeof state.celebration === 'object' ? state.celebration : {};
  const elapsed = finish.elapsedMs ?? cel.elapsedMs ??
    (won != null ? now - won : (finish.timeMs != null && finish.timeMs >= 0 ? finish.timeMs : null));
  if (elapsed == null || !(elapsed >= 0)) return;
  const score = env.score || state.score || (core && typeof core.getMusicScore === 'function' ? core.getMusicScore() : null);
  const resolution = [state.resolution, finish.resolutionMs, score?.resolutionMs, state.celebration?.resolutionMs, state.resolutionMs]
    .find((v) => Number.isFinite(v) && v > 0) ?? 0;
  const scoreResolution = [finish.scoreResolution, score?.resolutionMs, resolution]
    .find((v) => Number.isFinite(v) && v > 0) ?? 0;
  if (resolution > 0 && elapsed > resolution + TAIL_MS) return;
  if (resolution === 0 && elapsed > TAIL_MS) return;
  let grouped = finish.grouped ?? score?.grouped ?? (n > 48);
  let edgeTimes = finish.edgeTimes || score?.edgeTimes || null;
  let firstEdges = null, onsets = null;
  const steps = finish.steps || score?.steps || null;
  if (steps && steps.length) {
    firstEdges = steps.map((s) => s.firstEdge ?? 0);
    onsets = steps.map((s) => s.onsetMs ?? 0);
    firstEdges.push(n);
    onsets.push(scoreResolution);
  } else {
    const count = n <= 48 ? n : n <= 120 ? Math.round(n / 2.25) : Math.min(64, Math.round(n / 2.8));
    firstEdges = new Array(count + 1);
    onsets = new Array(count + 1);
    for (let i = 0; i <= count; i++) {
      firstEdges[i] = Math.floor((i * n) / count);
      onsets[i] = i === count ? scoreResolution : Math.round((firstEdges[i] / n) * scoreResolution);
    }
    if (!edgeTimes) {
      edgeTimes = new Array(n);
      for (let i = 0; i < n; i++) edgeTimes[i] = Math.round((i / n) * scoreResolution);
    }
    grouped = n > 48;
  }
  const size = firstEdges.length - 1;
  let time = finish.timeMs ?? state.musicTimeMs ?? state.finishTimeMs ?? state.timeMs;
  if (time === -2) return; // Chimes.PENDING
  if (time == null || time < 0) {
    time = resolution > 0 && elapsed >= resolution ? scoreResolution : resolution > 0 ? Math.round((elapsed / resolution) * scoreResolution) : elapsed;
  }
  let beat = 0;
  if (time > 0) {
    for (let i = 0; i < onsets.length; i++) {
      if (onsets[i] <= time) beat = i;
      else break;
    }
    if (beat > size) beat = size;
  }
  const first = beat >= size ? n : firstEdges[beat];
  const end = beat >= size ? n : firstEdges[beat + 1];
  let progress;
  if (beat >= size) progress = 1;
  else {
    const onset0 = onsets[beat], onset1 = onsets[beat + 1];
    progress = onset1 > onset0 ? (time - onset0) / (onset1 - onset0) : 1;
    if (!(progress >= 0)) progress = 0;
    if (progress > 1) progress = 1;
  }
  const { px, py, spacing } = geom;
  const fadeAlpha = Math.max(0, Math.min(1, (resolution + TAIL_MS - elapsed) / 3000));
  const limit = grouped ? first : end;
  const route = winRoute;
  // Music.java stores edgeTimes by traversal ordinal (0..n-1), not by board edge id.
  const edgeTimeAt = (i) => (edgeTimes && i < edgeTimes.length ? edgeTimes[i] : 0);
  for (let i = 0; i < limit; i++) {
    const u = route[i], v = route[i + 1];
    const f = i < first ? 1 : progress;
    const x = px[u] + f * (px[v] - px[u]);
    const y = py[u] + f * (py[v] - py[u]);
    line(ctx, px[u], py[u], x, y, withAlpha(COLORS.CREAM, fadeAlpha), 3.6);
    if (f < 1) {
      glow(ctx, x, y, 36, COLORS.GOLD);
      dot(ctx, x, y, 7, COLORS.WHITE);
    }
    const age = (time - edgeTimeAt(i)) * (scoreResolution > 0 ? resolution / scoreResolution : 1);
    if (!grouped && age >= 0 && age < 1700 && i % Math.max(1, Math.floor(n / 44)) === 0) {
      for (let j = 0; j < 5; j++) {
        const a = i * 2.7 + j * 7.44;
        const d = Math.sqrt(Math.max(0, age)) * (1 + j * 0.35);
        diamond(ctx, px[u] + Math.sin(a) * d, py[u] + Math.cos(a) * d - age * 0.04,
          (1 - age / 1700) * (2 + j * 0.64), j % 2 === 0 ? COLORS.GOLD : COLORS.CREAM);
      }
    }
  }
  if (grouped && first < end) pulseChord(ctx, route, first, end, progress, geom);
}

function pulseChord(ctx, route, first, end, progress, geom) {
  const intensity = 1 - ease(0.40, 0.94, progress);
  const width = Math.min(6, geom.spacing * 0.17);
  const { px, py } = geom;
  const trace = () => {
    ctx.beginPath();
    let v = route[first];
    ctx.moveTo(px[v], py[v]);
    for (let i = first + 1; i <= end; i++) {
      v = route[i];
      ctx.lineTo(px[v], py[v]);
    }
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(withAlpha(COLORS.MINT, 0.18 * intensity)); ctx.lineWidth = width * 3.6; trace(); ctx.stroke();
  ctx.strokeStyle = rgba(withAlpha(COLORS.MINT, 0.44 * intensity)); ctx.lineWidth = width * 2.1; trace(); ctx.stroke();
  ctx.strokeStyle = rgba(withAlpha(COLORS.MINT, intensity)); ctx.lineWidth = width * 1.35; trace(); ctx.stroke();
  ctx.strokeStyle = rgba(COLORS.CREAM); ctx.lineWidth = width * 0.64; trace(); ctx.stroke();
  for (let i = first; i < end; i++) {
    const a = route[i], b = route[i + 1];
    const x = (px[a] + px[b]) / 2, y = (py[a] + py[b]) / 2;
    dot(ctx, x, y, width * 1.15, withAlpha(COLORS.MINT, intensity));
    dot(ctx, x, y, width * 0.68, withAlpha(COLORS.WHITE, intensity));
  }
}

// ---------------------------------------------------------------- hover + loading

function drawHover(ctx, env, hoverEdge) {
  const { board, geom } = env;
  const { px, py, clipL, clipT, clipR, clipB } = geom;
  const ea = board.ea, eb = board.eb;
  if (!ea || hoverEdge < 0 || hoverEdge >= ea.length) return;
  const u = ea[hoverEdge], v = eb[hoverEdge];
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipL, clipT, clipR - clipL, clipB - clipT);
  ctx.clip();
  line(ctx, px[u], py[u], px[v], py[v], withAlpha(COLORS.MINT, 0.36), 11 / geom.unit);
  line(ctx, px[u], py[u], px[v], py[v], COLORS.MINT, 3.2 / geom.unit);
  dot(ctx, px[u], py[u], 3.2 / geom.unit, withAlpha(COLORS.MINT, 0.85));
  dot(ctx, px[v], py[v], 3.2 / geom.unit, withAlpha(COLORS.MINT, 0.85));
  ctx.restore();
}

function drawLoading(ctx, geom, appName) {
  const { cx, h } = geom;
  ctx.save();
  ctx.translate(cx, h * 0.47);
  ctx.scale(1.8, 1.8);
  drawLantern(ctx);
  ctx.restore();
  cap(ctx, String(appName || 'Chimebound').toUpperCase(), cx, h * 0.53, 14, COLORS.GOLD);
}

// ---------------------------------------------------------------- wireframe preview

function normalizePreviewMesh(meshData) {
  if (!meshData || typeof meshData !== 'object') return null;
  const src = meshData.view && typeof meshData.view === 'object' ? meshData.view : meshData;
  let xs, ys, ea, eb;
  if (src.vx != null && src.vy != null) {
    xs = src.vx; ys = src.vy;
  } else if (src.x != null && src.y != null) {
    xs = src.x; ys = src.y;
  } else if (src.points != null) {
    const pts = src.points;
    if (Array.isArray(pts) && pts.length && typeof pts[0] === 'object') {
      xs = pts.map((p) => Array.isArray(p) ? +p[0] : +p.x);
      ys = pts.map((p) => Array.isArray(p) ? +p[1] : +p.y);
    } else {
      xs = []; ys = [];
      for (let i = 0; i + 1 < pts.length; i += 2) { xs.push(+pts[i]); ys.push(+pts[i + 1]); }
    }
  }
  if (!xs || !ys) return null;
  if (src.ea != null && src.eb != null) {
    ea = src.ea; eb = src.eb;
  } else if (src.a != null && src.b != null) {
    ea = src.a; eb = src.b;
  } else if (Array.isArray(src.edges)) {
    ea = []; eb = [];
    if (src.edges.length && Array.isArray(src.edges[0])) {
      for (const e of src.edges) { ea.push(e[0] | 0); eb.push(e[1] | 0); }
    } else if (src.edges.length && typeof src.edges[0] === 'object') {
      for (const e of src.edges) { ea.push((e.a ?? e.u ?? e.from) | 0); eb.push((e.b ?? e.v ?? e.to) | 0); }
    } else {
      for (let i = 0; i + 1 < src.edges.length; i += 2) { ea.push(src.edges[i] | 0); eb.push(src.edges[i + 1] | 0); }
    }
  }
  if (!ea || !eb) return null;
  let width = Number(src.width), height = Number(src.height);
  if (!(width > 0) || !(height > 0)) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < minX) minX = xs[i];
      if (xs[i] > maxX) maxX = xs[i];
      if (ys[i] < minY) minY = ys[i];
      if (ys[i] > maxY) maxY = ys[i];
    }
    width = width > 0 ? width : (maxX - minX) || 1;
    height = height > 0 ? height : (maxY - minY) || 1;
  }
  let shortest = Number(src.shortest);
  if (!(shortest > 0)) {
    shortest = Infinity;
    const count = Math.min(ea.length, eb.length);
    for (let i = 0; i < count; i++) {
      const a = ea[i], b = eb[i];
      const len = Math.hypot(xs[b] - xs[a], ys[b] - ys[a]);
      if (len > 0 && len < shortest) shortest = len;
    }
    if (!Number.isFinite(shortest)) shortest = 1;
  }
  return { xs, ys, ea, eb, width, height, shortest };
}

/**
 * Draws a crisp live wireframe preview matching LakeView.wireframe().
 * Accepts a mesh object (vx/vy/ea/eb or x/y/a/b, width/height/shortest) and an
 * accent color (packed 0xAARRGGBB or CSS string).
 */
export function drawWireframePreview(canvas, meshData, accentColor = COLORS.ACCENT[0], options = {}) {
  if (!canvas || !meshData) return false;
  const mesh = normalizePreviewMesh(meshData);
  if (!mesh) return false;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) return false;
  const dpr = Number(options.dpr) || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  let cssW = Number(options.canvasWidth) || (typeof canvas.clientWidth === 'number' ? canvas.clientWidth : 0);
  let cssH = Number(options.canvasHeight) || (typeof canvas.clientHeight === 'number' ? canvas.clientHeight : 0);
  if (!(cssW > 0)) cssW = (canvas.width ? canvas.width / dpr : 0) || Number(options.width) || 80;
  if (!(cssH > 0)) cssH = (canvas.height ? canvas.height / dpr : 0) || Number(options.height) || 78;
  const backing = Number(options.dpr) || backingScale(cssW, cssH);
  const targetW = Math.max(1, Math.round(cssW * backing));
  const targetH = Math.max(1, Math.round(cssH * backing));
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  ctx.setTransform(backing, 0, 0, backing, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const x = Number.isFinite(options.x) ? options.x : cssW / 2;
  const y = Number.isFinite(options.y) ? options.y : cssH / 2;
  const boxW = Number(options.width) || cssW;
  const boxH = Number(options.height) || cssH;
  const scale = Math.min(boxW / mesh.width, boxH / mesh.height);
  const weight = Math.min(1.3, Math.max(0.48, scale * mesh.shortest * 0.135));
  const count = Math.min(mesh.ea.length, mesh.eb.length);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = cssColor(accentColor);
  ctx.lineWidth = weight;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const u = mesh.ea[i], v = mesh.eb[i];
    if (u == null || v == null) continue;
    const x1 = x + (mesh.xs[u] - mesh.width / 2) * scale;
    const y1 = y + (mesh.ys[u] - mesh.height / 2) * scale;
    const x2 = x + (mesh.xs[v] - mesh.width / 2) * scale;
    const y2 = y + (mesh.ys[v] - mesh.height / 2) * scale;
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  ctx.restore();
  return true;
}

// ---------------------------------------------------------------- renderer

const MAX_BACKING_PIXELS = 3840 * 2160;

/**
 * Canvas pixels per CSS pixel. Below 2 device pixels per CSS pixel, thin lines, dots and small
 * numbers look jagged, so draw up to twice as fine and let the browser scale it down smoothly.
 */
export function backingScale(cssW, cssH, dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1) {
  if (dpr >= 2) return dpr;
  const room = Math.sqrt(MAX_BACKING_PIXELS / Math.max(1, cssW * cssH)) / dpr;
  return dpr * Math.max(1, Math.min(2, room));
}

export class ChimeboundRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object|null} core ChimeboundCore instance
   * @param {object} [options]
   */
  constructor(canvas, core = null, options = {}) {
    if (core && typeof core === 'object' && !looksLikeCore(core) && !('canvas' in core) && Object.keys(core).length) {
      options = core;
      core = options.core || null;
    }
    this.canvas = canvas;
    this.core = core || options.core || null;
    this.options = options || {};
    const ctxOptions = this.options.ctxAlpha === true ? undefined : { alpha: false };
    this.ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d', ctxOptions) : null;
    this.prints = new Array(10).fill(null);
    this._printScene = -1;
    this._printRequest = 0;
    this._pulse = null;
    this._scoreCache = null;
    this._scoreCacheKey = null;
    this.lastGeometry = null;
    this.lastLayout = null;
    this.lastState = null;
    this._backing = { w: 0, h: 0 };
  }

  setCore(core) {
    this.core = core;
    this._scoreCache = null;
    this._scoreCacheKey = null;
  }

  setPrints(prints) {
    this.options.prints = prints;
    this.refreshPrints();
  }

  refreshPrints() {
    this._printScene = -1;
    this._printRequest++;
    this.prints.fill(null);
    if (this.lastState) this._ensurePrint(this.lastState.scene ?? this.lastState.vista ?? 0);
  }

  /** Returns the baked print canvas/image for a scene (or null while loading). */
  _printFor(scene) {
    const p = this.prints[clampInt(scene, 0, 9)];
    if (!p || !p.ready) return null;
    return p.baked || p.image || null;
  }

  _ensurePrint(scene) {
    if (scene === this._printScene) return;
    this._printScene = scene;
    const request = ++this._printRequest;
    this.prints.fill(null);
    let prints = this.options.prints;
    if (typeof prints === 'function') {
      try { prints = prints(); } catch { prints = null; }
    }
    prints ??= globalThis.__CHIMEBOUND_ASSETS__?.prints;
    const entry = prints?.[scene] ?? prints?.[SCENE_SLUGS[scene]];
    const source = entry?.image ?? entry;
    const ready = (img) => {
      if (request === this._printRequest) this._bakePrint(scene, img);
    };
    if (source && typeof source === 'object' && !source.url && !source.src) {
      if (source.complete === false) source.addEventListener?.('load', () => ready(source), { once: true });
      else ready(source);
      return;
    }
    if (typeof Image === 'undefined') return;
    const base = String(this.options.printsBase ?? 'assets/prints').replace(/\/$/, '');
    const urls = source ? [source.url || source.src || source]
      : [base + '/' + scene + '.webp', base + '/' + SCENE_SLUGS[scene] + '.webp'];
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => ready(img);
    img.onerror = () => {
      if (urls.length && request === this._printRequest) img.src = urls.shift();
    };
    img.src = urls.shift();
  }

  _bakePrint(scene, img) {
    const iw = img.naturalWidth || img.videoWidth || img.width || PRINTS_WIDTH;
    const ih = img.naturalHeight || img.videoHeight || img.height || PRINTS_HEIGHT;
    let baked = null;
    try {
      let cv = null;
      if (typeof document !== 'undefined') cv = document.createElement('canvas');
      else if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(iw, ih);
      if (cv) {
        cv.width = iw;
        cv.height = ih;
        const c2 = cv.getContext('2d');
        if (c2) {
          c2.drawImage(img, 0, 0, iw, ih);
          const colors = getSceneColors(this.core, scene);
          const ground = colors.groundInt;
          const grad = c2.createLinearGradient(0, 0.78 * ih, 0, 0.995 * ih);
          grad.addColorStop(0, rgba(withAlpha(ground, 0)));
          grad.addColorStop(0.44, rgba(withAlpha(ground, 0x35 / 255)));
          grad.addColorStop(1, rgba(ground));
          c2.fillStyle = grad;
          c2.fillRect(0, 0, iw, ih);
          baked = cv;
        }
      }
    } catch { baked = null; }
    this.prints[scene] = { ready: true, image: baked ? null : img, baked, width: iw, height: ih };
    this.options.onPrintReady?.(scene);
  }

  _getCssSize(state) {
    let cssW = Number(state.cssW ?? state.width ?? 0);
    let cssH = Number(state.cssH ?? state.height ?? 0);
    if (!(cssW > 0) && this.canvas) cssW = Number(this.canvas.clientWidth) || 0;
    if (!(cssH > 0) && this.canvas) cssH = Number(this.canvas.clientHeight) || 0;
    if (!(cssW > 0) || !(cssH > 0)) {
      const dpr = Number(this.options.dpr) || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
      if (this.canvas) {
        if (!(cssW > 0)) cssW = (Number(this.canvas.width) || 0) / dpr;
        if (!(cssH > 0)) cssH = (Number(this.canvas.height) || 0) / dpr;
      }
    }
    if (!(cssW > 0)) cssW = 400;
    if (!(cssH > 0)) cssH = 740;
    return { cssW, cssH };
  }

  _resizeBackingStore(cssW, cssH) {
    const dpr = Number(this.options.dpr) || backingScale(cssW, cssH);
    const bw = Math.max(1, Math.round(cssW * dpr));
    const bh = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    this._backing.w = bw;
    this._backing.h = bh;
    return dpr;
  }

  _getScore(state, core) {
    if (state.score) {
      this._scoreCache = state.score;
      this._scoreCacheKey = null;
      return state.score;
    }
    if (!core || typeof core.getMusicScore !== 'function') return this._scoreCache || null;
    const key = `${state.scene ?? 0}|${state.style ?? ''}|${state.afterHours ?? ''}|${state.board?.eCount ?? ''}|${state.seed ?? ''}|${state.scoreVersion ?? ''}`;
    if (this._scoreCacheKey !== key || !this._scoreCache) {
      try {
        this._scoreCache = core.getMusicScore();
        this._scoreCacheKey = key;
      } catch { /* keep last score */ }
    }
    return this._scoreCache || null;
  }

  /** Computes geometry without drawing (shared with input.js). */
  getGeometry(state = {}) {
    const { cssW, cssH } = this._getCssSize(state);
    const core = state.core || this.core;
    const board = state.board || state.boardView || (core && typeof core.getBoardView === 'function' ? core.getBoardView() : null);
    if (!board) return null;
    const complete = typeof state.complete === 'boolean' ? state.complete
      : typeof state.solved === 'boolean' ? state.solved : isBoardWon(board);
    const camObj = state.cam || state.camera || {};
    const cam = {
      x: camObj.x ?? camObj.panX ?? state.panX ?? 0,
      y: camObj.y ?? camObj.panY ?? state.panY ?? 0,
      zoom: camObj.zoom ?? state.zoom ?? 1,
    };
    return computeGeometry({
      cssW, cssH, board, complete,
      controlsHidden: state.controlsHidden ?? 0,
      cam, desktop: state.desktop ?? this.options.desktop ?? detectDesktop(),
      core, layout: state.layout || null,
    });
  }

  /**
   * Renders one frame in display units.
   *
   * Canonical state:
   *   now, scene, levelName, pattern, complete, board (core.getBoardView()),
   *   cam: { x, y, zoom }             // panX, panY, zoom; written back clamped
   *   controlsHidden, desktop, settings: { motion, warnings, fade },
   *   panelOpen, hoverEdge, hoverPointer: { x, y } (CSS px, optional),
   *   flash: { edge, mark, tint, at } (or flashEdge/flashMark/flashTint/flash),
   *   bloomAt, fireflyVertex, fireflyAt,
   *   nudge: { edge, mark, tier, face, vertex, at } (or activeNudge/nudgeAt),
   *   won, resolution, resolved, score (core.getMusicScore()),
   *   finish: { timeMs, elapsedMs, grouped, steps, edgeTimes, resolutionMs, scoreResolution },
   *   celebration: { elapsedMs, resolutionMs, width, height, seed },
   *   seed, appName, cssW, cssH.
   *
   * @param {object} state
   * @returns {object|null} computed geometry
   */
  // Keep the pixels under a stationary tap or hint. A full render invalidates
  // this patch on every board, camera, hover, palette or layout change.
  _capturePulse(ctx, env) {
    const { state, geom, board } = env;
    const edge = state.pulseEdge;
    if (!(edge >= 0 && edge < board.ea.length) || typeof document === 'undefined') return;
    const u = board.ea[edge], v = board.eb[edge];
    const scale = ctx.getTransform().a;
    const mx = (geom.px[u] + geom.px[v]) / 2;
    const my = (geom.py[u] + geom.py[v]) / 2;
    // The largest hint ring has a 26 * 1.26 display-unit radius.
    const radius = state.nudge ? 36 : 26;
    const x = Math.max(0, Math.floor((mx - radius) * scale));
    const y = Math.max(0, Math.floor((my - radius) * scale));
    const w = Math.min(this.canvas.width, Math.ceil((mx + radius) * scale)) - x;
    const h = Math.min(this.canvas.height, Math.ceil((my + radius) * scale)) - y;
    if (w <= 0 || h <= 0) return;
    const patch = this._patch ??= document.createElement('canvas');
    if (patch.width !== w) patch.width = w;
    if (patch.height !== h) patch.height = h;
    const copy = patch.getContext('2d');
    if (!copy) return;
    copy.drawImage(this.canvas, x, y, w, h, 0, 0, w, h);
    this._pulse = { x, y, w, h, scale, env };
  }

  redrawPulse(now) {
    if (!this._pulse) return false;
    const { x, y, w, h, scale, env } = this._pulse;
    const { geom, state } = env;
    const ctx = this.ctx;
    ctx.save();
    ctx.resetTransform();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(this._patch, x, y);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.rect(geom.clipL, geom.clipT, geom.viewport, geom.boardBottom - geom.boardTop);
    ctx.clip();
    env.now = now;
    drawPulse(ctx, env);
    ctx.restore();
    // Hover is drawn outside the board clip on a full render as well.
    if (state.hoverEdge >= 0 && !env.complete) {
      ctx.save();
      ctx.resetTransform();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.scale(scale, scale);
      drawHover(ctx, env, state.hoverEdge);
      ctx.restore();
    }
    return true;
  }

  releaseSolvedBoard() {
    this._solved = null;
  }

  // Particles pass behind the puzzle and the traveling light passes over it.
  // Cache only the transparent middle layer during a stationary celebration.
  _drawBoard(ctx, env) {
    const { state, board, geom, complete } = env;
    if (!state.reuseSolvedBoard || !complete || board.eCount < 300 || typeof document === 'undefined') {
      this.releaseSolvedBoard();
      drawPuzzle(ctx, env);
      return;
    }
    const scale = ctx.getTransform().a;
    const x = Math.floor(geom.clipL * scale);
    const y = Math.floor(geom.clipT * scale);
    const width = Math.ceil(geom.clipR * scale) - x;
    const height = Math.ceil(geom.clipB * scale) - y;
    // Bound the temporary surface to 16 MiB even on very large displays.
    if (width <= 0 || height <= 0 || width * height > 4 * 1024 * 1024) {
      this.releaseSolvedBoard();
      drawPuzzle(ctx, env);
      return;
    }
    let layer = this._solved;
    if (!layer || layer.width !== width || layer.height !== height) {
      layer = document.createElement('canvas');
      layer.width = width;
      layer.height = height;
      const surface = layer.getContext('2d');
      if (!surface) return drawPuzzle(ctx, env);
      surface.setTransform(scale, 0, 0, scale, -x, -y);
      surface.lineCap = surface.lineJoin = 'round';
      if ('textRendering' in surface) surface.textRendering = 'geometricPrecision';
      drawPuzzle(surface, env);
      this._solved = layer;
    }
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(layer, x, y);
    ctx.restore();
  }

  render(state = {}) {
    if (!this.canvas || !this.ctx) return null;
    const ctx = this.ctx;
    const { cssW, cssH } = this._getCssSize(state);
    if (!(cssW > 0 && cssH > 0)) return null;
    const dpr = this._resizeBackingStore(cssW, cssH);
    const core = state.core || this.core;
    const board = state.board || state.boardView || (core && typeof core.getBoardView === 'function' ? core.getBoardView() : null);
    const complete = typeof state.complete === 'boolean' ? state.complete
      : typeof state.solved === 'boolean' ? state.solved : isBoardWon(board);
    const scene = clampInt(state.scene ?? state.vista ?? (board && board.scene != null ? board.scene : 0), 0, 9);
    this._ensurePrint(scene);
    this._pulse = null;
    const settings = state.settings || state.prefs || state;
    const motion = settings.motion !== false;
    const warnings = settings.warnings !== false;
    const fade = settings.fade !== false;
    const desktop = state.desktop ?? this.options.desktop ?? detectDesktop();
    const controlsHidden = clamp(state.controlsHidden ?? 0, 0, 1);
    const panelOpen = !!(state.panelOpen ?? state.modalOpen ??
      (state.panel && state.panel !== 'NONE' && state.panel !== 'none') ??
      (state.panelName && state.panelName !== 'NONE' && state.panelName !== 'none'));
    const now = Number.isFinite(state.now) ? state.now : (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const colors = getSceneColors(core, scene);
    const camObj = state.cam || state.camera || null;
    const cam = {
      x: camObj ? (camObj.x ?? camObj.panX ?? state.panX ?? 0) : (state.panX ?? 0),
      y: camObj ? (camObj.y ?? camObj.panY ?? state.panY ?? 0) : (state.panY ?? 0),
      zoom: camObj ? (camObj.zoom ?? state.zoom ?? 1) : (state.zoom ?? 1),
    };
    const geom = computeGeometry({
      cssW, cssH, board, complete, controlsHidden, cam, desktop, core,
      layout: state.layout || null,
    });
    if (!geom) return null;
    // Write clamped camera back so input/app state stays consistent with what is drawn.
    if (board && camObj && typeof camObj === 'object') {
      try {
        if ('x' in camObj || !('panX' in camObj)) camObj.x = geom.panX;
        if ('panX' in camObj) camObj.panX = geom.panX;
        if ('y' in camObj || !('panY' in camObj)) camObj.y = geom.panY;
        if ('panY' in camObj) camObj.panY = geom.panY;
        if (camObj.zoom === undefined) camObj.zoom = geom.zoom;
      } catch { /* frozen camera object */ }
    }
    this.lastGeometry = geom;
    this.lastLayout = geom.layout;
    this.lastState = state;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr * geom.unit, 0, 0, dpr * geom.unit, 0, 0);
    baselineOffsets.clear();
    textUnit = geom.unit;
    thinText = 0.28 * clamp(2 - ((typeof window !== 'undefined' && window.devicePixelRatio) || 1), 0, 1);
    if ('textRendering' in ctx) ctx.textRendering = 'geometricPrecision'; // Windows otherwise snaps letters to pixels.
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = rgba(colors.groundInt);
    ctx.fillRect(0, 0, geom.w, geom.h);

    if (!board) {
      drawLoading(ctx, geom, state.appName);
      return geom;
    }
    const pattern = Number.isFinite(board.pattern) ? board.pattern : (state.pattern ?? state.journey?.pattern ?? 0);
    const score = complete ? this._getScore(state, core) : null;
    const env = {
      renderer: this, state, core, board, colors, geom, scene, complete, motion,
      warnings, fade, desktop, controlsHidden, panelOpen, now, pattern, score,
    };

    drawBackdrop(ctx, env);

    ctx.save();
    ctx.beginPath();
    ctx.rect(geom.clipL, geom.clipT, geom.viewport, geom.boardBottom - geom.boardTop);
    ctx.clip();
    this._drawBoard(ctx, env);
    ctx.restore();

    if (complete && motion && !panelOpen) drawCelebrate(ctx, { ...env, score });
    // The DOM shell (ui.js) owns the compact caption inside its toolbar pill.
    // Pure-canvas hosts can opt in with options.drawCompactCaption = true.
    if (!complete && !panelOpen && (this.options.drawCompactCaption === true || state.drawCompactCaption === true)) {
      drawCompactCaption(ctx, env);
    }

    let hoverEdge = state.hoverEdge ?? state.hover ?? -1;
    if (hoverEdge < 0 && state.hoverPointer && desktop && !complete && !panelOpen) {
      const hp = state.hoverPointer;
      const hx = Number(hp.x) / geom.unit, hy = Number(hp.y) / geom.unit;
      if (Number.isFinite(hx) && Number.isFinite(hy) && geom.spacing >= 22) {
        hoverEdge = pickEdgeJS(hx, hy, geom.unit, geom.px, geom.py, board.ea, board.eb, board.eStart,
          geom.clipL, geom.clipT, geom.clipR, geom.clipB);
      }
    }
    if (!complete && !panelOpen && hoverEdge >= 0 &&
      !state.dragging && !state.pinching && !state.pressed) {
      drawHover(ctx, env, hoverEdge);
    }
    ctx.globalAlpha = 1;
    return geom;
  }

  draw(state) { return this.render(state); }
  drawFrame(state) { return this.render(state); }

  drawWireframePreview(canvas, meshData, accentColor, options) {
    return drawWireframePreview(canvas, meshData, accentColor, options);
  }

  static drawWireframePreview(canvas, meshData, accentColor, options) {
    return drawWireframePreview(canvas, meshData, accentColor, options);
  }

  destroy() {
    this._printRequest++;
    this._pulse = null;
    this._patch = null;
    this.releaseSolvedBoard();
    this.prints = [];
    this.lastGeometry = null;
    this.lastState = null;
  }
}

function looksLikeCore(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return ['getBoardView', 'sceneColors', 'sceneLayout', 'celebrationStep', 'getMusicScore', 'pickEdge', 'tapEdge']
    .some((name) => typeof obj[name] === 'function');
}

export default ChimeboundRenderer;

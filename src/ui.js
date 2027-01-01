// Chimebound browser UI: palette-synced HTML/SVG chrome and overlays.
//
// Mirrors every flow in LakeView.java (toolbar, zen, finish bar, menu dashboard,
// New Puzzle / All Shapes browser, landscape picker, rules, settings, keepsakes).
// Zero external runtime dependencies; styles are injected from UI_STYLES.

import {
  ChimeboundStorage,
  VOLUME_KEYS,
  VOLUME_LABELS,
} from "./storage.js";

export const PATTERNS = Object.freeze([
  "Squares", "Honeycomb", "Prism", "Weave", "Crystal", "Mosaic",
  "Ripple", "Courtyard", "Bloom", "Clover", "Torii", "Pagoda",
  "Snowflake", "Penrose", "Starfall", "Cairo", "Kites", "Diagonals",
]);

export const VARIANTS = Object.freeze([
  ["Classic", "Terrace", "Cross"], ["Hive", "Halo", "Lozenge"], ["Cubes", "Stripes", "Spiral"],
  ["Classic", "Basket", "Bamboo"], ["Hexagon", "Diamond", "Hollow"], ["Classic", "Steps", "Atrium"],
  ["Pond", "Twist", "Waves"], ["Classic", "Window", "Lantern"], ["Buds", "Petals", "Floret"],
  ["Lucky", "Shamrock", "Lace"], ["Shrine", "Twin bars", "Timber"], ["Temple", "Tower", "Eaves"],
  ["Frost", "Rime", "Glacier"], ["Sun", "Rosette", "Drift"], ["Nova", "Orbit", "Compass"],
  ["Plaza", "Diamond", "Oasis"], ["Pinwheel", "Dahlia", "Wings"], ["Butterfly", "Chevron", "Gem"],
]);

export const RULES = Object.freeze(["Classic", "Fireflies", "Eclipse"]);
export const DIFFICULTY = Object.freeze(["Gentle", "Tricky", "Expert"]);
export const SIZES = Object.freeze(["Small", "Medium", "Large", "Huge"]);

export const SCENES = Object.freeze([
  "Lantern Lake", "Moonlit Shrine", "Winter Hollow", "Clover Garden",
  "Starfall Ridge", "Sunlit Cove", "Rainy Quarter", "Outer Orbit",
  "Midnight Reef", "Ember Canyon",
]);

export const THEMES = Object.freeze([
  [0, 6, 2], [3, 7, 5], [2, 6, 7], [6, 5, 3], [2, 4, 8], [8, 6, 1], [5, 7, 8], [6, 1, 0], [3, 5, 8],
  [3, 3, 3], [1, 1, 1], [0, 0, 0], [2, 2, 2], [7, 9, 4], [4, 7, 4], [9, 0, 5], [5, 3, 9], [9, 6, 4],
]);

export const ACCENTS = Object.freeze([
  0xffffca76, 0xffffa7be, 0xffa6d8ff, 0xffa4de80, 0xffbcafff,
  0xff7ce6dc, 0xffffbe80, 0xffffd477, 0xff88e5ee, 0xffffa373,
]);

const BASE_SCENES = Object.freeze([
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
]);

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function pad2(value) {
  return String(Math.max(0, Number(value) | 0)).padStart(2, "0");
}

function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hexColor(value) {
  const number = Number(value);
  return "#" + ((Number.isFinite(number) ? number >>> 0 : 0) & 0xffffff).toString(16).padStart(6, "0");
}

function mixColor(a, b, fraction) {
  let out = 0xff000000;
  for (let shift = 0; shift <= 16; shift += 8) {
    const from = (a >>> shift) & 255;
    const to = (b >>> shift) & 255;
    out |= Math.round(from + (to - from) * fraction) << shift;
  }
  return out >>> 0;
}

/** Exact SceneColors.forScene() palettes plus LakeView.ACCENT. */
export const SCENE_PALETTES = Object.freeze(
  BASE_SCENES.map(([ground, grid, dots], index) => Object.freeze({
    ground: ground >>> 0,
    grid: grid >>> 0,
    dots: dots >>> 0,
    panel: mixColor(ground, grid, 0.07),
    surface: mixColor(ground, grid, 0.22),
    border: mixColor(ground, grid, 0.59),
    accent: ACCENTS[index],
  }))
);

function scenePalette(scene) {
  return SCENE_PALETTES[clamp(Number(scene) | 0, 0, SCENE_PALETTES.length - 1)];
}

function hexToRgb(hex) {
  const text = String(hex || "#000000").replace("#", "");
  return {
    r: Number.parseInt(text.slice(0, 2), 16) || 0,
    g: Number.parseInt(text.slice(2, 4), 16) || 0,
    b: Number.parseInt(text.slice(4, 6), 16) || 0,
  };
}

function parseColorToHex(value, fallbackInt = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return hexColor(value);
  if (typeof value === "string") {
    const text = value.trim();
    if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
    if (/^#[0-9a-f]{8}$/i.test(text)) {
      const lower = text.toLowerCase();
      if (lower.startsWith("#ff")) return "#" + lower.slice(3);
      return "#" + lower.slice(1, 7);
    }
    if (/^#[0-9a-f]{3}$/i.test(text)) {
      const chars = text.slice(1).toLowerCase();
      return "#" + chars[0] + chars[0] + chars[1] + chars[1] + chars[2] + chars[2];
    }
    if (/^0x[0-9a-f]{6,8}$/i.test(text)) return "#" + text.slice(-6).toLowerCase();
  }
  return hexColor(fallbackInt);
}

function parseColorToInt(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value >>> 0;
  if (typeof value === "string") {
    const hex = parseColorToHex(value, 0);
    return Number.parseInt(hex.slice(1), 16) >>> 0;
  }
  return 0;
}

function resolvePalette(source) {
  let ground;
  let grid;
  let dots;
  let panel;
  let surface;
  let border;
  let accent;
  if (typeof source === "number") {
    const palette = scenePalette(source);
    ground = palette.ground;
    grid = palette.grid;
    dots = palette.dots;
    panel = palette.panel;
    surface = palette.surface;
    border = palette.border;
    accent = palette.accent;
  } else if (Array.isArray(source)) {
    const scene = clamp(Number(source[7]) || 0, 0, 9);
    ground = source[0] != null ? source[0] : SCENE_PALETTES[scene].ground;
    grid = source[1] != null ? source[1] : SCENE_PALETTES[scene].grid;
    dots = source[2] != null ? source[2] : SCENE_PALETTES[scene].dots;
    const gInt = parseColorToInt(ground);
    const grInt = parseColorToInt(grid);
    panel = source[3] != null ? source[3] : mixColor(gInt, grInt, 0.07);
    surface = source[4] != null ? source[4] : mixColor(gInt, grInt, 0.22);
    border = source[5] != null ? source[5] : mixColor(gInt, grInt, 0.59);
    accent = source[6] != null ? source[6] : ACCENTS[scene];
  } else if (source && typeof source === "object") {
    const scene = clamp(Number(source.scene) || 0, 0, 9);
    const fallback = SCENE_PALETTES[scene];
    ground = source.groundInt != null ? source.groundInt : source.ground != null ? source.ground : fallback.ground;
    grid = source.gridInt != null ? source.gridInt : source.grid != null ? source.grid : fallback.grid;
    dots = source.dotsInt != null ? source.dotsInt : source.dots != null ? source.dots : fallback.dots;
    const gInt = parseColorToInt(ground);
    const grInt = parseColorToInt(grid);
    panel = source.panelInt != null ? source.panelInt : source.panel != null ? source.panel : mixColor(gInt, grInt, 0.07);
    surface = source.surfaceInt != null ? source.surfaceInt : source.surface != null ? source.surface : mixColor(gInt, grInt, 0.22);
    border = source.borderInt != null ? source.borderInt : source.border != null ? source.border : mixColor(gInt, grInt, 0.59);
    accent = source.accentInt != null ? source.accentInt : source.accent != null ? source.accent : fallback.accent;
  } else {
    const palette = SCENE_PALETTES[0];
    ground = palette.ground;
    grid = palette.grid;
    dots = palette.dots;
    panel = palette.panel;
    surface = palette.surface;
    border = palette.border;
    accent = palette.accent;
  }
  return {
    ground: parseColorToHex(ground, 0x381d26),
    grid: parseColorToHex(grid, 0xa66d67),
    dots: parseColorToHex(dots, 0xf6d5b6),
    panel: parseColorToHex(panel, 0x40232b),
    surface: parseColorToHex(surface, 0x502f34),
    border: parseColorToHex(border, 0x794c4c),
    accent: parseColorToHex(accent, 0xffca76),
  };
}

function formatLocalDate(date = new Date()) {
  try {
    return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  } catch {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
}

function toNumberArray(value) {
  if (value == null) return [];
  if (ArrayBuffer.isView(value)) return Array.from(value);
  if (Array.isArray(value)) return value;
  return [];
}

function normalizeMesh(input) {
  if (!input || typeof input !== "object") return null;
  if (input.view && typeof input.view === "object") input = input.view;
  let faceCountRaw = null;
  if (input.fCount != null) faceCountRaw = input.fCount;
  else if (input.faceCount != null) faceCountRaw = input.faceCount;
  else if (input.facesCount != null) faceCountRaw = input.facesCount;
  else if (input.cells != null && typeof input.cells === "number") faceCountRaw = input.cells;
  else if (Array.isArray(input.faces)) faceCountRaw = input.faces.length;
  const faceCount = faceCountRaw == null || !Number.isFinite(Number(faceCountRaw)) ? null : Number(faceCountRaw);
  const segments = [];

  if (Array.isArray(input.segments) && input.segments.length) {
    for (const seg of input.segments) {
      if (!seg) continue;
      const x1 = Number(seg.x1 != null ? seg.x1 : seg[0]);
      const y1 = Number(seg.y1 != null ? seg.y1 : seg[1]);
      const x2 = Number(seg.x2 != null ? seg.x2 : seg[2]);
      const y2 = Number(seg.y2 != null ? seg.y2 : seg[3]);
      if ([x1, y1, x2, y2].every(Number.isFinite)) segments.push({ x1, y1, x2, y2 });
    }
  } else {
    let xs = [];
    let ys = [];
    const vx = input.vx != null ? input.vx : input.x;
    const vy = input.vy != null ? input.vy : input.y;
    if (vx != null && vy != null && input.points == null) {
      xs = toNumberArray(vx);
      ys = toNumberArray(vy);
    } else if (input.points != null) {
      if (Array.isArray(input.points) && input.points.length && typeof input.points[0] === "object" && input.points[0] !== null) {
        for (const point of input.points) {
          if (Array.isArray(point)) {
            xs.push(Number(point[0]));
            ys.push(Number(point[1]));
          } else {
            xs.push(Number(point.x));
            ys.push(Number(point.y));
          }
        }
      } else {
        const flat = toNumberArray(input.points);
        for (let i = 0; i + 1 < flat.length; i += 2) {
          xs.push(Number(flat[i]));
          ys.push(Number(flat[i + 1]));
        }
      }
    }
    const vertexCount = Math.min(xs.length, ys.length);
    if (vertexCount > 0) {
      const edges = [];
      if (input.ea != null && input.eb != null) {
        const ea = toNumberArray(input.ea);
        const eb = toNumberArray(input.eb);
        const count = Math.min(ea.length, eb.length);
        for (let i = 0; i < count; i++) edges.push([Number(ea[i]) | 0, Number(eb[i]) | 0]);
      } else if (input.a != null && input.b != null) {
        const ea = toNumberArray(input.a);
        const eb = toNumberArray(input.b);
        const count = Math.min(ea.length, eb.length);
        for (let i = 0; i < count; i++) edges.push([Number(ea[i]) | 0, Number(eb[i]) | 0]);
      } else if (Array.isArray(input.edges)) {
        if (input.edges.length && Array.isArray(input.edges[0])) {
          for (const edge of input.edges) edges.push([Number(edge[0]) | 0, Number(edge[1]) | 0]);
        } else if (input.edges.length && typeof input.edges[0] === "object" && input.edges[0] !== null) {
          for (const edge of input.edges) {
            edges.push([
              Number(edge.a != null ? edge.a : edge.u != null ? edge.u : edge.from) | 0,
              Number(edge.b != null ? edge.b : edge.v != null ? edge.v : edge.to) | 0,
            ]);
          }
        } else {
          for (let i = 0; i + 1 < input.edges.length; i += 2) {
            edges.push([Number(input.edges[i]) | 0, Number(input.edges[i + 1]) | 0]);
          }
        }
      }
      for (const [a, b] of edges) {
        if (a < 0 || b < 0 || a >= vertexCount || b >= vertexCount) continue;
        const x1 = Number(xs[a]);
        const y1 = Number(ys[a]);
        const x2 = Number(xs[b]);
        const y2 = Number(ys[b]);
        if ([x1, y1, x2, y2].every(Number.isFinite)) segments.push({ x1, y1, x2, y2 });
      }
    }
  }
  if (!segments.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const seg of segments) {
    if (seg.x1 < minX) minX = seg.x1;
    if (seg.x2 < minX) minX = seg.x2;
    if (seg.y1 < minY) minY = seg.y1;
    if (seg.y2 < minY) minY = seg.y2;
    if (seg.x1 > maxX) maxX = seg.x1;
    if (seg.x2 > maxX) maxX = seg.x2;
    if (seg.y1 > maxY) maxY = seg.y1;
    if (seg.y2 > maxY) maxY = seg.y2;
  }
  const width = maxX - minX || Number(input.width) || 1;
  const height = maxY - minY || Number(input.height) || 1;
  return { segments, minX, minY, width, height, faceCount };
}

function meshToSvg(mesh) {
  if (!mesh || !mesh.segments.length) return "";
  const pad = 5;
  const inner = 100 - pad * 2;
  const scale = Math.min(inner / Math.max(mesh.width, 1e-6), inner / Math.max(mesh.height, 1e-6));
  const offX = (100 - mesh.width * scale) / 2;
  const offY = (100 - mesh.height * scale) / 2;
  let d = "";
  for (const seg of mesh.segments) {
    const x1 = offX + (seg.x1 - mesh.minX) * scale;
    const y1 = offY + (seg.y1 - mesh.minY) * scale;
    const x2 = offX + (seg.x2 - mesh.minX) * scale;
    const y2 = offY + (seg.y2 - mesh.minY) * scale;
    d += `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }
  return `<svg class="cb-wire-svg" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

const SVG_OPEN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">`;

const ICONS = Object.freeze({
  menu: `${SVG_OPEN}<path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  undo: `${SVG_OPEN}<path d="M9 7L4 12l5 5"/><path d="M4 12h9a6 6 0 0 1 6 6v1"/></svg>`,
  redo: `${SVG_OPEN}<path d="M15 7l5 5-5 5"/><path d="M20 12h-9a6 6 0 0 0-6 6v1"/></svg>`,
  hint: `${SVG_OPEN}<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.9 10.6c.6.6 1 1.4 1 2.4h5.8c0-1 .4-1.8 1-2.4A6 6 0 0 0 12 3z"/><path d="M12 7v3"/></svg>`,
  zoom: `${SVG_OPEN}<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/><path data-zoom-plus d="M8 10.5h5M10.5 8v5"/><path data-zoom-minus d="M8 10.5h5" style="display:none"/></svg>`,
  zen: `${SVG_OPEN}<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`,
  back: `${SVG_OPEN}<path d="M15 5l-7 7 7 7"/></svg>`,
  close: `${SVG_OPEN}<path d="M6 6l12 12M18 6L6 18"/></svg>`,
  replay: `${SVG_OPEN}<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>`,
  restart: `${SVG_OPEN}<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>`,
  music: `${SVG_OPEN}<path d="M9 17V5l10-2v12"/><circle cx="6" cy="17" r="3"/><circle cx="16" cy="15" r="3"/></svg>`,
  mute: `${SVG_OPEN}<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l4 6M21 9l-4 6"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M8 5v14l11-7z"/></svg>`,
  journey: `${SVG_OPEN}<path d="M3 18l6-10 4 6 2.5-4L21 18H3z"/><circle cx="17" cy="6" r="1.4" fill="currentColor" stroke="none"/></svg>`,
  daily: `${SVG_OPEN}<rect x="4" y="6" width="16" height="15" rx="3"/><path d="M8 3v5M16 3v5M4 11h16"/><path d="M12 15v3M10.5 16.5h3"/></svg>`,
  newPuzzle: `${SVG_OPEN}<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><path d="M16.75 13.5v6.5M13.5 16.75h6.5"/></svg>`,
  free: `${SVG_OPEN}<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>`,
  star: `<span class="cb-star" aria-hidden="true">★</span>`,
});

const FAMILY_GLYPHS = Object.freeze([
  `<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>`,
  `<path d="M12 3l5 2.9v5.8L12 14.6 7 11.7V5.9L12 3z"/><path d="M7 14.7l5 2.9 5-2.9M12 14.6V21"/>`,
  `<path d="M12 4l8 15H4L12 4z"/><path d="M12 4v15M8 11.5h8"/>`,
  `<path d="M4 4h16v16H4z"/><path d="M4 4l16 16M20 4L4 20"/>`,
  `<path d="M12 3l7 5-2.5 11h-9L5 8l7-5z"/><path d="M5 8h14M12 3v16"/>`,
  `<path d="M8 4h8l4 4v8l-4 4H8l-4-4V8l4-4z"/><rect x="9" y="9" width="6" height="6" rx="1"/>`,
  `<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2"/>`,
  `<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/>`,
  `<circle cx="12" cy="7" r="2.6"/><circle cx="16.5" cy="9.6" r="2.6"/><circle cx="16.5" cy="14.4" r="2.6"/><circle cx="12" cy="17" r="2.6"/><circle cx="7.5" cy="14.4" r="2.6"/><circle cx="7.5" cy="9.6" r="2.6"/><circle cx="12" cy="12" r="1.5"/>`,
  `<circle cx="8.5" cy="8.5" r="3.4"/><circle cx="15.5" cy="8.5" r="3.4"/><circle cx="8.5" cy="15.5" r="3.4"/><circle cx="15.5" cy="15.5" r="3.4"/><path d="M12 12l3 6"/>`,
  `<path d="M4 6h16M6 10h12M8 6v14M16 6v14"/>`,
  `<path d="M12 3l7 5H5l7-5zM5 8v3M19 8v3M7 11h10l-1 4H8l-1-4zM6 15h12M9 15v6M15 15v6"/>`,
  `<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9 5l3 3 3-3M9 19l3-3 3 3M4.5 10.5L8 12l-3.5 1.5M19.5 10.5L16 12l3.5 1.5"/>`,
  `<path d="M12 3l8.5 6.2-3.2 10H6.7L3.5 9.2 12 3z"/><path d="M12 3v18M3.5 9.2h17"/>`,
  `<path d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.8 6.4 20l1.3-6.2L3 9.5l6.3-.7L12 3z"/>`,
  `<path d="M12 3l8 5.5v7L12 21l-8-5.5v-7L12 3z"/><path d="M12 7l4.5 3v4L12 17l-4.5-3v-4L12 7z"/>`,
  `<path d="M12 3l7 7-7 11-7-11 7-7z"/><path d="M5 10h14M12 3v18"/>`,
  `<path d="M4 4l16 16M20 4L4 20M4 12h16M12 4v16"/>`,
]);

function familyGlyph(index) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${FAMILY_GLYPHS[index] || FAMILY_GLYPHS[0]}</svg>`;
}

function bannerMotifSvg() {
  return `<svg viewBox="0 0 360 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id="cb-banner-glow" cx="50%" cy="70%" r="60%">
        <stop offset="0%" stop-color="var(--cb-accent)" stop-opacity=".45"/>
        <stop offset="100%" stop-color="var(--cb-accent)" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="360" height="120" fill="url(#cb-banner-glow)"/>
    <path d="M0 96 L64 62 L118 88 L178 46 L238 84 L292 58 L360 92 L360 120 L0 120 Z" fill="var(--cb-ground)" opacity=".72"/>
    <path d="M0 106 L80 78 L150 100 L218 72 L286 98 L360 80 L360 120 L0 120 Z" fill="var(--cb-panel)" opacity=".9"/>
    <circle cx="282" cy="34" r="13" fill="var(--cb-gold)" opacity=".92"/>
    <circle cx="282" cy="34" r="22" fill="var(--cb-gold)" opacity=".16"/>
    <g fill="var(--cb-cream)" opacity=".8">
      <circle cx="46" cy="26" r="1.4"/><circle cx="88" cy="42" r="1"/><circle cx="126" cy="20" r="1.5"/>
      <circle cx="168" cy="36" r="1.1"/><circle cx="212" cy="18" r="1.3"/><circle cx="236" cy="50" r="1"/>
    </g>
  </svg>`;
}

const SHELL_HTML = `
  <div class="cb-notice" data-testid="notice" role="status" aria-live="polite"></div>
  <div class="cb-toolbar" data-testid="toolbar" role="toolbar" aria-label="Puzzle controls">
    <button type="button" class="cb-tool-btn" data-action="menu" data-testid="btn-menu" aria-label="Menu" title="Menu">${ICONS.menu}</button>
    <button type="button" class="cb-tool-btn" data-action="undo" data-testid="btn-undo" aria-label="Undo" title="Undo">${ICONS.undo}</button>
    <button type="button" class="cb-tool-btn" data-action="redo" data-testid="btn-redo" aria-label="Redo" title="Redo">${ICONS.redo}</button>
    <div class="cb-compact-title" data-testid="compact-title" aria-hidden="true">
      <span class="cb-compact-level" data-testid="compact-level"></span>
      <span class="cb-compact-scene" data-testid="compact-scene"></span>
    </div>
    <button type="button" class="cb-tool-btn" data-action="hint" data-testid="btn-hint" aria-label="Hint" title="Hint">${ICONS.hint}</button>
    <button type="button" class="cb-tool-btn" data-action="zoom" data-testid="btn-zoom" aria-label="Zoom in" title="Zoom in">${ICONS.zoom}</button>
    <button type="button" class="cb-tool-btn" data-action="zen" data-testid="btn-zen" aria-label="Hide controls" title="Hide controls">${ICONS.zen}</button>
  </div>
  <button type="button" class="cb-zen-handle" data-action="zen-restore" data-testid="zen-handle" aria-label="Show controls" title="Show controls" tabindex="-1" aria-hidden="true">
    <span class="cb-zen-pill" aria-hidden="true"></span>
  </button>
  <div class="cb-finish-bar" data-testid="finish-bar" role="region" aria-label="Puzzle complete" hidden>
    <div class="cb-finish-summary" data-testid="finish-summary"></div>
    <div class="cb-finish-actions">
      <button type="button" class="cb-icon-btn cb-finish-menu" data-action="finish-menu" data-testid="finish-menu" aria-label="Menu" title="Menu">${ICONS.menu}</button>
      <button type="button" class="cb-btn cb-btn-secondary" data-action="finish-replay" data-testid="finish-replay" aria-label="Replay">${ICONS.replay}<span>Replay</span></button>
      <button type="button" class="cb-btn cb-btn-primary" data-action="finish-next" data-testid="finish-next" aria-label="Next puzzle"><span data-testid="finish-next-label">Next puzzle</span><span aria-hidden="true">→</span></button>
      <button type="button" class="cb-btn cb-btn-secondary" data-action="finish-switch-sound" data-testid="finish-switch-sound" aria-label="Switch sound">${ICONS.music}<span>Switch sound</span></button>
      <button type="button" class="cb-btn cb-btn-secondary cb-keepsake-btn" data-action="finish-keepsake" data-testid="finish-keepsake" aria-label="Save keepsake" aria-pressed="false"><span class="cb-star" data-testid="finish-keepsake-star" aria-hidden="true">☆</span><span data-testid="finish-keepsake-label">Save keepsake</span></button>
      <button type="button" class="cb-btn cb-btn-warn cb-music-off" data-action="finish-music-off" data-testid="finish-music-off" aria-label="Music off — open audio settings" hidden>${ICONS.mute}<span>Music off</span></button>
    </div>
  </div>
  <div class="cb-scrim" data-testid="scrim" data-action="scrim-close" hidden></div>
  <div class="cb-panel-wrap" data-testid="panel-wrap" hidden>
    <section class="cb-panel" data-testid="panel" role="dialog" aria-modal="true" aria-label="Menu" tabindex="-1"></section>
  </div>
`;

export const UI_STYLES = `
.cb-ui {
  --cb-cream: #fff1d5;
  --cb-gold: #ffcc83;
  --cb-ink: #062031;
  --cb-mint: #79e6d3;
  --cb-red: #ff8279;
  --cb-gray: #aec2ca;
  --cb-ground: #381d26;
  --cb-ground-rgb: 56, 29, 38;
  --cb-grid: #a66d67;
  --cb-grid-rgb: 166, 109, 103;
  --cb-dots: #f6d5b6;
  --cb-dots-rgb: 246, 213, 182;
  --cb-panel: #40232b;
  --cb-panel-rgb: 64, 35, 43;
  --cb-surface: #502f34;
  --cb-surface-rgb: 80, 47, 52;
  --cb-border: #794c4c;
  --cb-border-rgb: 121, 76, 76;
  --cb-accent: #ffca76;
  --cb-accent-rgb: 255, 202, 118;
  position: absolute;
  inset: 0;
  z-index: 10;
  pointer-events: none;
  will-change: transform; /* Grey text smoothing: ClearType leaves coloured fringes on Windows. */
  color: var(--cb-cream);
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 15px;
  line-height: 1.35;
  -webkit-tap-highlight-color: transparent;
  -webkit-user-select: none;
  user-select: none;
}
/* Windows snaps small letters to whole pixels, which looks jagged on low-density screens.
   Lay the interface out at twice the size and scale it down, like the board's canvas.
   Safari is left out: it does not need this, and measures zoomed elements differently. */
@supports (zoom: 2) and (not (font: -apple-system-body)) { @media (max-resolution: 1.99dppx) {
  .cb-ui { zoom: 2; inset: 0 auto auto 0; width: 200%; height: 200%; transform: scale(.5); transform-origin: 0 0; }
  .cb-ui .cb-panel { scrollbar-width: auto; }
  /* Chromium mirrors a blurred backdrop inside a scaled layer, so undo the scale for the blur alone. */
  .cb-ui .cb-toolbar, .cb-ui .cb-finish-bar { -webkit-backdrop-filter: none; backdrop-filter: none; }
  .cb-ui .cb-scrim { -webkit-backdrop-filter: blur(1px); backdrop-filter: blur(1px); } /* The zoom doubles it. */
  .cb-ui .cb-scrim, .cb-toolbar::before, .cb-finish-bar::before {
    inset: 0 auto auto 0; width: 50%; height: 50%; transform: scale(2); transform-origin: 0 0;
  }
  .cb-toolbar::before, .cb-finish-bar::before {
    content: ""; position: absolute; z-index: -1; pointer-events: none; border-radius: 14.5px;
    -webkit-backdrop-filter: blur(7px) saturate(1.12); backdrop-filter: blur(7px) saturate(1.12);
  }
  .cb-finish-bar::before { border-radius: 11.5px; }
} }
.cb-ui *, .cb-ui *::before, .cb-ui *::after { box-sizing: border-box; }
.cb-ui [hidden] { display: none !important; }
:where(.cb-ui) button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
:where(.cb-ui) button:disabled { cursor: default; }
.cb-ui button:focus-visible, .cb-ui select:focus-visible, .cb-ui input:focus-visible, .cb-ui .cb-panel:focus-visible {
  outline: 2px solid var(--cb-mint);
  outline-offset: 2px;
}
.cb-ui .cb-panel:focus { outline: none; }
.cb-ui svg { display: block; }
.cb-ui .cb-cap {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .18em;
  text-transform: uppercase;
  color: var(--cb-gold);
}
.cb-ui .cb-star { color: var(--cb-gold); }

/* ---------------- toolbar ---------------- */
.cb-toolbar {
  position: absolute;
  left: 50%;
  bottom: max(6px, env(safe-area-inset-bottom));
  transform: translate(-50%, 0);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(2px, 1.6vw, 10px);
  max-width: calc(100vw - 12px);
  padding: 4px 8px;
  border-radius: 30px;
  background: linear-gradient(180deg, rgba(var(--cb-surface-rgb), .88), rgba(var(--cb-ground-rgb), .94));
  border: 1px solid rgba(var(--cb-border-rgb), .72);
  box-shadow: 0 12px 38px rgba(0, 0, 0, .42), inset 0 1px 0 rgba(255, 255, 255, .07);
  -webkit-backdrop-filter: blur(14px) saturate(1.12);
  backdrop-filter: blur(14px) saturate(1.12);
  pointer-events: auto;
  transition: opacity .24s ease, transform .24s ease, visibility .24s;
}
.cb-ui.has-panel .cb-toolbar,
.cb-ui.is-solved .cb-toolbar,
.cb-ui.is-zen .cb-toolbar,
.cb-ui.is-loading .cb-toolbar {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate(-50%, 130%);
}
.cb-tool-btn {
  width: 48px;
  height: 48px;
  min-width: 44px;
  min-height: 44px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--cb-dots);
  opacity: 1;
  transition: opacity .3s ease, background-color .18s ease, color .18s ease, transform .12s ease;
}
.cb-tool-btn svg { width: 22px; height: 22px; }
.cb-tool-btn:hover { background: rgba(var(--cb-grid-rgb), .22); color: var(--cb-cream); }
.cb-tool-btn:active { transform: scale(.94); }
.cb-tool-btn:disabled { opacity: .3; }
.cb-toolbar.is-idle .cb-tool-btn { opacity: .66; }
.cb-toolbar.is-idle .cb-tool-btn:hover,
.cb-toolbar.is-idle .cb-tool-btn:focus-visible { opacity: 1; }
.cb-toolbar.is-idle .cb-compact-title { opacity: .86; }
.cb-compact-title {
  display: none;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  max-width: min(164px, 34vw);
  padding: 0 4px;
  overflow: hidden;
  line-height: 1.1;
  text-align: center;
  transition: opacity .3s ease;
}
.cb-compact-title.is-visible { display: flex; }
.cb-compact-level {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .17em;
  color: var(--cb-gold);
  white-space: nowrap;
}
.cb-compact-scene {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 16px;
  color: var(--cb-cream);
}

/* ---------------- zen restore handle ---------------- */
.cb-zen-handle {
  position: absolute;
  left: 50%;
  bottom: max(8px, env(safe-area-inset-bottom));
  width: 104px;
  height: 44px;
  transform: translate(-50%, 130%);
  display: grid;
  place-items: center;
  border-radius: 22px;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity .24s ease, transform .24s ease, visibility .24s;
}
.cb-zen-handle.is-visible {
  opacity: 1;
  visibility: visible;
  transform: translate(-50%, 0);
  pointer-events: auto;
}
.cb-zen-pill {
  display: block;
  width: 46px;
  height: 5px;
  border-radius: 3px;
  background: rgba(var(--cb-dots-rgb), .62);
  box-shadow: 0 2px 8px rgba(0, 0, 0, .35);
  transition: background-color .18s ease, width .18s ease;
}
.cb-zen-handle:hover .cb-zen-pill,
.cb-zen-handle:focus-visible .cb-zen-pill { width: 58px; background: var(--cb-gold); }

/* ---------------- finish bar ---------------- */
.cb-finish-bar {
  position: absolute;
  left: 50%;
  bottom: max(8px, env(safe-area-inset-bottom));
  transform: translate(-50%, 0);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: min(760px, calc(100vw - 12px));
  padding: 8px 14px 10px;
  border-radius: 24px;
  background: linear-gradient(180deg, rgba(var(--cb-surface-rgb), .9), rgba(var(--cb-ground-rgb), .95));
  border: 1px solid rgba(var(--cb-border-rgb), .78);
  box-shadow: 0 16px 48px rgba(0, 0, 0, .45), inset 0 1px 0 rgba(255, 255, 255, .07);
  -webkit-backdrop-filter: blur(16px) saturate(1.1);
  backdrop-filter: blur(16px) saturate(1.1);
  pointer-events: auto;
  animation: cb-rise .26s ease both;
}
@keyframes cb-rise {
  from { opacity: 0; transform: translate(-50%, 14px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
.cb-ui.is-zen .cb-finish-bar,
.cb-ui.has-panel .cb-finish-bar,
.cb-ui.is-loading .cb-finish-bar {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.cb-finish-summary {
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: .01em;
  color: var(--cb-cream);
}
.cb-finish-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

/* ---------------- buttons ---------------- */
.cb-btn {
  min-height: 44px;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border-radius: 16px;
  font-size: 14px;
  font-weight: 650;
  letter-spacing: .01em;
  white-space: nowrap;
  transition: background-color .16s ease, transform .12s ease, box-shadow .16s ease, border-color .16s ease;
}
.cb-btn svg { width: 18px; height: 18px; flex: 0 0 auto; }
.cb-btn:active { transform: scale(.97); }
.cb-btn-primary {
  background: linear-gradient(180deg, #ffd995, var(--cb-gold));
  color: var(--cb-ink);
  border: 1px solid rgba(255, 232, 176, .95);
  box-shadow: 0 4px 14px rgba(0, 0, 0, .24), inset 0 1px 0 rgba(255, 255, 255, .4);
}
.cb-btn-primary:hover { filter: brightness(1.04); }
.cb-btn-secondary {
  background: rgba(var(--cb-surface-rgb), .86);
  color: var(--cb-cream);
  border: 1px solid rgba(var(--cb-border-rgb), .78);
}
.cb-btn-secondary:hover { background: rgba(var(--cb-grid-rgb), .26); }
.cb-btn-warn {
  background: rgba(255, 130, 121, .16);
  color: #ffd6d1;
  border: 1px solid rgba(255, 130, 121, .55);
}
.cb-btn-warn:hover { background: rgba(255, 130, 121, .26); }
.cb-btn:disabled { opacity: .42; filter: saturate(.6); }
.cb-icon-btn {
  width: 48px;
  height: 48px;
  min-width: 44px;
  min-height: 44px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--cb-cream);
  transition: background-color .16s ease, color .16s ease, transform .12s ease;
}
.cb-icon-btn svg { width: 22px; height: 22px; }
.cb-icon-btn:hover { background: rgba(var(--cb-grid-rgb), .24); }
.cb-icon-btn:active { transform: scale(.94); }
.cb-link-btn {
  min-height: 44px;
  padding: 0 14px;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 600;
  color: var(--cb-dots);
  transition: color .16s ease, background-color .16s ease;
}
.cb-link-btn:hover { color: var(--cb-gold); background: rgba(var(--cb-grid-rgb), .18); }
.cb-play-glyph { display: inline-grid; place-items: center; width: 20px; height: 20px; flex: 0 0 auto; }
.cb-play-glyph svg { width: 18px; height: 18px; }

/* ---------------- notice ---------------- */
.cb-notice {
  position: absolute;
  left: 50%;
  bottom: 86px;
  transform: translate(-50%, 10px);
  max-width: min(88vw, 430px);
  padding: 9px 18px;
  border-radius: 999px;
  background: rgba(var(--cb-ground-rgb), .94);
  border: 1px solid rgba(var(--cb-border-rgb), .72);
  box-shadow: 0 8px 26px rgba(0, 0, 0, .38);
  color: var(--cb-gold);
  font-size: 13px;
  font-weight: 600;
  text-align: center;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity .2s ease, transform .2s ease, visibility .2s;
  z-index: 30;
}
.cb-notice.is-visible { opacity: 1; visibility: visible; transform: translate(-50%, 0); }

/* ---------------- scrim + panels ---------------- */
.cb-scrim {
  position: absolute;
  inset: 0;
  background: rgba(3, 8, 14, .62);
  -webkit-backdrop-filter: blur(2px);
  backdrop-filter: blur(2px);
  pointer-events: auto;
  animation: cb-fade .18s ease both;
}
@keyframes cb-fade { from { opacity: 0; } to { opacity: 1; } }
.cb-panel-wrap {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom));
  pointer-events: none;
}
.cb-panel {
  width: min(438px, 100%);
  max-height: min(780px, calc(100dvh - 24px));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(var(--cb-grid-rgb), .55) transparent;
  padding: 14px 18px 20px;
  border-radius: 26px;
  background:
    radial-gradient(120% 60% at 50% 0%, rgba(var(--cb-grid-rgb), .14), transparent 65%),
    linear-gradient(180deg, rgba(var(--cb-panel-rgb), .985), rgba(var(--cb-ground-rgb), .985));
  border: 1px solid rgba(var(--cb-border-rgb), .86);
  box-shadow: 0 26px 84px rgba(0, 0, 0, .58), inset 0 1px 0 rgba(255, 255, 255, .08);
  pointer-events: auto;
  animation: cb-panel-in .2s cubic-bezier(.2, .8, .3, 1) both;
}
@keyframes cb-panel-in {
  from { opacity: 0; transform: translateY(10px) scale(.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.cb-panel::-webkit-scrollbar { width: 8px; }
.cb-panel::-webkit-scrollbar-thumb { background: rgba(var(--cb-grid-rgb), .45); border-radius: 4px; }
.cb-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin: -4px -6px 6px;
}
.cb-menu-head { margin-bottom: 0; }
.cb-head-spacer { width: 48px; height: 48px; flex: 0 0 auto; }
.cb-panel-title {
  flex: 1 1 auto;
  margin: 0;
  text-align: center;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 24px;
  font-weight: 500;
  letter-spacing: .01em;
  color: var(--cb-cream);
}
.cb-panel-close { color: var(--cb-dots); }
.cb-section-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 12px 0 6px;
}
.cb-section-head .cb-rule-line { flex: 1 1 auto; height: 1px; background: rgba(var(--cb-accent-rgb), .34); }
.cb-section-head label { cursor: default; }

/* ---------------- menu ---------------- */
.cb-banner {
  position: relative;
  height: 148px;
  margin: 2px 0 12px;
  border-radius: 20px;
  overflow: hidden;
  background: linear-gradient(160deg, var(--banner-ground, var(--cb-ground)), var(--banner-grid, var(--cb-grid)));
  border: 1px solid rgba(var(--cb-border-rgb), .7);
  isolation: isolate;
}
.cb-banner-art { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; z-index: 0; }
.cb-banner-fallback { display: block; }
.cb-banner-fallback svg { width: 100%; height: 100%; }
.cb-banner-shade {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: linear-gradient(180deg, rgba(4, 10, 16, .05) 0%, rgba(4, 10, 16, .18) 45%, rgba(4, 10, 16, .74) 100%);
}
.cb-banner-copy {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 12px;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-shadow: 0 2px 12px rgba(0, 0, 0, .55);
}
.cb-banner-label { color: var(--cb-gold); }
.cb-banner-title {
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 26px;
  line-height: 1.15;
  color: var(--cb-cream);
}
.cb-banner-sub { font-size: 12.5px; color: rgba(255, 241, 213, .82); }
.cb-menu-brand {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px 10px;
}
.cb-brand {
  margin: 0;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 22px;
  font-weight: 500;
  color: var(--cb-cream);
}
.cb-wins { font-size: 12.5px; color: var(--cb-dots); opacity: .86; }
.cb-current-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 6px;
}
.cb-resume-btn {
  width: 100%;
  min-height: 62px;
  justify-content: flex-start;
  padding: 9px 16px;
  border-radius: 18px;
  text-align: left;
}
.cb-resume-btn .cb-play-glyph {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: rgba(6, 32, 49, .12);
}
.cb-resume-btn .cb-play-glyph svg { width: 16px; height: 16px; margin-left: 2px; }
.cb-resume-copy { display: flex; flex-direction: column; min-width: 0; }
.cb-resume-copy strong { font-size: 17px; font-weight: 750; line-height: 1.2; }
.cb-resume-copy small {
  margin-top: 2px;
  font-size: 12.5px;
  font-weight: 550;
  color: rgba(6, 32, 49, .82);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cb-restart-btn { width: 100%; min-height: 44px; }
.cb-mode-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}
.cb-mode-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-height: 118px;
  padding: 11px 10px;
  border-radius: 16px;
  background: rgba(var(--cb-surface-rgb), .66);
  border: 1px solid rgba(var(--cb-border-rgb), .6);
  text-align: left;
  transition: background-color .16s ease, border-color .16s ease, transform .12s ease;
}
.cb-mode-card:hover { background: rgba(var(--cb-grid-rgb), .22); }
.cb-mode-card:active { transform: scale(.98); }
.cb-mode-card.is-active {
  border-color: rgba(var(--cb-accent-rgb), .86);
  box-shadow: inset 0 0 0 1px rgba(var(--cb-accent-rgb), .4), 0 6px 18px rgba(0, 0, 0, .18);
  background: rgba(var(--cb-grid-rgb), .2);
}
.cb-mode-icon { display: grid; place-items: center; width: 28px; height: 28px; color: var(--cb-gold); margin-bottom: 3px; }
.cb-mode-icon svg { width: 24px; height: 24px; }
.cb-mode-card strong { font-size: 14px; font-weight: 700; color: var(--cb-cream); line-height: 1.2; }
.cb-mode-detail { font-size: 12px; font-weight: 600; color: var(--cb-gold); }
.cb-mode-sub { font-size: 11px; color: var(--cb-dots); opacity: .82; line-height: 1.25; }
.cb-badge {
  display: inline-flex;
  align-items: center;
  min-height: 19px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .05em;
  text-transform: uppercase;
  background: rgba(var(--cb-grid-rgb), .3);
  color: var(--cb-cream);
  border: 1px solid rgba(var(--cb-border-rgb), .6);
}
.cb-badge.is-solved {
  background: rgba(121, 230, 211, .18);
  border-color: rgba(121, 230, 211, .6);
  color: var(--cb-mint);
}
.cb-row-link {
  width: 100%;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  margin-top: 6px;
  border-radius: 16px;
  background: rgba(var(--cb-surface-rgb), .58);
  border: 1px solid rgba(var(--cb-border-rgb), .58);
  text-align: left;
  transition: background-color .16s ease, border-color .16s ease;
}
.cb-row-link:hover { background: rgba(var(--cb-grid-rgb), .22); border-color: rgba(var(--cb-border-rgb), .9); }
.cb-row-icon { width: 26px; height: 26px; display: grid; place-items: center; color: var(--cb-gold); flex: 0 0 auto; }
.cb-row-icon svg { width: 22px; height: 22px; }
.cb-row-copy { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
.cb-row-copy strong { font-size: 14.5px; font-weight: 650; color: var(--cb-cream); }
.cb-row-copy small { font-size: 12px; color: var(--cb-dots); opacity: .82; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-row-arrow { color: var(--cb-gray); font-size: 20px; line-height: 1; }
.cb-menu-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin-top: 14px;
  padding-top: 8px;
  border-top: 1px solid rgba(var(--cb-border-rgb), .38);
}
.cb-dot-sep { color: var(--cb-gray); opacity: .6; }
.cb-shortcuts {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  margin-top: 10px;
  font-size: 11px;
  color: var(--cb-dots);
  opacity: .62;
  text-align: center;
}
.cb-menu-credit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--cb-dots);
  opacity: .78;
}
.cb-credit-link {
  color: var(--cb-gold);
  text-decoration: none;
  border-bottom: 1px solid rgba(var(--cb-accent-rgb), .35);
  transition: opacity .15s ease, border-color .15s ease;
}
.cb-credit-link:hover,
.cb-credit-link:focus-visible {
  opacity: 1;
  border-bottom-color: var(--cb-gold);
  outline: none;
}

/* ---------------- new puzzle / picker ---------------- */
.cb-preview-card {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 10px;
  border-radius: 18px;
  background: rgba(var(--cb-surface-rgb), .72);
  border: 1px solid rgba(var(--cb-border-rgb), .72);
}
.cb-preview-art {
  width: 126px;
  min-width: 126px;
  height: 116px;
  display: grid;
  place-items: center;
  padding: 8px;
  border-radius: 14px;
  background:
    radial-gradient(90% 80% at 50% 40%, rgba(var(--cb-accent-rgb), .16), transparent 70%),
    linear-gradient(160deg, var(--wire-ground, var(--cb-ground)), var(--wire-grid, var(--cb-grid)));
  color: var(--wire-accent, var(--cb-accent));
  border: 1px solid rgba(var(--cb-border-rgb), .6);
  overflow: hidden;
}
.cb-preview-art .cb-wire-svg { width: 100%; height: 100%; }
.cb-preview-wait { font-family: Georgia, serif; font-size: 26px; color: var(--cb-dots); opacity: .6; }
.cb-preview-meta { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 3px; }
.cb-preview-title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cb-preview-title-row h3 {
  margin: 0;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 21px;
  font-weight: 500;
  color: var(--cb-cream);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cb-star-btn {
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  font-size: 24px;
  line-height: 1;
  color: var(--cb-gold);
  transition: background-color .16s ease, transform .12s ease;
}
.cb-star-btn:hover { background: rgba(var(--cb-grid-rgb), .24); }
.cb-star-btn:active { transform: scale(.92); }
.cb-star-btn.is-fav { text-shadow: 0 0 14px rgba(var(--cb-accent-rgb), .55); }
.cb-preview-variant { font-size: 13px; font-weight: 650; color: var(--cb-gold); }
.cb-preview-cells { font-size: 12.5px; color: var(--cb-dots); }
.cb-preview-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.cb-chip {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: .03em;
  background: rgba(var(--cb-grid-rgb), .24);
  border: 1px solid rgba(var(--cb-border-rgb), .55);
  color: var(--cb-cream);
}
.cb-filter-row { display: flex; gap: 8px; margin: 12px 0 10px; }
.cb-filter-row .cb-pill { flex: 1 1 0; }
.cb-pill {
  min-height: 44px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 14px;
  background: rgba(var(--cb-surface-rgb), .7);
  border: 1px solid rgba(var(--cb-border-rgb), .62);
  color: var(--cb-cream);
  font-size: 13px;
  font-weight: 650;
  text-align: center;
  transition: background-color .15s ease, border-color .15s ease, color .15s ease, transform .12s ease;
}
.cb-pill:hover { background: rgba(var(--cb-grid-rgb), .24); }
.cb-pill:active { transform: scale(.98); }
.cb-pill.is-active {
  background: linear-gradient(180deg, rgba(var(--cb-accent-rgb), .96), var(--cb-gold));
  border-color: rgba(255, 232, 176, .95);
  color: var(--cb-ink);
  font-weight: 750;
  box-shadow: 0 3px 10px rgba(0, 0, 0, .22);
}
.cb-family-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
  margin-bottom: 4px;
}
.cb-family {
  position: relative;
  min-height: 62px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 4px;
  border-radius: 14px;
  background: rgba(var(--cb-surface-rgb), .62);
  border: 1px solid rgba(var(--cb-border-rgb), .55);
  color: var(--cb-dots);
  transition: background-color .15s ease, border-color .15s ease, color .15s ease, transform .12s ease;
}
.cb-family:hover { background: rgba(var(--cb-grid-rgb), .22); color: var(--cb-cream); }
.cb-family:active { transform: scale(.97); }
.cb-family.is-selected {
  background: rgba(var(--cb-grid-rgb), .28);
  border-color: rgba(var(--cb-accent-rgb), .9);
  color: var(--cb-cream);
  box-shadow: inset 0 0 0 1px rgba(var(--cb-accent-rgb), .38);
}
.cb-family-glyph { width: 22px; height: 22px; color: var(--cb-gold); opacity: .92; }
.cb-family-glyph svg { width: 22px; height: 22px; }
.cb-family-name { font-size: 12px; font-weight: 650; line-height: 1.15; text-align: center; }
.cb-family-star { position: absolute; top: 4px; right: 6px; font-size: 11px; color: var(--cb-gold); }
.cb-empty {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: center;
  padding: 22px 16px;
  margin: 6px 0;
  border-radius: 16px;
  border: 1px dashed rgba(var(--cb-border-rgb), .72);
  background: rgba(var(--cb-surface-rgb), .38);
  text-align: center;
}
.cb-empty strong { font-size: 15px; color: var(--cb-cream); }
.cb-empty span { font-size: 12.5px; color: var(--cb-dots); opacity: .85; }
.cb-picker-section { margin-top: 4px; }
.cb-pill-row { display: grid; gap: 7px; }
.cb-cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.cb-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.cb-landscape-row { display: flex; align-items: center; gap: 10px; }
.cb-swatch {
  width: 46px;
  height: 44px;
  flex: 0 0 auto;
  border-radius: 12px;
  background: linear-gradient(160deg, var(--sw-ground, var(--cb-ground)) 0%, var(--sw-ground, var(--cb-ground)) 42%, var(--sw-grid, var(--cb-grid)) 70%, var(--sw-dots, var(--cb-dots)) 130%);
  border: 1px solid rgba(var(--cb-border-rgb), .8);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .06);
}
.cb-select {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 44px;
  padding: 0 34px 0 12px;
  border-radius: 14px;
  background-color: rgba(var(--cb-surface-rgb), .86);
  background-image: linear-gradient(45deg, transparent 50%, var(--cb-gold) 50%), linear-gradient(135deg, var(--cb-gold) 50%, transparent 50%);
  background-position: calc(100% - 17px) 19px, calc(100% - 12px) 19px;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
  border: 1px solid rgba(var(--cb-border-rgb), .78);
  color: var(--cb-cream);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  -webkit-appearance: none;
  appearance: none;
}
.cb-select option { background: #1b1319; color: #fff1d5; }
.cb-landscape-hint { margin: 6px 2px 0; font-size: 12px; color: var(--cb-dots); opacity: .82; }
.cb-play-btn { width: 100%; min-height: 52px; margin-top: 16px; font-size: 16px; border-radius: 18px; }

/* ---------------- settings ---------------- */
.cb-sliders { display: flex; flex-direction: column; gap: 2px; }
.cb-slider-row { display: flex; flex-direction: column; gap: 0; }
.cb-slider-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; line-height: 1.2; }
.cb-slider-head label { font-size: 14px; font-weight: 600; color: var(--cb-cream); }
.cb-slider-value { font-size: 13px; font-weight: 700; color: var(--cb-gold); font-variant-numeric: tabular-nums; }
.cb-slider-value.is-zero { color: var(--cb-gray); }
.cb-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 44px;
  margin: 0;
  padding: 0;
  border-radius: 14px;
  background: transparent;
  cursor: pointer;
  touch-action: pan-y;
}
.cb-range::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--cb-mint) 0%, var(--cb-mint) var(--cb-fill, 50%), rgba(var(--cb-grid-rgb), .55) var(--cb-fill, 50%), rgba(var(--cb-grid-rgb), .55) 100%);
}
.cb-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 22px;
  height: 22px;
  margin-top: -8px;
  border-radius: 50%;
  background: var(--cb-cream);
  border: 2px solid var(--cb-ground);
  box-shadow: 0 2px 8px rgba(0, 0, 0, .42);
}
.cb-range::-moz-range-track { height: 6px; border-radius: 3px; background: rgba(var(--cb-grid-rgb), .55); }
.cb-range::-moz-range-progress { height: 6px; border-radius: 3px; background: var(--cb-mint); }
.cb-range::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--cb-cream);
  border: 2px solid var(--cb-ground);
  box-shadow: 0 2px 8px rgba(0, 0, 0, .42);
}
.cb-style-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 4px;
}
.cb-segmented {
  display: inline-flex;
  padding: 3px;
  gap: 3px;
  border-radius: 15px;
  background: rgba(var(--cb-ground-rgb), .72);
  border: 1px solid rgba(var(--cb-border-rgb), .62);
}
.cb-seg {
  min-height: 38px;
  padding: 0 12px;
  border-radius: 11px;
  font-size: 13px;
  font-weight: 650;
  color: var(--cb-dots);
  transition: background-color .15s ease, color .15s ease;
}
.cb-seg:hover { background: rgba(var(--cb-grid-rgb), .22); color: var(--cb-cream); }
.cb-seg.is-active {
  background: linear-gradient(180deg, rgba(var(--cb-accent-rgb), .95), var(--cb-gold));
  color: var(--cb-ink);
  font-weight: 750;
}
.cb-preview-btn {
  min-height: 44px;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 14px;
  background: rgba(var(--cb-surface-rgb), .86);
  border: 1px solid rgba(var(--cb-border-rgb), .78);
  color: var(--cb-gold);
  font-size: 13px;
  font-weight: 700;
  transition: background-color .15s ease, transform .12s ease;
}
.cb-preview-btn:hover { background: rgba(var(--cb-grid-rgb), .26); }
.cb-preview-btn:active { transform: scale(.97); }
.cb-preview-btn.is-playing { background: rgba(121, 230, 211, .18); border-color: rgba(121, 230, 211, .6); color: var(--cb-mint); }
.cb-preview-btn:disabled { opacity: .4; filter: saturate(.5); }
.cb-muted-hint { margin-top: 6px; font-size: 12px; color: var(--cb-dots); opacity: .82; }
.cb-choice-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 6px;
  padding: 4px 10px;
  border-radius: 14px;
  background: rgba(var(--cb-surface-rgb), .5);
  border: 1px solid rgba(var(--cb-border-rgb), .55);
}
.cb-choice-label { font-size: 14px; font-weight: 600; color: var(--cb-cream); }
.cb-toggles { display: flex; flex-direction: column; gap: 2px; }
.cb-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 46px;
  padding: 0 2px;
}
.cb-toggle-label { font-size: 14.5px; font-weight: 600; color: var(--cb-cream); }
.cb-sync { display: flex; flex-direction: column; gap: 8px; margin-bottom: 4px; }
.cb-sync-row { display: flex; gap: 8px; align-items: center; }
.cb-sync-input {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 12px;
  border: 1px solid rgba(var(--cb-border-rgb), .75);
  background: rgba(var(--cb-surface-rgb), .72);
  color: var(--cb-cream);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: .02em;
  user-select: text;
  -webkit-user-select: text;
}
.cb-sync-input:focus-visible { outline: 2px solid var(--cb-mint); outline-offset: 1px; }
.cb-sync-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.cb-sync-actions .cb-btn { flex: 1 1 auto; min-height: 40px; font-size: 13.5px; padding: 0 12px; }
.cb-sync-code {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 12px;
  background: rgba(var(--cb-surface-rgb), .6);
  border: 1px solid rgba(var(--cb-border-rgb), .65);
  font-size: 14px;
  font-weight: 700;
  color: var(--cb-mint);
  user-select: text;
  -webkit-user-select: text;
}
.cb-sync-status { font-size: 12.5px; color: var(--cb-dots); opacity: .9; line-height: 1.35; }
.cb-sync-status.is-error { color: #ffb3a7; opacity: 1; }
.cb-sync-status.is-synced { color: var(--cb-mint); opacity: .95; }
.cb-switch {
  position: relative;
  width: 56px;
  height: 44px;
  min-width: 56px;
  min-height: 44px;
  flex: 0 0 auto;
  border-radius: 22px;
}
.cb-switch::before {
  content: "";
  position: absolute;
  left: 3px;
  top: 8px;
  width: 50px;
  height: 28px;
  border-radius: 14px;
  background: rgba(var(--cb-border-rgb), .85);
  transition: background-color .18s ease;
}
.cb-switch-knob {
  position: absolute;
  left: 13px;
  top: 13px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--cb-gray);
  transition: transform .18s ease, background-color .18s ease;
}
.cb-switch.is-on::before { background: var(--cb-gold); }
.cb-switch.is-on .cb-switch-knob { transform: translateX(20px); background: var(--cb-ink); }
.cb-keyboard-hint { margin: 2px 0 8px; text-align: center; font-size: 12px; color: var(--cb-dots); opacity: .72; }
.cb-done-btn { width: 100%; min-height: 48px; margin-top: 4px; border-radius: 17px; font-size: 15px; }

/* ---------------- keepsakes ---------------- */
.cb-keepsake-list { display: flex; flex-direction: column; gap: 9px; margin-top: 4px; }
.cb-keepsake {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 6px 6px 8px;
  border-radius: 17px;
  background: linear-gradient(135deg, var(--card-ground, var(--cb-surface)), rgba(var(--cb-ground-rgb), .86));
  border: 1px solid rgba(var(--cb-border-rgb), .78);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .05);
}
.cb-keepsake-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 58px;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 4px 6px;
  border-radius: 13px;
  text-align: left;
}
.cb-keepsake-main:hover { background: rgba(255, 255, 255, .06); }
.cb-keepsake-play { width: 24px; height: 24px; display: grid; place-items: center; color: var(--cb-gold); flex: 0 0 auto; }
.cb-keepsake-play svg { width: 16px; height: 16px; }
.cb-keepsake-copy { display: flex; flex-direction: column; min-width: 0; }
.cb-keepsake-copy strong { font-size: 15px; font-weight: 650; color: var(--cb-cream); }
.cb-keepsake-copy small { font-size: 12px; color: var(--card-dots, var(--cb-dots)); opacity: .88; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-keepsake-del {
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--cb-gray);
  font-size: 22px;
  line-height: 1;
  transition: background-color .15s ease, color .15s ease;
}
.cb-keepsake-del:hover { background: rgba(255, 130, 121, .18); color: var(--cb-red); }
.cb-keepsake-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
}
.cb-keepsake-pager .cb-btn { flex: 1 1 0; }
.cb-page-dot { font-size: 12px; color: var(--cb-dots); font-variant-numeric: tabular-nums; }
.cb-keepsake-hint { margin-top: 12px; text-align: center; font-size: 12.5px; color: var(--cb-dots); opacity: .78; }

/* ---------------- rules ---------------- */
.cb-rule-hero {
  margin: 4px 0 12px;
  padding: 10px;
  border-radius: 18px;
  background: rgba(var(--cb-surface-rgb), .56);
  border: 1px solid rgba(var(--cb-border-rgb), .58);
}
.cb-rule-hero svg { width: 100%; height: auto; }
.cb-rule-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 9px; }
.cb-rule-list li { font-size: 13.5px; line-height: 1.42; color: var(--cb-cream); }
.cb-rule-list li strong { color: var(--cb-gold); font-weight: 700; }
.cb-rule-list li u { text-decoration-color: var(--cb-mint); text-underline-offset: 3px; }
.cb-rule-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  margin-right: 3px;
  color: var(--cb-mint);
  font-weight: 700;
}
.cb-rule-icon.eclipse { text-decoration: underline; text-underline-offset: 3px; }
.cb-rule-icon.fixed { color: var(--cb-gold); }
.cb-controls-grid { display: grid; gap: 8px; }
.cb-controls-grid > div {
  padding: 9px 11px;
  border-radius: 13px;
  background: rgba(var(--cb-surface-rgb), .48);
  border: 1px solid rgba(var(--cb-border-rgb), .48);
}
.cb-controls-grid strong { display: block; margin-bottom: 2px; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; color: var(--cb-gold); }
.cb-controls-grid span { font-size: 12.5px; line-height: 1.4; color: var(--cb-dots); }
.cb-rule-note { margin: 12px 2px 4px; font-size: 12px; line-height: 1.4; color: var(--cb-dots); opacity: .8; }

/* ---------------- reset ---------------- */
.cb-reset { padding: 14px 4px 4px; text-align: center; }
.cb-reset-text { margin: 0; font-size: 16px; font-weight: 600; color: var(--cb-cream); }
.cb-reset-sub { margin: 7px 0 20px; font-size: 14px; color: var(--cb-gray); }
.cb-dialog-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.cb-dialog-actions .cb-btn { min-height: 50px; }

/* ---------------- reduced motion ---------------- */
.cb-ui.no-motion *,
.cb-ui.no-motion *::before,
.cb-ui.no-motion *::after {
  animation-duration: .001ms !important;
  transition-duration: .001ms !important;
}
@media (prefers-reduced-motion: reduce) {
  .cb-ui *, .cb-ui *::before, .cb-ui *::after {
    animation-duration: .001ms !important;
    transition-duration: .001ms !important;
  }
}

/* ---------------- small screens ---------------- */
@media (max-width: 420px) {
  .cb-toolbar { gap: 2px; padding: 4px 6px; }
  .cb-tool-btn { width: 44px; height: 44px; }
  .cb-compact-title { max-width: 80px; }
  .cb-panel { padding: 12px 14px 18px; border-radius: 22px; }
  .cb-banner { height: 126px; }
  .cb-banner-title { font-size: 22px; }
  .cb-mode-grid { gap: 6px; }
  .cb-mode-card { padding: 9px 8px; min-height: 112px; }
  .cb-preview-art { width: 104px; min-width: 104px; height: 102px; }
  .cb-family-grid { gap: 6px; }
  .cb-seg { padding: 0 9px; font-size: 12.5px; }
  .cb-btn { padding: 0 11px; font-size: 13px; }
  .cb-finish-actions { gap: 6px; }
  .cb-shortcuts { display: none; }
}
@media (max-height: 620px) {
  .cb-panel { max-height: calc(100dvh - 12px); padding-top: 10px; }
  .cb-banner { height: 104px; }
  .cb-banner-title { font-size: 20px; }
  .cb-menu-brand { padding-bottom: 6px; }
  .cb-shortcuts { display: none; }
}
`;

function hasTouch() {
  return typeof matchMedia === "function" && matchMedia("(any-pointer: coarse)").matches;
}

/** Only the Android app provides tap feedback. */
function hasHaptics() {
  return typeof window !== "undefined" && typeof window.ChimeboundNative?.haptic === "function";
}

export class ChimeboundUI {
  /**
   * @param {{
   *   root?: Element|string,
   *   storage?: ChimeboundStorage,
   *   handlers?: object,
   *   artForScene?: (scene:number)=>string|null,
   *   art?: string|string[]|Record<number,string>,
   *   now?: () => Date,
   *   keyboard?: boolean,
   *   document?: Document,
   * }} [options]
   */
  constructor(options = {}) {
    this.options = options;
    this.doc = options.document || (typeof document !== "undefined" ? document : null);
    this.storage = options.storage || new ChimeboundStorage();
    this.handlers = options.handlers || {};
    this.root = null;
    this.host = null;
    this.panel = null;
    this.zen = false;
    this.preview = null;
    this.palette = null;
    this._mounted = false;
    this._previewToken = 0;
    this._keepsakePage = 0;
    this._musicPreviewPlaying = false;
    this._idle = false;
    this._idleTimer = null;
    this._lastIdleReset = 0;
    this._noticeText = "";
    this._noticeTimer = null;
    this._returnFocus = null;
    this._lastRenderedPanel = null;
    this._menuSig = null;
    this._settingsSig = null;
    this._keepsakeSig = null;
    this._bound = null;
    this.state = {
      ready: true,
      mode: this.storage.getMode(),
      level: this.storage.getLevel(),
      wins: this.storage.getWins(),
      scene: 0,
      pattern: 0,
      variant: 0,
      size: 0,
      rule: 0,
      difficulty: 0,
      seed: null,
      original: false,
      solved: false,
      undoLen: 0,
      redoLen: 0,
      atHome: true,
      compactCaption: false,
      hints: 0,
      sides: null,
      viewingKeepsake: null,
      zen: false,
    };
    this.picker = {
      pattern: 9,
      variant: 0,
      size: 1,
      rule: 0,
      difficulty: 0,
      automatic: true,
      scene: THEMES[9][0],
      filter: "all",
    };
    this._initPicker();
    if (options.root) this.mount(options.root);
  }

  static injectStyles(doc = typeof document !== "undefined" ? document : null) {
    if (!doc) return null;
    let style = doc.getElementById("chimebound-ui-styles");
    if (!style) {
      style = doc.createElement("style");
      style.id = "chimebound-ui-styles";
      style.setAttribute("data-chimebound", "ui");
      (doc.head || doc.documentElement).appendChild(style);
    }
    style.textContent = UI_STYLES;
    return style;
  }

  mount(target) {
    const doc = this.doc || (target && target.ownerDocument) || (typeof document !== "undefined" ? document : null);
    if (!doc) throw new Error("ChimeboundUI requires a DOM document");
    this.doc = doc;
    const host = typeof target === "string" ? doc.querySelector(target) : target || this.options.root || doc.body;
    if (!host) throw new Error("ChimeboundUI mount target not found");
    ChimeboundUI.injectStyles(doc);
    try {
      const view = doc.defaultView;
      const computed = view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(host) : null;
      if (computed && computed.position === "static") host.style.position = "relative";
    } catch {
      // ignore
    }
    const root = doc.createElement("div");
    root.className = "cb-ui";
    root.setAttribute("data-testid", "chimebound-ui");
    if (host === doc.body || host === doc.documentElement) root.style.position = "fixed";
    root.innerHTML = SHELL_HTML;
    host.appendChild(root);
    this.root = root;
    this.host = host;
    this.toolbarEl = root.querySelector('[data-testid="toolbar"]');
    this.btnUndo = root.querySelector('[data-testid="btn-undo"]');
    this.btnRedo = root.querySelector('[data-testid="btn-redo"]');
    this.btnZoom = root.querySelector('[data-testid="btn-zoom"]');
    this.compactEl = root.querySelector('[data-testid="compact-title"]');
    this.compactLevelEl = root.querySelector('[data-testid="compact-level"]');
    this.compactSceneEl = root.querySelector('[data-testid="compact-scene"]');
    this.zenHandleEl = root.querySelector('[data-testid="zen-handle"]');
    this.finishBarEl = root.querySelector('[data-testid="finish-bar"]');
    this.finishSummaryEl = root.querySelector('[data-testid="finish-summary"]');
    this.finishNextLabelEl = root.querySelector('[data-testid="finish-next-label"]');
    this.finishKeepsakeBtn = root.querySelector('[data-testid="finish-keepsake"]');
    this.finishKeepsakeStarEl = root.querySelector('[data-testid="finish-keepsake-star"]');
    this.finishKeepsakeLabelEl = root.querySelector('[data-testid="finish-keepsake-label"]');
    this.finishMusicOffBtn = root.querySelector('[data-testid="finish-music-off"]');
    this.scrimEl = root.querySelector('[data-testid="scrim"]');
    this.panelWrapEl = root.querySelector('[data-testid="panel-wrap"]');
    this.panelEl = root.querySelector('[data-testid="panel"]');
    this.noticeEl = root.querySelector('[data-testid="notice"]');

    this._bound = {
      click: (e) => this._onClick(e),
      input: (e) => this._onInput(e),
      change: (e) => this._onChange(e),
      rootKey: (e) => this._onRootKeyDown(e),
      docKey: (e) => this._onDocKeyDown(e),
      activity: () => this.markInteracted(),
    };
    root.addEventListener("click", this._bound.click);
    root.addEventListener("input", this._bound.input);
    root.addEventListener("change", this._bound.change);
    root.addEventListener("keydown", this._bound.rootKey);
    doc.addEventListener("keydown", this._bound.docKey);
    doc.addEventListener("pointerdown", this._bound.activity, true);
    doc.addEventListener("pointermove", this._bound.activity, true);
    doc.addEventListener("wheel", this._bound.activity, { capture: true, passive: true });
    doc.addEventListener("touchstart", this._bound.activity, { capture: true, passive: true });

    this._mounted = true;
    this.applyPalette(this.state.scene);
    this.renderChrome();
    this.markInteracted(true);
    return this;
  }

  destroy() {
    if (!this._mounted) return;
    const root = this.root;
    const doc = this.doc;
    if (root && this._bound) {
      root.removeEventListener("click", this._bound.click);
      root.removeEventListener("input", this._bound.input);
      root.removeEventListener("change", this._bound.change);
      root.removeEventListener("keydown", this._bound.rootKey);
    }
    if (doc && this._bound) {
      doc.removeEventListener("keydown", this._bound.docKey);
      doc.removeEventListener("pointerdown", this._bound.activity, true);
      doc.removeEventListener("pointermove", this._bound.activity, true);
      doc.removeEventListener("wheel", this._bound.activity, true);
      doc.removeEventListener("touchstart", this._bound.activity, true);
    }
    if (this._idleTimer) clearTimeout(this._idleTimer);
    if (this._noticeTimer) clearTimeout(this._noticeTimer);
    if (root && root.parentNode) root.parentNode.removeChild(root);
    this.root = null;
    this.host = null;
    this._mounted = false;
  }

  // ------------------------------------------------------------- public API
  /** Merge application state and refresh chrome + any open panel. */
  update(patch = {}) {
    if (!patch || typeof patch !== "object") return this;
    if (patch.solved === undefined && typeof patch.won === "boolean") {
      patch = { ...patch, solved: patch.won };
    }
    if ("notice" in patch) {
      if (patch.notice) this.showNotice(patch.notice);
      else {
        this._noticeText = "";
        this.updateNoticeDom();
      }
    }
    Object.assign(this.state, patch);
    if (typeof patch.zen === "boolean") this.zen = patch.zen;
    if (typeof patch.musicPlaying === "boolean") this._musicPreviewPlaying = patch.musicPlaying;
    if (!this._mounted) return this;
    if (patch.palette !== undefined || patch.scene !== undefined) {
      this.applyPalette(patch.palette !== undefined ? patch.palette : this.state.scene);
    }
    this.renderChrome();
    if (this.panel) this.refreshPanel();
    return this;
  }

  /** Apply palette CSS custom properties from a scene index, ARGB array, or WASM sceneColors object. */
  applyPalette(source) {
    if (!this.root) return;
    const palette = resolvePalette(source);
    this.palette = palette;
    for (const key of ["ground", "grid", "dots", "panel", "surface", "border", "accent"]) {
      const hex = palette[key];
      const rgb = hexToRgb(hex);
      this.root.style.setProperty(`--cb-${key}`, hex);
      this.root.style.setProperty(`--cb-${key}-rgb`, `${rgb.r}, ${rgb.g}, ${rgb.b}`);
    }
  }

  /** Convenience alias: change the active landscape palette and refresh chrome. */
  setScene(scene) {
    const value = clamp(Number(scene) | 0, 0, SCENES.length - 1);
    this.state.scene = value;
    this.applyPalette(value);
    if (this._mounted) {
      this.renderChrome();
      if (this.panel) this.refreshPanel();
    }
    return this;
  }

  /** Convenience alias: apply an explicit palette (scene index, ARGB array or sceneColors object). */
  setPalette(palette) {
    this.applyPalette(palette);
    return this;
  }

  /** Supply an asynchronous/synchronous preview mesh for the New Puzzle browser. */
  setPreview(mesh, meta) {
    if (meta && typeof meta === "object") {
      if (meta.pattern != null && Number(meta.pattern) !== this.picker.pattern) return false;
      if (meta.variant != null && Number(meta.variant) !== this.picker.variant) return false;
      if (meta.size != null && Number(meta.size) !== this.picker.size) return false;
    }
    this.preview = normalizeMesh(mesh);
    if (this.panel === "custom") this._updatePreviewDom();
    return !!this.preview;
  }

  setZen(hidden, options = {}) {
    const next = !!hidden;
    if (this.zen === next) return;
    const wasZen = this.zen;
    this.zen = next;
    this.state.zen = next;
    if (next && this.panel) this.closePanel();
    if (options.notify !== false) {
      this.handlers.onZenChange?.(next);
      if (wasZen && !next) this.handlers.onRestoreControls?.();
    }
    this.renderChrome();
    this.markInteracted(true);
  }

  setMusicPreviewPlaying(playing) {
    this._musicPreviewPlaying = !!playing;
    this._refreshPreviewButtonDom();
  }

  openPanel(name, options = {}) {
    if (!this.root || !this.panelEl) return;
    if (this.panel === name) {
      this.refreshPanel();
      return;
    }
    if (this.panel === "settings" && this._musicPreviewPlaying) this.stopMusicPreview();
    if (this.panel === null) {
      const active = this.doc ? this.doc.activeElement : null;
      this._returnFocus = active && active !== this.doc.body ? active : null;
    }
    const previous = this.panel;
    this.panel = name;
    if (name === "custom" && previous !== "custom") this._initPicker();
    if (name === "keepsakes") this._keepsakePage = 0;
    if (name === "settings") this._musicPreviewPlaying = false;
    this.handlers.onPanelChange?.(name);
    this.renderChrome();
    this.renderPanel();
    if (name === "custom") this.requestPreview();
    let focusTarget = this.panelEl;
    if (options.focusAudio) {
      this.panelEl.scrollTop = 0;
      focusTarget = this.panelEl.querySelector('[data-testid="slider-master"]') || this.panelEl;
    }
    try {
      focusTarget.focus({ preventScroll: true });
    } catch {
      try { focusTarget.focus(); } catch { /* ignore */ }
    }
    this.markInteracted(true);
  }

  closePanel() {
    if (!this.panel) return;
    if (this._musicPreviewPlaying) this.stopMusicPreview();
    this.panel = null;
    this._lastRenderedPanel = null;
    if (this.panelWrapEl) {
      this.panelWrapEl.hidden = true;
      this.panelWrapEl.classList.remove("is-visible");
    }
    if (this.scrimEl) {
      this.scrimEl.hidden = true;
      this.scrimEl.classList.remove("is-visible");
    }
    if (this.panelEl) {
      this.panelEl.innerHTML = "";
      this.panelEl.removeAttribute("data-panel");
    }
    this.handlers.onPanelChange?.(null);
    this.renderChrome();
    if (this._returnFocus && this._returnFocus.isConnected && typeof this._returnFocus.focus === "function") {
      try { this._returnFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    this._returnFocus = null;
    this.markInteracted(true);
  }

  /** Original back() hierarchy: subpanels -> menu -> none -> zen -> zoom -> app. */
  back() {
    if (this.panel === "custom" || this.panel === "rules" || this.panel === "settings" || this.panel === "keepsakes" || this.panel === "reset") {
      this.openPanel("menu");
      return true;
    }
    if (this.panel) {
      this.closePanel();
      return true;
    }
    if (this.zen) {
      this.setZen(false);
      return true;
    }
    if (this.state.atHome === false) {
      this.handlers.onZoomToggle?.();
      return true;
    }
    return false;
  }

  showNotice(text, duration = 2600) {
    this._noticeText = text ? String(text) : "";
    if (this._noticeTimer) clearTimeout(this._noticeTimer);
    if (this._noticeText) {
      this._noticeTimer = setTimeout(() => {
        this._noticeText = "";
        this.updateNoticeDom();
      }, Math.max(300, duration));
    }
    this.updateNoticeDom();
  }

  markInteracted(force = false) {
    const now = Date.now();
    this._idle = false;
    if (!force && now - this._lastIdleReset < 120) return;
    this._lastIdleReset = now;
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => {
      this._idle = true;
      this.updateIdleClass();
    }, 4500);
    this.updateIdleClass();
  }

  /** Public keyboard handler if the host forwards keys itself (keyboard:false). */
  handleKeyDown(event) {
    this._onDocKeyDown(event);
  }

  // ------------------------------------------------------------ helpers
  nowDate() {
    const now = this.options.now;
    if (typeof now === "function") {
      const value = now();
      if (value instanceof Date) return value;
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) return date;
    }
    return new Date();
  }

  activeScene() {
    if (this.state.scene != null) return clamp(Number(this.state.scene) | 0, 0, 9);
    return clamp(this.storage.getInt("scene", 0), 0, 9);
  }

  puzzleLabel() {
    const s = this.state;
    if (s.puzzleLabel) return String(s.puzzleLabel);
    if (s.levelName) return String(s.levelName);
    if (s.viewingKeepsake) return "KEEPSAKE";
    const mode = s.mode != null ? Number(s.mode) | 0 : this.storage.getMode();
    if (mode === 0) return `LEVEL ${pad2(s.level != null ? Number(s.level) | 0 : this.storage.getLevel())}`;
    if (mode === 1) return "DAILY LOOP";
    return "FREE PLAY";
  }

  menuResumeLabel() {
    const s = this.state;
    if (s.viewingKeepsake) return "Resume keepsake";
    if (!s.solved) return "Resume puzzle";
    if (s.mode === 0) return "Next level";
    if (s.mode === 1) return "View daily loop";
    return "Another loop";
  }

  isFinishMuted() {
    return this.storage.isFinishMusicMuted();
  }

  getArtUrl(scene) {
    const s = this.state;
    if (typeof s.artUrl === "string" && s.artUrl) return s.artUrl;
    if (typeof s.art === "string" && s.art) return s.art;
    if (Array.isArray(s.art) && typeof s.art[scene] === "string") return s.art[scene];
    if (s.art && typeof s.art === "object" && typeof s.art[scene] === "string") return s.art[scene];
    if (typeof this.options.artForScene === "function") {
      try {
        const url = this.options.artForScene(scene);
        if (typeof url === "string" && url) return url;
      } catch {
        // ignore
      }
    }
    if (this.options.art) {
      if (typeof this.options.art === "string") return this.options.art;
      if (typeof this.options.art[scene] === "string") return this.options.art[scene];
    }
    return null;
  }

  getFreeSaveInfo() {
    if (this.state.freeSave && typeof this.state.freeSave === "object") return this.state.freeSave;
    const save = this.storage.getSave(2);
    if (!save) return null;
    return {
      seed: save.seed,
      seedText: save.seedText,
      pattern: save.pattern,
      variant: save.variant,
      size: save.size,
      rule: save.rule,
      difficulty: save.difficulty,
      scene: save.scene,
      moves: save.moves,
      won: save.won,
      credited: save.credited,
    };
  }

  currentKeepsake() {
    const s = this.state;
    if (s.viewingKeepsake) {
      const v = s.viewingKeepsake;
      const pattern = v.pattern != null ? Number(v.pattern) | 0 : Number(s.pattern) | 0;
      const variant = v.variant != null ? Number(v.variant) | 0 : Number(s.variant) | 0;
      const size = v.size != null ? Number(v.size) | 0 : Number(s.size) | 0;
      const rule = v.rule != null ? Number(v.rule) | 0 : Number(s.rule) | 0;
      const difficulty = v.difficulty != null ? Number(v.difficulty) | 0 : Number(s.difficulty) | 0;
      return {
        pattern,
        variant,
        size,
        rule,
        difficulty,
        seed: v.seed != null ? v.seed : s.seed != null ? s.seed : 0n,
        scene: this.activeScene(),
        style: this.storage.getStyle(),
        afterHours: this.storage.getAfterHours(),
        original: !!(v.original != null ? v.original : s.original),
      };
    }
    if (s.pattern == null) return null;
    const seed = s.seed != null ? s.seed : this.storage.getFreeParams().seed;
    return {
      pattern: Number(s.pattern) | 0,
      variant: Number(s.variant) | 0,
      size: Number(s.size) | 0,
      rule: Number(s.rule) | 0,
      difficulty: Number(s.difficulty) | 0,
      seed,
      scene: this.activeScene(),
      style: this.storage.getStyle(),
      afterHours: this.storage.getAfterHours(),
      original: !!s.original,
    };
  }

  _initPicker() {
    const st = this.storage;
    const pattern = clamp(st.getInt("pattern", 9), 0, PATTERNS.length - 1);
    const variant = clamp(st.getInt("variant", 0), 0, 2);
    const automatic = st.getAutoTheme();
    this.picker = {
      pattern,
      variant,
      size: clamp(st.getInt("size", 1), 0, 3),
      rule: clamp(st.getInt("rule", 0), 0, 2),
      difficulty: clamp(st.getInt("difficulty", 0), 0, 2),
      automatic,
      scene: automatic ? THEMES[pattern][variant] : clamp(st.getInt("scene", 0), 0, 9),
      filter: "all",
    };
    this.preview = null;
    this._previewToken++;
  }

  previewCellsText() {
    if (!this.preview || this.preview.faceCount == null || !Number.isFinite(this.preview.faceCount)) return "…";
    const count = Math.round(this.preview.faceCount);
    try {
      return `${count.toLocaleString("en-US")} cells`;
    } catch {
      return `${count} cells`;
    }
  }

  requestPreview() {
    const { pattern, variant, size } = this.picker;
    const token = ++this._previewToken;
    this.preview = null;
    this._updatePreviewDom();
    const fn = this.handlers.onRequestPreview;
    if (typeof fn !== "function") return;
    let result;
    try {
      result = fn(pattern, variant, size);
    } catch {
      return;
    }
    if (result && typeof result.then === "function") {
      result
        .then((mesh) => {
          if (token === this._previewToken) this.setPreview(mesh, { pattern, variant, size });
        })
        .catch(() => {});
    } else if (result && token === this._previewToken) {
      this.setPreview(result, { pattern, variant, size });
    }
  }

  // -------------------------------------------------------------- rendering
  renderChrome() {
    if (!this.root) return;
    const s = this.state;
    const root = this.root;
    const settings = this.storage.getSettings();
    const solved = !!s.solved;
    const zen = !!this.zen;
    const hasPanel = !!this.panel;
    const ready = s.ready !== false;

    root.classList.toggle("is-zen", zen);
    root.classList.toggle("has-panel", hasPanel);
    root.classList.toggle("is-solved", solved);
    root.classList.toggle("is-loading", !ready);
    root.classList.toggle("no-motion", !settings.motion);
    root.dataset.scene = String(this.activeScene());
    root.dataset.mode = String(s.mode != null ? Number(s.mode) | 0 : this.storage.getMode());

    const showToolbar = ready && !solved && !zen && !hasPanel;
    this.toolbarEl.classList.toggle("is-hidden", !showToolbar);
    this._setInert(this.toolbarEl, !showToolbar);
    this.toolbarEl.setAttribute("aria-hidden", showToolbar ? "false" : "true");

    if (this.btnUndo) this.btnUndo.disabled = !(Number(s.undoLen) > 0);
    if (this.btnRedo) this.btnRedo.disabled = !(Number(s.redoLen) > 0);

    const atHome = s.atHome !== false;
    if (this.btnZoom) {
      const label = atHome ? "Zoom in" : "Fit board";
      this.btnZoom.setAttribute("aria-label", label);
      this.btnZoom.setAttribute("title", label);
      const plus = this.btnZoom.querySelector("[data-zoom-plus]");
      const minus = this.btnZoom.querySelector("[data-zoom-minus]");
      if (plus) plus.style.display = atHome ? "" : "none";
      if (minus) minus.style.display = atHome ? "none" : "";
    }

    const showCompact = !!(s.compactCaption || (s.layout && s.layout.compactCaption)) && !solved;
    if (this.compactEl) {
      this.compactEl.classList.toggle("is-visible", showCompact);
      if (this.compactLevelEl) this.compactLevelEl.textContent = this.puzzleLabel();
      if (this.compactSceneEl) this.compactSceneEl.textContent = SCENES[this.activeScene()] || "";
    }

    const showFinish = ready && solved && !zen && !hasPanel;
    if (this.finishBarEl) {
      this.finishBarEl.hidden = !showFinish;
      this._setInert(this.finishBarEl, !showFinish);
      if (showFinish) this.renderFinishBar();
    }

    const showHandle = ready && zen && !hasPanel;
    if (this.zenHandleEl) {
      this.zenHandleEl.classList.toggle("is-visible", showHandle);
      this.zenHandleEl.tabIndex = showHandle ? 0 : -1;
      this.zenHandleEl.setAttribute("aria-hidden", showHandle ? "false" : "true");
    }

    this.updateNoticeDom();
    this.updateIdleClass();
  }

  _setInert(el, inert) {
    if (!el) return;
    if (inert) {
      el.setAttribute("inert", "");
      try { el.inert = true; } catch { /* ignore */ }
    } else {
      el.removeAttribute("inert");
      try { el.inert = false; } catch { /* ignore */ }
    }
  }

  renderFinishBar() {
    if (!this.finishBarEl) return;
    const s = this.state;
    const hints = s.hints != null ? Number(s.hints) | 0 : 0;
    const sides = s.sides != null && Number.isFinite(Number(s.sides)) ? Number(s.sides) | 0 : null;
    let summary;
    if (s.viewingKeepsake) {
      const pattern = PATTERNS[s.pattern] || "";
      summary = `${pattern}${sides != null ? ` · ${sides} sides` : ""} · Tap loop to play`;
    } else {
      const hintText = hints === 0 ? "No hints" : hints === 1 ? "1 hint" : `${hints} hints`;
      summary = `Loop complete${sides != null ? ` · ${sides} sides` : ""} · ${hintText}`;
    }
    if (this.finishSummaryEl) this.finishSummaryEl.textContent = summary;
    const nextLabel = s.viewingKeepsake
      ? "Play again"
      : s.mode === 0
        ? "Next level"
        : s.mode === 1
          ? "Journey"
          : "Another loop";
    if (this.finishNextLabelEl) this.finishNextLabelEl.textContent = nextLabel;
    const nextBtn = this.finishBarEl.querySelector('[data-testid="finish-next"]');
    if (nextBtn) nextBtn.setAttribute("aria-label", `Next puzzle: ${nextLabel}`);

    const keepsake = this.currentKeepsake();
    const saved = keepsake ? this.storage.isKeepsake(keepsake) : false;
    if (this.finishKeepsakeBtn) {
      this.finishKeepsakeBtn.setAttribute("aria-pressed", saved ? "true" : "false");
      this.finishKeepsakeBtn.setAttribute("aria-label", saved ? "Remove keepsake" : "Save keepsake");
      this.finishKeepsakeBtn.classList.toggle("is-saved", saved);
    }
    if (this.finishKeepsakeStarEl) this.finishKeepsakeStarEl.textContent = saved ? "★" : "☆";
    if (this.finishKeepsakeLabelEl) this.finishKeepsakeLabelEl.textContent = saved ? "Saved" : "Save keepsake";
    if (this.finishMusicOffBtn) this.finishMusicOffBtn.hidden = !this.isFinishMuted();
  }

  updateNoticeDom() {
    if (!this.noticeEl) return;
    const text = this._noticeText || "";
    this.noticeEl.textContent = text;
    this.noticeEl.classList.toggle("is-visible", !!text);
  }

  updateIdleClass() {
    if (!this.toolbarEl) return;
    const s = this.state;
    const idle = s.idle === true || (s.idle == null && this._idle);
    this.toolbarEl.classList.toggle("is-idle", idle && !this.panel && !this.zen && !s.solved);
  }

  panelTitle(panel) {
    switch (panel) {
      case "menu": return "Menu";
      case "custom": return "New puzzle";
      case "rules": return "How to play";
      case "settings": return "Settings";
      case "keepsakes": return "Keepsakes";
      case "reset": return "Clear the board?";
      default: return "Chimebound";
    }
  }

  panelHeaderHtml(title, options = {}) {
    const back = options.back !== false;
    return `<header class="cb-panel-head">
      ${back
        ? `<button type="button" class="cb-icon-btn cb-panel-back" data-action="panel-back" data-testid="panel-back" aria-label="Back" title="Back">${ICONS.back}</button>`
        : `<span class="cb-head-spacer" aria-hidden="true"></span>`}
      <h2 class="cb-panel-title">${esc(title)}</h2>
      <button type="button" class="cb-icon-btn cb-panel-close" data-action="panel-close" data-testid="panel-close" aria-label="Close" title="Close">${ICONS.close}</button>
    </header>`;
  }

  menuHeaderHtml() {
    return `<header class="cb-panel-head cb-menu-head">
      <span class="cb-head-spacer" aria-hidden="true"></span>
      <button type="button" class="cb-icon-btn cb-panel-close" data-action="panel-close" data-testid="panel-close" aria-label="Close menu" title="Close menu">${ICONS.close}</button>
    </header>`;
  }

  buildPanelHtml(panel) {
    switch (panel) {
      case "menu":
        return this.menuHeaderHtml() + this.menuBodyHtml();
      case "custom":
        return this.panelHeaderHtml("New puzzle") + this.customBodyHtml();
      case "rules":
        return this.panelHeaderHtml("How to play") + this.rulesBodyHtml();
      case "settings":
        return this.panelHeaderHtml("Settings") + this.settingsBodyHtml();
      case "keepsakes":
        return this.panelHeaderHtml("Keepsakes") + this.keepsakesBodyHtml();
      case "reset":
        return this.panelHeaderHtml("Clear the board?") + this.resetBodyHtml();
      default:
        return "";
    }
  }

  renderPanel() {
    if (!this.root || !this.panelEl) return;
    if (!this.panel) {
      if (this.panelWrapEl) this.panelWrapEl.hidden = true;
      if (this.scrimEl) this.scrimEl.hidden = true;
      this.root.classList.remove("has-panel");
      return;
    }
    const samePanel = this._lastRenderedPanel === this.panel;
    const scrollTop = samePanel ? this.panelEl.scrollTop : 0;
    const active = this.doc ? this.doc.activeElement : null;
    const focusId = active && this.panelEl.contains(active) ? active.getAttribute("data-testid") : null;
    this.panelEl.innerHTML = this.buildPanelHtml(this.panel);
    this.panelEl.dataset.panel = this.panel;
    this.panelEl.setAttribute("data-testid", "panel-" + this.panel);
    this.panelEl.setAttribute("aria-label", this.panelTitle(this.panel));
    this.panelWrapEl.hidden = false;
    this.scrimEl.hidden = false;
    this.panelWrapEl.classList.add("is-visible");
    this.scrimEl.classList.add("is-visible");
    this.root.classList.add("has-panel");
    this.panelEl.scrollTop = scrollTop;
    this._lastRenderedPanel = this.panel;
    if (this.panel === "custom") this._updatePreviewDom();
    if (this.panel === "settings") this._refreshSettingsDom();
    if (focusId) {
      const safe = focusId.replace(/["\\]/g, "\\$&");
      const next = this.panelEl.querySelector(`[data-testid="${safe}"]`);
      if (next && typeof next.focus === "function") {
        try { next.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    }
    this._capturePanelSignature();
    this.renderChrome();
  }

  _capturePanelSignature() {
    if (this.panel === "menu") this._menuSig = this.menuSignature();
    else if (this.panel === "settings") this._settingsSig = JSON.stringify([this.activeScene() === 6]);
    else if (this.panel === "keepsakes") {
      this._keepsakeSig = JSON.stringify([this._keepsakePage, this.storage.getKeepsakes().map(keepsakeId)]);
    }
  }

  refreshPanel() {
    if (!this.panel || !this.panelEl) return;
    if (this.panel === "menu") {
      if (this.menuSignature() !== this._menuSig) this.renderPanel();
    } else if (this.panel === "custom") {
      this._refreshCustomDom();
    } else if (this.panel === "settings") {
      const sig = JSON.stringify([this.activeScene() === 6]);
      if (sig !== this._settingsSig) this.renderPanel();
      else this._refreshSettingsDom();
    } else if (this.panel === "keepsakes") {
      const sig = JSON.stringify([this._keepsakePage, this.storage.getKeepsakes().map(keepsakeId)]);
      if (sig !== this._keepsakeSig) this.renderPanel();
    }
  }

  menuSignature() {
    const s = this.state;
    const today = this.storage.localEpochDay(this.nowDate());
    const daily = this.storage.getDailyState(today);
    const free = this.getFreeSaveInfo();
    return JSON.stringify([
      s.mode, s.level, s.wins, !!s.solved, s.viewingKeepsake ? 1 : 0,
      s.pattern, s.variant, s.rule, s.scene, s.size, s.difficulty,
      s.dailySolved != null ? !!s.dailySolved : daily.solved,
      s.dailyInProgress != null ? !!s.dailyInProgress : daily.inProgress,
      s.hasFreeSave != null ? !!s.hasFreeSave : !!free,
      free ? `${free.seedText}:${free.pattern}:${free.credited ? 1 : 0}:${free.won ? 1 : 0}` : "",
      this.storage.getKeepsakes().length,
      today,
    ]);
  }

  // --------------------------------------------------------------- panels
  menuBodyHtml() {
    const s = this.state;
    const st = this.storage;
    const scene = this.activeScene();
    const pattern = s.pattern != null ? Number(s.pattern) | 0 : st.getInt("pattern", 0);
    const rule = s.rule != null ? Number(s.rule) | 0 : 0;
    const mode = s.mode != null ? Number(s.mode) | 0 : st.getMode();
    const level = s.level != null ? Number(s.level) | 0 : st.getLevel();
    const wins = s.wins != null ? Number(s.wins) | 0 : st.getWins();
    const solved = !!s.solved;
    const viewing = !!s.viewingKeepsake;
    const today = st.localEpochDay(this.nowDate());
    const dailyState = st.getDailyState(today);
    const dailySolved = s.dailySolved != null ? !!s.dailySolved : dailyState.solved;
    const dailyInProgress = s.dailyInProgress != null ? !!s.dailyInProgress : dailyState.inProgress;
    const dateText = formatLocalDate(this.nowDate());
    const keepsakes = st.getKeepsakes();
    const free = this.getFreeSaveInfo();
    const hasFree = s.hasFreeSave != null ? !!s.hasFreeSave : !!free;
    const winsText = `${wins} loop${wins === 1 ? "" : "s"} completed`;
    const sceneName = SCENES[scene] || SCENES[0];
    const patternName = PATTERNS[pattern] || PATTERNS[0];
    const ruleSuffix = rule > 0 ? ` · ${RULES[rule] || ""}` : "";
    const modeLabel = viewing ? "Keepsake" : mode === 0 ? "Journey" : mode === 1 ? "Daily loop" : "Free play";
    const bannerLabel = this.puzzleLabel();
    const resumeLabel = this.menuResumeLabel();
    let context;
    if (viewing) context = `Keepsake · ${patternName}${ruleSuffix}`;
    else if (mode === 0) context = `Journey · Level ${solved ? level + 1 : level} · ${patternName}${ruleSuffix}`;
    else if (mode === 1) context = `Daily loop · ${dateText} · ${patternName}${ruleSuffix}`;
    else context = `Free play · ${patternName}${ruleSuffix}`;
    const artUrl = this.getArtUrl(scene);
    const pal = scenePalette(scene);
    const dailyBadge = dailySolved ? "Solved" : "Unsolved";
    const dailySub = dailySolved ? "Completed today" : dailyInProgress ? "Continue today’s puzzle" : "Today’s puzzle";
    const freeAction = free ? (free.credited || free.won ? "Completed" : "In progress") : "";
    const freePattern = free ? PATTERNS[free.pattern] || "" : "";
    const keepsakeText = keepsakes.length === 1 ? "1 saved melody" : `${keepsakes.length} saved melodies`;
    const bannerArt = artUrl
      ? `<img class="cb-banner-art" src="${esc(artUrl)}" alt="" draggable="false">`
      : `<div class="cb-banner-art cb-banner-fallback" aria-hidden="true">${bannerMotifSvg()}</div>`;
    return `<div class="cb-menu" data-testid="menu-body">
      <div class="cb-banner" data-testid="menu-banner" style="--banner-ground:${hexColor(pal.ground)};--banner-grid:${hexColor(pal.grid)};--banner-dots:${hexColor(pal.dots)}">
        ${bannerArt}
        <div class="cb-banner-shade" aria-hidden="true"></div>
        <div class="cb-banner-copy">
          <span class="cb-cap cb-banner-label">${esc(bannerLabel)}</span>
          <span class="cb-banner-title">${esc(sceneName)}</span>
          <span class="cb-banner-sub">${esc(`${modeLabel} · ${patternName}${ruleSuffix}`)}</span>
        </div>
      </div>
      <div class="cb-menu-brand">
        <h2 class="cb-brand">Chimebound</h2>
        <span class="cb-wins" data-testid="menu-wins">${esc(winsText)}</span>
      </div>
      <div class="cb-current-card">
        <button type="button" class="cb-btn cb-btn-primary cb-resume-btn" data-action="menu-resume" data-testid="menu-resume" aria-label="${esc(resumeLabel)}">
          <span class="cb-play-glyph" aria-hidden="true">${ICONS.play}</span>
          <span class="cb-resume-copy"><strong>${esc(resumeLabel)}</strong><small>${esc(context)}</small></span>
        </button>
        <button type="button" class="cb-btn cb-btn-secondary cb-restart-btn" data-action="menu-restart" data-testid="menu-restart" aria-label="Restart board">
          ${ICONS.restart}<span>Restart board</span>
        </button>
      </div>
      <div class="cb-section-head"><span class="cb-cap">Modes</span><span class="cb-rule-line"></span></div>
      <div class="cb-mode-grid">
        <button type="button" class="cb-mode-card${mode === 0 && !viewing ? " is-active" : ""}" data-action="mode-journey" data-testid="mode-journey" aria-label="Journey, level ${level}, ${esc(winsText)}">
          <span class="cb-mode-icon" aria-hidden="true">${ICONS.journey}</span>
          <strong>Journey</strong>
          <span class="cb-mode-detail">Level ${level}</span>
          <span class="cb-mode-sub">${esc(winsText)}</span>
        </button>
        <button type="button" class="cb-mode-card${mode === 1 && !viewing ? " is-active" : ""}" data-action="mode-daily" data-testid="mode-daily" aria-label="Daily puzzle, ${esc(dateText)}, ${esc(dailyBadge)}">
          <span class="cb-mode-icon" aria-hidden="true">${ICONS.daily}</span>
          <strong>Daily puzzle</strong>
          <span class="cb-mode-detail">${esc(dateText)}</span>
          <span class="cb-badge${dailySolved ? " is-solved" : ""}" data-testid="daily-badge">${esc(dailyBadge)}</span>
          <span class="cb-mode-sub">${esc(dailySub)}</span>
        </button>
        <button type="button" class="cb-mode-card${mode === 2 && !viewing ? " is-active" : ""}" data-action="mode-new" data-testid="mode-new" aria-label="New puzzle, free play">
          <span class="cb-mode-icon" aria-hidden="true">${ICONS.newPuzzle}</span>
          <strong>New puzzle</strong>
          <span class="cb-mode-detail">Free play</span>
          <span class="cb-mode-sub">Shape, size &amp; rules</span>
        </button>
      </div>
      ${hasFree && (mode !== 2 || viewing) ? `<button type="button" class="cb-row-link" data-action="mode-free-continue" data-testid="mode-free-continue" aria-label="Continue free play, ${esc(freeAction)} ${esc(freePattern)}">
        <span class="cb-row-icon" aria-hidden="true">${ICONS.free}</span>
        <span class="cb-row-copy"><strong>Continue free play</strong><small>${esc(`${freeAction} · ${freePattern}`)}</small></span>
        <span class="cb-row-arrow" aria-hidden="true">›</span>
      </button>` : ""}
      ${keepsakes.length > 0 ? `<button type="button" class="cb-row-link" data-action="menu-keepsakes" data-testid="menu-keepsakes" aria-label="Keepsakes, ${esc(keepsakeText)}">
        <span class="cb-row-icon cb-star" aria-hidden="true">★</span>
        <span class="cb-row-copy"><strong>Keepsakes</strong><small>${esc(keepsakeText)}</small></span>
        <span class="cb-row-arrow" aria-hidden="true">›</span>
      </button>` : ""}
      <div class="cb-menu-footer">
        <button type="button" class="cb-link-btn" data-action="menu-rules" data-testid="menu-rules">Rules</button>
        <span class="cb-dot-sep" aria-hidden="true">·</span>
        <button type="button" class="cb-link-btn" data-action="menu-settings" data-testid="menu-settings">Settings</button>
      </div>
      <div class="cb-shortcuts" aria-hidden="true">
        <span>M Menu · H Hint · Tab Controls · F11 Full screen</span>
        <span>Ctrl+Z Undo · Ctrl+Y Redo · Esc Back</span>
      </div>
      <div class="cb-menu-credit" data-testid="menu-credit">
        <span>© 2026 Jan Bureš</span>
        <span class="cb-dot-sep" aria-hidden="true">·</span>
        <a class="cb-credit-link" href="https://janbures.dev" target="_blank" rel="noopener noreferrer" data-testid="menu-website">janbures.dev</a>
        <span class="cb-dot-sep" aria-hidden="true">·</span>
        <a class="cb-credit-link" href="https://github.com/jan-bures/chimebound-blood" target="_blank" rel="noopener noreferrer" data-testid="menu-repo">GitHub</a>
      </div>
    </div>`;
  }

  customBodyHtml() {
    const p = this.picker;
    const fav = this.storage.isFavorite(p.pattern);
    const favorites = this.storage.getFavorites();
    const favSet = new Set(favorites.map((f) => f.pattern));
    const filter = p.filter;
    const families = [];
    for (let i = 0; i < PATTERNS.length; i++) {
      if (filter === "all" || favSet.has(i)) families.push(i);
    }
    const pal = scenePalette(p.scene);
    const familyHtml = families.map((i) => {
      const selected = i === p.pattern;
      const starred = favSet.has(i);
      return `<button type="button" class="cb-family${selected ? " is-selected" : ""}" data-action="family" data-pattern="${i}" data-testid="family-${i}" aria-pressed="${selected ? "true" : "false"}" aria-label="${esc(PATTERNS[i])}${starred ? ", favorite" : ""}">
        <span class="cb-family-glyph" aria-hidden="true">${familyGlyph(i)}</span>
        <span class="cb-family-name">${esc(PATTERNS[i])}</span>
        ${starred ? '<span class="cb-family-star" aria-hidden="true">★</span>' : ""}
      </button>`;
    }).join("");
    const wireHtml = this.preview ? meshToSvg(this.preview) : '<span class="cb-preview-wait" aria-hidden="true">…</span>';
    const landscapeOptions = `<option value="auto"${p.automatic ? " selected" : ""}>Automatic</option>` +
      SCENES.map((name, i) => `<option value="${i}"${!p.automatic && p.scene === i ? " selected" : ""}>${esc(name)}</option>`).join("");
    return `<div class="cb-picker" data-testid="custom-body">
      <div class="cb-preview-card" data-testid="preview-card">
        <div class="cb-preview-art" data-testid="preview-wireframe" style="--wire-ground:${hexColor(pal.ground)};--wire-grid:${hexColor(pal.grid)};--wire-dots:${hexColor(pal.dots)};--wire-accent:${hexColor(pal.accent)}">${wireHtml}</div>
        <div class="cb-preview-meta">
          <div class="cb-preview-title-row">
            <h3 data-testid="preview-name">${esc(PATTERNS[p.pattern])}</h3>
            <button type="button" class="cb-star-btn${fav ? " is-fav" : ""}" data-action="star" data-testid="favorite-star" aria-pressed="${fav ? "true" : "false"}" aria-label="${fav ? "Remove favorite" : "Add favorite"}" title="${fav ? "Remove favorite" : "Add favorite"}">${fav ? "★" : "☆"}</button>
          </div>
          <div class="cb-preview-variant" data-testid="preview-variant">${esc(VARIANTS[p.pattern][p.variant])}</div>
          <div class="cb-preview-cells" data-testid="preview-cells">${esc(this.previewCellsText())}</div>
          <div class="cb-preview-chips">
            <span class="cb-chip" data-preview-chip="size">${esc(SIZES[p.size])}</span>
            <span class="cb-chip" data-preview-chip="rule">${esc(RULES[p.rule])}</span>
            <span class="cb-chip" data-preview-chip="difficulty">${esc(DIFFICULTY[p.difficulty])}</span>
          </div>
        </div>
      </div>
      <div class="cb-filter-row" role="tablist" aria-label="Shape filter">
        <button type="button" class="cb-pill${filter === "all" ? " is-active" : ""}" data-action="filter" data-filter="all" data-testid="filter-all" role="tab" aria-selected="${filter === "all" ? "true" : "false"}">All shapes</button>
        <button type="button" class="cb-pill${filter === "favorites" ? " is-active" : ""}" data-action="filter" data-filter="favorites" data-testid="filter-favorites" role="tab" aria-selected="${filter === "favorites" ? "true" : "false"}">Favorites${favSet.size ? ` (${favSet.size})` : ""}</button>
      </div>
      <div class="cb-family-grid" data-testid="family-grid" role="group" aria-label="Shape families">${familyHtml}</div>
      ${families.length === 0 ? `<div class="cb-empty" data-testid="favorites-empty"><strong>Keep your favorite shapes here.</strong><span>Tap the star beside a shape’s name when setting up a puzzle.</span></div>` : ""}
      <div class="cb-picker-section">
        <div class="cb-section-head"><span class="cb-cap">Variation</span><span class="cb-rule-line"></span></div>
        <div class="cb-pill-row cb-cols-3">
          ${[0, 1, 2].map((i) => `<button type="button" class="cb-pill${p.variant === i ? " is-active" : ""}" data-action="variant" data-variant="${i}" data-testid="variant-${i}" aria-pressed="${p.variant === i ? "true" : "false"}">${esc(VARIANTS[p.pattern][i])}</button>`).join("")}
        </div>
      </div>
      <div class="cb-picker-section">
        <div class="cb-section-head"><span class="cb-cap">Board size</span><span class="cb-rule-line"></span></div>
        <div class="cb-pill-row cb-cols-4">
          ${SIZES.map((name, i) => `<button type="button" class="cb-pill${p.size === i ? " is-active" : ""}" data-action="size" data-size="${i}" data-testid="size-${i}" aria-pressed="${p.size === i ? "true" : "false"}">${esc(name)}</button>`).join("")}
        </div>
      </div>
      <div class="cb-picker-section">
        <div class="cb-section-head"><span class="cb-cap">Difficulty</span><span class="cb-rule-line"></span></div>
        <div class="cb-pill-row cb-cols-3">
          ${DIFFICULTY.map((name, i) => `<button type="button" class="cb-pill${p.difficulty === i ? " is-active" : ""}" data-action="difficulty" data-difficulty="${i}" data-testid="difficulty-${i}" aria-pressed="${p.difficulty === i ? "true" : "false"}">${esc(name)}</button>`).join("")}
        </div>
      </div>
      <div class="cb-picker-section">
        <div class="cb-section-head"><span class="cb-cap">Rules</span><span class="cb-rule-line"></span></div>
        <div class="cb-pill-row cb-cols-3">
          ${RULES.map((name, i) => `<button type="button" class="cb-pill${p.rule === i ? " is-active" : ""}" data-action="rule" data-rule="${i}" data-testid="rule-${i}" aria-pressed="${p.rule === i ? "true" : "false"}">${esc(name)}</button>`).join("")}
        </div>
      </div>
      <div class="cb-picker-section">
        <div class="cb-section-head"><label class="cb-cap" for="cb-landscape-select">Landscape</label><span class="cb-rule-line"></span></div>
        <div class="cb-landscape-row">
          <span class="cb-swatch" data-testid="landscape-swatch" style="--sw-ground:${hexColor(pal.ground)};--sw-grid:${hexColor(pal.grid)};--sw-dots:${hexColor(pal.dots)}" aria-hidden="true"></span>
          <select id="cb-landscape-select" class="cb-select" data-action="landscape" data-testid="landscape-select" aria-label="Landscape">${landscapeOptions}</select>
        </div>
        <div class="cb-landscape-hint" data-testid="landscape-hint">${esc(p.automatic ? `Automatic · ${SCENES[p.scene]}` : SCENES[p.scene])}</div>
      </div>
      <button type="button" class="cb-btn cb-btn-primary cb-play-btn" data-action="play-puzzle" data-testid="play-puzzle" aria-label="Play puzzle">
        <span class="cb-play-glyph" aria-hidden="true">${ICONS.play}</span><span>Play puzzle</span>
      </button>
    </div>`;
  }

  settingsBodyHtml() {
    const st = this.storage;
    const volumes = st.getVolumes();
    const style = st.getStyle();
    const muted = this.isFinishMuted();
    const playing = this._musicPreviewPlaying;
    const rainy = this.activeScene() === 6;
    const afterHours = st.getAfterHours();
    const sliderRows = VOLUME_LABELS.map((label, i) => {
      const key = VOLUME_KEYS[i];
      const value = volumes[i];
      return `<div class="cb-slider-row" data-channel="${i}">
        <div class="cb-slider-head">
          <label for="cb-vol-${key}">${esc(label)}</label>
          <output for="cb-vol-${key}" class="cb-slider-value${value === 0 ? " is-zero" : ""}" data-testid="volume-${key}-value">${value}%</output>
        </div>
        <input id="cb-vol-${key}" class="cb-range" type="range" min="0" max="100" step="5" value="${value}" data-action="volume" data-channel="${i}" data-testid="slider-${key}" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" aria-valuetext="${value}%" style="--cb-fill:${value}%">
      </div>`;
    }).join("");
    const toggleRow = (key, label, on) => `<div class="cb-toggle-row">
      <span class="cb-toggle-label">${esc(label)}</span>
      <button type="button" class="cb-switch${on ? " is-on" : ""}" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${esc(label)}" data-action="toggle" data-key="${key}" data-testid="toggle-${key}"><span class="cb-switch-knob" aria-hidden="true"></span></button>
    </div>`;
    return `<div class="cb-settings" data-testid="settings-body">
      <div class="cb-section-head"><span class="cb-cap">Audio</span><span class="cb-rule-line"></span></div>
      <div class="cb-sliders">${sliderRows}</div>
      <div class="cb-style-row">
        <div class="cb-segmented" role="group" aria-label="Finish music style">
          <button type="button" class="cb-seg${style === 0 ? " is-active" : ""}" data-action="style" data-style="0" data-testid="style-upbeat" aria-pressed="${style === 0 ? "true" : "false"}">Upbeat</button>
          <button type="button" class="cb-seg${style === 1 ? " is-active" : ""}" data-action="style" data-style="1" data-testid="style-relaxed" aria-pressed="${style === 1 ? "true" : "false"}">Relaxed</button>
        </div>
        <button type="button" class="cb-preview-btn${playing ? " is-playing" : ""}" data-action="preview-music" data-testid="preview-music" aria-label="${playing ? "Stop preview" : "Preview music"}" aria-pressed="${playing ? "true" : "false"}"${muted ? " disabled" : ""} title="${muted ? "Finish music is off" : "Preview the opening bars"}">
          <span aria-hidden="true">${playing ? "■" : "▶"}</span><span>${playing ? "Stop" : "Preview"}</span>
        </button>
      </div>
      <div class="cb-muted-hint" data-testid="preview-muted-hint"${muted ? "" : " hidden"}>Finish music is off — raise Finish music or Master to preview.</div>
      ${rainy ? `<div class="cb-choice-row">
        <span class="cb-choice-label">Piano</span>
        <div class="cb-segmented" role="group" aria-label="Rainy Quarter piano">
          <button type="button" class="cb-seg${afterHours ? " is-active" : ""}" data-action="piano" data-after-hours="1" data-testid="piano-after-hours" aria-pressed="${afterHours ? "true" : "false"}">After hours</button>
          <button type="button" class="cb-seg${!afterHours ? " is-active" : ""}" data-action="piano" data-after-hours="0" data-testid="piano-upright" aria-pressed="${!afterHours ? "true" : "false"}">Upright</button>
        </div>
      </div>` : ""}
      <div class="cb-section-head"><span class="cb-cap">Gameplay</span><span class="cb-rule-line"></span></div>
      <div class="cb-toggles">
        ${toggleRow("fade", "Fade blocked sides", st.getFade())}
        ${toggleRow("conflicts", "Show conflicts", st.getConflicts())}
        ${toggleRow("motion", "Motion", st.getMotion())}
        ${hasHaptics() ? toggleRow("haptics", "Haptics", st.getHaptics()) : ""}
        ${hasTouch() ? toggleRow("swipeDraw", "Swipe to draw", st.getSwipeDraw()) : ""}
      </div>
      <div class="cb-keyboard-hint">Tab selects a volume · ← → adjusts</div>
      <div class="cb-section-head"><span class="cb-cap">Sync</span><span class="cb-rule-line"></span></div>
      ${this.syncSectionHtml()}
      <button type="button" class="cb-btn cb-btn-primary cb-done-btn" data-action="settings-done" data-testid="settings-done">Done</button>
    </div>`;
  }

  syncSectionHtml() {
    const sync = this._syncStatus || { enabled: false, code: "", state: "off", message: "" };
    const statusClass = sync.state === "error" ? " is-error" : sync.state === "synced" ? " is-synced" : "";
    const statusText = sync.message
      || (sync.enabled ? "Syncing automatically between devices." : "Enter the same code on your PC and phone. Progress is encrypted on this device.");
    if (sync.enabled) {
      return `<div class="cb-sync" data-testid="sync-section">
        <div class="cb-sync-code" data-testid="sync-code-display">
          <span>${esc(sync.code)}</span>
          <button type="button" class="cb-link-btn" data-action="sync-copy" data-testid="sync-copy">Copy</button>
        </div>
        <div class="cb-sync-status${statusClass}" data-testid="sync-status">${esc(statusText)}</div>
        <div class="cb-sync-actions">
          <button type="button" class="cb-btn cb-btn-secondary" data-action="sync-now" data-testid="sync-now"${sync.state === "syncing" ? " disabled" : ""}>Sync now</button>
          <button type="button" class="cb-btn cb-btn-secondary" data-action="sync-disable" data-testid="sync-disable">Turn off</button>
        </div>
      </div>`;
    }
    return `<div class="cb-sync" data-testid="sync-section">
      <div class="cb-sync-row">
        <input type="text" class="cb-sync-input" id="cb-sync-input" data-testid="sync-input" placeholder="e.g. lantern-shrine-4829" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(this._syncDraft || sync.code || "")}" />
      </div>
      <div class="cb-sync-status${statusClass}" data-testid="sync-status">${esc(statusText)}</div>
      <div class="cb-sync-actions">
        <button type="button" class="cb-btn cb-btn-secondary" data-action="sync-generate" data-testid="sync-generate">Generate</button>
        <button type="button" class="cb-btn cb-btn-primary" data-action="sync-connect" data-testid="sync-connect">Connect</button>
      </div>
    </div>`;
  }

  setSyncStatus(status) {
    const prevEnabled = !!this._syncStatus?.enabled;
    this._syncStatus = status ? { ...status } : null;
    if (this.panel === "settings" && this.panelEl) {
      if (prevEnabled !== !!this._syncStatus?.enabled) {
        const container = this.panelEl.querySelector('[data-testid="sync-section"]');
        if (container) container.outerHTML = this.syncSectionHtml();
      } else {
        this._refreshSyncDom();
      }
    }
  }

  _refreshSyncDom() {
    if (this.panel !== "settings" || !this.panelEl) return;
    const container = this.panelEl.querySelector('[data-testid="sync-section"]');
    if (!container) return;
    const sync = this._syncStatus || { enabled: false, code: "", state: "off", message: "" };
    const statusEl = container.querySelector('[data-testid="sync-status"]');
    if (statusEl) {
      statusEl.className = `cb-sync-status${sync.state === "error" ? " is-error" : sync.state === "synced" ? " is-synced" : ""}`;
      statusEl.textContent = sync.message
        || (sync.enabled ? "Syncing automatically between devices." : "Enter the same code on your PC and phone. Progress is encrypted on this device.");
    }
    const syncNowBtn = container.querySelector('[data-testid="sync-now"]');
    if (syncNowBtn) syncNowBtn.disabled = sync.state === "syncing";
  }

  keepsakesBodyHtml() {
    const list = this.storage.getKeepsakes();
    if (!list.length) {
      return `<div class="cb-keepsakes" data-testid="keepsakes-body">
        <div class="cb-empty" data-testid="keepsakes-empty">
          <strong>Your saved melodies appear here.</strong>
          <span>Tap the star after completing a loop to keep its song and replay it anytime.</span>
        </div>
        <button type="button" class="cb-btn cb-btn-primary cb-done-btn" data-action="panel-close" data-testid="keepsakes-done">Done</button>
      </div>`;
    }
    const perPage = 5;
    const pages = Math.max(1, Math.ceil(list.length / perPage));
    const page = clamp(this._keepsakePage, 0, pages - 1);
    this._keepsakePage = page;
    const start = page * perPage;
    const end = Math.min(list.length, start + perPage);
    const cards = [];
    for (let i = start; i < end; i++) {
      const k = list[i];
      const pal = scenePalette(k.scene);
      const detail = `${PATTERNS[k.pattern] || ""} · ${SIZES[k.size] || ""} · ${DIFFICULTY[k.difficulty] || ""}${k.rule > 0 ? ` · ${RULES[k.rule] || ""}` : ""}`;
      cards.push(`<div class="cb-keepsake" data-testid="keepsake-${i}" style="--card-ground:${hexColor(pal.ground)};--card-dots:${hexColor(pal.dots)};--card-border:${hexColor(pal.border)}">
        <button type="button" class="cb-keepsake-main" data-action="keepsake-open" data-index="${i}" data-testid="keepsake-open-${i}" aria-label="Open keepsake ${i}: ${esc(SCENES[k.scene] || "")}, ${esc(PATTERNS[k.pattern] || "")}">
          <span class="cb-keepsake-play" aria-hidden="true">${ICONS.play}</span>
          <span class="cb-keepsake-copy"><strong>${esc(SCENES[k.scene] || "")}</strong><small>${esc(detail)}</small></span>
        </button>
        <button type="button" class="cb-keepsake-del" data-action="keepsake-delete" data-index="${i}" data-testid="keepsake-delete-${i}" aria-label="Delete keepsake ${i}" title="Delete keepsake">×</button>
      </div>`);
    }
    return `<div class="cb-keepsakes" data-testid="keepsakes-body">
      <div class="cb-keepsake-list">${cards.join("")}</div>
      ${pages > 1
        ? `<div class="cb-keepsake-pager">
            <button type="button" class="cb-btn cb-btn-secondary" data-action="keepsake-prev" data-testid="keepsake-prev" aria-label="Previous keepsakes">← Prev</button>
            <span class="cb-page-dot" data-testid="keepsake-page">${page + 1} / ${pages}</span>
            <button type="button" class="cb-btn cb-btn-secondary" data-action="keepsake-next" data-testid="keepsake-next" aria-label="Next keepsakes">Next →</button>
          </div>`
        : `<div class="cb-keepsake-hint">Tap any keepsake to listen or play again</div>`}
    </div>`;
  }

  rulesBodyHtml() {
    return `<div class="cb-rules" data-testid="rules-body">
      <div class="cb-rule-hero" aria-hidden="true">
        <svg viewBox="0 0 240 84" fill="none">
          <g stroke="var(--cb-grid)" stroke-width="2">
            <rect x="10" y="12" width="60" height="60" rx="7"/>
            <rect x="90" y="12" width="60" height="60" rx="7"/>
            <rect x="170" y="12" width="60" height="60" rx="7"/>
          </g>
          <g stroke="var(--cb-gold)" stroke-width="5" stroke-linecap="round">
            <path d="M10 42h24M34 12v60"/>
            <path d="M90 12h60M150 12v60M150 72h-60M90 72V12" opacity=".4"/>
            <path d="M170 42h60M230 42v30"/>
          </g>
          <g fill="var(--cb-cream)" font-family="Georgia, serif" font-size="22" text-anchor="middle">
            <text x="40" y="50">2</text>
            <text x="120" y="50">4</text>
            <text x="200" y="50">1</text>
          </g>
        </svg>
      </div>
      <ul class="cb-rule-list">
        <li><strong>One continuous loop.</strong> Draw a single closed loop along the lines.</li>
        <li><strong>Numbers count sides.</strong> Each number tells how many of its cell’s sides the loop touches.</li>
        <li><strong>Visited dots need 2 lines.</strong> A dot with any line must have exactly two — never branch, cross, or leave separate loops. Unvisited dots have none.</li>
        <li><strong>Blank cells are free.</strong> Cells with no number have no limit.</li>
        <li><span class="cb-rule-icon" aria-hidden="true">◆</span><strong>Fireflies.</strong> Visit every glowing diamond with the loop.</li>
        <li><span class="cb-rule-icon eclipse" aria-hidden="true">E</span><strong>Eclipse.</strong> <u>E</u> means an even number of sides, <u>O</u> an odd number. Zero is even.</li>
        <li><span class="cb-rule-icon fixed" aria-hidden="true">◆</span><strong>Fixed sides.</strong> A dark diamond marks a side already drawn for you.</li>
      </ul>
      <div class="cb-section-head"><span class="cb-cap">Controls</span><span class="cb-rule-line"></span></div>
      <div class="cb-controls-grid">
        <div><strong>Desktop</strong><span>Click a side to cycle line → × → empty. Right-click to place or remove ×. Scroll to zoom, drag to pan. Click tiny boards to zoom. Ctrl+0 fits.</span></div>
        <div><strong>Touch</strong><span>Tap a side to cycle line → × → empty. Hold for ×. Pinch to zoom, drag to pan, tap the lens to fit.</span></div>
        <div><strong>Keys</strong><span>M menu · H hint · Tab controls · Ctrl+Z undo · Ctrl+Y redo · Esc back</span></div>
      </div>
      <div class="cb-rule-note">Dim sides are ruled out. Paths share a color when joined. Tap the loop on a finished puzzle to hear it again.</div>
      <button type="button" class="cb-btn cb-btn-primary cb-done-btn" data-action="rules-done" data-testid="rules-done">Got it</button>
    </div>`;
  }

  resetBodyHtml() {
    return `<div class="cb-reset" data-testid="reset-body">
      <p class="cb-reset-text">This removes your lines and marks.</p>
      <p class="cb-reset-sub">Undo will bring them back.</p>
      <div class="cb-dialog-actions">
        <button type="button" class="cb-btn cb-btn-secondary" data-action="reset-cancel" data-testid="reset-cancel">Cancel</button>
        <button type="button" class="cb-btn cb-btn-primary" data-action="reset-confirm" data-testid="reset-confirm">Clear</button>
      </div>
    </div>`;
  }

  // ------------------------------------------------------- panel refreshers
  _updatePreviewDom() {
    if (this.panel !== "custom" || !this.panelEl) return;
    const wire = this.panelEl.querySelector('[data-testid="preview-wireframe"]');
    if (wire) wire.innerHTML = this.preview ? meshToSvg(this.preview) : '<span class="cb-preview-wait" aria-hidden="true">…</span>';
    const cells = this.panelEl.querySelector('[data-testid="preview-cells"]');
    if (cells) cells.textContent = this.previewCellsText();
  }

  _refreshCustomDom() {
    if (this.panel !== "custom" || !this.panelEl) return;
    const p = this.picker;
    const root = this.panelEl;
    const setPills = (action, dataKey, value) => {
      for (const el of root.querySelectorAll(`[data-action="${action}"]`)) {
        const active = Number(el.dataset[dataKey]) === value;
        el.classList.toggle("is-active", active);
        el.setAttribute("aria-pressed", active ? "true" : "false");
      }
    };
    setPills("variant", "variant", p.variant);
    setPills("size", "size", p.size);
    setPills("difficulty", "difficulty", p.difficulty);
    setPills("rule", "rule", p.rule);
    for (const el of root.querySelectorAll('[data-action="family"]')) {
      const selected = Number(el.dataset.pattern) === p.pattern;
      el.classList.toggle("is-selected", selected);
      el.setAttribute("aria-pressed", selected ? "true" : "false");
    }
    const star = root.querySelector('[data-testid="favorite-star"]');
    const fav = this.storage.isFavorite(p.pattern);
    if (star) {
      star.classList.toggle("is-fav", fav);
      star.setAttribute("aria-pressed", fav ? "true" : "false");
      star.setAttribute("aria-label", fav ? "Remove favorite" : "Add favorite");
      star.setAttribute("title", fav ? "Remove favorite" : "Add favorite");
      star.textContent = fav ? "★" : "☆";
    }
    const nameEl = root.querySelector('[data-testid="preview-name"]');
    if (nameEl) nameEl.textContent = PATTERNS[p.pattern];
    const variantEl = root.querySelector('[data-testid="preview-variant"]');
    if (variantEl) variantEl.textContent = VARIANTS[p.pattern][p.variant];
    const chipSize = root.querySelector('[data-preview-chip="size"]');
    if (chipSize) chipSize.textContent = SIZES[p.size];
    const chipRule = root.querySelector('[data-preview-chip="rule"]');
    if (chipRule) chipRule.textContent = RULES[p.rule];
    const chipDiff = root.querySelector('[data-preview-chip="difficulty"]');
    if (chipDiff) chipDiff.textContent = DIFFICULTY[p.difficulty];
    const sel = root.querySelector('[data-testid="landscape-select"]');
    if (sel) sel.value = p.automatic ? "auto" : String(p.scene);
    const pal = scenePalette(p.scene);
    const sw = root.querySelector('[data-testid="landscape-swatch"]');
    if (sw) {
      sw.style.setProperty("--sw-ground", hexColor(pal.ground));
      sw.style.setProperty("--sw-grid", hexColor(pal.grid));
      sw.style.setProperty("--sw-dots", hexColor(pal.dots));
    }
    const wire = root.querySelector('[data-testid="preview-wireframe"]');
    if (wire) {
      wire.style.setProperty("--wire-ground", hexColor(pal.ground));
      wire.style.setProperty("--wire-grid", hexColor(pal.grid));
      wire.style.setProperty("--wire-dots", hexColor(pal.dots));
      wire.style.setProperty("--wire-accent", hexColor(pal.accent));
    }
    const hint = root.querySelector('[data-testid="landscape-hint"]');
    if (hint) hint.textContent = p.automatic ? `Automatic · ${SCENES[p.scene]}` : SCENES[p.scene];
    this._updatePreviewDom();
  }

  _refreshSliderDom(channel, value) {
    if (!this.panelEl) return;
    const key = VOLUME_KEYS[channel];
    if (!key) return;
    const input = this.panelEl.querySelector(`[data-testid="slider-${key}"]`);
    if (input) {
      if (Number(input.value) !== value) input.value = String(value);
      input.style.setProperty("--cb-fill", `${value}%`);
      input.setAttribute("aria-valuenow", String(value));
      input.setAttribute("aria-valuetext", `${value}%`);
    }
    const output = this.panelEl.querySelector(`[data-testid="volume-${key}-value"]`);
    if (output) {
      output.textContent = `${value}%`;
      output.classList.toggle("is-zero", value === 0);
    }
  }

  _refreshPreviewButtonDom() {
    if (this.panel !== "settings" || !this.panelEl) return;
    const btn = this.panelEl.querySelector('[data-testid="preview-music"]');
    if (!btn) return;
    const playing = this._musicPreviewPlaying;
    const muted = this.isFinishMuted();
    btn.disabled = muted;
    btn.classList.toggle("is-playing", playing);
    btn.setAttribute("aria-pressed", playing ? "true" : "false");
    btn.setAttribute("aria-label", playing ? "Stop preview" : "Preview music");
    btn.setAttribute("title", muted ? "Finish music is off" : "Preview the opening bars");
    btn.innerHTML = `<span aria-hidden="true">${playing ? "■" : "▶"}</span><span>${playing ? "Stop" : "Preview"}</span>`;
    const hint = this.panelEl.querySelector('[data-testid="preview-muted-hint"]');
    if (hint) hint.hidden = !muted;
  }

  _refreshSettingsDom() {
    if (this.panel !== "settings" || !this.panelEl) return;
    const st = this.storage;
    for (let channel = 0; channel < 4; channel++) this._refreshSliderDom(channel, st.getVolume(channel));
    const style = st.getStyle();
    const upbeat = this.panelEl.querySelector('[data-testid="style-upbeat"]');
    const relaxed = this.panelEl.querySelector('[data-testid="style-relaxed"]');
    if (upbeat) {
      upbeat.classList.toggle("is-active", style === 0);
      upbeat.setAttribute("aria-pressed", style === 0 ? "true" : "false");
    }
    if (relaxed) {
      relaxed.classList.toggle("is-active", style === 1);
      relaxed.setAttribute("aria-pressed", style === 1 ? "true" : "false");
    }
    const afterHours = st.getAfterHours();
    const afterBtn = this.panelEl.querySelector('[data-testid="piano-after-hours"]');
    const uprightBtn = this.panelEl.querySelector('[data-testid="piano-upright"]');
    if (afterBtn) {
      afterBtn.classList.toggle("is-active", afterHours);
      afterBtn.setAttribute("aria-pressed", afterHours ? "true" : "false");
    }
    if (uprightBtn) {
      uprightBtn.classList.toggle("is-active", !afterHours);
      uprightBtn.setAttribute("aria-pressed", !afterHours ? "true" : "false");
    }
    const toggles = {
      fade: st.getFade(), conflicts: st.getConflicts(), motion: st.getMotion(),
      haptics: st.getHaptics(), swipeDraw: st.getSwipeDraw(),
    };
    for (const [key, on] of Object.entries(toggles)) {
      const btn = this.panelEl.querySelector(`[data-testid="toggle-${key}"]`);
      if (btn) {
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-checked", on ? "true" : "false");
      }
    }
    this._refreshPreviewButtonDom();
  }

  // -------------------------------------------------------------- actions
  _onClick(event) {
    const target = event.target;
    if (!target || typeof target.closest !== "function") return;
    const el = target.closest("[data-action]");
    if (!el || !this.root || !this.root.contains(el)) return;
    if (el.disabled) return;
    this.handleAction(el.dataset.action, el, event);
  }

  handleAction(action, el, event) {
    this.markInteracted();
    switch (action) {
      case "menu":
        this.openPanel("menu");
        break;
      case "undo":
        this.handlers.onUndo?.();
        break;
      case "redo":
        this.handlers.onRedo?.();
        break;
      case "hint":
        this.handlers.onHint?.();
        break;
      case "zoom":
        this.handlers.onZoomToggle?.();
        break;
      case "zen":
        this.setZen(true);
        break;
      case "zen-restore":
        this.setZen(false);
        break;
      case "finish-menu":
        this.openPanel("menu");
        break;
      case "finish-replay":
        this.handlers.onReplayFinish?.();
        break;
      case "finish-next":
        this.nextPuzzle();
        break;
      case "finish-switch-sound":
        this.handlers.onSwitchSound?.();
        break;
      case "finish-keepsake":
        this.toggleKeepsake();
        break;
      case "finish-music-off":
        this.openPanel("settings", { focusAudio: true });
        break;
      case "scrim-close":
        this.back();
        break;
      case "panel-close":
        this.closePanel();
        break;
      case "panel-back":
        this.back();
        break;
      case "menu-resume":
        this.resumeFromMenu();
        break;
      case "menu-restart":
        this.openPanel("reset");
        break;
      case "mode-journey":
        this.selectMode(0);
        break;
      case "mode-daily":
        this.selectMode(1);
        break;
      case "mode-new":
        this.openPanel("custom");
        break;
      case "mode-free-continue":
        this.selectMode(2);
        break;
      case "menu-keepsakes":
        this.openPanel("keepsakes");
        break;
      case "menu-rules":
        this.openPanel("rules");
        break;
      case "menu-settings":
        this.openPanel("settings");
        break;
      case "filter":
        this.picker.filter = el.dataset.filter === "favorites" ? "favorites" : "all";
        this.renderPanel();
        break;
      case "family":
        this.selectFamily(Number(el.dataset.pattern));
        break;
      case "variant":
        this.selectVariant(Number(el.dataset.variant));
        break;
      case "size":
        this.selectSize(Number(el.dataset.size));
        break;
      case "difficulty":
        this.picker.difficulty = clamp(Number(el.dataset.difficulty) | 0, 0, 2);
        this.refreshPanel();
        break;
      case "rule":
        this.picker.rule = clamp(Number(el.dataset.rule) | 0, 0, 2);
        this.refreshPanel();
        break;
      case "star":
        this.toggleFavorite();
        break;
      case "play-puzzle":
        this.generateFree();
        break;
      case "rules-done":
        this.closePanel();
        break;
      case "style":
        this.setStyle(Number(el.dataset.style));
        break;
      case "preview-music":
        this.toggleMusicPreview();
        break;
      case "piano":
        this.setPiano(el.dataset.afterHours === "1");
        break;
      case "toggle":
        this.toggleSetting(el.dataset.key);
        break;
      case "settings-done":
        this.closePanel();
        break;
      case "sync-generate": {
        const code = this.handlers.onSyncGenerate?.() || "";
        this._syncDraft = code;
        const input = this.panelEl?.querySelector('[data-testid="sync-input"]');
        if (input) input.value = code;
        break;
      }
      case "sync-connect": {
        const input = this.panelEl?.querySelector('[data-testid="sync-input"]');
        const raw = input ? input.value : (this._syncDraft || "");
        this._syncDraft = raw;
        this.handlers.onSyncConnect?.(raw);
        break;
      }
      case "sync-now":
        this.handlers.onSyncNow?.();
        break;
      case "sync-copy": {
        const code = this._syncStatus?.code || "";
        if (code && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(code).catch(() => {});
        }
        const btn = this.panelEl?.querySelector('[data-testid="sync-copy"]');
        if (btn) {
          btn.textContent = "Copied";
          setTimeout(() => { if (btn.isConnected) btn.textContent = "Copy"; }, 1400);
        }
        break;
      }
      case "sync-disable":
        this._syncDraft = this._syncStatus?.code || "";
        this.handlers.onSyncDisable?.();
        break;
      case "keepsake-open":
        this.openKeepsakeByIndex(Number(el.dataset.index));
        break;
      case "keepsake-delete":
        this.deleteKeepsakeByIndex(Number(el.dataset.index));
        break;
      case "keepsake-prev": {
        const list = this.storage.getKeepsakes();
        const pages = Math.max(1, Math.ceil(list.length / 5));
        this._keepsakePage = (this._keepsakePage + pages - 1) % pages;
        this.renderPanel();
        break;
      }
      case "keepsake-next": {
        const list = this.storage.getKeepsakes();
        const pages = Math.max(1, Math.ceil(list.length / 5));
        this._keepsakePage = (this._keepsakePage + 1) % pages;
        this.renderPanel();
        break;
      }
      case "reset-cancel":
        this.closePanel();
        break;
      case "reset-confirm":
        this.handlers.onClearBoard?.();
        this.closePanel();
        break;
      default:
        break;
    }
  }

  _onInput(event) {
    const el = event.target;
    if (!el || typeof el.matches !== "function") return;
    if (el.matches('input[data-action="volume"]')) {
      const channel = Number(el.dataset.channel);
      this.setSliderValue(channel, el.value, { live: true, commit: false });
    } else if (el.matches('#cb-sync-input')) {
      this._syncDraft = el.value;
    }
  }

  _onChange(event) {
    const el = event.target;
    if (!el || typeof el.matches !== "function") return;
    if (el.matches('input[data-action="volume"]')) {
      const channel = Number(el.dataset.channel);
      this.storage.saveVolumes();
      this.setSliderValue(channel, el.value, { live: false, commit: true });
    } else if (el.matches('select[data-action="landscape"]')) {
      this.setLandscape(el.value);
    }
  }

  setSliderValue(channel, raw, options = {}) {
    const value = this.storage.setVolume(channel, raw);
    this._refreshSliderDom(channel, value);
    if (this.isFinishMuted() && this._musicPreviewPlaying) {
      this._musicPreviewPlaying = false;
      this.handlers.onStopPreview?.();
    }
    this._refreshPreviewButtonDom();
    this.handlers.onVolumeChange?.(channel, value, { live: !!options.live, commit: !!options.commit });
    if (options.commit) this.handlers.onSettingsChanged?.(this.storage.getSettings());
    this.markInteracted();
  }

  _onRootKeyDown(event) {
    const target = event.target;
    if (!target || typeof target.matches !== "function") return;
    if (!target.matches('input[data-action="volume"]')) return;
    if (!this.panelEl) return;
    const sliders = Array.from(this.panelEl.querySelectorAll('input[data-action="volume"]'));
    const index = sliders.indexOf(target);
    if (index < 0) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      const direction = event.key === "ArrowUp" ? -1 : 1;
      const next = sliders[(index + direction + sliders.length) % sliders.length];
      if (next) next.focus();
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.key === "ArrowLeft" ? -5 : 5;
      this.setSliderValue(index, Number(target.value) + delta, { live: false, commit: true });
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      this.setSliderValue(index, event.key === "Home" ? 0 : 100, { live: false, commit: true });
    }
  }

  _onDocKeyDown(event) {
    if (event.defaultPrevented) return;
    this.markInteracted();
    const target = event.target;
    const isForm = !!target && typeof target.matches === "function" && target.matches("input, select, textarea");
    const isEditable = !!target && (target.isContentEditable || isForm);
    if (event.key === "Escape") {
      if (this.panel || this.zen || this.state.atHome === false) {
        const handled = this.back();
        if (handled) {
          event.preventDefault();
          return;
        }
      }
      this.handlers.onEscape?.();
      return;
    }
    if (this.options.keyboard === false) return;
    if (isEditable) return;
    const key = event.key;
    const lower = typeof key === "string" ? key.toLowerCase() : "";
    if (event.ctrlKey || event.metaKey) {
      if (lower === "z") {
        if (this.panel) return;
        event.preventDefault();
        if (event.shiftKey) this.handlers.onRedo?.();
        else this.handlers.onUndo?.();
        return;
      }
      if (lower === "y") {
        if (this.panel) return;
        event.preventDefault();
        this.handlers.onRedo?.();
      }
      return;
    }
    if (event.altKey) return;
    if (lower === "m") {
      event.preventDefault();
      if (this.panel === "menu") this.closePanel();
      else this.openPanel("menu");
      return;
    }
    if (lower === "h") {
      if (!this.panel && !this.zen && !this.state.solved) {
        event.preventDefault();
        this.handlers.onHint?.();
      }
    }
  }

  // -------------------------------------------------------- action helpers
  setZenFromState(hidden) {
    this.zen = !!hidden;
    this.state.zen = this.zen;
    this.renderChrome();
  }

  resumeFromMenu() {
    const s = this.state;
    const shouldNext = !s.viewingKeepsake && !!s.solved && s.mode !== 1;
    this.closePanel();
    if (shouldNext) {
      this.handlers.onStopFinish?.();
      this.handlers.onNextPuzzle?.({ mode: s.mode, keepsake: null, solved: true });
    } else {
      this.handlers.onResume?.({ mode: s.mode, keepsake: s.viewingKeepsake || null, solved: !!s.solved });
    }
  }

  nextPuzzle() {
    this.handlers.onStopFinish?.();
    const s = this.state;
    const context = { mode: s.mode, keepsake: s.viewingKeepsake || null, solved: true };
    if (s.viewingKeepsake && typeof this.handlers.onPlayKeepsake === "function") {
      this.handlers.onPlayKeepsake(s.viewingKeepsake);
    } else if (typeof this.handlers.onNextPuzzle === "function") {
      this.handlers.onNextPuzzle(context);
    } else if (s.mode === 2) {
      this.openPanel("custom");
    }
  }

  toggleKeepsake() {
    const keepsake = this.currentKeepsake();
    if (!keepsake) return;
    const saved = this.storage.toggleKeepsake(keepsake);
    this.showNotice(saved ? "Saved to Keepsakes" : "Removed from Keepsakes");
    this.handlers.onToggleKeepsake?.(keepsake, saved);
    this.handlers.onKeepsakesChanged?.(this.storage.getKeepsakes());
    this.renderChrome();
    if (this.panel === "menu") this.renderPanel();
    else if (this.panel === "keepsakes") this.renderPanel();
  }

  selectMode(mode) {
    const target = clamp(Number(mode) | 0, 0, 2);
    this.closePanel();
    this.storage.setMode(target);
    this.handlers.onSelectMode?.(target);
    this.markInteracted(true);
  }

  generateFree() {
    const p = this.picker;
    const config = {
      pattern: p.pattern,
      variant: p.variant,
      size: p.size,
      rule: p.rule,
      difficulty: p.difficulty,
      scene: p.scene,
      automatic: p.automatic,
      mode: 2,
    };
    this.storage.setAutoTheme(p.automatic);
    this.storage.setInt("pattern", p.pattern);
    this.storage.setInt("variant", p.variant);
    this.storage.setInt("size", p.size);
    this.storage.setInt("rule", p.rule);
    this.storage.setInt("difficulty", p.difficulty);
    this.storage.setInt("scene", p.scene);
    this.closePanel();
    const fn = this.handlers.onGenerateFree || this.handlers.onPlayPuzzle || this.handlers.onNewPuzzle;
    if (typeof fn === "function") fn(config);
    this.markInteracted(true);
  }

  selectFamily(pattern) {
    const target = clamp(Number(pattern) | 0, 0, PATTERNS.length - 1);
    if (this.picker.pattern !== target) {
      this.picker.variant = clamp(this.storage.getFavoriteVariant(target, 0), 0, 2);
    }
    this.picker.pattern = target;
    if (this.picker.automatic) this.picker.scene = THEMES[target][this.picker.variant];
    this.preview = null;
    this._previewToken++;
    this.renderPanel();
    this.requestPreview();
    this.markInteracted();
  }

  selectVariant(variant) {
    const target = clamp(Number(variant) | 0, 0, 2);
    this.picker.variant = target;
    if (this.storage.isFavorite(this.picker.pattern)) {
      this.storage.setFavorite(this.picker.pattern, target);
    }
    if (this.picker.automatic) this.picker.scene = THEMES[this.picker.pattern][target];
    this.preview = null;
    this._previewToken++;
    this.refreshPanel();
    this.requestPreview();
    this.markInteracted();
  }

  selectSize(size) {
    this.picker.size = clamp(Number(size) | 0, 0, 3);
    this.preview = null;
    this._previewToken++;
    this.refreshPanel();
    this.requestPreview();
    this.markInteracted();
  }

  setLandscape(value) {
    if (value === "auto" || value === "" || value == null) {
      this.picker.automatic = true;
      this.picker.scene = THEMES[this.picker.pattern][this.picker.variant];
    } else {
      const scene = clamp(Number(value) | 0, 0, 9);
      this.picker.automatic = false;
      this.picker.scene = scene;
    }
    this.refreshPanel();
    this.markInteracted();
  }

  toggleFavorite() {
    const p = this.picker;
    this.storage.toggleFavorite(p.pattern, p.variant);
    this.handlers.onFavoritesChanged?.(this.storage.getFavorites());
    this.renderPanel();
    this.markInteracted();
  }

  setStyle(style) {
    const value = this.storage.setStyle(style);
    this.handlers.onStyleChange?.(value, { previewing: this._musicPreviewPlaying });
    this.handlers.onSettingChange?.("style", value);
    this.handlers.onSettingsChanged?.(this.storage.getSettings());
    this._refreshSettingsDom();
    this.markInteracted();
  }

  toggleMusicPreview() {
    if (this.isFinishMuted()) return;
    const playing = !this._musicPreviewPlaying;
    this._musicPreviewPlaying = playing;
    if (playing) this.handlers.onPreviewMusic?.();
    else this.handlers.onStopPreview?.();
    this._refreshPreviewButtonDom();
    this.markInteracted();
  }

  stopMusicPreview() {
    if (!this._musicPreviewPlaying) return;
    this._musicPreviewPlaying = false;
    this.handlers.onStopPreview?.();
    this._refreshPreviewButtonDom();
  }

  setPiano(afterHours) {
    const value = !!afterHours;
    if (this.storage.getAfterHours() === value) return;
    this.storage.setAfterHours(value);
    this.handlers.onAfterHoursChange?.(value);
    this.handlers.onSettingChange?.("afterHours", value);
    this.handlers.onPreviewChord?.();
    this.handlers.onSettingsChanged?.(this.storage.getSettings());
    this._refreshSettingsDom();
    this.markInteracted();
  }

  toggleSetting(key) {
    let next;
    if (key === "fade") {
      next = !this.storage.getFade();
      this.storage.setFade(next);
      this.handlers.onFadeChange?.(next);
    } else if (key === "conflicts") {
      next = !this.storage.getConflicts();
      this.storage.setConflicts(next);
      this.handlers.onConflictsChange?.(next);
    } else if (key === "motion") {
      next = !this.storage.getMotion();
      this.storage.setMotion(next);
      this.handlers.onMotionChange?.(next);
      if (this.root) this.root.classList.toggle("no-motion", !next);
    } else if (key === "haptics") {
      next = this.storage.setHaptics(!this.storage.getHaptics());
      if (next) window.ChimeboundNative?.haptic?.();
    } else if (key === "swipeDraw") {
      next = this.storage.setSwipeDraw(!this.storage.getSwipeDraw());
    } else {
      return;
    }
    this.handlers.onSettingChange?.(key, next);
    this.handlers.onSettingsChanged?.(this.storage.getSettings());
    this._refreshSettingsDom();
    this.markInteracted();
  }

  openKeepsakeByIndex(index) {
    const list = this.storage.getKeepsakes();
    const keepsake = list[index];
    if (!keepsake) return;
    this.closePanel();
    this.handlers.onOpenKeepsake?.(keepsake);
    this.markInteracted(true);
  }

  deleteKeepsakeByIndex(index) {
    const list = this.storage.getKeepsakes();
    const keepsake = list[index];
    if (!keepsake) return;
    this.storage.removeKeepsake(keepsake);
    this.showNotice("Removed from Keepsakes");
    this.handlers.onDeleteKeepsake?.(keepsake);
    this.handlers.onKeepsakesChanged?.(this.storage.getKeepsakes());
    const remaining = Math.max(0, list.length - 1);
    const pages = Math.max(1, Math.ceil(remaining / 5));
    if (this._keepsakePage >= pages) this._keepsakePage = pages - 1;
    this.renderPanel();
    this.renderChrome();
    this.markInteracted();
  }
}

export default ChimeboundUI;

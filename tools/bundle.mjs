#!/usr/bin/env node
// Chimebound standalone offline HTML bundler.
//
// Reads WAV instrument samples, OGG ambience loops, WebP landscape prints and
// the SVG icon from assets/ (or CHIMEBOUND_REF if set), compacts audio with
// ffmpeg into build/asset-cache/, and inlines everything together with the
// Blood WASM core and src/* into a single offline HTML file at
// dist/chimebound.html.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WEB_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = WEB_DIR;
const REF_ROOT = process.env.CHIMEBOUND_REF ? path.resolve(process.env.CHIMEBOUND_REF) : null;
const SRC_DIR = process.env.CHIMEBOUND_SRC_DIR
  ? path.resolve(process.env.CHIMEBOUND_SRC_DIR)
  : path.join(WEB_DIR, 'src');
const OUT_PATH = process.env.CHIMEBOUND_OUT
  ? path.resolve(process.env.CHIMEBOUND_OUT)
  : path.join(WEB_DIR, 'dist', 'chimebound.html');
const CACHE_DIR = path.join(WEB_DIR, 'build', 'asset-cache');
const BUILD_WASM_PATH = path.join(WEB_DIR, 'build', 'chimebound_core.wasm');
const PREBUILT_WASM_PATH = path.join(WEB_DIR, 'prebuilt', 'chimebound_core.wasm');
const WASM_PATH = process.env.CHIMEBOUND_WASM
  ? path.resolve(process.env.CHIMEBOUND_WASM)
  : (fs.existsSync(BUILD_WASM_PATH) ? BUILD_WASM_PATH : PREBUILT_WASM_PATH);
const FFMPEG = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
const ALLOW_MISSING_WASM = process.argv.includes('--allow-missing-wasm');

const VOICES = [
  'harp', 'flute', 'celesta', 'pizz', 'strings', 'marimba',
  'electric', 'synth', 'reef', 'banjo', 'piano', 'swell',
];
const ANCHORS = [40, 48, 55, 62, 69, 76];
const AMBIENCE_TRACKS = [
  'air_lake', 'air_shrine', 'air_winter', 'air_garden', 'air_ridge',
  'air_beach', 'air_rain', 'air_orbit', 'air_reef', 'air_canyon',
];
const PRINT_NAMES = [
  'lantern_lake', 'moonlit_shrine', 'winter_hollow', 'clover_garden',
  'starfall_ridge', 'sunlit_cove', 'rainy_quarter', 'outer_orbit',
  'midnight_reef', 'ember_canyon',
];

const NOTE_ARGS = ['-c:a', 'libmp3lame', '-b:a', '48k', '-ac', '1', '-ar', '24000'];
const AMBIENCE_ARGS = ['-c:a', 'libmp3lame', '-b:a', '32k', '-ac', '2', '-ar', '24000'];
const ENCODE_VERSION = 'chimebound-mp3-v1-notes48k-mono24k-amb32k-stereo24k';

const NOTES_DIR = REF_ROOT ? path.join(REF_ROOT, 'app/src/main/assets/notes') : path.join(WEB_DIR, 'assets', 'notes');
const RAW_DIR = REF_ROOT ? path.join(REF_ROOT, 'app/src/main/res/raw') : path.join(WEB_DIR, 'assets', 'ambience');
const PRINTS_DIR = REF_ROOT ? path.join(REF_ROOT, 'app/src/main/res/drawable-nodpi') : path.join(WEB_DIR, 'assets', 'prints');
const REF_ICON = REF_ROOT ? path.join(REF_ROOT, 'assets/icon.svg') : path.join(WEB_DIR, 'assets', 'icon.svg');
const LOCAL_ICON = path.join(WEB_DIR, 'assets', 'icon.svg');

let manifest = {};
let cacheHits = 0;
let cacheMisses = 0;
let tempCounter = 0;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function loadManifest() {
  const manifestPath = path.join(CACHE_DIR, 'manifest.json');
  try {
    const text = await fsp.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') manifest = parsed;
  } catch (err) {
    manifest = {};
  }
}

async function saveManifest() {
  await fsp.mkdir(CACHE_DIR, { recursive: true });
  const manifestPath = path.join(CACHE_DIR, 'manifest.json');
  await fsp.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

async function encodeAudioAsset(srcPath, cacheKey, kind) {
  const sourceBytes = await fsp.readFile(srcPath);
  const hash = sha256(sourceBytes);
  const base = path.basename(srcPath).replace(/\.[^.]+$/, '');
  const outDir = path.join(CACHE_DIR, kind);
  const outPath = path.join(outDir, `${base}.mp3`);
  const outRel = path.relative(CACHE_DIR, outPath).split(path.sep).join('/');
  const entry = manifest[cacheKey];

  if (
    entry &&
    entry.version === ENCODE_VERSION &&
    entry.hash === hash &&
    entry.out === outRel &&
    fs.existsSync(outPath)
  ) {
    try {
      const stat = await fsp.stat(outPath);
      if (stat.size === entry.bytes && stat.size > 0) {
        cacheHits++;
        return { bytes: await fsp.readFile(outPath), outPath, cached: true };
      }
    } catch (err) {
      // Re-encode below.
    }
  }

  await fsp.mkdir(outDir, { recursive: true });
  const tmpPath = path.join(
    outDir,
    `${base}.${process.pid}.${++tempCounter}.tmp.mp3`,
  );
  const args = [
    '-y', '-v', 'error',
    '-i', srcPath,
    '-vn',
    '-map_metadata', '-1',
    '-id3v2_version', '0',
    ...(kind === 'notes' ? NOTE_ARGS : AMBIENCE_ARGS),
    tmpPath,
  ];
  try {
    await execFileAsync(FFMPEG, args, { maxBuffer: 16 * 1024 * 1024 });
    await fsp.rename(tmpPath, outPath);
  } catch (err) {
    try {
      await fsp.unlink(tmpPath);
    } catch (cleanupErr) {}
    throw new Error(`ffmpeg failed for ${srcPath}: ${err.stderr || err.message}`);
  }
  const bytes = await fsp.readFile(outPath);
  manifest[cacheKey] = {
    version: ENCODE_VERSION,
    hash,
    out: outRel,
    bytes: bytes.length,
  };
  cacheMisses++;
  return { bytes, outPath, cached: false };
}

async function buildAssets() {
  const notes = {};
  const ambience = {};
  const prints = {};

  const noteTasks = [];
  for (const voice of VOICES) {
    for (const anchor of ANCHORS) {
      const key = `${voice}_${anchor}`;
      const srcPath = path.join(NOTES_DIR, `${key}.wav`);
      if (!fs.existsSync(srcPath)) {
        throw new Error(`Missing reference instrument sample: ${srcPath}`);
      }
      noteTasks.push({ key, srcPath, kind: 'notes', cacheKey: `notes/${key}.wav` });
    }
  }
  const ambTasks = [];
  for (let scene = 0; scene < AMBIENCE_TRACKS.length; scene++) {
    const name = AMBIENCE_TRACKS[scene];
    const srcPath = path.join(RAW_DIR, `${name}.ogg`);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing reference ambience loop: ${srcPath}`);
    }
    ambTasks.push({
      key: String(scene),
      name,
      srcPath,
      kind: 'ambience',
      cacheKey: `raw/${name}.ogg`,
    });
  }

  if (noteTasks.length !== 72) throw new Error(`Expected 72 notes, found ${noteTasks.length}`);
  if (ambTasks.length !== 10) throw new Error(`Expected 10 ambience loops, found ${ambTasks.length}`);

  const allTasks = [...noteTasks, ...ambTasks];
  const encoded = await mapLimit(allTasks, 4, (task) =>
    encodeAudioAsset(task.srcPath, task.cacheKey, task.kind),
  );

  let notesRaw = 0;
  let notesB64 = 0;
  for (let i = 0; i < noteTasks.length; i++) {
    const task = noteTasks[i];
    const bytes = encoded[i].bytes;
    notesRaw += bytes.length;
    const b64 = bytes.toString('base64');
    notesB64 += b64.length;
    notes[task.key] = b64;
  }

  let ambienceRaw = 0;
  let ambienceB64 = 0;
  for (let i = 0; i < ambTasks.length; i++) {
    const task = ambTasks[i];
    const bytes = encoded[noteTasks.length + i].bytes;
    ambienceRaw += bytes.length;
    const b64 = bytes.toString('base64');
    ambienceB64 += b64.length;
    ambience[task.key] = b64;
  }

  let printsRaw = 0;
  let printsB64 = 0;
  for (let scene = 0; scene < PRINT_NAMES.length; scene++) {
    const name = PRINT_NAMES[scene];
    const srcPath = path.join(PRINTS_DIR, `${name}.webp`);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing reference landscape print: ${srcPath}`);
    }
    const bytes = await fsp.readFile(srcPath);
    printsRaw += bytes.length;
    const dataUrl = `data:image/webp;base64,${bytes.toString('base64')}`;
    printsB64 += dataUrl.length;
    prints[String(scene)] = dataUrl;
  }

  await saveManifest();

  return {
    notes,
    ambience,
    prints,
    audioMime: 'audio/mpeg',
    sizes: {
      notesRaw,
      notesB64,
      ambienceRaw,
      ambienceB64,
      printsRaw,
      printsB64,
    },
  };
}

async function loadWasm() {
  if (fs.existsSync(WASM_PATH)) {
    const bytes = await fsp.readFile(WASM_PATH);
    return {
      bytes,
      raw: bytes.length,
      gzip: zlib.gzipSync(bytes).length,
      missing: false,
    };
  }
  if (ALLOW_MISSING_WASM) {
    console.warn(`Warning: ${WASM_PATH} not found; embedding empty WASM (--allow-missing-wasm).`);
    return { bytes: Buffer.alloc(0), raw: 0, gzip: 0, missing: true };
  }
  throw new Error(
    `Missing ${WASM_PATH}. Build the Blood core first with "./tools/build-wasm.sh build", ` +
      'or pass --allow-missing-wasm / set CHIMEBOUND_WASM.',
  );
}

async function loadIcon() {
  for (const candidate of [REF_ICON, LOCAL_ICON]) {
    if (fs.existsSync(candidate)) {
      const svg = await fsp.readFile(candidate);
      return {
        path: candidate,
        svgBytes: svg.length,
        href: `data:image/svg+xml;base64,${svg.toString('base64')}`,
      };
    }
  }
  throw new Error(`Missing icon SVG (looked in ${REF_ICON} and ${LOCAL_ICON})`);
}

// ---- Lightweight ES module -> inline module registry bundler --------------

function resolveSpecifier(fromId, spec, moduleIds) {
  if (!spec.startsWith('.')) return spec;
  let resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromId), spec));
  if (!resolved.startsWith('.')) resolved = `./${resolved}`;
  if (moduleIds.has(resolved)) return resolved;
  if (moduleIds.has(`${resolved}.js`)) return `${resolved}.js`;
  if (moduleIds.has(`${resolved}/index.js`)) return `${resolved}/index.js`;
  return resolved;
}

function extractBindingNames(segment) {
  let text = segment.trim();
  if (!text) return [];
  // Strip TypeScript-ish `as`? Not used; plain JS.
  if (text.startsWith('...')) text = text.slice(3).trim();
  // Strip default initializer at top level.
  const eq = findTopLevelChar(text, '=');
  if (eq >= 0) text = text.slice(0, eq).trim();
  if (!text) return [];
  if (text.startsWith('{') || text.startsWith('[')) {
    const end = findMatchingBracket(text, 0);
    const inner = end > 0 ? text.slice(1, end) : text.slice(1);
    const parts = splitTopLevelCommas(inner);
    const names = [];
    for (const part of parts) {
      const item = part.trim();
      if (!item) continue;
      const colon = findTopLevelChar(item, ':');
      const binding = colon >= 0 ? item.slice(colon + 1).trim() : item;
      names.push(...extractBindingNames(binding));
    }
    return names;
  }
  const match = text.match(/^([A-Za-z_$][\w$]*)/);
  return match ? [match[1]] : [];
}

function findTopLevelChar(text, target) {
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < text.length) {
        if (text[i] === '\\') i += 2;
        else if (text[i] === quote) break;
        else i++;
      }
      continue;
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (ch === target && depthParen === 0 && depthBracket === 0 && depthBrace === 0) return i;
  }
  return -1;
}

function findMatchingBracket(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : open === '[' ? ']' : ')';
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < text.length) {
        if (text[i] === '\\') i += 2;
        else if (text[i] === quote) break;
        else i++;
      }
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelCommas(text) {
  const parts = [];
  let start = 0;
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < text.length) {
        if (text[i] === '\\') i += 2;
        else if (text[i] === quote) break;
        else i++;
      }
      continue;
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (ch === ',' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

// Scan a `const|let|var` declaration starting right after the keyword and
// return all bound names (handles comma lists, destructuring, strings,
// template literals and comments).
function scanDeclaratorNames(source, start) {
  const stack = [{ type: 'code', paren: 0, bracket: 0, brace: 0, templateExpr: false }];
  const segments = [];
  let segStart = start;
  let i = start;

  const topFrame = () => stack[stack.length - 1];
  const isTopLevel = () =>
    stack.length === 1 &&
    stack[0].type === 'code' &&
    stack[0].paren === 0 &&
    stack[0].bracket === 0 &&
    stack[0].brace === 0;

  while (i < source.length) {
    const frame = topFrame();
    const ch = source[i];

    if (frame.type === 'single' || frame.type === 'double') {
      if (ch === '\\') i += 2;
      else if ((frame.type === 'single' && ch === "'") || (frame.type === 'double' && ch === '"')) {
        stack.pop();
        i++;
      } else i++;
      continue;
    }
    if (frame.type === 'lineComment') {
      if (ch === '\n') stack.pop();
      i++;
      continue;
    }
    if (frame.type === 'blockComment') {
      if (ch === '*' && source[i + 1] === '/') {
        stack.pop();
        i += 2;
      } else i++;
      continue;
    }
    if (frame.type === 'template') {
      if (ch === '\\') {
        i += 2;
      } else if (ch === '`') {
        stack.pop();
        i++;
      } else if (ch === '$' && source[i + 1] === '{') {
        stack.push({ type: 'code', paren: 0, bracket: 0, brace: 0, templateExpr: true });
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    // code frame
    if (ch === "'") {
      stack.push({ type: 'single' });
      i++;
      continue;
    }
    if (ch === '"') {
      stack.push({ type: 'double' });
      i++;
      continue;
    }
    if (ch === '`') {
      stack.push({ type: 'template' });
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      stack.push({ type: 'lineComment' });
      i += 2;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      stack.push({ type: 'blockComment' });
      i += 2;
      continue;
    }

    if (ch === '(') frame.paren++;
    else if (ch === ')') frame.paren = Math.max(0, frame.paren - 1);
    else if (ch === '[') frame.bracket++;
    else if (ch === ']') frame.bracket = Math.max(0, frame.bracket - 1);
    else if (ch === '{') frame.brace++;
    else if (ch === '}') {
      if (frame.brace > 0) {
        frame.brace--;
      } else if (frame.templateExpr && frame.paren === 0 && frame.bracket === 0 && stack.length > 1) {
        stack.pop();
        i++;
        continue;
      }
    }

    if (isTopLevel()) {
      if (ch === ',') {
        segments.push(source.slice(segStart, i));
        segStart = i + 1;
        i++;
        continue;
      }
      if (ch === ';') {
        segments.push(source.slice(segStart, i));
        return segments.flatMap((segment) => extractBindingNames(segment));
      }
      if (ch === '\n') {
        const soFar = source.slice(segStart, i).trimEnd();
        const lastChar = soFar[soFar.length - 1] || '';
        let j = i + 1;
        while (j < source.length && /\s/.test(source[j])) j++;
        const nextChar = source[j] || '';
        const continues =
          '=,+-*/?&|:(['.includes(lastChar) || '.?:+-*/&|'.includes(nextChar);
        if (!continues) {
          segments.push(source.slice(segStart, i));
          return segments.flatMap((segment) => extractBindingNames(segment));
        }
      }
    }
    i++;
  }
  segments.push(source.slice(segStart));
  return segments.flatMap((segment) => extractBindingNames(segment));
}

function parseNamedList(list) {
  const parts = list
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const match = item.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (match) return `${match[1]}: ${match[2]}`;
      return item;
    });
  return parts.join(', ');
}

function parseImportClause(clause, resolved, uid) {
  const q = JSON.stringify(resolved);
  let rest = clause.trim();
  const out = [];
  let defaultName = null;
  let namespaceName = null;
  let namedList = null;

  const braceMatch = rest.match(/\{([\s\S]*?)\}/);
  if (braceMatch) {
    namedList = braceMatch[1];
    rest = rest.replace(braceMatch[0], '').replace(/,\s*$/, '').trim();
  }
  const nsMatch = rest.match(/\*\s*as\s+([A-Za-z_$][\w$]*)/);
  if (nsMatch) {
    namespaceName = nsMatch[1];
    rest = rest.replace(nsMatch[0], '').replace(/,\s*$/, '').trim();
  }
  rest = rest.replace(/,$/, '').trim();
  if (rest) defaultName = rest;

  if (defaultName && (namespaceName || namedList)) {
    out.push(`const __mod_${uid} = __require(${q});`);
    out.push(`const ${defaultName} = __mod_${uid}.default;`);
    if (namespaceName) out.push(`const ${namespaceName} = __mod_${uid};`);
    if (namedList) {
      const spec = parseNamedList(namedList);
      if (spec) out.push(`const { ${spec} } = __mod_${uid};`);
    }
  } else if (defaultName) {
    out.push(`const ${defaultName} = __require(${q}).default;`);
  } else if (namespaceName) {
    out.push(`const ${namespaceName} = __require(${q});`);
  } else if (namedList) {
    const spec = parseNamedList(namedList);
    if (spec) out.push(`const { ${spec} } = __require(${q});`);
  } else {
    out.push(`__require(${q});`);
  }
  return out.join('\n');
}

function transformModule(source, id, moduleIds) {
  let code = source.replace(/\r\n?/g, '\n');
  const deps = new Set();
  const exportsList = [];
  const warnings = [];
  let uid = 0;

  code = code.replace(
    /\bimport\.meta\.url\b/g,
    '(typeof location!=="undefined"?location.href:"")',
  );
  code = code.replace(
    /\bimport\.meta\b/g,
    '({url:(typeof location!=="undefined"?location.href:"")})',
  );

  // Re-exports first (before generic export statements).
  code = code.replace(
    /^[ \t]*export\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (match, name, spec) => {
      const resolved = resolveSpecifier(id, spec, moduleIds);
      deps.add(resolved);
      return `exports[${JSON.stringify(name)}] = __require(${JSON.stringify(resolved)});`;
    },
  );
  code = code.replace(
    /^[ \t]*export\s*\*\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (match, spec) => {
      const resolved = resolveSpecifier(id, spec, moduleIds);
      deps.add(resolved);
      return `{ const __star_${++uid} = __require(${JSON.stringify(resolved)}); for (const __k in __star_${uid}) { if (__k !== "default" && !Object.prototype.hasOwnProperty.call(exports, __k)) exports[__k] = __star_${uid}[__k]; } }`;
    },
  );
  code = code.replace(
    /^[ \t]*export\s*\{([^}]*)\}\s*from\s+['"]([^'"]+)['"]\s*;?/gm,
    (match, list, spec) => {
      const resolved = resolveSpecifier(id, spec, moduleIds);
      deps.add(resolved);
      const statements = list
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => {
          const parts = item.split(/\s+as\s+/);
          const original = parts[0].trim();
          const local = (parts[1] || parts[0]).trim();
          return `exports[${JSON.stringify(local)}] = __require(${JSON.stringify(resolved)})[${JSON.stringify(original)}];`;
        });
      return statements.join('\n');
    },
  );

  // Static imports.
  code = code.replace(
    /^[ \t]*import\s+((?:[A-Za-z_$][\w$]*(?:\s*,\s*(?:\*\s*as\s+[A-Za-z_$][\w$]*|\{[^}]*\}))?|\*\s*as\s+[A-Za-z_$][\w$]*|\{[^}]*\}))\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (match, clause, spec) => {
      const resolved = resolveSpecifier(id, spec, moduleIds);
      deps.add(resolved);
      if (!resolved.startsWith('.')) {
        warnings.push(`${id}: non-relative import "${spec}"`);
      }
      return parseImportClause(clause, resolved, ++uid);
    },
  );
  code = code.replace(
    /^[ \t]*import\s+['"]([^'"]+)['"]\s*;?/gm,
    (match, spec) => {
      const resolved = resolveSpecifier(id, spec, moduleIds);
      deps.add(resolved);
      if (!resolved.startsWith('.')) {
        warnings.push(`${id}: non-relative import "${spec}"`);
      }
      return `__require(${JSON.stringify(resolved)});`;
    },
  );

  // Local named export list: export { a, b as c };
  code = code.replace(
    /^[ \t]*export\s*\{([^}]*)\}\s*;?/gm,
    (match, list) => {
      for (const item of list.split(',').map((s) => s.trim()).filter(Boolean)) {
        const parts = item.split(/\s+as\s+/);
        const local = parts[0].trim();
        const exported = (parts[1] || parts[0]).trim();
        exportsList.push([exported, local]);
      }
      return '';
    },
  );

  // export default class/function declarations (named or anonymous).
  code = code.replace(
    /^[ \t]*export\s+default\s+((?:async\s+)?function\s+([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*))/gm,
    (match, declaration, fnName, className) => {
      const name = fnName || className;
      exportsList.push(['default', name]);
      return declaration;
    },
  );
  code = code.replace(
    /^[ \t]*export\s+default\s+((?:async\s+)?(?:function|class))\b/gm,
    (match, keyword) => {
      const name = `__default_${++uid}`;
      exportsList.push(['default', name]);
      return `const ${name} = ${keyword}`;
    },
  );
  // export default Identifier;
  code = code.replace(
    /^[ \t]*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?/gm,
    (match, name) => {
      exportsList.push(['default', name]);
      return '';
    },
  );
  // Remaining export default <expression>.
  code = code.replace(/^[ \t]*export\s+default\s+/gm, 'exports["default"] = ');

  // Named export declarations.
  code = code.replace(
    /^([ \t]*)export\s+(async\s+function|function|class)\s+([A-Za-z_$][\w$]*)/gm,
    (match, indent, keyword, name) => {
      exportsList.push([name, name]);
      return `${indent}${keyword} ${name}`;
    },
  );
  code = code.replace(
    /^([ \t]*)export\s+(const|let|var)\s+/gm,
    (match, indent, keyword, offset, fullString) => {
      const names = scanDeclaratorNames(fullString, offset + match.length);
      for (const name of names) exportsList.push([name, name]);
      return `${indent}${keyword} `;
    },
  );

  // Any remaining export keyword is unexpected; fail loudly with context.
  const leftover = code.match(/^[ \t]*(?:import|export)\b.*/m);
  if (leftover) {
    throw new Error(`Unhandled module syntax in ${id}: ${leftover[0].trim()}`);
  }

  const seen = new Set();
  const assignments = [];
  for (const [exported, local] of exportsList) {
    if (seen.has(exported)) continue;
    seen.add(exported);
    assignments.push(`exports[${JSON.stringify(exported)}] = ${local};`);
  }
  if (assignments.length) {
    code += `\n${assignments.join('\n')}\n`;
  }
  return { code, deps, warnings };
}

async function collectFiles(dir, extensions) {
  const out = [];
  async function walk(current) {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (extensions.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
        out.push(full);
      }
    }
  }
  await walk(dir);
  return out;
}

function getAttr(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(re);
  return match ? (match[1] != null ? match[1] : match[2] != null ? match[2] : match[3]) : null;
}

function resolveSrcPath(srcDir, ref) {
  const clean = ref.split(/[?#]/)[0];
  if (!clean || /^(https?:)?\/\//i.test(clean) || clean.startsWith('data:')) return null;
  const resolved = path.resolve(srcDir, clean.replace(/^\/+/, ''));
  const rel = path.relative(srcDir, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

async function replaceAsync(text, regex, replacer) {
  const matches = [];
  text.replace(regex, (...args) => {
    matches.push(args);
    return args[0];
  });
  if (!matches.length) return text;
  const replacements = await Promise.all(matches.map((args) => replacer(...args)));
  let index = 0;
  return text.replace(regex, () => replacements[index++]);
}

function escapeStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

function safeScriptText(text) {
  return text.replace(/<\/script/gi, '<\\/script');
}

async function buildStandaloneHtml({
  assetsJson,
  moduleDefs,
  faviconHref,
  srcDir,
  warnings,
}) {
  const indexPath = path.join(srcDir, 'index.html');
  let html = null;
  let entriesFromHtml = [];
  const inlineModules = [];
  const cssSizes = [];
  const hasIndex = fs.existsSync(indexPath);

  if (hasIndex) {
    html = await fsp.readFile(indexPath, 'utf8');

    html = await replaceAsync(html, /<link\b([^>]*?)\/?>/gi, async (match, attrs) => {
      const rel = (getAttr(attrs, 'rel') || '').toLowerCase();
      const href = getAttr(attrs, 'href');
      if (rel.includes('stylesheet')) {
        if (!href) return '';
        if (/^(https?:)?\/\//i.test(href)) {
          warnings.push(`Removed external stylesheet: ${href}`);
          return '';
        }
        const cssPath = resolveSrcPath(srcDir, href);
        if (cssPath && fs.existsSync(cssPath)) {
          const css = await fsp.readFile(cssPath, 'utf8');
          cssSizes.push(Buffer.byteLength(css));
          return `<style>\n${escapeStyle(css)}\n</style>`;
        }
        warnings.push(`Missing local stylesheet: ${href}`);
        return '';
      }
      if (rel.includes('icon')) return '';
      if (rel === 'canonical') return match;
      if (rel.includes('preload') || rel.includes('prefetch') || rel.includes('manifest')) {
        return '';
      }
      if (/^(https?:)?\/\//i.test(href || '')) {
        warnings.push(`Removed external link: ${href}`);
        return '';
      }
      return match;
    });

    html = await replaceAsync(
      html,
      /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
      async (match, attrs, body) => {
        const src = getAttr(attrs, 'src');
        const type = (getAttr(attrs, 'type') || '').toLowerCase();
        if (src) {
          if (/^(https?:)?\/\//i.test(src)) {
            warnings.push(`Removed external script: ${src}`);
            return '';
          }
          const local = resolveSrcPath(srcDir, src);
          if (local && fs.existsSync(local) && /\.m?js$/i.test(local)) {
            const rel = `./${path.relative(srcDir, local).split(path.sep).join('/')}`;
            entriesFromHtml.push(rel);
            return '';
          }
          warnings.push(`Removed unresolved script: ${src}`);
          return '';
        }
        if (type === 'module') {
          if (body.trim()) {
            const id = `./__inline_${inlineModules.length}.js`;
            inlineModules.push({ id, code: body });
            entriesFromHtml.push(id);
          }
          return '';
        }
        return match;
      },
    );
  }

  // Resolve all modules and transform them (including any inline module entry).
  const jsFiles = await collectFiles(srcDir, ['.js']);
  const moduleIds = new Set();
  const rawModules = new Map();
  for (const file of jsFiles) {
    const id = `./${path.relative(srcDir, file).split(path.sep).join('/')}`;
    moduleIds.add(id);
    rawModules.set(id, await fsp.readFile(file, 'utf8'));
  }
  for (const inline of inlineModules) {
    moduleIds.add(inline.id);
    rawModules.set(inline.id, inline.code);
  }

  for (const id of moduleIds) {
    if (moduleDefs[id] != null) continue;
    const transformed = transformModule(rawModules.get(id), id, moduleIds);
    moduleDefs[id] = transformed.code;
    warnings.push(...transformed.warnings);
  }

  let resolvedEntries = [];
  if (hasIndex) {
    resolvedEntries = [...new Set(entriesFromHtml)];
    if (!resolvedEntries.length && moduleIds.has('./app.js')) resolvedEntries.push('./app.js');
  } else {
    resolvedEntries = moduleIds.has('./app.js') ? ['./app.js'] : [...moduleIds].sort();
  }
  // Update bundle with resolved entries.
  let finalBundleJs = (() => {
    const parts = [];
    parts.push('var __defs = {');
    for (const [id, code] of Object.entries(moduleDefs)) {
      parts.push(`  ${JSON.stringify(id)}: function(module, exports, __require) {\n${code}\n},`);
    }
    parts.push('};');
    parts.push('var __cache = {};');
    parts.push(
      'function __require(id) {\n' +
        '  if (Object.prototype.hasOwnProperty.call(__cache, id)) return __cache[id].exports;\n' +
        '  var def = __defs[id];\n' +
        '  if (!def) throw new Error("Chimebound bundle: missing module " + id);\n' +
        '  var m = __cache[id] = { id: id, exports: {} };\n' +
        '  def.call(m.exports, m, m.exports, __require);\n' +
        '  return m.exports;\n' +
        '}',
    );
    for (const entry of resolvedEntries) parts.push(`__require(${JSON.stringify(entry)});`);
    return parts.join('\n');
  })();

  const faviconTag = `<link rel="icon" type="image/svg+xml" href="${faviconHref}">`;
  const scriptBlock = safeScriptText(
    `window.__CHIMEBOUND_ASSETS__ = ${assetsJson};\n${finalBundleJs}`,
  );

  if (!hasIndex) {
    const cssFiles = await collectFiles(srcDir, ['.css']);
    const cssBlocks = [];
    for (const cssPath of cssFiles) {
      const css = await fsp.readFile(cssPath, 'utf8');
      cssSizes.push(Buffer.byteLength(css));
      cssBlocks.push(`<style>\n${escapeStyle(css)}\n</style>`);
    }
    html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#062031">
<title>Chimebound</title>
${faviconTag}
${cssBlocks.join('\n')}
</head>
<body>
<div id="app"></div>
<script>
(function(){
"use strict";
${scriptBlock}
})();
</script>
</body>
</html>
`;
  } else {
    if (html.includes('</head>')) {
      html = html.replace(/<\/head>/i, `  ${faviconTag}\n</head>`);
    } else {
      html = `${faviconTag}\n${html}`;
    }
    const fullScript = `<script>\n(function(){\n"use strict";\n${scriptBlock}\n})();\n</script>`;
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${fullScript}\n</body>`);
    } else {
      html += `\n${fullScript}\n`;
    }
  }

  // Zero external resource references (ignore metadata-only canonical links).
  const externalMatches = (
    html.match(/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["'](?:https?:)?\/\/[^"']+["'][^>]*>/gi) || []
  ).filter((tag) => !/\brel\s*=\s*["']canonical["']/i.test(tag));
  if (externalMatches.length) {
    warnings.push(`External tags still present (${externalMatches.length}): ${externalMatches[0].slice(0, 120)}`);
  }

  return {
    html,
    entries: resolvedEntries,
    cssRaw: cssSizes.reduce((sum, n) => sum + n, 0),
    scriptBytes: Buffer.byteLength(finalBundleJs),
  };
}

async function main() {
  const started = Date.now();
  await loadManifest();

  const wasm = await loadWasm();
  const icon = await loadIcon();
  const assets = await buildAssets();

  const assetsObject = {
    wasm: wasm.bytes.toString('base64'),
    prints: assets.prints,
    notes: assets.notes,
    ambience: assets.ambience,
    audioMime: assets.audioMime,
  };
  const assetsJson = JSON.stringify(assetsObject)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const warnings = [];
  const moduleDefs = Object.create(null);
  const built = await buildStandaloneHtml({
    assetsJson,
    moduleDefs,
    faviconHref: icon.href,
    srcDir: SRC_DIR,
    warnings,
  });

  const outDir = path.dirname(OUT_PATH);
  await fsp.mkdir(outDir, { recursive: true });
  await fsp.writeFile(OUT_PATH, built.html, 'utf8');

  const htmlBytes = Buffer.byteLength(built.html);
  const htmlGzip = zlib.gzipSync(Buffer.from(built.html)).length;
  const jsSourceBytes = await (async () => {
    const files = await collectFiles(SRC_DIR, ['.js']);
    let total = 0;
    for (const f of files) total += (await fsp.stat(f)).size;
    return total;
  })();

  console.log('Chimebound standalone bundle');
  console.log(`  Output:    ${OUT_PATH}`);
  console.log(`  WASM:      raw ${formatBytes(wasm.raw)}, gzip ${formatBytes(wasm.gzip)}${wasm.missing ? ' (missing)' : ''}`);
  console.log(`  JS/CSS:    source ${formatBytes(jsSourceBytes + built.cssRaw)}, bundled script ${formatBytes(built.scriptBytes)}`);
  console.log(`  WebPs:     10 files, raw ${formatBytes(assets.sizes.printsRaw)}, base64 ${formatBytes(assets.sizes.printsB64)}`);
  console.log(
    `  Notes:     72 files, MP3 raw ${formatBytes(assets.sizes.notesRaw)}, base64 ${formatBytes(assets.sizes.notesB64)} ` +
      `(cache ${cacheHits} hits / ${cacheMisses} encodes)`,
  );
  console.log(`  Ambience:  10 files, MP3 raw ${formatBytes(assets.sizes.ambienceRaw)}, base64 ${formatBytes(assets.sizes.ambienceB64)}`);
  const iconLabel = icon.path.startsWith(`${REPO_ROOT}${path.sep}`)
    ? path.relative(REPO_ROOT, icon.path)
    : icon.path;
  console.log(`  Icon:      ${iconLabel} (${formatBytes(icon.svgBytes)})`);
  console.log(`  Modules:   ${built.entries.length ? built.entries.join(', ') : '(no entry)'}`);
  console.log(`  HTML:      raw ${formatBytes(htmlBytes)} (${htmlBytes} bytes), gzip ${formatBytes(htmlGzip)}`);
  console.log(`  Built in   ${((Date.now() - started) / 1000).toFixed(2)} s`);
  if (warnings.length) {
    console.log('  Warnings:');
    for (const warning of [...new Set(warnings)]) console.log(`    - ${warning}`);
  }
}

main().catch((err) => {
  console.error(`Bundle failed: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});

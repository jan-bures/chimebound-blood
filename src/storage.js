// Chimebound browser persistence.
//
// Mirrors every SharedPreferences key, default and encoding from the Android
// reference (Journey.java, LakeView.java, Volumes.java, Music.java) under a
// "chimebound:" localStorage prefix, with a safe in-memory fallback so file://
// and private browsing never throw.

export const STORAGE_PREFIX = "chimebound:";
export const MODES = Object.freeze({ TRAIL: 0, DAILY: 1, FREE: 2 });
export const MAX_KEEPSAKES = 24;
export const LONG_MIN = -9223372036854775808n;
export const PATTERN_COUNT = 18;
export const SCENES = Object.freeze([
  "Lantern Lake",
  "Moonlit Shrine",
  "Winter Hollow",
  "Clover Garden",
  "Starfall Ridge",
  "Sunlit Cove",
  "Rainy Quarter",
  "Outer Orbit",
  "Midnight Reef",
  "Ember Canyon",
]);
export const VOLUME_LABELS = Object.freeze([
  "Master",
  "Tap sounds",
  "Finish music",
  "Ambience",
]);
export const VOLUME_KEYS = Object.freeze(["master", "taps", "music", "ambience"]);

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/** Canonical decimal string for a Java long. Accepts number, bigint or string. */
export function toLongString(value, fallback = "0") {
  try {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return fallback;
      return BigInt(Math.trunc(value)).toString();
    }
    if (typeof value === "string") {
      const text = value.trim();
      if (/^[+-]?\d+$/.test(text)) return BigInt(text).toString();
    }
  } catch {
    // fall through
  }
  return toLongString(fallback, "0");
}

/** Java LocalDate.now().toEpochDay() in the user's local timezone. */
export function localEpochDay(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  if (typeof btoa === "function") return btoa(binary);
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  throw new Error("Base64 encoder unavailable");
}

function base64ToBytes(text) {
  if (!text) return new Uint8Array(0);
  const clean = String(text).replace(/\s+/g, "");
  if (typeof atob === "function") {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(clean, "base64"));
  throw new Error("Base64 decoder unavailable");
}

/** Encode Play.marks (byte[] with EMPTY=0, LINE=1, CROSS=-1) as NO_WRAP base64. */
export function encodeMarks(marks) {
  if (marks == null) return "";
  if (typeof marks === "string") return marks;
  const bytes = new Uint8Array(marks.length);
  for (let i = 0; i < marks.length; i++) bytes[i] = Number(marks[i]) & 0xff;
  return bytesToBase64(bytes);
}

/** Decode base64 marks into a plain array of -1 / 0 / 1 values. */
export function decodeMarks(raw) {
  if (!raw) return [];
  const bytes = base64ToBytes(raw);
  const out = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] > 127 ? bytes[i] - 256 : bytes[i];
  return out;
}

function indicesToBitsetBytes(indices) {
  const list = [];
  let max = -1;
  for (const raw of indices) {
    const index = Number(raw);
    if (Number.isInteger(index) && index >= 0) {
      list.push(index);
      if (index > max) max = index;
    }
  }
  if (max < 0) return new Uint8Array(0);
  const bytes = new Uint8Array((max >> 3) + 1);
  for (const index of list) bytes[index >> 3] |= 1 << (index & 7);
  return bytes;
}

function flagsToBitsetBytes(flags) {
  const list = Array.from(flags);
  let max = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i] !== 0 && list[i] !== false) max = i;
  }
  if (max < 0) return new Uint8Array(0);
  const bytes = new Uint8Array((max >> 3) + 1);
  for (let i = 0; i <= max; i++) {
    if (list[i] && list[i] !== 0 && list[i] !== false) bytes[i >> 3] |= 1 << (i & 7);
  }
  return bytes;
}

function bitsetBytesToIndices(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (!byte) continue;
    for (let bit = 0; bit < 8; bit++) {
      if (byte & (1 << bit)) out.push(i * 8 + bit);
    }
  }
  return out;
}

/**
 * Encode a BitSet closure set exactly like Java Base64.encodeToString(BitSet.toByteArray(), NO_WRAP).
 * Accepts:
 *  - a base64 string (returned unchanged)
 *  - a Set or array of edge indices
 *  - an array/typed array of per-edge 0/1 flags (e.g. view.eClosure)
 *  - { format: "indices" | "flags" | "bitset" } to disambiguate
 */
export function encodeClosures(closures, options = {}) {
  if (closures == null) return "";
  if (typeof closures === "string") return closures;
  const format = options.format;
  if (closures instanceof Set) {
    return bytesToBase64(indicesToBitsetBytes(closures));
  }
  if (format === "bitset") {
    return bytesToBase64(closures instanceof Uint8Array ? closures : Uint8Array.from(closures, (v) => v & 0xff));
  }
  const array = Array.from(closures);
  let resolved = format;
  if (!resolved) {
    const binary = array.every((v) => v === 0 || v === 1 || v === false || v === true);
    if (binary) {
      // Int32Array/Int16Array eClosure views are flags; plain arrays of 0/1 are
      // treated as flags too. Pass {format:"indices"} for the rare [0,1] index set.
      resolved = "flags";
    } else {
      resolved = "indices";
    }
  }
  return bytesToBase64(
    resolved === "flags" ? flagsToBitsetBytes(array) : indicesToBitsetBytes(array)
  );
}

/** Decode BitSet base64 into sorted edge indices (matches core.loadMarks). */
export function decodeClosures(raw) {
  if (!raw) return [];
  return bitsetBytesToIndices(base64ToBytes(raw));
}

/** Decode BitSet base64 into per-edge 0/1 flags of length edgeCount (or highest bit + 1). */
export function decodeClosureFlags(raw, edgeCount = 0) {
  const indices = decodeClosures(raw);
  let length = Math.max(0, Number(edgeCount) | 0);
  if (indices.length) length = Math.max(length, indices[indices.length - 1] + 1);
  const flags = new Uint8Array(length);
  for (const index of indices) if (index < length) flags[index] = 1;
  return flags;
}

function parseKeepsakePart(raw) {
  if (typeof raw !== "string" || raw.length === 0) return null;
  const parts = raw.split(",");
  if (parts.length < 10) return null;
  try {
    const nums = parts.slice(0, 10).map((part) => part.trim());
    for (let i = 0; i < 10; i++) {
      if (!/^[+-]?\d+$/.test(nums[i])) return null;
    }
    return {
      pattern: Number.parseInt(nums[0], 10),
      variant: Number.parseInt(nums[1], 10),
      size: Number.parseInt(nums[2], 10),
      rule: Number.parseInt(nums[3], 10),
      difficulty: Number.parseInt(nums[4], 10),
      seed: BigInt(nums[5]),
      scene: Number.parseInt(nums[6], 10),
      style: Number.parseInt(nums[7], 10),
      afterHours: Number.parseInt(nums[8], 10) !== 0,
      original: Number.parseInt(nums[9], 10) !== 0,
    };
  } catch {
    return null;
  }
}

/** Normalize a keepsake record to exact Journey.Keepsake fields (seed is BigInt). */
export function normalizeKeepsake(keepsake) {
  if (!keepsake || typeof keepsake !== "object") return null;
  const seedText = toLongString(keepsake.seed ?? 0, "0");
  return {
    pattern: Number(keepsake.pattern ?? 0) | 0,
    variant: Number(keepsake.variant ?? 0) | 0,
    size: Number(keepsake.size ?? 0) | 0,
    rule: Number(keepsake.rule ?? 0) | 0,
    difficulty: Number(keepsake.difficulty ?? 0) | 0,
    seed: BigInt(seedText),
    scene: Number(keepsake.scene ?? 0) | 0,
    style: Number(keepsake.style ?? 0) === 1 ? 1 : 0,
    afterHours: keepsake.afterHours == null ? true : !!keepsake.afterHours,
    original: !!keepsake.original,
  };
}

/** Exact Journey.Keepsake.encode() 10-field format. */
export function encodeKeepsake(keepsake) {
  const k = normalizeKeepsake(keepsake);
  if (!k) return "";
  return (
    k.pattern + "," + k.variant + "," + k.size + "," + k.rule + "," + k.difficulty + "," +
    k.seed.toString() + "," + k.scene + "," + k.style + "," + (k.afterHours ? 1 : 0) + "," +
    (k.original ? 1 : 0)
  );
}

/** Exact Journey.Keepsake.decode(); returns null on malformed input. */
export function decodeKeepsake(raw) {
  return parseKeepsakePart(raw);
}

/** Exact Journey.Keepsake.id(): scene/style/afterHours do not participate. */
export function keepsakeId(keepsake) {
  const k = normalizeKeepsake(keepsake);
  if (!k) return "";
  return (
    k.pattern + "," + k.variant + "," + k.size + "," + k.rule + "," + k.difficulty + "," +
    k.seed.toString() + "," + (k.original ? 1 : 0)
  );
}

class MemoryStorage {
  constructor() {
    this._map = new Map();
  }
  get length() {
    return this._map.size;
  }
  key(index) {
    return Array.from(this._map.keys())[index] ?? null;
  }
  getItem(key) {
    return this._map.has(key) ? this._map.get(key) : null;
  }
  setItem(key, value) {
    this._map.set(key, String(value));
  }
  removeItem(key) {
    this._map.delete(key);
  }
  clear() {
    this._map.clear();
  }
}

function createBackend(provided) {
  if (
    provided &&
    typeof provided.getItem === "function" &&
    typeof provided.setItem === "function"
  ) {
    return provided;
  }
  try {
    const store = typeof globalThis !== "undefined" ? globalThis.localStorage : null;
    if (store) {
      const probe = STORAGE_PREFIX + "__probe__";
      store.setItem(probe, "1");
      store.removeItem(probe);
      return store;
    }
  } catch {
    // Safari private mode, file://, disabled storage...
  }
  return new MemoryStorage();
}

class SafeStore {
  constructor(backend, prefix) {
    this.backend = backend;
    this.prefix = prefix;
    // Session overlay keeps writes alive even when the backend rejects them.
    this.overlay = new Map();
  }
  _key(key) {
    return this.prefix + key;
  }
  get(key) {
    const full = this._key(key);
    if (this.overlay.has(full)) return this.overlay.get(full);
    try {
      const value = this.backend.getItem(full);
      return value == null ? null : String(value);
    } catch {
      return null;
    }
  }
  set(key, value) {
    const full = this._key(key);
    const text = String(value);
    this.overlay.set(full, text);
    try {
      this.backend.setItem(full, text);
    } catch {
      // Keep the overlay value; persistence is best-effort.
    }
  }
  remove(key) {
    const full = this._key(key);
    this.overlay.delete(full);
    try {
      this.backend.removeItem(full);
    } catch {
      // ignore
    }
  }
  keys() {
    const out = new Set();
    try {
      const length = Number(this.backend.length) || 0;
      for (let i = 0; i < length; i++) {
        const full = this.backend.key(i);
        if (typeof full === "string" && full.startsWith(this.prefix)) {
          out.add(full.slice(this.prefix.length));
        }
      }
    } catch {
      // ignore
    }
    for (const full of this.overlay.keys()) {
      if (full.startsWith(this.prefix)) out.add(full.slice(this.prefix.length));
    }
    return Array.from(out);
  }
  clear() {
    for (const key of this.keys()) this.remove(key);
    this.overlay.clear();
  }
}

export class ChimeboundStorage {
  /**
   * @param {{ storage?: Storage, prefix?: string, now?: () => Date }} [options]
   */
  constructor(options = {}) {
    this.options = options;
    this.prefix = options.prefix || STORAGE_PREFIX;
    this.backend = createBackend(options.storage);
    this.store = new SafeStore(this.backend, this.prefix);
  }

  // ------------------------------------------------------------------ raw
  getItem(key, fallback = null) {
    const value = this.store.get(String(key));
    return value == null ? fallback : value;
  }

  setItem(key, value) {
    if (value == null) {
      this.removeItem(key);
      return;
    }
    if (typeof value === "boolean") this.store.set(String(key), value ? "true" : "false");
    else this.store.set(String(key), String(value));
  }

  removeItem(key) {
    this.store.remove(String(key));
  }

  has(key) {
    return this.store.get(String(key)) != null;
  }

  keys() {
    return this.store.keys();
  }

  clear() {
    this.store.clear();
  }

  getString(key, fallback = "") {
    const value = this.getItem(key);
    return value == null ? fallback : value;
  }

  setString(key, value) {
    this.setItem(key, value == null ? "" : String(value));
  }

  getInt(key, fallback = 0) {
    const raw = this.getItem(key);
    if (raw == null || raw === "") return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  setInt(key, value) {
    const number = Number(value);
    this.setItem(key, String(Number.isFinite(number) ? Math.trunc(number) : 0));
  }

  getFloat(key, fallback = 0) {
    const raw = this.getItem(key);
    if (raw == null || raw === "") return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  setFloat(key, value) {
    const number = Number(value);
    this.setItem(key, String(Number.isFinite(number) ? number : 0));
  }

  getBool(key, fallback = false) {
    const raw = this.getItem(key);
    if (raw == null) return fallback;
    const text = String(raw).trim().toLowerCase();
    if (text === "true" || text === "1") return true;
    if (text === "false" || text === "0") return false;
    return fallback;
  }

  setBool(key, value) {
    this.setItem(key, value ? "true" : "false");
  }

  getLongString(key, fallback = "0") {
    const raw = this.getItem(key);
    if (raw == null || raw === "") return toLongString(fallback, "0");
    return toLongString(raw, toLongString(fallback, "0"));
  }

  getLong(key, fallback = 0n) {
    return BigInt(this.getLongString(key, toLongString(fallback, "0")));
  }

  setLong(key, value) {
    this.setItem(key, toLongString(value, "0"));
  }

  // ----------------------------------------------------------- progression
  getMode() {
    return clamp(this.getInt("mode", MODES.TRAIL), 0, 2);
  }

  setMode(mode) {
    const value = clamp(Number(mode) | 0, 0, 2);
    this.setInt("mode", value);
    return value;
  }

  getLevel() {
    return Math.max(1, this.getInt("level", 1));
  }

  setLevel(level) {
    const value = Math.max(1, Number(level) | 0);
    this.setInt("level", value);
    return value;
  }

  getWins() {
    return Math.max(0, this.getInt("wins", 0));
  }

  setWins(wins) {
    const value = Math.max(0, Number(wins) | 0);
    this.setInt("wins", value);
    return value;
  }

  incrementWins(by = 1) {
    const value = this.getWins() + (Number(by) | 0);
    this.setWins(value);
    return this.getWins();
  }

  getLastWin(mode) {
    return this.getLong(Number(mode) + "lastWin", LONG_MIN);
  }

  setLastWin(mode, seed) {
    this.setLong(Number(mode) + "lastWin", seed);
  }

  isCredited(mode, seed) {
    const value = toLongString(seed, "0");
    return this.getLastWin(mode) === BigInt(value);
  }

  localEpochDay(date) {
    if (date === undefined && typeof this.options.now === "function") {
      return localEpochDay(this.options.now());
    }
    return localEpochDay(date);
  }

  // ------------------------------------------------------------------ saves
  saveKey(mode, seed) {
    return (Number(mode) | 0) + "." + toLongString(seed, "0");
  }

  /** Returns the normalized per-mode save or null when no matching save exists. */
  getSave(mode, options = {}) {
    const m = Number(mode) | 0;
    const slot = "save" + m;
    const key = this.getString(slot, "");
    if (!key) return null;
    const prefix = m + ".";
    if (!key.startsWith(prefix)) return null;
    const seedText = toLongString(key.slice(prefix.length), "0");
    let seed;
    try {
      seed = BigInt(seedText);
    } catch {
      return null;
    }
    const marksBase64 = this.getString(slot + "marks", "");
    const closuresBase64 = this.getString(slot + "closures", "");
    const closures = decodeClosures(closuresBase64);
    const edgeCount = options.edgeCount != null ? options.edgeCount : 0;
    const save = {
      mode: m,
      key,
      seed,
      seedText,
      pattern: this.has(slot + "pattern") ? this.getInt(slot + "pattern", 0) : m === MODES.FREE ? this.getInt("pattern", 0) : 0,
      variant: this.has(slot + "variant") ? this.getInt(slot + "variant", 0) : m === MODES.FREE ? this.getInt("variant", 0) : 0,
      size: this.has(slot + "size") ? this.getInt(slot + "size", 0) : m === MODES.FREE ? this.getInt("size", 0) : 0,
      rule: this.has(slot + "rule") ? this.getInt(slot + "rule", 0) : m === MODES.FREE ? this.getInt("rule", 0) : 0,
      difficulty: this.has(slot + "difficulty") ? this.getInt(slot + "difficulty", 0) : m === MODES.FREE ? this.getInt("difficulty", 0) : 0,
      scene: this.has(slot + "scene") ? this.getInt(slot + "scene", 0) : m === MODES.FREE ? this.getInt("scene", 0) : 0,
      original: this.getBool(slot + "original", false),
      layoutVer: this.getInt(slot + "layout", 1),
      marks: decodeMarks(marksBase64),
      marksBase64,
      closures,
      closuresBase64,
      closureFlags: decodeClosureFlags(closuresBase64, edgeCount),
      moves: this.getInt(slot + "moves", 0),
      hints: this.getInt(slot + "hints", 0),
      won: this.getBool(slot + "won", false),
      credited: this.isCredited(m, seedText),
    };
    return save;
  }

  getSaveFor(mode, seed) {
    const save = this.getSave(mode);
    if (!save) return null;
    return save.seedText === toLongString(seed, "0") ? save : null;
  }

  /**
   * Persist a per-mode save using the exact original keys plus explicit puzzle
   * fields. `won` credits {m}lastWin and the global wins counter once.
   */
  savePuzzle(mode, save = {}) {
    const m = Number(mode) | 0;
    const slot = "save" + m;
    const previousKey = this.getString(slot, "");
    let seedText;
    if (save.seed != null) seedText = toLongString(save.seed, "0");
    else if (save.key != null) {
      const keyText = String(save.key);
      const dot = keyText.indexOf(".");
      seedText = toLongString(dot >= 0 ? keyText.slice(dot + 1) : keyText, "0");
    } else {
      const prefix = m + ".";
      if (!previousKey.startsWith(prefix)) return null;
      seedText = toLongString(previousKey.slice(prefix.length), "0");
    }
    const key = m + "." + seedText;
    const sameSave = previousKey === key;
    // Preserve puzzle metadata on follow-up saves that only carry marks/moves.
    const fieldInt = (field, value, fallback = 0) => {
      if (value != null) return Number(value) | 0;
      if (sameSave && this.has(slot + field)) return this.getInt(slot + field, fallback);
      if (m === MODES.FREE) return this.getInt(field, fallback);
      return fallback;
    };
    const pattern = fieldInt("pattern", save.pattern, 0);
    const variant = fieldInt("variant", save.variant, 0);
    const size = fieldInt("size", save.size, 0);
    const rule = fieldInt("rule", save.rule, 0);
    const difficulty = fieldInt("difficulty", save.difficulty, 0);
    const scene = fieldInt("scene", save.scene, 0);
    const original = save.original != null ? !!save.original : sameSave ? this.getBool(slot + "original", false) : false;
    const layoutVer = save.layoutVer != null
      ? Number(save.layoutVer) | 0
      : save.layout != null
        ? Number(save.layout) | 0
        : sameSave && this.has(slot + "layout")
          ? this.getInt(slot + "layout", 3)
          : 3;
    const marksBase64 = save.marksBase64 != null ? String(save.marksBase64) : encodeMarks(save.marks ?? []);
    let closuresBase64;
    if (save.closuresBase64 != null) closuresBase64 = String(save.closuresBase64);
    else if (save.closureFlags != null) closuresBase64 = encodeClosures(save.closureFlags, { format: "flags" });
    else closuresBase64 = encodeClosures(save.closures ?? [], { format: save.closureFormat });
    const moves = save.moves != null ? Number(save.moves) | 0 : 0;
    const hints = save.hints != null ? Number(save.hints) | 0 : 0;
    const won = !!save.won;

    this.setString(slot, key);
    this.setInt(slot + "pattern", pattern);
    this.setInt(slot + "variant", variant);
    this.setInt(slot + "size", size);
    this.setInt(slot + "rule", rule);
    this.setInt(slot + "difficulty", difficulty);
    this.setInt(slot + "scene", scene);
    this.setBool(slot + "original", original);
    this.setString(slot + "marks", marksBase64);
    this.setString(slot + "closures", closuresBase64);
    this.setInt(slot + "moves", moves);
    this.setInt(slot + "hints", hints);
    this.setInt(slot + "layout", layoutVer);
    this.setBool(slot + "won", won);

    if (m === MODES.FREE) {
      this.setLong("seed", seedText);
      this.setInt("pattern", pattern);
      this.setInt("variant", variant);
      this.setInt("size", size);
      this.setInt("rule", rule);
      this.setInt("difficulty", difficulty);
      this.setInt("scene", scene);
    }
    if (won) {
      if (!this.isCredited(m, seedText)) {
        this.setLong(m + "lastWin", seedText);
        this.setInt("wins", this.getWins() + 1);
      }
      if (m === MODES.DAILY) {
        const day = Number.parseInt(seedText, 10);
        if (Number.isFinite(day)) this.setDailyDone(true, day);
      }
    }
    return this.getSave(m);
  }

  clearSave(mode) {
    const slot = "save" + (Number(mode) | 0);
    for (const suffix of [
      "", "pattern", "variant", "size", "rule", "difficulty", "scene", "original",
      "marks", "closures", "moves", "hints", "layout", "won",
    ]) {
      this.removeItem(slot + suffix);
    }
  }

  // ------------------------------------------------------------------ views
  getView(mode) {
    const slot = "view" + (Number(mode) | 0);
    const key = this.getString(slot, "");
    if (!key) return null;
    return {
      key,
      zoom: this.getFloat(slot + "zoom", 1),
      x: this.getFloat(slot + "x", 0),
      y: this.getFloat(slot + "y", 0),
    };
  }

  setView(mode, view = {}) {
    const slot = "view" + (Number(mode) | 0);
    if (view.key != null) this.setString(slot, String(view.key));
    this.setFloat(slot + "zoom", view.zoom != null ? view.zoom : 1);
    this.setFloat(slot + "x", view.x != null ? view.x : 0);
    this.setFloat(slot + "y", view.y != null ? view.y : 0);
  }

  clearView(mode) {
    const slot = "view" + (Number(mode) | 0);
    this.removeItem(slot);
    this.removeItem(slot + "zoom");
    this.removeItem(slot + "x");
    this.removeItem(slot + "y");
  }

  getViewFor(mode, key) {
    const view = this.getView(mode);
    if (!view || view.key !== String(key)) return null;
    return view;
  }

  /** Mirrors LakeView.rememberView(): at home clears the stored view instead of saving (1,0,0). */
  rememberView(mode, key, view = {}, atHome = false) {
    if (atHome) {
      this.clearView(mode);
      return false;
    }
    this.setView(mode, {
      key,
      zoom: view.zoom != null ? view.zoom : 1,
      x: view.x != null ? view.x : 0,
      y: view.y != null ? view.y : 0,
    });
    return true;
  }

  // ------------------------------------------------------------------ daily
  getDailyDate(fallback = null) {
    if (!this.has("dailyDate")) return fallback;
    return this.getInt("dailyDate", fallback == null ? 0 : fallback);
  }

  setDailyDate(epochDay) {
    this.setInt("dailyDate", epochDay);
    return this.getDailyDate();
  }

  getDailyDone() {
    return this.getBool("dailyDone", false);
  }

  setDailyDone(done, epochDay) {
    const value = !!done;
    this.setBool("dailyDone", value);
    if (epochDay != null) this.setDailyDate(epochDay);
    return value;
  }

  isDailySolved(epochDay = this.localEpochDay()) {
    const day = Number(epochDay) | 0;
    const storedDate = this.getDailyDate(null);
    if (this.getDailyDone() && (storedDate == null || storedDate === day)) return true;
    return this.isCredited(MODES.DAILY, day);
  }

  isDailyDone(epochDay = this.localEpochDay()) {
    return this.isDailySolved(epochDay);
  }

  markDailySolved(epochDay = this.localEpochDay()) {
    const day = Number(epochDay) | 0;
    this.setDailyDone(true, day);
    return day;
  }

  getDailyState(epochDay = this.localEpochDay()) {
    const day = Number(epochDay) | 0;
    const solved = this.isDailySolved(day);
    const save = this.getSave(MODES.DAILY);
    const inProgress = !!save && save.seedText === String(day) && !solved;
    return { day, solved, done: solved, inProgress, date: this.getDailyDate() };
  }

  // --------------------------------------------------------------- favorites
  getFavorites() {
    const out = [];
    const seen = new Set();
    for (let pattern = 0; pattern < PATTERN_COUNT; pattern++) {
      const key = "favorite" + pattern;
      if (this.has(key)) {
        out.push({ pattern, variant: this.getInt(key, 0) });
        seen.add(pattern);
      }
    }
    for (const key of this.keys()) {
      const match = /^favorite(\d+)$/.exec(key);
      if (!match) continue;
      const pattern = Number.parseInt(match[1], 10);
      if (!seen.has(pattern)) {
        out.push({ pattern, variant: this.getInt(key, 0) });
        seen.add(pattern);
      }
    }
    out.sort((a, b) => a.pattern - b.pattern);
    return out;
  }

  isFavorite(pattern) {
    return this.has("favorite" + (Number(pattern) | 0));
  }

  getFavoriteVariant(pattern, fallback = 0) {
    const key = "favorite" + (Number(pattern) | 0);
    return this.has(key) ? this.getInt(key, fallback) : fallback;
  }

  setFavorite(pattern, variant = 0) {
    const p = Number(pattern) | 0;
    const v = clamp(Number(variant) | 0, 0, 2);
    this.setInt("favorite" + p, v);
    return { pattern: p, variant: v };
  }

  removeFavorite(pattern) {
    this.removeItem("favorite" + (Number(pattern) | 0));
  }

  toggleFavorite(pattern, variant = 0) {
    const p = Number(pattern) | 0;
    if (this.isFavorite(p)) {
      this.removeFavorite(p);
      return false;
    }
    this.setFavorite(p, variant);
    return true;
  }

  // --------------------------------------------------------------- keepsakes
  getKeepsakes() {
    const raw = this.getString("keepsakes", "");
    if (!raw) return [];
    const out = [];
    for (const part of raw.split(";")) {
      const k = parseKeepsakePart(part);
      if (k) out.push(k);
    }
    return out;
  }

  writeKeepsakes(list) {
    const encoded = (Array.isArray(list) ? list : [])
      .map(encodeKeepsake)
      .filter((part) => part.length > 0)
      .slice(0, MAX_KEEPSAKES)
      .join(";");
    this.setString("keepsakes", encoded);
  }

  isKeepsake(target) {
    const id = keepsakeId(target);
    if (!id) return false;
    return this.getKeepsakes().some((k) => keepsakeId(k) === id);
  }

  /** Exact Journey.toggleKeepsake(): removes if present, else adds to front (max 24). */
  toggleKeepsake(target) {
    const id = keepsakeId(target);
    if (!id) return false;
    const list = this.getKeepsakes();
    for (let i = 0; i < list.length; i++) {
      if (keepsakeId(list[i]) === id) {
        list.splice(i, 1);
        this.writeKeepsakes(list);
        return false;
      }
    }
    const normalized = normalizeKeepsake(target);
    list.unshift(normalized);
    while (list.length > MAX_KEEPSAKES) list.pop();
    this.writeKeepsakes(list);
    return true;
  }

  addKeepsake(target) {
    const id = keepsakeId(target);
    if (!id) return false;
    const list = this.getKeepsakes();
    if (list.some((k) => keepsakeId(k) === id)) return false;
    list.unshift(normalizeKeepsake(target));
    while (list.length > MAX_KEEPSAKES) list.pop();
    this.writeKeepsakes(list);
    return true;
  }

  removeKeepsake(target) {
    const id = keepsakeId(target);
    if (!id) return false;
    const list = this.getKeepsakes();
    const next = list.filter((k) => keepsakeId(k) !== id);
    if (next.length === list.length) return false;
    this.writeKeepsakes(next);
    return true;
  }

  // ---------------------------------------------------------------- settings
  getFade() {
    return this.getBool("fade", true);
  }

  setFade(value) {
    const on = !!value;
    this.setBool("fade", on);
    return on;
  }

  getConflicts() {
    if (this.has("conflicts")) return this.getBool("conflicts", true);
    return this.getBool("warnings", true);
  }

  setConflicts(value) {
    const on = !!value;
    this.setBool("conflicts", on);
    this.setBool("warnings", on);
    return on;
  }

  getMotion() {
    return this.getBool("motion", true);
  }

  setMotion(value) {
    const on = !!value;
    this.setBool("motion", on);
    return on;
  }

  getHaptics() {
    return this.getBool("haptics", true);
  }

  setHaptics(value) {
    const on = !!value;
    this.setBool("haptics", on);
    return on;
  }

  getSwipeDraw() {
    return this.getBool("swipeDraw", false);
  }

  setSwipeDraw(value) {
    const on = !!value;
    this.setBool("swipeDraw", on);
    return on;
  }

  getAutoTheme() {
    return this.getBool("autoTheme", true);
  }

  setAutoTheme(value) {
    const on = !!value;
    this.setBool("autoTheme", on);
    return on;
  }

  /** 0 = Upbeat (default), 1 = Relaxed. Mirrors both "style" and "arrangement". */
  getStyle() {
    if (this.has("style")) return this.getInt("style", 0) === 1 ? 1 : 0;
    if (this.has("arrangement")) return this.getInt("arrangement", 0) === 1 ? 1 : 0;
    return 0;
  }

  setStyle(style) {
    const value = Number(style) === 1 ? 1 : 0;
    this.setInt("style", value);
    this.setInt("arrangement", value);
    return value;
  }

  getAfterHours() {
    return this.getBool("afterHours", true);
  }

  setAfterHours(value) {
    const on = !!value;
    this.setBool("afterHours", on);
    return on;
  }

  getVolume(channel) {
    const key = ChimeboundStorage.volumeKey(channel);
    const storedKey = "volume." + key;
    if (this.has(storedKey)) return clamp(this.getInt(storedKey, 100), 0, 100);
    const sound = this.getBool("sound", true);
    const taps = this.getBool("taps", sound);
    const music = this.getBool("music", sound);
    if (key === "master") return 100;
    if (key === "taps") return taps ? 100 : 0;
    if (key === "music") return music ? 100 : 0;
    const legacy = taps || music;
    const air = this.has("ambience")
      ? this.getInt("ambience", legacy ? 1 : 0) > 0
      : legacy;
    return air ? 100 : 0;
  }

  setVolume(channel, value) {
    const key = ChimeboundStorage.volumeKey(channel);
    const number = Number(value);
    const clamped = clamp(Math.round(Number.isFinite(number) ? number : 0), 0, 100);
    this.setInt("volume." + key, clamped);
    return clamped;
  }

  getVolumes() {
    return [0, 1, 2, 3].map((channel) => this.getVolume(channel));
  }

  setVolumes(levels) {
    if (Array.isArray(levels)) {
      for (let i = 0; i < 4; i++) {
        if (levels[i] != null) this.setVolume(i, levels[i]);
      }
    }
    return this.getVolumes();
  }

  saveVolumes() {
    for (let i = 0; i < 4; i++) this.setVolume(i, this.getVolume(i));
    return this.getVolumes();
  }

  volumeGain(channel) {
    const key = ChimeboundStorage.volumeKey(channel);
    const index = VOLUME_KEYS.indexOf(key);
    return (this.getVolume(0) * this.getVolume(index < 0 ? 0 : index)) / 10000;
  }

  static volumeKey(channel) {
    if (typeof channel === "string") {
      const text = channel.trim().toLowerCase();
      if (text === "master" || text === "0") return "master";
      if (text === "taps" || text === "tap" || text === "1") return "taps";
      if (text === "music" || text === "finish" || text === "2") return "music";
      if (text === "ambience" || text === "air" || text === "3") return "ambience";
    }
    const index = Number(channel) | 0;
    return VOLUME_KEYS[index >= 0 && index < VOLUME_KEYS.length ? index : 0];
  }

  isFinishMusicMuted() {
    return this.getVolume(0) === 0 || this.getVolume(2) === 0;
  }

  getSettings() {
    const volumes = this.getVolumes();
    const style = this.getStyle();
    const conflicts = this.getConflicts();
    return {
      fade: this.getFade(),
      conflicts,
      warnings: conflicts,
      motion: this.getMotion(),
      haptics: this.getHaptics(),
      swipeDraw: this.getSwipeDraw(),
      style,
      arrangement: style,
      afterHours: this.getAfterHours(),
      autoTheme: this.getAutoTheme(),
      volumes,
      master: volumes[0],
      taps: volumes[1],
      music: volumes[2],
      ambience: volumes[3],
    };
  }

  setSetting(key, value) {
    switch (key) {
      case "fade":
        return this.setFade(value);
      case "conflicts":
      case "warnings":
        return this.setConflicts(value);
      case "motion":
        return this.setMotion(value);
      case "haptics":
        return this.setHaptics(value);
      case "swipeDraw":
        return this.setSwipeDraw(value);
      case "style":
      case "arrangement":
        return this.setStyle(value);
      case "afterHours":
        return this.setAfterHours(value);
      case "autoTheme":
        return this.setAutoTheme(value);
      case "volumes":
        return this.setVolumes(value);
      case "master":
      case "volume.master":
        return this.setVolume(0, value);
      case "taps":
      case "volume.taps":
        return this.setVolume(1, value);
      case "music":
      case "volume.music":
        return this.setVolume(2, value);
      case "ambience":
      case "air":
      case "volume.ambience":
        return this.setVolume(3, value);
      default:
        return value;
    }
  }

  // ------------------------------------------------------------ free params
  getFreeParams() {
    return {
      seed: this.getLong("seed", 0n),
      seedText: this.getLongString("seed", "0"),
      pattern: this.getInt("pattern", 0),
      variant: this.getInt("variant", 0),
      size: this.getInt("size", 0),
      rule: this.getInt("rule", 0),
      difficulty: this.getInt("difficulty", 0),
      scene: this.getInt("scene", 0),
    };
  }

  setFreeParams(params = {}) {
    if (params.seed != null) this.setLong("seed", params.seed);
    for (const key of ["pattern", "variant", "size", "rule", "difficulty", "scene"]) {
      if (params[key] != null) this.setInt(key, params[key]);
    }
    return this.getFreeParams();
  }

  // ------------------------------------------------------------- marks codec
  encodeMarks(marks) {
    return encodeMarks(marks);
  }

  decodeMarks(raw) {
    return decodeMarks(raw);
  }

  encodeClosures(closures, options) {
    return encodeClosures(closures, options);
  }

  decodeClosures(raw) {
    return decodeClosures(raw);
  }

  decodeClosureFlags(raw, edgeCount) {
    return decodeClosureFlags(raw, edgeCount);
  }

  // ---------------------------------------------------------------- utilities
  /** Raw snapshot of all chimebound-prefixed keys (handy for QA/debug). */
  snapshot() {
    const out = {};
    for (const key of this.keys()) out[key] = this.getItem(key);
    return out;
  }
}

export default ChimeboundStorage;

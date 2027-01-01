// Chimebound encrypted cross-device progress sync.
//
// Zero network requests happen unless the user enables Sync with a sync code.
// The server only ever sees a SHA-256 room ID and an AES-GCM-256 encrypted blob
// derived from the sync code using Web Crypto.

import { MAX_KEEPSAKES, decodeKeepsake, encodeKeepsake, keepsakeId } from "./storage.js";

export const DEFAULT_SYNC_ENDPOINT = "https://chimebound.janbures.dev";
export const SYNC_CONFIG_KEY = "chimebound-sync:config";
export const SNAPSHOT_VERSION = 1;

const SAVE_SUFFIXES = [
  "", "pattern", "variant", "size", "rule", "difficulty", "scene", "original",
  "marks", "closures", "moves", "hints", "layout", "won",
];
const FREE_PARAM_KEYS = ["seed", "pattern", "variant", "size", "rule", "difficulty", "scene"];
const WORDS = [
  "lantern", "shrine", "hollow", "clover", "ridge", "cove", "quarter", "orbit",
  "reef", "canyon", "chime", "willow", "amber", "moss", "harbor", "pebble",
  "maple", "ripple", "ember", "lotus", "cedar", "breeze", "meadow", "glade",
];

function getCrypto() {
  const c = typeof globalThis !== "undefined" ? globalThis.crypto : null;
  if (!c || !c.subtle) {
    throw new Error("Encryption is unavailable in this browser.");
  }
  return c;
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
  const clean = String(text || "").replace(/\s+/g, "");
  if (typeof atob === "function") {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(clean, "base64"));
  throw new Error("Base64 decoder unavailable");
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function normalizeSyncCode(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
}

export function generateSyncCode() {
  const buf = new Uint32Array(3);
  if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    buf[0] = Math.floor(Math.random() * 0xffffffff);
    buf[1] = Math.floor(Math.random() * 0xffffffff);
    buf[2] = Math.floor(Math.random() * 0xffffffff);
  }
  const w1 = WORDS[buf[0] % WORDS.length];
  const w2 = WORDS[buf[1] % WORDS.length];
  const num = String((buf[2] % 9000) + 1000);
  return `${w1}-${w2}-${num}`;
}

export function normalizeEndpoint(raw) {
  const text = String(raw || "").trim().replace(/\/+$/, "");
  if (!text) return DEFAULT_SYNC_ENDPOINT;
  if (!/^https?:\/\//i.test(text)) return DEFAULT_SYNC_ENDPOINT;
  return text;
}

export async function deriveSyncCredentials(rawCode) {
  const code = normalizeSyncCode(rawCode);
  if (code.length < 4) {
    throw new Error("Sync code must be at least 4 characters.");
  }
  const c = getCrypto();
  const enc = new TextEncoder();

  const roomHash = await c.subtle.digest(
    "SHA-256",
    enc.encode(`chimebound-sync-room-v1:${code}`),
  );
  const roomId = bytesToHex(new Uint8Array(roomHash));

  const baseKey = await c.subtle.importKey(
    "raw",
    enc.encode(code),
    { name: "PBKDF2" },
    false,
    ["deriveKey"],
  );
  const key = await c.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode("chimebound-sync-key-v1"),
      iterations: 100000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { code, roomId, key };
}

export async function encryptPayload(key, payload) {
  const c = getCrypto();
  const enc = new TextEncoder();
  const iv = new Uint8Array(12);
  c.getRandomValues(iv);
  const plaintext = enc.encode(JSON.stringify(payload));
  const cipher = new Uint8Array(
    await c.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(cipher)}`;
}

export async function decryptPayload(key, blob) {
  const text = String(blob || "");
  if (!text.startsWith("v1:")) {
    throw new Error("Unrecognized sync payload format.");
  }
  const parts = text.split(":");
  if (parts.length !== 3) {
    throw new Error("Corrupted sync payload.");
  }
  const c = getCrypto();
  const iv = base64ToBytes(parts[1]);
  const cipher = base64ToBytes(parts[2]);
  let plain;
  try {
    plain = await c.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  } catch {
    throw new Error("Could not decrypt sync data. Check your sync code.");
  }
  const parsed = JSON.parse(new TextDecoder().decode(plain));
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid sync snapshot.");
  }
  return parsed;
}

function isProgressKey(key) {
  if (
    key === "level" ||
    key === "wins" ||
    key === "dailyDate" ||
    key === "dailyDone" ||
    key === "keepsakes" ||
    key === "0lastWin" ||
    key === "1lastWin" ||
    key === "2lastWin"
  ) {
    return true;
  }
  if (/^favorite\d+$/.test(key)) return true;
  if (/^save[012]/.test(key)) return true;
  if (FREE_PARAM_KEYS.includes(key)) return true;
  return false;
}

/** Extract only progress keys (device-local audio/touch/display settings stay local). */
export function exportProgress(storage, updatedAt = 0) {
  const data = {};
  for (const key of storage.keys()) {
    if (isProgressKey(key)) {
      const val = storage.getItem(key);
      if (val != null) data[key] = val;
    }
  }
  return {
    v: SNAPSHOT_VERSION,
    updatedAt: Number(updatedAt) || 0,
    data,
  };
}

export function applyProgress(storage, snapshot) {
  const data = snapshot?.data && typeof snapshot.data === "object" ? snapshot.data : {};
  for (const key of storage.keys()) {
    if (isProgressKey(key) && !(key in data)) {
      storage.removeItem(key);
    }
  }
  for (const [key, val] of Object.entries(data)) {
    if (!isProgressKey(key)) continue;
    if (val == null) storage.removeItem(key);
    else storage.setItem(key, String(val));
  }
}

function parseIntOr(val, fallback = 0) {
  if (val == null || val === "") return fallback;
  const n = Number.parseInt(String(val), 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseBigIntOr(val, fallback = null) {
  if (val == null || val === "") return fallback;
  try {
    const s = String(val).trim();
    if (/^[+-]?\d+$/.test(s)) return BigInt(s);
  } catch {
    // ignore
  }
  return fallback;
}

function parseBoolOr(val, fallback = false) {
  if (val == null) return fallback;
  const s = String(val).trim().toLowerCase();
  if (s === "true" || s === "1") return true;
  if (s === "false" || s === "0") return false;
  return fallback;
}

function saveSeedBigInt(data, mode) {
  const raw = data[`save${mode}`];
  if (!raw || typeof raw !== "string") return null;
  const prefix = `${mode}.`;
  if (!raw.startsWith(prefix)) return null;
  return parseBigIntOr(raw.slice(prefix.length), null);
}

function copySaveSlot(target, source, mode) {
  const slot = `save${mode}`;
  for (const suffix of SAVE_SUFFIXES) {
    const key = slot + suffix;
    if (key in source && source[key] != null) target[key] = String(source[key]);
  }
}

function pickSaveWinner(localData, remoteData, mode, localTs, remoteTs) {
  const ls = saveSeedBigInt(localData, mode);
  const rs = saveSeedBigInt(remoteData, mode);
  if (ls === null && rs === null) return "none";
  if (ls === null) return "remote";
  if (rs === null) return "local";

  if (mode === 0 || mode === 1) {
    if (rs > ls) return "remote";
    if (ls > rs) return "local";
    const lw = parseBoolOr(localData[`save${mode}won`], false);
    const rw = parseBoolOr(remoteData[`save${mode}won`], false);
    if (rw && !lw) return "remote";
    if (lw && !rw) return "local";
    const lm = parseIntOr(localData[`save${mode}moves`], 0);
    const rm = parseIntOr(remoteData[`save${mode}moves`], 0);
    if (rm > lm) return "remote";
    if (lm > rm) return "local";
  }
  return remoteTs > localTs ? "remote" : "local";
}

function parseKeepsakeList(raw) {
  if (!raw || typeof raw !== "string") return [];
  const out = [];
  for (const part of raw.split(";")) {
    const k = decodeKeepsake(part);
    if (k) out.push(k);
  }
  return out;
}

function mergeKeepsakes(localRaw, remoteRaw, remoteNewer) {
  const first = remoteNewer ? parseKeepsakeList(remoteRaw) : parseKeepsakeList(localRaw);
  const second = remoteNewer ? parseKeepsakeList(localRaw) : parseKeepsakeList(remoteRaw);
  const seen = new Set();
  const merged = [];
  for (const k of [...first, ...second]) {
    const id = keepsakeId(k);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(k);
    if (merged.length >= MAX_KEEPSAKES) break;
  }
  return merged.map(encodeKeepsake).filter(Boolean).join(";");
}

function mapsEqual(a, b) {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false;
    if (String(a[ka[i]]) !== String(b[kb[i]])) return false;
  }
  return true;
}

/**
 * Merge two progress snapshots without ever regressing level, wins, daily
 * completion, favorites, or keepsakes.
 */
export function mergeSnapshots(localSnap, remoteSnap) {
  const l = localSnap?.data && typeof localSnap.data === "object" ? localSnap.data : {};
  const r = remoteSnap?.data && typeof remoteSnap.data === "object" ? remoteSnap.data : {};
  const localTs = Number(localSnap?.updatedAt) || 0;
  const remoteTs = Number(remoteSnap?.updatedAt) || 0;
  const remoteNewer = remoteTs > localTs;

  const out = {};

  // Level & total wins always advance monotonically.
  const level = Math.max(1, parseIntOr(l.level, 1), parseIntOr(r.level, 1));
  out.level = String(level);
  const wins = Math.max(0, parseIntOr(l.wins, 0), parseIntOr(r.wins, 0));
  out.wins = String(wins);

  // Last-win credit markers.
  for (const mode of [0, 1, 2]) {
    const key = `${mode}lastWin`;
    const lb = parseBigIntOr(l[key], null);
    const rb = parseBigIntOr(r[key], null);
    if (lb !== null && rb !== null) out[key] = (rb > lb ? rb : lb).toString();
    else if (rb !== null) out[key] = rb.toString();
    else if (lb !== null) out[key] = lb.toString();
  }

  // Daily completion.
  const hasLD = l.dailyDate != null && l.dailyDate !== "";
  const hasRD = r.dailyDate != null && r.dailyDate !== "";
  if (hasLD || hasRD) {
    const ld = hasLD ? parseIntOr(l.dailyDate, 0) : -1;
    const rd = hasRD ? parseIntOr(r.dailyDate, 0) : -1;
    const lDone = parseBoolOr(l.dailyDone, false);
    const rDone = parseBoolOr(r.dailyDone, false);
    if (rd > ld) {
      out.dailyDate = String(rd);
      out.dailyDone = rDone ? "true" : "false";
    } else if (ld > rd) {
      out.dailyDate = String(ld);
      out.dailyDone = lDone ? "true" : "false";
    } else {
      out.dailyDate = String(ld);
      out.dailyDone = lDone || rDone ? "true" : "false";
    }
  }

  // Per-mode saves.
  const freeWinner = pickSaveWinner(l, r, 2, localTs, remoteTs);
  for (const mode of [0, 1, 2]) {
    const winner = mode === 2 ? freeWinner : pickSaveWinner(l, r, mode, localTs, remoteTs);
    if (winner === "remote") copySaveSlot(out, r, mode);
    else if (winner === "local") copySaveSlot(out, l, mode);
  }

  // Free play params follow the winning free-play slot, else the newer snapshot.
  const fpSource = freeWinner === "remote" ? r : freeWinner === "local" ? l : (remoteNewer ? r : l);
  const fpFallback = fpSource === r ? l : r;
  for (const key of FREE_PARAM_KEYS) {
    if (key in fpSource && fpSource[key] != null) out[key] = String(fpSource[key]);
    else if (key in fpFallback && fpFallback[key] != null) out[key] = String(fpFallback[key]);
  }

  // Favorites: union of all patterns (newer wins variant conflict).
  const favKeys = new Set();
  for (const key of Object.keys(l)) if (/^favorite\d+$/.test(key)) favKeys.add(key);
  for (const key of Object.keys(r)) if (/^favorite\d+$/.test(key)) favKeys.add(key);
  for (const key of favKeys) {
    const hasL = key in l && l[key] != null;
    const hasR = key in r && r[key] != null;
    if (hasL && hasR) out[key] = String(remoteNewer ? r[key] : l[key]);
    else out[key] = String(hasR ? r[key] : l[key]);
  }

  // Keepsakes: union by keepsakeId.
  const keepsakes = mergeKeepsakes(l.keepsakes, r.keepsakes, remoteNewer);
  if (keepsakes || "keepsakes" in l || "keepsakes" in r) {
    out.keepsakes = keepsakes;
  }

  const changedLocal = !mapsEqual(l, out);
  const changedRemote = !mapsEqual(r, out);
  const merged = {
    v: SNAPSHOT_VERSION,
    updatedAt: Math.max(localTs, remoteTs, changedLocal || changedRemote ? Date.now() : 0),
    data: out,
  };
  return { merged, changedLocal, changedRemote };
}

function defaultConfig() {
  return {
    enabled: false,
    code: "",
    endpoint: DEFAULT_SYNC_ENDPOINT,
    rev: 0,
    lastSyncAt: 0,
    localUpdatedAt: 0,
  };
}

function loadConfig(store) {
  try {
    const raw = store?.getItem?.(SYNC_CONFIG_KEY);
    if (!raw) return defaultConfig();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaultConfig();
    return {
      enabled: !!parsed.enabled && typeof parsed.code === "string" && parsed.code.length >= 4,
      code: typeof parsed.code === "string" ? parsed.code : "",
      endpoint: normalizeEndpoint(parsed.endpoint),
      rev: Number.isInteger(parsed.rev) ? parsed.rev : 0,
      lastSyncAt: Number(parsed.lastSyncAt) || 0,
      localUpdatedAt: Number(parsed.localUpdatedAt) || 0,
    };
  } catch {
    return defaultConfig();
  }
}

function saveConfig(store, config) {
  try {
    store?.setItem?.(SYNC_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export class ChimeboundSync {
  /**
   * @param {{
   *   storage: import('./storage.js').ChimeboundStorage,
   *   configStore?: Storage,
   *   fetch?: typeof fetch,
   *   onStatus?: (status: object) => void,
   *   onRemoteApplied?: (merged: object) => void,
   * }} options
   */
  constructor(options) {
    this.storage = options.storage;
    this.configStore = options.configStore ?? (typeof globalThis !== "undefined" ? globalThis.localStorage : null);
    this.fetchFn = options.fetch ?? (typeof globalThis !== "undefined" ? globalThis.fetch?.bind(globalThis) : null);
    this.onStatus = options.onStatus || (() => {});
    this.onRemoteApplied = options.onRemoteApplied || (() => {});

    this.config = loadConfig(this.configStore);
    this._creds = null;
    this._credsKey = "";
    this._timer = null;
    this._inflight = null;
    this._state = this.config.enabled ? "idle" : "off";
    this._message = "";
  }

  isEnabled() {
    return this.config.enabled && this.config.code.length >= 4;
  }

  getCode() {
    return this.config.code;
  }

  getEndpoint() {
    return this.config.endpoint;
  }

  getStatus() {
    return {
      enabled: this.isEnabled(),
      code: this.config.code,
      endpoint: this.config.endpoint,
      lastSyncAt: this.config.lastSyncAt,
      rev: this.config.rev,
      state: this._state,
      message: this._message,
    };
  }

  _emit(state, message = "") {
    this._state = state;
    this._message = message;
    this.onStatus(this.getStatus());
  }

  async _getCredentials() {
    const key = this.config.code;
    if (this._creds && this._credsKey === key) return this._creds;
    this._creds = await deriveSyncCredentials(key);
    this._credsKey = key;
    return this._creds;
  }

  async enable(rawCode, endpoint = this.config.endpoint) {
    const code = normalizeSyncCode(rawCode);
    if (code.length < 4) {
      throw new Error("Sync code must be at least 4 characters.");
    }
    this.config.code = code;
    this.config.endpoint = normalizeEndpoint(endpoint);
    this.config.enabled = true;
    this.config.rev = 0;
    this.config.localUpdatedAt = Date.now();
    this._creds = null;
    this._credsKey = "";
    saveConfig(this.configStore, this.config);
    return this.syncNow();
  }

  disable() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this.config.enabled = false;
    this.config.rev = 0;
    this._creds = null;
    this._credsKey = "";
    saveConfig(this.configStore, this.config);
    this._emit("off", "");
  }

  notifyLocalChange() {
    if (!this.isEnabled()) return;
    this.config.localUpdatedAt = Date.now();
    saveConfig(this.configStore, this.config);
    this.scheduleSync(2500);
  }

  scheduleSync(delayMs = 2500) {
    if (!this.isEnabled()) return;
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      this.syncNow().catch(() => {});
    }, delayMs);
  }

  async syncNow() {
    if (!this.isEnabled()) {
      this._emit("off", "");
      return this.getStatus();
    }
    if (!this.fetchFn) {
      this._emit("offline", "Sync unavailable in this environment.");
      return this.getStatus();
    }
    if (this._inflight) return this._inflight;
    this._inflight = this._runSync().finally(() => {
      this._inflight = null;
    });
    return this._inflight;
  }

  async _runSync() {
    this._emit("syncing", "Syncing…");
    let creds;
    try {
      creds = await this._getCredentials();
    } catch (err) {
      this._emit("error", err?.message || "Invalid sync code.");
      return this.getStatus();
    }

    const url = `${this.config.endpoint}/v1/sync/${creds.roomId}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      let remoteResp;
      try {
        remoteResp = await this.fetchFn(url, {
          method: "GET",
          headers: { Accept: "application/json" },
        });
      } catch {
        this._emit("offline", "Offline — will retry automatically.");
        return this.getStatus();
      }

      let remoteSnap = null;
      let baseRev = 0;

      if (remoteResp.status === 200) {
        let json;
        try {
          json = await remoteResp.json();
        } catch {
          this._emit("error", "Server returned invalid data.");
          return this.getStatus();
        }
        baseRev = Number.isInteger(json.rev) ? json.rev : 0;
        if (json.blob) {
          try {
            remoteSnap = await decryptPayload(creds.key, json.blob);
          } catch (err) {
            this._emit("error", err?.message || "Could not decrypt remote progress.");
            return this.getStatus();
          }
        }
      } else if (remoteResp.status !== 404) {
        this._emit("error", `Sync server error (${remoteResp.status}).`);
        return this.getStatus();
      }

      const localSnap = exportProgress(this.storage, this.config.localUpdatedAt);
      const { merged, changedLocal, changedRemote } = mergeSnapshots(localSnap, remoteSnap);

      if (changedLocal) {
        applyProgress(this.storage, merged);
        this.config.localUpdatedAt = merged.updatedAt;
      }

      if (changedRemote || !remoteSnap) {
        const blob = await encryptPayload(creds.key, merged);
        let putResp;
        try {
          putResp = await this.fetchFn(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              blob,
              baseRev,
              updatedAt: merged.updatedAt,
            }),
          });
        } catch {
          if (changedLocal) this.onRemoteApplied(merged);
          this._emit("offline", "Offline — will retry automatically.");
          return this.getStatus();
        }

        if (putResp.status === 409) {
          if (changedLocal) this.onRemoteApplied(merged);
          continue; // Retry with fresh remote state.
        }
        if (!putResp.ok) {
          if (changedLocal) this.onRemoteApplied(merged);
          this._emit("error", `Sync upload failed (${putResp.status}).`);
          return this.getStatus();
        }
        const saved = await putResp.json().catch(() => ({}));
        this.config.rev = Number.isInteger(saved.rev) ? saved.rev : baseRev + 1;
      } else {
        this.config.rev = baseRev;
      }

      this.config.lastSyncAt = Date.now();
      saveConfig(this.configStore, this.config);

      if (changedLocal) {
        this.onRemoteApplied(merged);
      }

      this._emit("synced", changedLocal ? "Progress updated from another device." : "Up to date.");
      return this.getStatus();
    }

    this._emit("error", "Sync conflict — please try again.");
    return this.getStatus();
  }
}

export default ChimeboundSync;

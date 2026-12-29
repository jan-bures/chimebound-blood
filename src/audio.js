// Chimebound Web Audio engine.
// Zero-dependency browser port of Chimes.java, Instruments.java, Ambience.java
// and Volumes.java. Loads either the embedded standalone asset bundle
// (window.__CHIMEBOUND_ASSETS__) or relative asset URLs in dev mode.

export const VOICES = Object.freeze([
  'harp', 'flute', 'celesta', 'pizz', 'strings', 'marimba',
  'electric', 'synth', 'reef', 'banjo', 'piano', 'swell',
]);

export const ANCHORS = Object.freeze([40, 48, 55, 62, 69, 76]);

export const AMBIENCE_TRACKS = Object.freeze([
  'air_lake', 'air_shrine', 'air_winter', 'air_garden', 'air_ridge',
  'air_beach', 'air_rain', 'air_orbit', 'air_reef', 'air_canyon',
]);

export const ACCENTS = Object.freeze(['THUMP', 'CHUCK', 'SHAKER', 'BRUSH', 'PULSE']);

const RATE = 24000;
const START_DELAY_MS = 180;
const RELEASE_MS = 1500;
const PREVIEW_TAIL_MS = 260;
const RAPID_TAP_WINDOW_MS = 155;
const RAPID_TAP_STRENGTH = 0.68;
const STREAM_FADE_MS = 350;
const AMBIENCE_VOLUME = 0.115;
const AMBIENCE_DUCK = 0.38;

// Instruments.java add() release tails, in instrument id order.
const INSTRUMENT_TAIL_MS = Object.freeze([
  250, // harp (default)
  85,  // flute
  420, // celesta
  175, // pizz
  145, // strings
  100, // marimba
  285, // electric
  145, // synth
  360, // reef
  175, // banjo
  250, // piano (default)
  300, // swell
]);

const ACCENT_MS = Object.freeze({
  PULSE: 245,
  THUMP: 143,
  BRUSH: 195,
  CHUCK: 74,
  SHAKER: 95,
});

const ACCENT_ALIASES = Object.freeze({
  THUMP: 'THUMP', KICK: 'THUMP', DRUM: 'THUMP', LOW: 'THUMP',
  CHUCK: 'CHUCK', RIM: 'CHUCK', HAT: 'CHUCK', HIHAT: 'CHUCK', CLICK: 'CHUCK',
  SHAKER: 'SHAKER', SHK: 'SHAKER',
  BRUSH: 'BRUSH', SNARE: 'BRUSH',
  PULSE: 'PULSE', TICK: 'PULSE', THROB: 'PULSE',
});

const VOICE_ALIASES = Object.freeze({
  elp: 'electric',
  elec: 'electric',
  e_piano: 'electric',
  epiano: 'electric',
});

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

// Instruments.java combineUnisons(): when a grouped beat has >16 notes, merge
// identical (instrument, midi, holdMs) unisons by summing gain and weighted pan.
function combineUnisons(chord) {
  if (!Array.isArray(chord) || chord.length <= 16) return chord || [];
  const out = [];
  for (const note of chord) {
    if (!note) continue;
    const inst = normalizeInstrument(note.inst != null ? note.inst : note.instrument);
    const midi = note.midi;
    const holdMs = Number.isFinite(note.holdMs) ? Math.max(0, note.holdMs) : 0;
    const gain = Number.isFinite(note.gain) ? note.gain : 0;
    const pan = Number.isFinite(note.pan) ? note.pan : 0;
    let found = null;
    for (let j = 0; j < out.length; j++) {
      if (out[j].midi === midi && out[j].inst === inst && out[j].holdMs === holdMs) {
        found = out[j];
        break;
      }
    }
    if (!found) {
      out.push({
        inst,
        midi,
        anchor: note.anchor,
        gain,
        pan,
        holdMs,
        ratio: note.ratio,
      });
    } else {
      const total = found.gain + gain;
      found.pan = total > 0 ? (found.gain * found.pan + gain * pan) / total : found.pan;
      found.gain = total;
    }
  }
  return out;
}

function normalizeInstrument(inst) {
  if (typeof inst === 'number' && Number.isFinite(inst)) {
    const i = Math.trunc(inst);
    return i >= 0 && i < VOICES.length ? i : 0;
  }
  if (typeof inst === 'string') {
    const key = inst.trim().toLowerCase();
    const idx = VOICES.indexOf(key);
    if (idx >= 0) return idx;
    if (VOICE_ALIASES[key]) return VOICES.indexOf(VOICE_ALIASES[key]);
  }
  return 0;
}

function anchorIndexForMidi(midi) {
  const m = Number.isFinite(midi) ? midi : ANCHORS[0];
  let i = 0;
  while (i + 1 < ANCHORS.length && 2 * m > ANCHORS[i] + ANCHORS[i + 1]) i++;
  return i;
}

function ratioForMidi(midi, anchor) {
  return Math.pow(2, (midi - anchor) / 12);
}

function normalizePercKind(kind) {
  if (typeof kind === 'number' && Number.isFinite(kind)) {
    const i = Math.trunc(kind);
    if (i >= 0 && i < ACCENTS.length) return ACCENTS[i];
    return 'THUMP';
  }
  if (typeof kind === 'string') {
    const key = kind.trim().toUpperCase();
    if (ACCENT_ALIASES[key]) return ACCENT_ALIASES[key];
    if (ACCENTS.includes(key)) return key;
  }
  return 'THUMP';
}

function normalizeChannel(channel) {
  if (typeof channel === 'number') {
    return ['master', 'taps', 'music', 'ambience'][channel] || null;
  }
  if (typeof channel === 'string') {
    const key = channel.trim().toLowerCase();
    if (key === 'master' || key === '0') return 'master';
    if (key === 'taps' || key === 'tap' || key === '1') return 'taps';
    if (key === 'music' || key === 'finish' || key === '2') return 'music';
    if (key === 'ambience' || key === 'air' || key === '3') return 'ambience';
  }
  return null;
}

// Exact java.util.Random LCG so procedural percussion matches Instruments.java.
function makeJavaRandom(seed) {
  const MASK = (1n << 48n) - 1n;
  const MULT = 0x5DEECE66Dn;
  const ADD = 0xBn;
  let state = (BigInt(seed) ^ MULT) & MASK;
  function next(bits) {
    state = (state * MULT + ADD) & MASK;
    return Number(state >> BigInt(48 - bits));
  }
  return {
    nextDouble() {
      const high = next(26);
      const low = next(27);
      return (high * 134217728 + low) * 1.1102230246251565e-16;
    },
  };
}

// Exact Instruments.hit(Accent) synthesis, rendered at 24 kHz and normalized
// to AudioBuffer units (the Java mixer works in int16 units and soft-limits).
function renderAccent(name) {
  const id = ACCENTS.indexOf(name);
  const ms = ACCENT_MS[name] || 143;
  const frames = Math.floor((ms * RATE) / 1000);
  const data = new Float32Array(frames);
  const random = makeJavaRandom(823 + id);
  let low = 0;
  let mid = 0;
  for (let i = 0; i < frames; i++) {
    const t = i / RATE;
    const noise = random.nextDouble() * 2 - 1;
    low += 0.10 * (noise - low);
    mid += 0.56 * (noise - mid);
    let v = 0;
    switch (name) {
      case 'PULSE':
        v = 2050 * Math.sin(2 * Math.PI * (72 * t + 0.83 * (1 - Math.exp(-88 * t)))) * Math.exp(-16 * t);
        break;
      case 'THUMP':
        v = 2780 * (Math.sin(2 * Math.PI * (103 * t + 0.74 * (1 - Math.exp(-147 * t)))) + 0.72 * low) * Math.exp(-25 * t);
        break;
      case 'CHUCK':
        v = 3100 * (mid - low) * Math.exp(-58 * t);
        break;
      case 'SHAKER':
        v = 1620 * (noise - mid) * Math.exp(-27 * t);
        break;
      case 'BRUSH':
        v = 1270 * (mid - low) * Math.exp(-13 * t);
        break;
      default:
        break;
    }
    const ramp = name === 'BRUSH' ? 0.055 : name === 'SHAKER' ? 0.013 : 0.003;
    const shaped = v * Math.min(1, t / ramp) * Math.min(1, (frames - 1 - i) / 240);
    data[i] = shaped / 32768;
  }
  return data;
}

function makeReleaseCurve(gain, steps = 32) {
  const curve = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    curve[i] = gain * (1 - t * t * (3 - 2 * t));
  }
  return curve;
}

// Transparent below ~0.75, gentle saturation approaching full scale above it.
function makeSoftClipCurve() {
  const size = 2048;
  const curve = new Float32Array(size);
  const knee = 0.75;
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    const ax = Math.abs(x);
    let y;
    if (ax <= knee) {
      y = x;
    } else {
      const sign = x < 0 ? -1 : 1;
      y = sign * (knee + (1 - knee) * Math.tanh((ax - knee) / (1 - knee)));
    }
    curve[i] = y;
  }
  return curve;
}

function parseDataUrl(value) {
  const text = String(value);
  const comma = text.indexOf(',');
  if (!text.startsWith('data:') || comma < 0) return null;
  const header = text.slice(5, comma);
  const mime = header.split(';')[0] || 'audio/mpeg';
  const isBase64 = /;base64/i.test(header);
  return { mime, base64: isBase64 ? text.slice(comma + 1) : null, payload: text.slice(comma + 1) };
}

function decodeBase64(b64) {
  const clean = String(b64).replace(/\s+/g, '');
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeAssetValue(value) {
  if (value == null) return null;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof value === 'string') {
    if (value.startsWith('data:')) {
      const parsed = parseDataUrl(value);
      if (parsed && parsed.base64) return decodeBase64(parsed.base64);
      if (parsed && parsed.payload) {
        return new TextEncoder().encode(decodeURIComponent(parsed.payload));
      }
      return null;
    }
    return decodeBase64(value);
  }
  return null;
}

export class ChimeboundAudio {
  constructor(options = {}) {
    if (
      options &&
      typeof options === 'object' &&
      !('assets' in options) &&
      ('notes' in options || 'ambience' in options || 'wasm' in options)
    ) {
      options = { assets: options };
    }
    this.options = options || {};
    this.assets =
      this.options.assets ||
      (typeof window !== 'undefined' ? window.__CHIMEBOUND_ASSETS__ : null) ||
      null;
    this.assetBase =
      this.options.assetBase ||
      (typeof window !== 'undefined' && window.__CHIMEBOUND_ASSET_BASE__) ||
      './';

    this.ctx = null;
    this.masterGain = null;
    this.tapBus = null;
    this.finishBus = null;
    this.ambienceBus = null;
    this.softClip = null;
    this.analyser = null;
    this.nodes = {};

    this._percussionBuffers = Object.create(null);
    this._voiceBuffers = new Array(VOICES.length * ANCHORS.length).fill(null);
    this._voiceBuffersByKey = new Map();
    this._ambienceBuffers = new Array(AMBIENCE_TRACKS.length).fill(null);

    this.decodedVoices = 0;
    this.decodedAmbience = 0;
    this.activeVoices = 0;
    this.lastEvents = [];
    this.peakRms = 0;
    this.currentRms = 0;
    this.finishPlaying = false;
    this.previewPlaying = false;
    this.currentScene = null;

    this._volumes = { master: 100, taps: 100, music: 100, ambience: 100 };
    this._lastTapTime = -1e9;
    this._tapVoices = new Set();
    this._pendingTapCues = [];
    this._pendingFinish = null;
    this._pendingPreview = null;
    this._finish = null;
    this._preview = null;
    this._streamToken = 0;
    this._trace = { taps: [], finishes: [], previews: [] };
    this._unlockPromise = null;
    this._notesLoaded = false;
    this._loadStarted = false;
    this._notesReady = this._makeDeferred();
    this._allReady = null;
    this._ambienceLoads = new Map();
    this._analyserData = null;
    this._closed = false;
    this._sleepTimer = null;
    this._sleeping = false;

    this._amb = {
      foreground: typeof document === 'undefined' ? true : !document.hidden,
      ducked: false,
      player: null,
      outgoing: null,
      get gain() { return this.player?.gainNode.gain.value ?? 0; },
    };

    if (this.options.volumes) this.setVolumes(this.options.volumes);
    this._boundVisibility = () => this._onVisibilityChange();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', this._boundVisibility);
    }
    this._boundAutoUnlock = () => {
      this.unlock({ waitAll: false }).catch(() => {});
    };
    if (typeof window !== 'undefined' && window.addEventListener) {
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
        window.addEventListener(ev, this._boundAutoUnlock, { passive: true });
      }
    }
    this._log('init', { assetSource: this.assets ? 'embedded' : 'url' });
  }

  _makeDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  _log(type, data) {
    const event = {
      type,
      t: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
    if (data && typeof data === 'object') Object.assign(event, data);
    this.lastEvents.push(event);
    if (this.lastEvents.length > 512) {
      this.lastEvents.splice(0, this.lastEvents.length - 512);
    }
  }

  _removeUnlockListeners() {
    if (typeof window !== 'undefined' && window.removeEventListener && this._boundAutoUnlock) {
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
        window.removeEventListener(ev, this._boundAutoUnlock);
      }
      this._boundAutoUnlock = null;
    }
  }

  _ensureContext() {
    if (this.ctx) return this.ctx;
    const AC =
      typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) throw new Error('Web Audio API is not available');
    let ctx;
    try {
      ctx = new AC({ sampleRate: RATE, latencyHint: 'interactive' });
    } catch (err) {
      try {
        ctx = new AC({ latencyHint: 'interactive' });
      } catch (err2) {
        ctx = new AC();
      }
    }
    this.ctx = ctx;
    this._buildGraph();
    this._renderPercussion();
    this._applyVolumesToNodes();
    this._log('context', { sampleRate: ctx.sampleRate, state: ctx.state });
    return ctx;
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.masterGain = ctx.createGain();
    this.tapBus = ctx.createGain();
    this.finishBus = ctx.createGain();
    this.ambienceBus = ctx.createGain();
    this.softClip = ctx.createWaveShaper();
    this.softClip.curve = makeSoftClipCurve();
    this.softClip.oversample = '2x';
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.2;
    this.analyser.minDecibels = -100;
    this.analyser.maxDecibels = -10;

    this.tapBus.connect(this.masterGain);
    this.finishBus.connect(this.masterGain);
    this.ambienceBus.connect(this.masterGain);
    this.masterGain.connect(this.softClip);
    this.softClip.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.nodes = {
      masterGain: this.masterGain,
      tapBus: this.tapBus,
      finishBus: this.finishBus,
      ambienceBus: this.ambienceBus,
      softClip: this.softClip,
      analyser: this.analyser,
    };
  }

  _renderPercussion() {
    const ctx = this.ctx;
    for (let i = 0; i < ACCENTS.length; i++) {
      const name = ACCENTS[i];
      const data = renderAccent(name);
      const buffer = ctx.createBuffer(1, data.length, RATE);
      if (typeof buffer.copyToChannel === 'function') {
        buffer.copyToChannel(data, 0);
      } else {
        buffer.getChannelData(0).set(data);
      }
      this._percussionBuffers[name] = buffer;
    }
  }

  _applyVolumesToNodes() {
    if (!this.ctx) return;
    const v = this._volumes;
    this.masterGain.gain.value = v.master / 100;
    this.tapBus.gain.value = v.taps / 100;
    this.finishBus.gain.value = v.music / 100;
    this.ambienceBus.gain.value = v.ambience / 100;
  }

  // Only diagnostics use RMS. Sampling it continuously wakes an otherwise idle page.
  _sampleAnalyser() {
    if (!this.analyser) return 0;
    if (!this._analyserData || this._analyserData.length !== this.analyser.fftSize) {
      this._analyserData = new Float32Array(this.analyser.fftSize);
    }
    const data = this._analyserData;
    try {
      this.analyser.getFloatTimeDomainData(data);
    } catch (err) {
      return 0;
    }
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    this.currentRms = rms;
    this.peakRms = Math.max(rms, this.peakRms * 0.94);
    return rms;
  }

  // ---- Asset loading -----------------------------------------------------

  unlock(options = {}) {
    const waitAll = !options || options.waitAll !== false;
    if (this._unlockPromise) {
      this._wake();
      this._sleepIfSilent();
      const base = this._unlockPromise;
      return waitAll ? base.then(() => this._preloadAmbience()) : base;
    }
    this._unlockPromise = (async () => {
      try {
        this._ensureContext();
        if (this.ctx.state !== 'running') {
          try {
            await Promise.race([
              this.ctx.resume(),
              new Promise((resolve) => setTimeout(resolve, 1200)),
            ]);
          } catch (err) {
            this._log('resumeError', { message: String(err) });
          }
        }
        this._startAssetLoad();
        await this._notesReady.promise;
        this._updateAmbience();
        this._removeUnlockListeners();
        this._sleepIfSilent();
        this._log('unlock', { state: this.ctx.state, decodedVoices: this.decodedVoices });
        return true;
      } catch (err) {
        this._unlockPromise = null;
        this._log('unlockError', { message: String(err) });
        throw err;
      }
    })();
    const base = this._unlockPromise;
    return waitAll ? base.then(() => this._preloadAmbience()) : base;
  }

  whenReady() {
    return this.unlock({ waitAll: true });
  }

  waitForAssets() {
    return this.whenReady();
  }

  _startAssetLoad() {
    if (this._loadStarted) return;
    this._loadStarted = true;
    if (!this.assets && typeof window !== 'undefined' && window.__CHIMEBOUND_ASSETS__) {
      this.assets = window.__CHIMEBOUND_ASSETS__;
    }
    this._loadNotes();
    this._updateAmbience();
  }

  _noteAssetValue(voice, anchor) {
    if (!this.assets || !this.assets.notes) return null;
    const notes = this.assets.notes;
    const key = `${voice}_${anchor}`;
    if (notes[key] != null) return notes[key];
    if (notes[`notes/${key}.wav`] != null) return notes[`notes/${key}.wav`];
    if (notes[`notes/${key}`] != null) return notes[`notes/${key}`];
    return null;
  }

  _ambienceAssetValue(scene) {
    if (!this.assets || !this.assets.ambience) return null;
    const amb = this.assets.ambience;
    const name = AMBIENCE_TRACKS[scene];
    if (amb[scene] != null) return amb[scene];
    if (amb[String(scene)] != null) return amb[String(scene)];
    if (amb[name] != null) return amb[name];
    if (amb[`${name}.ogg`] != null) return amb[`${name}.ogg`];
    if (amb[`${name}.mp3`] != null) return amb[`${name}.mp3`];
    return null;
  }

  _urlCandidates(kind, name) {
    const base = this.assetBase.endsWith('/') ? this.assetBase : `${this.assetBase}/`;
    if (kind === 'note') {
      return [
        `${base}notes/${name}.wav`,
        `${base}assets/notes/${name}.wav`,
        `${base}notes/${name}.mp3`,
        `${base}build/asset-cache/notes/${name}.mp3`,
        `${base}../build/asset-cache/notes/${name}.mp3`,
      ];
    }
    return [
      `${base}ambience/${name}.ogg`,
      `${base}assets/ambience/${name}.ogg`,
      `${base}ambience/${name}.mp3`,
      `${base}raw/${name}.ogg`,
      `${base}build/asset-cache/ambience/${name}.mp3`,
      `${base}../build/asset-cache/ambience/${name}.mp3`,
    ];
  }

  _decodeAudio(bytes) {
    const ctx = this.ctx;
    const arrayBuffer =
      bytes instanceof ArrayBuffer
        ? bytes
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return new Promise((resolve, reject) => {
      let settled = false;
      const ok = (buf) => {
        if (!settled) {
          settled = true;
          resolve(buf);
        }
      };
      const bad = (err) => {
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error('decodeAudioData failed'));
        }
      };
      try {
        const ret = ctx.decodeAudioData(arrayBuffer, ok, bad);
        if (ret && typeof ret.then === 'function') ret.then(ok, bad);
      } catch (err) {
        bad(err);
      }
    });
  }

  async _fetchDecode(urls) {
    let lastErr = null;
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          lastErr = new Error(`${url}: HTTP ${res.status}`);
          continue;
        }
        const buffer = await res.arrayBuffer();
        return await this._decodeAudio(new Uint8Array(buffer));
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Audio asset unavailable');
  }

  async _loadNoteBuffer(voice, anchor) {
    const value = this._noteAssetValue(voice, anchor);
    if (value != null) {
      const bytes = decodeAssetValue(value);
      if (!bytes) throw new Error(`Invalid note asset ${voice}_${anchor}`);
      return this._decodeAudio(bytes);
    }
    return this._fetchDecode(this._urlCandidates('note', `${voice}_${anchor}`));
  }

  async _loadAmbienceBuffer(scene) {
    const value = this._ambienceAssetValue(scene);
    if (value != null) {
      const bytes = decodeAssetValue(value);
      if (!bytes) throw new Error(`Invalid ambience asset ${scene}`);
      return this._decodeAudio(bytes);
    }
    return this._fetchDecode(this._urlCandidates('ambience', AMBIENCE_TRACKS[scene]));
  }

  async _loadNotes() {
    const list = [];
    for (let v = 0; v < VOICES.length; v++) {
      for (let a = 0; a < ANCHORS.length; a++) {
        list.push({ voice: VOICES[v], anchor: ANCHORS[a], voiceIdx: v, anchorIdx: a });
      }
    }
    let cursor = 0;
    const worker = async () => {
      while (cursor < list.length) {
        const item = list[cursor++];
        try {
          const buffer = await this._loadNoteBuffer(item.voice, item.anchor);
          if (buffer) {
            this._voiceBuffers[item.voiceIdx * ANCHORS.length + item.anchorIdx] = buffer;
            this._voiceBuffersByKey.set(`${item.voice}_${item.anchor}`, buffer);
            this.decodedVoices++;
          }
        } catch (err) {
          this._log('noteError', {
            key: `${item.voice}_${item.anchor}`,
            message: String(err),
          });
        }
      }
    };
    const workers = [];
    for (let i = 0; i < 8; i++) workers.push(worker());
    await Promise.all(workers);
    this._notesLoaded = true;
    this._log('assetsNotes', { decodedVoices: this.decodedVoices });
    this._notesReady.resolve(this.decodedVoices);
    if (this._pendingTapCues.length) {
      const pending = this._pendingTapCues.splice(0);
      for (const cues of pending) this.playTapCues(cues);
    }
    if (this._pendingFinish) {
      const pending = this._pendingFinish;
      this._pendingFinish = null;
      this.playFinish(pending.score, pending.callbacks);
    } else if (this._pendingPreview) {
      const pending = this._pendingPreview;
      this._pendingPreview = null;
      this.playPreview(pending.score, pending.callbacks);
    }
    if (this.currentScene != null) this._updateAmbience();
  }

  // A stereo soundscape occupies about 16 MB decoded. A playing source owns
  // its buffer through the crossfade, so the cache only needs the active scene.
  _ensureAmbience(scene) {
    if (this._ambienceBuffers[scene]) return Promise.resolve();
    if (this._ambienceLoads.has(scene)) return this._ambienceLoads.get(scene);
    const load = this._loadAmbienceBuffer(scene).then((buffer) => {
      if (!buffer || this._closed || (!this._allReady && scene !== this.currentScene)) return;
      this._ambienceBuffers[scene] = buffer;
      this.decodedAmbience++;
      this._log('assetsAmbience', { scene, decodedAmbience: this.decodedAmbience });
      if (scene === this.currentScene) this._updateAmbience();
    }).catch((err) => {
      this._log('ambienceError', { scene, message: String(err) });
    }).finally(() => this._ambienceLoads.delete(scene));
    this._ambienceLoads.set(scene, load);
    return load;
  }

  // Explicit whenReady()/waitAll callers still get the entire asset bank.
  _preloadAmbience() {
    this._allReady ??= (async () => {
      for (let scene = 0; scene < AMBIENCE_TRACKS.length; scene++) {
        await this._ensureAmbience(scene);
      }
      const result = { voices: this.decodedVoices, ambience: this.decodedAmbience };
      this._log('assetsAll', { decodedVoices: result.voices, decodedAmbience: result.ambience });
      return result;
    })();
    return this._allReady;
  }

  // ---- Volumes -----------------------------------------------------------

  getVolumes() {
    const v = this._volumes;
    return { master: v.master, taps: v.taps, music: v.music, ambience: v.ambience };
  }

  _effectiveGain(channel) {
    return (this._volumes.master * this._volumes[channel]) / 10000;
  }

  _getEffectiveGains() {
    const v = this._volumes;
    return {
      master: v.master / 100,
      taps: (v.master * v.taps) / 10000,
      music: (v.master * v.music) / 10000,
      ambience: (v.master * v.ambience) / 10000,
    };
  }

  setVolumes(input, taps, music, ambience) {
    const next = {};
    if (Array.isArray(input)) {
      const keys = ['master', 'taps', 'music', 'ambience'];
      for (let i = 0; i < 4; i++) {
        if (input[i] != null) next[keys[i]] = input[i];
      }
    } else if (input && typeof input === 'object') {
      if (input.master != null) next.master = input.master;
      if (input.taps != null) next.taps = input.taps;
      if (input.music != null) next.music = input.music;
      if (input.ambience != null) next.ambience = input.ambience;
      if (input.air != null) next.ambience = input.air;
    } else if (typeof input === 'number') {
      next.master = input;
      if (taps != null) next.taps = taps;
      if (music != null) next.music = music;
      if (ambience != null) next.ambience = ambience;
    }
    let changed = false;
    for (const key of ['master', 'taps', 'music', 'ambience']) {
      if (next[key] != null) {
        const value = clamp(Math.round(Number(next[key]) || 0), 0, 100);
        if (this._volumes[key] !== value) {
          this._volumes[key] = value;
          changed = true;
        }
      }
    }
    if (changed) this._onVolumesChanged();
    return this.getVolumes();
  }

  setLevels(input, taps, music, ambience) {
    return this.setVolumes(input, taps, music, ambience);
  }

  setVolume(channel, value) {
    const key = normalizeChannel(channel);
    if (!key) return this.getVolumes();
    return this.setVolumes({ [key]: value });
  }

  _onVolumesChanged() {
    this._applyVolumesToNodes();
    const tapGain = this._effectiveGain('taps');
    const musicGain = this._effectiveGain('music');
    if (tapGain <= 0) this.silenceTouches();
    if (musicGain <= 0) {
      if (this.finishPlaying || this._finish) this.stopFinish();
      if (this.previewPlaying || this._preview) this.stopPreview();
    }
    this._updateAmbience();
    this._sleepIfSilent();
    this._log('volume', {
      volumes: this.getVolumes(),
      effectiveGains: this._getEffectiveGains(),
    });
  }

  // ---- Voice scheduling --------------------------------------------------

  _startTrackedSource(source, nodes, bucket, when, endTime) {
    const entry = { source, nodes, finish: null, stopNow: null };
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      try {
        source.onended = null;
        source.disconnect();
      } catch (err) {}
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch (err) {}
      }
      if (bucket) bucket.delete(entry);
      if (!this.activeVoices) this._sleepIfSilent();
    };
    entry.finish = finish;
    entry.stopNow = () => {
      try {
        source.stop();
      } catch (err) {}
      finish();
    };
    source.onended = finish;
    this.activeVoices++;
    if (bucket) bucket.add(entry);
    try {
      source.start(when);
    } catch (err) {
      finish();
      return null;
    }
    if (endTime != null && endTime > when + 0.001) {
      try {
        source.stop(endTime);
      } catch (err) {}
    }
    return entry;
  }

  _scheduleNote(note, when, destination, bucket, opts = {}) {
    if (!this.ctx || !note) return null;
    const gain = Number.isFinite(note.gain) ? note.gain : 0;
    if (!(gain > 0.00001)) return null;
    const voiceIdx = normalizeInstrument(note.inst != null ? note.inst : note.instrument);
    let anchor = Number.isFinite(note.anchor) ? note.anchor : null;
    let anchorIdx = anchor != null ? ANCHORS.indexOf(anchor) : -1;
    const midi = Number.isFinite(note.midi) ? note.midi : ANCHORS[anchorIdx >= 0 ? anchorIdx : 0];
    if (anchorIdx < 0) {
      anchorIdx = anchorIndexForMidi(midi);
      anchor = ANCHORS[anchorIdx];
    }
    const buffer = this._voiceBuffers[voiceIdx * ANCHORS.length + anchorIdx];
    if (!buffer) return null;
    const ratio =
      Number.isFinite(note.ratio) && note.ratio > 0
        ? note.ratio
        : ratioForMidi(midi, anchor);
    const isTap = !!opts.isTap;
    const holdMs = Number.isFinite(note.holdMs) ? Math.max(0, note.holdMs) : 0;
    const pan = clamp(Number.isFinite(note.pan) ? note.pan : 0, -1, 1);

    // Exact Chimes.java / Instruments.java linear stereo spread:
    // left = gain * (1 - 0.38 * pan), right = gain * (1 + 0.38 * pan)
    const leftGainVal = Math.max(0, gain * (1 - 0.38 * pan));
    const rightGainVal = Math.max(0, gain * (1 + 0.38 * pan));

    const ctx = this.ctx;
    const t0 = Math.max(ctx.currentTime + 0.002, when);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = ratio;

    const tailMs = INSTRUMENT_TAIL_MS[voiceIdx] != null ? INSTRUMENT_TAIL_MS[voiceIdx] : 250;
    const tailSec = Math.max(0.01, tailMs / 1000);
    const tRelease = t0 + holdMs / 1000;
    const naturalDurSec = buffer.duration / Math.max(0.01, ratio);
    const endTime = isTap ? t0 + naturalDurSec + 0.02 : Math.min(t0 + naturalDurSec + 0.02, tRelease + tailSec + 0.02);

    const nodes = [];
    if (typeof ctx.createChannelMerger === 'function') {
      const leftGain = ctx.createGain();
      const rightGain = ctx.createGain();
      const merger = ctx.createChannelMerger(2);
      leftGain.gain.value = leftGainVal;
      rightGain.gain.value = rightGainVal;
      source.connect(leftGain);
      source.connect(rightGain);
      leftGain.connect(merger, 0, 0);
      rightGain.connect(merger, 0, 1);
      merger.connect(destination);
      nodes.push(leftGain, rightGain, merger);
      if (!isTap) {
        try {
          leftGain.gain.setValueCurveAtTime(makeReleaseCurve(leftGainVal, 32), tRelease, tailSec);
          rightGain.gain.setValueCurveAtTime(makeReleaseCurve(rightGainVal, 32), tRelease, tailSec);
        } catch (err) {
          try {
            leftGain.gain.setValueAtTime(0, tRelease + tailSec);
            rightGain.gain.setValueAtTime(0, tRelease + tailSec);
          } catch (err2) {}
        }
      }
    } else {
      const gainNode = ctx.createGain();
      gainNode.gain.value = gain;
      source.connect(gainNode);
      gainNode.connect(destination);
      nodes.push(gainNode);
      if (!isTap) {
        try {
          gainNode.gain.setValueCurveAtTime(makeReleaseCurve(gain, 32), tRelease, tailSec);
        } catch (err) {
          try {
            gainNode.gain.setValueAtTime(0, tRelease + tailSec);
          } catch (err2) {}
        }
      }
    }

    const entry = this._startTrackedSource(source, nodes, bucket, t0, endTime);
    if (entry && opts.traceList) {
      opts.traceList.push({
        type: 'note',
        isTap,
        inst: voiceIdx,
        voice: VOICES[voiceIdx],
        midi,
        anchor,
        sampleKey: `${VOICES[voiceIdx]}_${anchor}`,
        ratio,
        gain,
        leftGain: leftGainVal,
        rightGain: rightGainVal,
        pan,
        holdMs: isTap ? 0 : holdMs,
        tailMs: isTap ? 0 : tailMs,
        step: opts.step != null ? opts.step : -1,
        offsetMs: opts.offsetMs != null ? opts.offsetMs : 0,
        whenSec: t0,
        endSec: endTime,
      });
    }
    return entry;
  }

  _schedulePercussion(kind, gain, pan, when, destination, bucket, opts = {}) {
    if (!this.ctx) return null;
    if (!(gain > 0.00001)) return null;
    const name = normalizePercKind(kind);
    const buffer = this._percussionBuffers[name];
    if (!buffer) return null;
    const clampedPan = clamp(Number.isFinite(pan) ? pan : 0, -1, 1);
    const leftGainVal = Math.max(0, gain * (1 - 0.38 * clampedPan));
    const rightGainVal = Math.max(0, gain * (1 + 0.38 * clampedPan));
    const ctx = this.ctx;
    const t0 = Math.max(ctx.currentTime + 0.002, when);
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const nodes = [];
    if (typeof ctx.createChannelMerger === 'function') {
      const leftGain = ctx.createGain();
      const rightGain = ctx.createGain();
      const merger = ctx.createChannelMerger(2);
      leftGain.gain.value = leftGainVal;
      rightGain.gain.value = rightGainVal;
      source.connect(leftGain);
      source.connect(rightGain);
      leftGain.connect(merger, 0, 0);
      rightGain.connect(merger, 0, 1);
      merger.connect(destination);
      nodes.push(leftGain, rightGain, merger);
    } else {
      const gainNode = ctx.createGain();
      gainNode.gain.value = gain;
      source.connect(gainNode);
      gainNode.connect(destination);
      nodes.push(gainNode);
    }
    const endTime = t0 + buffer.duration + 0.02;
    const entry = this._startTrackedSource(source, nodes, bucket, t0, endTime);
    if (entry && opts.traceList) {
      opts.traceList.push({
        type: 'percussion',
        kind: ACCENTS.indexOf(name),
        accent: name,
        gain,
        leftGain: leftGainVal,
        rightGain: rightGainVal,
        pan: clampedPan,
        step: opts.step != null ? opts.step : -1,
        offsetMs: opts.offsetMs != null ? opts.offsetMs : 0,
        whenSec: t0,
        endSec: endTime,
        durationMs: Math.round(buffer.duration * 1000),
      });
    }
    return entry;
  }

  // ---- Tap cues ----------------------------------------------------------

  playTapCues(cues) {
    const list = Array.isArray(cues) ? cues : cues ? [cues] : [];
    if (!list.length) return 0;
    if (this._effectiveGain('taps') <= 0) {
      this._log('tapMuted', { count: list.length });
      return 0;
    }
    if (!this.ctx) {
      try {
        this._ensureContext();
      } catch (err) {
        return 0;
      }
    }
    if (!this._loadStarted) this.unlock({ waitAll: false }).catch(() => {});
    if (!this._notesLoaded) {
      this._pendingTapCues.push(list);
      this._log('tapQueued', { count: list.length });
      return 0;
    }
    this._wake();

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const strength = now - this._lastTapTime < RAPID_TAP_WINDOW_MS ? RAPID_TAP_STRENGTH : 1;
    this._lastTapTime = now;
    const baseWhen = this.ctx.currentTime + 0.004;
    const traceNotes = [];
    let scheduled = 0;
    for (const cue of list) {
      if (!cue) continue;
      const delayMs = Number.isFinite(cue.delayMs) ? cue.delayMs : 0;
      const when = baseWhen + delayMs / 1000;
      const entry = this._scheduleNote(
        {
          inst: cue.inst,
          midi: cue.midi,
          anchor: cue.anchor,
          holdMs: cue.holdMs,
          gain: (Number.isFinite(cue.gain) ? cue.gain : 0) * strength,
          pan: cue.pan,
          ratio: cue.ratio,
        },
        when,
        this.tapBus,
        this._tapVoices,
        { isTap: true, offsetMs: delayMs, traceList: traceNotes },
      );
      if (entry) scheduled++;
    }
    this._trace.taps.push({
      t: now,
      baseWhenSec: baseWhen,
      strength,
      requested: list.length,
      scheduled,
      notes: traceNotes,
    });
    if (this._trace.taps.length > 64) this._trace.taps.shift();
    this._log('tap', { count: list.length, scheduled, strength });
    return scheduled;
  }

  silenceTouches() {
    for (const entry of Array.from(this._tapVoices)) entry.stopNow();
    this._tapVoices.clear();
  }

  touch(cues) {
    return this.playTapCues(cues);
  }

  // ---- Finish music ------------------------------------------------------

  _extractSteps(score) {
    const steps = Array.isArray(score.steps)
      ? score.steps
      : Array.isArray(score.groups)
        ? score.groups
        : [];
    const rawCount = Number.isFinite(score.stepCount) ? score.stepCount : steps.length;
    const stepCount = steps.length ? Math.min(rawCount, steps.length) : Math.max(0, rawCount);
    return { steps, stepCount };
  }

  _stepOnsetMs(step) {
    if (!step) return 0;
    if (Number.isFinite(step.onsetMs)) return step.onsetMs;
    if (Number.isFinite(step.ms)) return step.ms;
    return 0;
  }

  playFinish(score, callbacks = {}) {
    if (!score) return false;
    const onStep = typeof callbacks.onStep === 'function' ? callbacks.onStep : null;
    const onEnd = typeof callbacks.onEnd === 'function' ? callbacks.onEnd : null;
    if (this.finishPlaying || this._finish) this.stopFinish();
    if (this.previewPlaying || this._preview) this.stopPreview();
    if (!this.ctx) {
      try {
        this._ensureContext();
      } catch (err) {
        return false;
      }
    }
    if (!this._loadStarted) this.unlock({ waitAll: false }).catch(() => {});
    this._wake();
    if (!this._notesLoaded) {
      this._pendingPreview = null;
      this._pendingFinish = { score, callbacks: { onStep, onEnd } };
      this._log('finishQueued', { stepCount: score.stepCount || (score.steps ? score.steps.length : 0) });
      return true;
    }

    const { steps, stepCount } = this._extractSteps(score);
    const resolutionMs = Number.isFinite(score.resolutionMs)
      ? score.resolutionMs
      : score.timing && Number.isFinite(score.timing.resolutionMs)
        ? score.timing.resolutionMs
        : steps.length
          ? this._stepOnsetMs(steps[steps.length - 1])
          : 0;
    const startDelayMs = Number.isFinite(score.startDelayMs) ? score.startDelayMs : START_DELAY_MS;
    const releaseMs = Number.isFinite(score.releaseMs) ? score.releaseMs : RELEASE_MS;
    const totalDurationMs = startDelayMs + resolutionMs + releaseMs;
    const silent = this._effectiveGain('music') <= 0;

    const ctx = this.ctx;
    const startTime = ctx.currentTime + 0.025;
    const token = ++this._streamToken;
    const voices = new Set();
    let streamGain = null;
    let percussionCount = 0;
    let noteCount = 0;

    const traceNotes = [];
    const tracePerc = [];
    if (!silent) {
      streamGain = ctx.createGain();
      streamGain.gain.value = 1;
      streamGain.connect(this.finishBus);
      const endTime = startTime + totalDurationMs / 1000;
      const fadeStart = Math.max(startTime, endTime - STREAM_FADE_MS / 1000);
      try {
        streamGain.gain.setValueAtTime(1, fadeStart);
        streamGain.gain.linearRampToValueAtTime(0, endTime);
      } catch (err) {}

      for (let i = 0; i < stepCount; i++) {
        const step = steps[i];
        if (!step) continue;
        const onsetMs = this._stepOnsetMs(step);
        const when = startTime + (startDelayMs + onsetMs) / 1000;
        const notes = combineUnisons(step.notes || step.chord || []);
        for (const n of notes) {
          const entry = this._scheduleNote(
            {
              inst: n.inst != null ? n.inst : n.instrument,
              midi: n.midi,
              anchor: n.anchor,
              holdMs: n.holdMs,
              gain: n.gain,
              pan: n.pan,
              ratio: n.ratio,
            },
            when,
            streamGain,
            voices,
            { isTap: false, step: i, offsetMs: startDelayMs + onsetMs, traceList: traceNotes },
          );
          if (entry) noteCount++;
        }
      }

      for (const p of score.percussion || []) {
        if (!p) continue;
        const timeMs = Number.isFinite(p.timeMs)
          ? p.timeMs
          : Number.isFinite(p.onsetMs)
            ? p.onsetMs
            : 0;
        let gain = Number.isFinite(p.gain)
          ? p.gain
          : Number.isFinite(p.level)
            ? p.level
            : null;
        if (gain == null) gain = score.style === 1 ? 0.54 : 1;
        const pan = Number.isFinite(p.pan) ? p.pan : 0;
        const when = startTime + (startDelayMs + timeMs) / 1000;
        if (
          this._schedulePercussion(
            p.kind != null ? p.kind : p.accent,
            gain,
            pan,
            when,
            streamGain,
            voices,
            { step: p.step != null ? p.step : -1, offsetMs: startDelayMs + timeMs, traceList: tracePerc },
          )
        ) {
          percussionCount++;
        }
      }
    }

    const finishTrace = {
      token,
      scene: score.scene,
      style: score.style,
      afterHours: score.afterHours,
      grouped: !!score.grouped,
      stepCount,
      startDelayMs,
      releaseMs,
      resolutionMs,
      totalDurationMs,
      startTimeSec: startTime,
      silent,
      notes: traceNotes,
      percussion: tracePerc,
      stepsFired: [],
      completed: false,
      stoppedEarly: false,
    };
    this._trace.finishes.push(finishTrace);
    if (this._trace.finishes.length > 32) this._trace.finishes.shift();

    const finish = {
      token,
      score,
      startTime,
      startDelayMs,
      steps,
      stepCount,
      resolutionMs,
      totalDurationMs,
      nextStep: 0,
      onStep,
      onEnd,
      voices,
      streamGain,
      timer: null,
      unducked: false,
      silent,
      trace: finishTrace,
    };
    this._finish = finish;
    this.finishPlaying = !silent;
    if (!silent) this._setAmbienceDuck(true);
    this._scheduleFinishTick(finish);
    this._log('finish', {
      stepCount,
      previewSize: score.previewSize,
      resolutionMs,
      totalDurationMs,
      style: score.style,
      notes: noteCount,
      percussion: percussionCount,
      silent,
    });
    return true;
  }

  // Audio nodes already carry exact Web Audio start times. Wake JS only
  // for the next visible step, ambience transition or playback completion.
  _scheduleFinishTick(f) {
    let due = f.totalDurationMs;
    if (!f.silent && !f.unducked) due = Math.min(due, f.startDelayMs + f.resolutionMs);
    if (f.nextStep < f.stepCount) {
      due = Math.min(due, f.startDelayMs + this._stepOnsetMs(f.steps[f.nextStep]));
    }
    const delay = due - (this.ctx.currentTime - f.startTime) * 1000;
    f.timer = setTimeout(() => this._tickFinish(f.token), Math.max(8, delay));
  }

  _tickFinish(token) {
    const f = this._finish;
    if (!f || f.token !== token) return;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.stopFinish();
      return;
    }
    const now = this.ctx.currentTime;
    const streamNow = now - f.startTime;

    while (f.nextStep < f.stepCount) {
      const step = f.steps[f.nextStep];
      const onsetMs = this._stepOnsetMs(step);
      const due = (f.startDelayMs + onsetMs) / 1000;
      if (streamNow + 0.001 < due) break;
      const idx = f.nextStep;
      f.nextStep++;
      if (f.trace) f.trace.stepsFired.push({ step: idx, onsetMs, actualMs: Math.round(streamNow * 1000) });
      this._log('step', { step: idx, onsetMs });
      if (f.onStep) {
        try {
          f.onStep(idx, onsetMs);
        } catch (err) {
          this._log('callbackError', { where: 'onStep', message: String(err) });
        }
      }
    }

    if (!f.silent && !f.unducked) {
      const resDue = (f.startDelayMs + f.resolutionMs) / 1000;
      if (streamNow >= resDue - 0.002) {
        f.unducked = true;
        this._setAmbienceDuck(false);
      }
    }

    if (this._finish !== f) return;
    if (streamNow < f.totalDurationMs / 1000 - 0.002) {
      this._scheduleFinishTick(f);
      return;
    }
    if (f.timer) {
      clearTimeout(f.timer);
      f.timer = null;
    }
    for (const entry of Array.from(f.voices)) entry.stopNow();
    f.voices.clear();
    if (f.streamGain) {
      try {
        f.streamGain.disconnect();
      } catch (err) {}
    }
    if (this._finish === f) this._finish = null;
    this.finishPlaying = false;
    if (!f.silent && !f.unducked) {
      f.unducked = true;
      this._setAmbienceDuck(false);
    }
    if (f.trace) {
      f.trace.completed = true;
      f.trace.completedAtMs = Math.round(streamNow * 1000);
    }
    this._sleepIfSilent();
    this._log('finishEnd', {});
    if (f.onEnd) {
      try {
        f.onEnd();
      } catch (err) {
        this._log('callbackError', { where: 'onEnd', message: String(err) });
      }
    }
  }

  stopFinish() {
    this._pendingFinish = null;
    const f = this._finish;
    this._finish = null;
    if (f) {
      if (f.trace && !f.trace.completed) f.trace.stoppedEarly = true;
      if (f.timer) {
        clearTimeout(f.timer);
        f.timer = null;
      }
      for (const entry of Array.from(f.voices)) entry.stopNow();
      f.voices.clear();
      if (f.streamGain) {
        try {
          f.streamGain.disconnect();
        } catch (err) {}
      }
    }
    const wasPlaying = this.finishPlaying;
    this.finishPlaying = false;
    this._setAmbienceDuck(false);
    this._sleepIfSilent();
    if (wasPlaying || f) this._log('finishStop', {});
  }

  // ---- Settings preview --------------------------------------------------

  _previewEndOnsetMs(score, steps, previewSize) {
    if (Array.isArray(score.onsets) && Number.isFinite(score.onsets[previewSize])) {
      return score.onsets[previewSize];
    }
    if (steps.length > previewSize && Number.isFinite(steps[previewSize].onsetMs)) {
      return steps[previewSize].onsetMs;
    }
    if (Number.isFinite(score.previewOnsetMs)) return score.previewOnsetMs;
    if (
      previewSize === (Number.isFinite(score.stepCount) ? score.stepCount : steps.length) &&
      Number.isFinite(score.resolutionMs)
    ) {
      return score.resolutionMs;
    }
    if (steps.length) {
      const last = steps[Math.min(steps.length, previewSize) - 1];
      return this._stepOnsetMs(last) + 600;
    }
    return 600;
  }

  playPreview(score, callbacks = {}) {
    if (!score) return false;
    if (this.finishPlaying || this._finish) this.stopFinish();
    if (this.previewPlaying || this._preview) this.stopPreview();
    if (!this.ctx) {
      try {
        this._ensureContext();
      } catch (err) {
        return false;
      }
    }
    if (!this._loadStarted) this.unlock({ waitAll: false }).catch(() => {});
    if (this._effectiveGain('music') <= 0) {
      this._log('previewMuted', {});
      return false;
    }
    this._wake();
    if (!this._notesLoaded) {
      this._pendingFinish = null;
      this._pendingPreview = {
        score,
        callbacks: {
          onEnd: typeof callbacks.onEnd === 'function' ? callbacks.onEnd : null,
          onStep: typeof callbacks.onStep === 'function' ? callbacks.onStep : null,
        },
      };
      this._log('previewQueued', { previewSize: score.previewSize });
      return true;
    }
    return this._startPreview(score, callbacks);
  }

  _startPreview(score, callbacks = {}) {
    const ctx = this.ctx;
    const onEnd = typeof callbacks.onEnd === 'function' ? callbacks.onEnd : null;
    const onStep = typeof callbacks.onStep === 'function' ? callbacks.onStep : null;
    const { steps } = this._extractSteps(score);
    const previewSize = Number.isFinite(score.previewSize)
      ? score.previewSize
      : Number.isFinite(score.stepCount)
        ? score.stepCount
        : steps.length;
    const limit = Math.max(0, Math.min(previewSize, steps.length || previewSize));
    const endOnsetMs = this._previewEndOnsetMs(score, steps, previewSize);
    const streamDurationMs = endOnsetMs + PREVIEW_TAIL_MS;

    const startTime = ctx.currentTime + 0.02;
    const endTime = startTime + streamDurationMs / 1000;
    const streamGain = ctx.createGain();
    streamGain.gain.value = 1;
    streamGain.connect(this.finishBus);
    const fadeStart = Math.max(startTime, endTime - STREAM_FADE_MS / 1000);
    try {
      streamGain.gain.setValueAtTime(1, fadeStart);
      streamGain.gain.linearRampToValueAtTime(0, endTime);
    } catch (err) {}

    const voices = new Set();
    const traceNotes = [];
    const tracePerc = [];
    let noteCount = 0;
    let percussionCount = 0;
    for (let i = 0; i < limit; i++) {
      const step = steps[i];
      if (!step) continue;
      const onsetMs = this._stepOnsetMs(step);
      const when = startTime + onsetMs / 1000;
      const notes = combineUnisons(step.notes || step.chord || []);
      for (const n of notes) {
        const entry = this._scheduleNote(
          {
            inst: n.inst != null ? n.inst : n.instrument,
            midi: n.midi,
            anchor: n.anchor,
            holdMs: n.holdMs,
            gain: n.gain,
            pan: n.pan,
            ratio: n.ratio,
          },
          when,
          streamGain,
          voices,
          { isTap: false, step: i, offsetMs: onsetMs, traceList: traceNotes },
        );
        if (entry) noteCount++;
      }
    }
    for (const p of score.percussion || []) {
      if (!p) continue;
      const timeMs = Number.isFinite(p.timeMs)
        ? p.timeMs
        : Number.isFinite(p.onsetMs)
          ? p.onsetMs
          : 0;
      if (p.step != null ? p.step >= limit : timeMs >= endOnsetMs) continue;
      let gain = Number.isFinite(p.gain) ? p.gain : Number.isFinite(p.level) ? p.level : null;
      if (gain == null) gain = score.style === 1 ? 0.54 : 1;
      const pan = Number.isFinite(p.pan) ? p.pan : 0;
      if (
        this._schedulePercussion(
          p.kind != null ? p.kind : p.accent,
          gain,
          pan,
          startTime + timeMs / 1000,
          streamGain,
          voices,
          { step: p.step != null ? p.step : -1, offsetMs: timeMs, traceList: tracePerc },
        )
      ) {
        percussionCount++;
      }
    }

    const token = ++this._streamToken;
    const previewTrace = {
      token,
      scene: score.scene,
      style: score.style,
      afterHours: score.afterHours,
      beats: limit,
      endOnsetMs,
      streamDurationMs,
      startTimeSec: startTime,
      notes: traceNotes,
      percussion: tracePerc,
      completed: false,
    };
    this._trace.previews.push(previewTrace);
    if (this._trace.previews.length > 32) this._trace.previews.shift();

    const preview = {
      token,
      score,
      startTime,
      endTime,
      streamDurationMs,
      steps,
      limit,
      onEnd,
      onStep,
      nextStep: 0,
      voices,
      streamGain,
      timer: null,
      style: score.style,
      trace: previewTrace,
    };
    this._preview = preview;
    this.previewPlaying = true;
    this._schedulePreviewTick(preview);
    this._log('preview', {
      beats: limit,
      streamDurationMs,
      style: score.style,
      notes: noteCount,
      percussion: percussionCount,
    });
    return true;
  }

  _schedulePreviewTick(p) {
    const next = p.onStep && p.nextStep < p.limit
      ? p.startTime + this._stepOnsetMs(p.steps[p.nextStep]) / 1000 : p.endTime;
    const delay = (Math.min(next, p.endTime) - this.ctx.currentTime) * 1000;
    p.timer = setTimeout(() => this._tickPreview(p.token), Math.max(8, delay));
  }

  _tickPreview(token) {
    const p = this._preview;
    if (!p || p.token !== token) return;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.stopPreview();
      return;
    }
    const now = this.ctx.currentTime;
    while (p.nextStep < p.limit) {
      const step = p.steps[p.nextStep];
      const onsetMs = this._stepOnsetMs(step);
      if (now - p.startTime + 0.001 < onsetMs / 1000) break;
      const idx = p.nextStep++;
      if (p.onStep) {
        try {
          p.onStep(idx, onsetMs);
        } catch (err) {
          this._log('callbackError', { where: 'onStep', message: String(err) });
        }
      }
    }
    if (this._preview !== p) return;
    if (now < p.endTime - 0.002) {
      this._schedulePreviewTick(p);
      return;
    }
    if (p.timer) {
      clearTimeout(p.timer);
      p.timer = null;
    }
    for (const entry of Array.from(p.voices)) entry.stopNow();
    p.voices.clear();
    if (p.streamGain) {
      try {
        p.streamGain.disconnect();
      } catch (err) {}
    }
    if (this._preview === p) this._preview = null;
    this.previewPlaying = false;
    if (p.trace) p.trace.completed = true;
    this._sleepIfSilent();
    this._log('previewEnd', {});
    if (p.onEnd) {
      try {
        p.onEnd();
      } catch (err) {
        this._log('callbackError', { where: 'onEnd', message: String(err) });
      }
    }
  }

  stopPreview() {
    this._pendingPreview = null;
    const p = this._preview;
    this._preview = null;
    if (p) {
      if (p.timer) {
        clearTimeout(p.timer);
        p.timer = null;
      }
      for (const entry of Array.from(p.voices)) entry.stopNow();
      p.voices.clear();
      if (p.streamGain) {
        try {
          p.streamGain.disconnect();
        } catch (err) {}
      }
    }
    const wasPlaying = this.previewPlaying;
    this.previewPlaying = false;
    this._sleepIfSilent();
    if (wasPlaying || p) this._log('previewStop', {});
  }

  _fadeOutPreview(p) {
    if (!p) return;
    if (p.timer) {
      clearTimeout(p.timer);
      p.timer = null;
    }
    const ctx = this.ctx;
    try {
      if (p.streamGain && ctx) {
        const now = ctx.currentTime;
        p.streamGain.gain.cancelScheduledValues(now);
        p.streamGain.gain.setValueAtTime(p.streamGain.gain.value, now);
        p.streamGain.gain.linearRampToValueAtTime(0, now + 0.025);
      }
    } catch (err) {}
    setTimeout(() => {
      for (const entry of Array.from(p.voices)) entry.stopNow();
      p.voices.clear();
      if (p.streamGain) {
        try {
          p.streamGain.disconnect();
        } catch (err) {}
      }
    }, 40);
  }

  switchPreviewStyle(newScore) {
    if (!newScore) return false;
    if (!this._preview && !this.previewPlaying) {
      if (this._pendingPreview) {
        this._pendingPreview.score = newScore;
        this._log('previewSwitch', { style: newScore.style, previewSize: newScore.previewSize, queued: true });
        return true;
      }
      return false;
    }
    if (this._effectiveGain('music') <= 0) {
      this.stopPreview();
      return false;
    }
    const old = this._preview;
    const callbacks = old ? { onEnd: old.onEnd, onStep: old.onStep } : {};
    if (old) {
      this._preview = null;
      this._fadeOutPreview(old);
    }
    const ok = this._startPreview(newScore, callbacks);
    if (ok) {
      this._log('previewSwitch', {
        style: newScore.style,
        previewSize: newScore.previewSize,
      });
    }
    return ok;
  }

  // ---- Ambience ----------------------------------------------------------

  setScene(scene) {
    return this.setAmbience(scene);
  }

  setAmbience(scene) {
    const idx = Number(scene);
    if (!Number.isInteger(idx) || idx < 0 || idx >= AMBIENCE_TRACKS.length) return false;
    if (this.currentScene === idx) {
      this._updateAmbience();
      return true;
    }
    if (!this._allReady && this.currentScene != null && this._ambienceBuffers[this.currentScene]) {
      this._ambienceBuffers[this.currentScene] = null;
      this.decodedAmbience--;
    }
    this.currentScene = idx;
    const amb = this._amb;
    if (amb.player && amb.player.ready && amb.gain > 0.005 && amb.foreground) {
      this._releaseOutgoing();
      const outgoing = amb.outgoing = amb.player;
      amb.player = null;
      this._fadeAmbience(outgoing, 0, 0.24);
      outgoing.source.onended = () => {
        if (amb.outgoing === outgoing) this._releaseOutgoing();
      };
      outgoing.source.stop(this.ctx.currentTime + 0.5);
    } else {
      this._releaseAmbiencePlayer();
    }
    this._log('ambience', { scene: idx, name: AMBIENCE_TRACKS[idx] });
    if (!this.ctx) return true;
    if (!this._loadStarted) this.unlock({ waitAll: false }).catch(() => {});
    this._updateAmbience();
    return true;
  }

  _setAmbienceDuck(ducked) {
    const next = !!ducked;
    if (this._amb.ducked === next) return;
    this._amb.ducked = next;
    this._updateAmbience();
    this._log('duck', { ducked: next });
  }

  _releaseOutgoing() {
    const o = this._amb.outgoing;
    if (o) {
      try {
        if (o.source) {
          o.source.onended = null;
          o.source.stop();
        }
      } catch (err) {}
      try {
        if (o.source) o.source.disconnect();
      } catch (err) {}
      try {
        if (o.gainNode) o.gainNode.disconnect();
      } catch (err) {}
    }
    this._amb.outgoing = null;
  }

  _releaseAmbiencePlayer() {
    const p = this._amb.player;
    if (p) {
      try {
        if (p.source) {
          p.source.onended = null;
          p.source.stop();
        }
      } catch (err) {}
      try {
        if (p.source) p.source.disconnect();
      } catch (err) {}
      try {
        if (p.gainNode) p.gainNode.disconnect();
      } catch (err) {}
    }
    this._amb.player = null;
  }

  _createAmbiencePlayer(scene, offsetSec = 0) {
    const ctx = this.ctx;
    const buffer = this._ambienceBuffers[scene];
    if (!buffer) return null;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gainNode = ctx.createGain();
    gainNode.gain.value = 0;
    source.connect(gainNode);
    gainNode.connect(this.ambienceBus);
    const offset = buffer.duration > 0 ? ((offsetSec % buffer.duration) + buffer.duration) % buffer.duration : 0;
    try {
      source.start(ctx.currentTime, offset);
    } catch (err) {
      try {
        source.start();
      } catch (err2) {
        return null;
      }
    }
    const player = {
      scene,
      source,
      gainNode,
      startedAt: ctx.currentTime - offset,
      offsetSec: offset,
      ready: true,
      paused: false,
    };
    this._amb.player = player;
    return player;
  }

  _pauseAmbiencePlayer() {
    const amb = this._amb;
    const p = amb.player;
    if (!p || !p.ready) return;
    const dur = p.source && p.source.buffer ? p.source.buffer.duration : 0;
    let offset = 0;
    if (dur > 0 && this.ctx) {
      offset = (((this.ctx.currentTime - p.startedAt) % dur) + dur) % dur;
    }
    p.offsetSec = offset;
    try {
      if (p.source) {
        p.source.onended = null;
        p.source.stop();
      }
    } catch (err) {}
    try {
      if (p.source) p.source.disconnect();
    } catch (err) {}
    p.source = null;
    p.ready = false;
    p.paused = true;
    try {
      p.gainNode.gain.cancelScheduledValues(0);
      p.gainNode.gain.value = 0;
    } catch (err) {}
  }

  _resumeAmbiencePlayer() {
    const amb = this._amb;
    const p = amb.player;
    if (!p || !p.paused) return false;
    const buffer = this._ambienceBuffers[p.scene];
    if (!buffer || !this.ctx) {
      this._releaseAmbiencePlayer();
      return false;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(p.gainNode);
    const offset =
      buffer.duration > 0 ? ((p.offsetSec || 0) % buffer.duration + buffer.duration) % buffer.duration : 0;
    try {
      source.start(this.ctx.currentTime, offset);
    } catch (err) {
      try {
        source.start();
      } catch (err2) {
        this._releaseAmbiencePlayer();
        return false;
      }
    }
    p.source = source;
    p.startedAt = this.ctx.currentTime - offset;
    p.ready = true;
    p.paused = false;
    try {
      p.gainNode.gain.cancelScheduledValues(0);
      p.gainNode.gain.value = 0;
    } catch (err) {}
    return true;
  }

  // Match the old 30 ms exponential fades on the audio thread, even when
  // the main thread is busy generating a puzzle. No JS volume polling.
  _fadeAmbience(player, target, rate) {
    const gain = player.gainNode.gain;
    const now = this.ctx.currentTime;
    const current = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    gain.setTargetAtTime(target, now, -0.03 / Math.log(1 - rate));
  }

  _updateAmbience() {
    const amb = this._amb;
    const scene = this.currentScene;
    if (!this.ctx || !amb.foreground || scene == null) return;
    if (this._effectiveGain('ambience') <= 0) {
      // The master or ambience bus is already silent.
      this._releaseOutgoing();
      this._releaseAmbiencePlayer();
      return;
    }
    this._wake();
    if (!this._ambienceBuffers[scene]) {
      if (this._loadStarted) this._ensureAmbience(scene);
      return;
    }
    if (amb.player?.paused) this._resumeAmbiencePlayer();
    const player = amb.player || this._createAmbiencePlayer(scene);
    if (!player) return;
    const target = AMBIENCE_VOLUME * (amb.ducked ? AMBIENCE_DUCK : 1);
    this._fadeAmbience(player, target, target > amb.gain ? 0.08 : 0.2);
  }

  _ambForeground(active) {
    const amb = this._amb;
    if (amb.foreground === active) return;
    amb.foreground = active;
    if (active) {
      this._log('ambienceResume', { scene: this.currentScene });
      this._updateAmbience();
    } else {
      this._releaseOutgoing();
      this._pauseAmbiencePlayer();
      this._log('ambiencePause', { scene: this.currentScene });
    }
  }

  _onVisibilityChange() {
    if (typeof document === 'undefined') return;
    this._ambForeground(!document.hidden);
  }

  foreground(active) {
    this._ambForeground(!!active);
  }

  duck(music) {
    this._setAmbienceDuck(!!music);
  }

  // ---- Lifecycle / diagnostics ------------------------------------------

  stopMusic() {
    this.stopFinish();
    this.stopPreview();
    this.silenceTouches();
  }

  stop() {
    this.stopMusic();
  }

  _wake() {
    clearTimeout(this._sleepTimer);
    this._sleepTimer = null;
    if (!this._amb.foreground || !this.ctx || this.ctx.state === 'closed') return;
    // A previous suspend may still be in flight.
    if (this._sleeping || this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this._sleeping = false;
  }

  _sleepIfSilent() {
    if (!this.ctx || this._closed || !this._amb.foreground || this._sleeping ||
        this._sleepTimer !== null || this._effectiveGain('ambience') > 0) return;
    // Keep the clock running through short gaps between taps and scheduled steps.
    this._sleepTimer = setTimeout(() => {
      this._sleepTimer = null;
      if (this.activeVoices || this._finish || this._preview || this._effectiveGain('ambience') > 0) return;
      this._sleeping = true;
      this.ctx.suspend().catch(() => {});
    }, 500);
  }

  pause() {
    clearTimeout(this._sleepTimer);
    this._sleepTimer = null;
    this._sleeping = true;
    this._ambForeground(false);
    this.stopMusic();
    this._pendingTapCues.length = 0;
    if (this.ctx && this.ctx.state !== 'closed') this.ctx.suspend().catch(() => {});
  }

  resume() {
    this._ambForeground(true);
    if (this._effectiveGain('ambience') > 0) this._wake();
  }

  isPlaying() {
    return this.finishPlaying || this.previewPlaying;
  }

  needsUnlock() {
    return !this.ctx || (!this._sleeping && this.ctx.state === 'suspended');
  }

  isUnlocked() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  getAnalyser() {
    return this.analyser;
  }

  getPlaybackPositionMs() {
    if (!this.ctx) return -1;
    if (this._finish) {
      return Math.max(0, (this.ctx.currentTime - this._finish.startTime) * 1000);
    }
    if (this._preview) {
      return Math.max(0, (this.ctx.currentTime - this._preview.startTime) * 1000);
    }
    return -1;
  }

  getPlaybackTrace() {
    return {
      taps: this._trace.taps.slice(),
      finishes: this._trace.finishes.slice(),
      previews: this._trace.previews.slice(),
    };
  }

  getDiagnostics() {
    const ctx = this.ctx;
    if (ctx && this.analyser) this._sampleAnalyser();
    const v = this._volumes;
    return {
      unlocked: !!ctx && ctx.state === 'running',
      state: ctx ? ctx.state : 'uninitialized',
      decodedVoices: this.decodedVoices,
      decodedAmbience: this.decodedAmbience,
      activeVoices: this.activeVoices,
      lastEvents: this.lastEvents.slice(),
      peakRms: this.peakRms,
      currentRms: this.currentRms,
      finishPlaying: this.finishPlaying,
      previewPlaying: this.previewPlaying,
      currentScene: this.currentScene,
      volumes: { master: v.master, taps: v.taps, music: v.music, ambience: v.ambience },
      gains: {
        master: v.master / 100,
        taps: v.taps / 100,
        music: v.music / 100,
        ambience: v.ambience / 100,
      },
      effectiveGains: {
        master: v.master / 100,
        taps: (v.master * v.taps) / 10000,
        music: (v.master * v.music) / 10000,
        ambience: (v.master * v.ambience) / 10000,
      },
      ambienceDucked: this._amb.ducked,
      ambienceGain: this._amb.gain,
      ambienceForeground: this._amb.foreground,
      contextSampleRate: ctx ? ctx.sampleRate : 0,
      assetSource: this.assets ? 'embedded' : 'url',
    };
  }

  dispose() {
    if (this._closed) return;
    this._closed = true;
    this.stopMusic();
    clearTimeout(this._sleepTimer);
    this._releaseOutgoing();
    this._releaseAmbiencePlayer();
    if (typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', this._boundVisibility);
    }
    this._removeUnlockListeners();
    if (this.ctx && typeof this.ctx.close === 'function') {
      try {
        this.ctx.close();
      } catch (err) {}
    }
    this.ctx = null;
  }
}

export default ChimeboundAudio;

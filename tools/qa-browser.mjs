#!/usr/bin/env node
// Chimebound automated browser QA & screenshot harness.
//
// Zero npm dependencies. Uses Node 26 built-ins (native WebSocket, child_process,
// fs, http, zlib, path) and drives /usr/bin/google-chrome directly over the
// Chrome DevTools Protocol (CDP) on an ephemeral localhost debugging port.
//
// Usage:
//   node web/tools/qa-browser.mjs [target.html] [--out-dir <dir>] [--report <file>]
//   node web/tools/qa-browser.mjs --smoke       # CDP/Chrome/pointer/audio self-test
//
// The target page is loaded directly via file:// (with
// --allow-file-access-from-files). Any http:// or https:// network request
// initiated by the standalone page fails the offline-isolation checks.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_DIR, '..');
const CHROME = process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : '/usr/bin/google-chrome');
const MARK_LINE = 1;
const MARK_EMPTY = 0;
const MARK_CROSS = -1;

// ---------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    target: null,
    outDir: null,
    report: null,
    smoke: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--smoke') opts.smoke = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--out-dir') { opts.outDir = argv[++i] || null; }
    else if (a.startsWith('--out-dir=')) { opts.outDir = a.slice('--out-dir='.length); }
    else if (a === '--report') { opts.report = argv[++i] || null; }
    else if (a.startsWith('--report=')) { opts.report = a.slice('--report='.length); }
    else if (a === '--target') { opts.target = argv[++i] || null; }
    else if (a.startsWith('--target=')) { opts.target = a.slice('--target='.length); }
    else if (!a.startsWith('-') && !opts.target) opts.target = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  opts.target = opts.target
    ? path.resolve(process.cwd(), opts.target)
    : path.join(WEB_DIR, 'dist', 'chimebound.html');
  opts.outDir = opts.outDir
    ? path.resolve(process.cwd(), opts.outDir)
    : path.join(WEB_DIR, 'build', 'qa-screenshots');
  opts.report = opts.report
    ? path.resolve(process.cwd(), opts.report)
    : path.join(WEB_DIR, 'build', 'qa-report.json');
  return opts;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function truncate(value, max = 320) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text == null) return '';
  return text.length > max ? text.slice(0, max) + '…' : text;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sortedObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out = {};
  for (const key of Object.keys(obj).sort((x, y) => Number(x) - Number(y))) out[key] = obj[key];
  return out;
}

// ---------------------------------------------------------------------------
// Minimal PNG decoder for screenshot sanity stats (8-bit RGB/RGBA, non-interlaced)
// ---------------------------------------------------------------------------

function pngStats(buffer) {
  if (!buffer || buffer.length < 33) throw new Error('PNG too small');
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buffer[i] !== sig[i]) throw new Error('Bad PNG signature');
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const data = buffer.subarray(dataStart, dataStart + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataStart + len + 4;
  }
  if (!width || !height) throw new Error('PNG missing IHDR');
  if (bitDepth !== 8 || interlace !== 0) {
    return { width, height, bitDepth, colorType, decoded: false };
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (!channels) return { width, height, bitDepth, colorType, decoded: false };
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const rowStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[pos++];
      const left = x >= channels ? out[rowStart + x - channels] : 0;
      const up = y > 0 ? out[prevStart + x] : 0;
      const upLeft = y > 0 && x >= channels ? out[prevStart + x - channels] : 0;
      let recon;
      if (filter === 0) recon = value;
      else if (filter === 1) recon = (value + left) & 0xff;
      else if (filter === 2) recon = (value + up) & 0xff;
      else if (filter === 3) recon = (value + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        const pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        recon = (value + pred) & 0xff;
      } else {
        throw new Error(`Unsupported PNG filter ${filter}`);
      }
      out[rowStart + x] = recon;
    }
  }
  // Sample colors/spread densely (~80k samples max) so small UI elements are seen.
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 80000)));
  const seen = new Set();
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = y * stride + x * channels;
      const r = out[i];
      const g = channels >= 3 ? out[i + 1] : r;
      const b = channels >= 3 ? out[i + 2] : r;
      seen.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += l; sum2 += l * l; n++;
    }
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  return {
    width,
    height,
    distinctColors: seen.size,
    meanLuma: +mean.toFixed(2),
    stdLuma: +std.toFixed(2),
    nonBlank: seen.size >= 6 && std > 3,
  };
}

// ---------------------------------------------------------------------------
// CDP WebSocket client (native WebSocket, Node 26)
// ---------------------------------------------------------------------------

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.anyListeners = new Set();
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch { /* ignore */ }
          reject(new Error(`CDP WebSocket connect timeout (${this.wsUrl})`));
        }
      }, 15000);
      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', (ev) => {
        const msg = ev?.message || ev?.error?.message || 'WebSocket error';
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket error: ${msg}`));
        }
      });
      ws.addEventListener('close', (ev) => {
        this.closed = true;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket closed before open (code ${ev?.code})`));
        }
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error('CDP connection closed'));
        }
        this.pending.clear();
      });
      ws.addEventListener('message', (ev) => this._onMessage(ev));
    });
  }

  _onMessage(ev) {
    let data = ev.data;
    if (typeof data !== 'string') {
      try { data = Buffer.from(data).toString('utf8'); } catch { return; }
    }
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg.id != null) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
      else p.resolve(msg.result || {});
      return;
    }
    if (msg.method) {
      const set = this.listeners.get(msg.method);
      if (set) {
        for (const fn of Array.from(set)) {
          try { fn(msg.params || {}, msg.sessionId); } catch { /* ignore listener errors */ }
        }
      }
      for (const fn of Array.from(this.anyListeners)) {
        try { fn(msg.method, msg.params || {}, msg.sessionId); } catch { /* ignore */ }
      }
    }
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
    return () => this.listeners.get(method)?.delete(fn);
  }

  onAny(fn) {
    this.anyListeners.add(fn);
    return () => this.anyListeners.delete(fn);
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 30000) {
    if (!this.ws || this.ws.readyState !== 1) {
      return Promise.reject(new Error(`CDP socket not open (send ${method})`));
    }
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Chrome lifecycle
// ---------------------------------------------------------------------------

let activeChrome = null;

async function launchChrome({ windowSize = '1280,800' } = {}) {
  const tmpBase = fs.existsSync('/tmp') ? '/tmp' : os.tmpdir();
  let userDataDir;
  try {
    userDataDir = fs.mkdtempSync(path.join(tmpBase, 'chimebound-qa-'));
  } catch {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chimebound-qa-'));
  }
  const args = [
    '--headless=new',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-gpu-sandbox',
    '--no-sandbox',
    `--allow-file-access-from-files`,
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-extensions',
    '--disable-default-apps',
    '--disable-dev-shm-usage',
    '--disable-breakpad',
    '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions',
    '--metrics-recording-only',
    '--password-store=basic',
    '--use-mock-keychain',
    `--window-size=${windowSize}`,
    'about:blank',
  ];
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let stderrTail = '';
  proc.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk.toString()).slice(-5000); });
  proc.stdout.on('data', () => {});
  proc.on('error', (err) => { stderrTail += `\nspawn error: ${err.message}`; });

  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const start = Date.now();
  let port = 0;
  let wsPath = '';
  while (Date.now() - start < 25000) {
    if (proc.exitCode !== null) {
      throw new Error(`Chrome exited early (code ${proc.exitCode}). stderr: ${stderrTail.slice(-1200)}`);
    }
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
      if (lines.length >= 2 && lines[0]) {
        port = Number(lines[0]);
        wsPath = lines[1].trim();
        if (port > 0 && wsPath) break;
      }
    }
    await sleep(50);
  }
  if (!port || !wsPath) {
    await killChromeProc(proc, userDataDir);
    throw new Error(`Timed out waiting for Chrome DevToolsActivePort. stderr: ${stderrTail.slice(-1200)}`);
  }
  activeChrome = { proc, userDataDir, stderr: () => stderrTail };
  return {
    proc,
    port,
    wsUrl: `ws://127.0.0.1:${port}${wsPath}`,
    userDataDir,
    stderr: () => stderrTail,
  };
}

async function killChromeProc(proc, userDataDir) {
  if (proc && proc.exitCode === null) {
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { try { proc.kill('SIGTERM'); } catch { /* ignore */ } }
    const deadline = Date.now() + 1500;
    while (proc.exitCode === null && Date.now() < deadline) await sleep(50);
    if (proc.exitCode === null) {
      try { process.kill(-proc.pid, 'SIGKILL'); } catch { try { proc.kill('SIGKILL'); } catch { /* ignore */ } }
      await sleep(150);
    }
  }
  if (userDataDir) {
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* ignore */ }
  }
  activeChrome = null;
}

async function cleanupChrome() {
  if (activeChrome) {
    await killChromeProc(activeChrome.proc, activeChrome.userDataDir);
  }
}

process.on('exit', () => {
  if (activeChrome) {
    try { process.kill(-activeChrome.proc.pid, 'SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(activeChrome.userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* ignore */ }
  }
});

// ---------------------------------------------------------------------------
// Browser driver (single page target, flattened session)
// ---------------------------------------------------------------------------

function describeRemoteArg(arg) {
  if (!arg || typeof arg !== 'object') return String(arg);
  if ('value' in arg) return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  if ('unserializableValue' in arg) return String(arg.unserializableValue);
  if ('description' in arg) return String(arg.description);
  return arg.type || 'unknown';
}

class BrowserDriver {
  constructor({ cdp, sessionId, targetId, outDir, chromeInfo }) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.outDir = outDir;
    this.chromeInfo = chromeInfo;
    this.phase = 'setup';
    this.network = [];
    this.consoleErrors = [];
    this.pageErrors = [];
    this.screenshots = [];
    this.eventWaiters = new Map();
    this.extraCleanup = [];
  }

  static async create({ outDir, chromeInfo }) {
    const cdp = new CDP(chromeInfo.wsUrl);
    await cdp.connect();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const driver = new BrowserDriver({ cdp, sessionId, targetId, outDir, chromeInfo });
    driver._wireEvents();
    await driver._initPage();
    return driver;
  }

  _wireEvents() {
    this.cdp.on('Network.requestWillBeSent', (params, sid) => {
      if (sid && sid !== this.sessionId) return;
      const url = params?.request?.url || '';
      if (!url) return;
      this.network.push({
        url,
        type: params.type || 'Other',
        method: params.request?.method || 'GET',
        phase: this.phase,
        ts: Date.now(),
      });
    });
    this.cdp.on('Runtime.consoleAPICalled', (params, sid) => {
      if (sid && sid !== this.sessionId) return;
      if (params.type !== 'error') return;
      const text = (params.args || []).map(describeRemoteArg).join(' ');
      this.consoleErrors.push({ phase: this.phase, source: 'console', text });
    });
    this.cdp.on('Runtime.exceptionThrown', (params, sid) => {
      if (sid && sid !== this.sessionId) return;
      const d = params.exceptionDetails || {};
      const text = d.exception?.description || d.text || 'Uncaught exception';
      this.pageErrors.push({ phase: this.phase, text });
    });
    this.cdp.on('Log.entryAdded', (params, sid) => {
      if (sid && sid !== this.sessionId) return;
      const e = params.entry || {};
      if (e.level !== 'error') return;
      this.consoleErrors.push({
        phase: this.phase,
        source: `log:${e.source || 'unknown'}`,
        text: e.text || '',
        url: e.url || '',
      });
    });
    this.cdp.on('Page.loadEventFired', (params, sid) => {
      if (sid && sid !== this.sessionId) return;
      this._resolveEventWaiter('Page.loadEventFired');
    });
  }

  _resolveEventWaiter(method) {
    const set = this.eventWaiters.get(method);
    if (!set || !set.size) return;
    const arr = Array.from(set);
    for (const waiter of arr) waiter.resolve();
  }

  waitForEvent(method, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      if (!this.eventWaiters.has(method)) this.eventWaiters.set(method, new Set());
      const set = this.eventWaiters.get(method);
      const waiter = {
        resolve: () => { clearTimeout(timer); set.delete(waiter); resolve(); },
      };
      const timer = setTimeout(() => {
        set.delete(waiter);
        reject(new Error(`Timed out waiting for event ${method}`));
      }, timeoutMs);
      set.add(waiter);
    });
  }

  async _initPage() {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable', { maxPostDataSize: 1024 });
    await this.send('Log.enable');
    await this.send('Page.setLifecycleEventsEnabled', { enabled: true });
    await this.setViewport(1280, 800, { mobile: false, dsf: 1, touch: false });
  }

  send(method, params = {}, timeoutMs = 30000) {
    return this.cdp.send(method, params, this.sessionId, timeoutMs);
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, userGesture = false, timeoutMs = 30000 } = {}) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue,
      userGesture,
    }, timeoutMs);
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      const desc = d.exception?.description || d.exception?.value || d.text || 'evaluation failed';
      throw new Error(`Evaluate error: ${desc}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async evalFn(fn, ...args) {
    const argList = args.map((a) => (a === undefined ? 'undefined' : JSON.stringify(a))).join(',');
    const expr = `(${fn.toString()})(${argList})`;
    return this.evaluate(expr);
  }

  async waitUntil(fn, { timeout = 10000, interval = 50, label = 'condition' } = {}) {
    const start = Date.now();
    let lastErr = null;
    while (Date.now() - start < timeout) {
      try {
        const v = await fn();
        if (v) return v;
      } catch (err) {
        lastErr = err;
      }
      await sleep(interval);
    }
    throw new Error(`Timed out after ${timeout}ms waiting for ${label}${lastErr ? ` (last error: ${lastErr.message})` : ''}`);
  }

  // ---- viewport / navigation ---------------------------------------------

  async setViewport(width, height, { mobile = false, dsf = 1, touch = false } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dsf,
      mobile,
      screenWidth: width,
      screenHeight: height,
      positionX: 0,
      positionY: 0,
    });
    await this.send('Emulation.setTouchEmulationEnabled', {
      enabled: !!touch,
      maxTouchPoints: touch ? 5 : 1,
    });
    // Mirror a real viewport resize so the page's resize handlers run.
    try { await this.evaluate(`window.dispatchEvent(new Event("resize"))`); } catch { /* about:blank etc. */ }
    await sleep(120);
  }

  async navigate(url, { timeout = 60000, waitReady = true } = {}) {
    const loadPromise = this.waitForEvent('Page.loadEventFired', 30000).catch(() => {});
    await this.send('Page.navigate', { url });
    await loadPromise;
    await this.waitUntil(
      () => this.evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`),
      { timeout: 15000, interval: 60, label: `document load (${url})` },
    );
    if (waitReady) await this.waitReady(timeout);
  }

  async waitReady(timeout = 60000) {
    await this.waitUntil(
      () => this.evaluate(`!!(window.__chimebound && typeof window.__chimebound.getState === 'function' && window.__chimebound.getState().ready === true)`),
      { timeout, interval: 60, label: 'window.__chimebound ready' },
    );
    // Headless Chrome reports `(pointer: fine)` as false, so the app's initial
    // `desktop` flag can be false until a resize occurs. Desktop browsers report
    // pointer:fine, and the app's own resize handler treats width >= 760 as desktop.
    // Dispatch a resize at desktop widths so layout matches a real desktop browser.
    try {
      const fixed = await this.evaluate(`(() => {
        if (window.innerWidth >= 760 && !window.matchMedia('(pointer: fine)').matches && !window.__chimebound.app.desktop) {
          window.dispatchEvent(new Event('resize'));
          return true;
        }
        return false;
      })()`);
      if (fixed) {
        // Let a couple of RAF ticks settle the first render and UI sync.
        await this.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
      }
    } catch { /* ignore */ }
    await sleep(60);
  }

  async reload({ timeout = 60000 } = {}) {
    const loadPromise = this.waitForEvent('Page.loadEventFired', 30000);
    await this.send('Page.reload', { ignoreCache: false });
    await loadPromise;
    await this.waitUntil(
      () => this.evaluate(`document.readyState === 'complete' && !!(window.__chimebound && window.__chimebound.getState && window.__chimebound.getState().ready)`),
      { timeout, interval: 60, label: 'reload + app ready' },
    );
    await this.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
    await sleep(60);
  }

  // ---- error / network markers -------------------------------------------

  errMark() {
    return { console: this.consoleErrors.length, page: this.pageErrors.length };
  }

  errorsSince(mark) {
    const consoleErrors = this.consoleErrors.slice(mark.console);
    const pageErrors = this.pageErrors.slice(mark.page);
    return { consoleErrors, pageErrors, all: [...consoleErrors, ...pageErrors] };
  }

  netMark() {
    return this.network.length;
  }

  netSince(mark) {
    return this.network.slice(mark);
  }

  externalRequestsSince(mark, allowedOrigin = null) {
    return this.netSince(mark).filter((r) => {
      if (!/^https?:\/\//i.test(r.url)) return false;
      if (allowedOrigin && r.url.startsWith(allowedOrigin)) return false;
      return true;
    });
  }

  // ---- app helpers --------------------------------------------------------

  async getState() {
    return this.evaluate(`window.__chimebound ? window.__chimebound.getState() : null`);
  }

  async getAudio() {
    return this.evaluate(`window.__chimebound && window.__chimebound.getState().audio ? window.__chimebound.getState().audio : null`);
  }

  async getSolutionActions() {
    return this.evaluate(`window.__chimebound ? window.__chimebound.getSolutionActions() : []`);
  }

  async getEdgePoint(edge) {
    // Prefer the exposed QA helper, but fall back to the renderer's projected
    // vertex geometry (geom.px/geom.py in display units) when the helper yields
    // non-finite coordinates (e.g. geom.boardLeft is not provided by computeGeometry).
    return this.evalFn((e) => {
      const cb = window.__chimebound;
      if (!cb) return null;
      const app = cb.app;
      const b = app.board;
      if (!b || e < 0 || e >= b.eCount || b.eStart[e] !== 0) return null;
      let x = NaN, y = NaN, source = 'none';
      try {
        const p = cb.getEdgeClientPoint(e);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) { x = p.x; y = p.y; source = 'api'; }
      } catch { /* fall through to geometry */ }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const geom = app.renderer.getGeometry(app._buildRenderState(performance.now()));
        if (!geom || !geom.px || !geom.py) return null;
        const rect = app.canvas.getBoundingClientRect();
        const u = b.ea[e], v = b.eb[e];
        const mx = (geom.px[u] + geom.px[v]) * 0.5;
        const my = (geom.py[u] + geom.py[v]) * 0.5;
        x = rect.left + mx * geom.unit;
        y = rect.top + my * geom.unit;
        source = 'geometry';
      }
      return { x, y, source };
    }, Number(edge));
  }

  async perfNow() {
    return this.evaluate(`performance.now()`);
  }

  audioEvents() {
    return this.evalFn(() => {
      const a = window.__chimebound?.app?.audio;
      if (!a) return [];
      return a.lastEvents.map((e) => ({ ...e }));
    });
  }

  audioEventsSince(tMark) {
    return this.evalFn((t) => {
      const a = window.__chimebound?.app?.audio;
      if (!a) return [];
      return a.lastEvents.filter((e) => e.t >= t).map((e) => ({ ...e }));
    }, tMark);
  }

  async canvasStats() {
    return this.evalFn(() => {
      const c = document.getElementById('board-canvas');
      if (!c) return { ok: false, error: 'missing #board-canvas' };
      const rect = c.getBoundingClientRect();
      const ctx = c.getContext('2d');
      if (!ctx) return { ok: false, error: 'canvas has no 2d context' };
      const w = c.width, h = c.height;
      if (!w || !h) return { ok: false, error: `canvas backing store is ${w}x${h}` };
      let img;
      try { img = ctx.getImageData(0, 0, w, h); } catch (err) { return { ok: false, error: String(err) }; }
      const d = img.data;
      const cols = 64, rows = 40;
      const seen = new Set();
      let sum = 0, sum2 = 0, n = 0, nonTransparent = 0;
      for (let ry = 0; ry < rows; ry++) {
        for (let rx = 0; rx < cols; rx++) {
          const x = Math.min(w - 1, Math.floor(((rx + 0.5) * w) / cols));
          const y = Math.min(h - 1, Math.floor(((ry + 0.5) * h) / rows));
          const i = (y * w + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
          if (a > 0) nonTransparent++;
          seen.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sum += l; sum2 += l * l; n++;
        }
      }
      const mean = sum / n;
      const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
      return {
        ok: true,
        width: w,
        height: h,
        cssWidth: Math.round(rect.width),
        cssHeight: Math.round(rect.height),
        distinctColors: seen.size,
        meanLuma: +mean.toFixed(2),
        stdLuma: +std.toFixed(2),
        nonTransparentRatio: +(nonTransparent / n).toFixed(3),
        nonBlank: seen.size >= 6 && std > 3,
      };
    });
  }

  async waitCanvasNonBlank(timeout = 15000) {
    return this.waitUntil(async () => {
      const st = await this.canvasStats();
      return st && st.ok && st.nonBlank ? st : false;
    }, { timeout, interval: 90, label: 'non-blank board canvas' });
  }

  // ---- mouse / wheel / drag / keyboard / touch ---------------------------

  async mouseMove(x, y, { buttons = 0, button = 'none' } = {}) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x, y, button, buttons, pointerType: 'mouse',
    });
  }

  async mouseDown(x, y, { button = 'left', buttons = null, modifiers = 0 } = {}) {
    const mask = buttons != null ? buttons : button === 'left' ? 1 : button === 'right' ? 2 : button === 'middle' ? 4 : 0;
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button, buttons: mask, clickCount: 1, modifiers, pointerType: 'mouse',
    });
  }

  async mouseUp(x, y, { button = 'left', modifiers = 0 } = {}) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, modifiers, pointerType: 'mouse',
    });
  }

  async mouseClick(x, y, { button = 'left', modifiers = 0, move = true } = {}) {
    if (move) await this.mouseMove(x, y);
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button,
      buttons: button === 'left' ? 1 : button === 'right' ? 2 : button === 'middle' ? 4 : 0,
      clickCount: 1, modifiers, pointerType: 'mouse',
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, modifiers, pointerType: 'mouse',
    });
  }

  async mouseWheel(x, y, deltaY, deltaX = 0) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x, y, deltaX, deltaY, button: 'none', buttons: 0, pointerType: 'mouse',
    });
  }

  async drag(x1, y1, x2, y2, { steps = 8, button = 'left', settleMs = 12 } = {}) {
    const mask = button === 'left' ? 1 : button === 'right' ? 2 : 4;
    await this.mouseMove(x1, y1);
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: x1, y: y1, button, buttons: mask, clickCount: 1, pointerType: 'mouse',
    });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: x1 + (x2 - x1) * t,
        y: y1 + (y2 - y1) * t,
        button,
        buttons: mask,
        pointerType: 'mouse',
      });
      await sleep(settleMs);
    }
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: x2, y: y2, button, buttons: 0, clickCount: 1, pointerType: 'mouse',
    });
  }

  async pressKey(key, { code = key, vk = 0, modifiers = 0, text = undefined } = {}) {
    const base = {
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      modifiers,
    };
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (text) await this.send('Input.dispatchKeyEvent', { type: 'char', ...base, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  async touchStart(x, y, id = 1) {
    await this.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, id, radiusX: 6, radiusY: 6, force: 1 }],
    });
  }

  async touchEnd() {
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async touchTap(x, y) {
    await this.touchStart(x, y, 1);
    await sleep(40);
    await this.touchEnd();
  }

  async touchLongPress(x, y, holdMs = 450) {
    await this.touchStart(x, y, 1);
    await sleep(holdMs);
    await this.touchEnd();
  }

  // ---- DOM helpers --------------------------------------------------------

  async elementInfo(selector) {
    return this.evalFn((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        found: true,
        rect: { x: +rect.x.toFixed(2), y: +rect.y.toFixed(2), width: +rect.width.toFixed(2), height: +rect.height.toFixed(2) },
        cx: rect.x + rect.width / 2,
        cy: rect.y + rect.height / 2,
        visible: !el.hidden && style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && rect.width > 0 && rect.height > 0,
        hidden: !!el.hidden,
        disabled: !!el.disabled,
        text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160),
        ariaPressed: el.getAttribute('aria-pressed'),
        ariaChecked: el.getAttribute('aria-checked'),
        ariaValueNow: el.getAttribute('aria-valuenow'),
        value: el.value != null ? String(el.value) : null,
        testid: el.getAttribute('data-testid'),
      };
    }, selector);
  }

  async scrollIntoView(selector) {
    await this.evalFn((sel) => {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView({ block: 'center', inline: 'center' });
    }, selector);
    await sleep(50);
  }

  async waitVisible(selector, timeout = 6000) {
    return this.waitUntil(async () => {
      const info = await this.elementInfo(selector);
      return info && info.visible ? info : false;
    }, { timeout, interval: 60, label: `visible ${selector}` });
  }

  async waitHidden(selector, timeout = 6000) {
    return this.waitUntil(async () => {
      const info = await this.elementInfo(selector);
      return !info || !info.visible;
    }, { timeout, interval: 60, label: `hidden ${selector}` });
  }

  async clickSelector(selector, { button = 'left', timeout = 6000, scroll = true, settleMs = 70, modifiers = 0 } = {}) {
    const info0 = await this.elementInfo(selector);
    if (!info0) throw new Error(`Element not found: ${selector}`);
    if (scroll) await this.scrollIntoView(selector);
    let info = await this.waitVisible(selector, timeout);
    if (info.disabled) throw new Error(`Element disabled: ${selector}`);
    if (scroll) {
      const fresh = await this.elementInfo(selector);
      if (fresh && fresh.visible) info = fresh;
    }
    const hit = await this.evalFn((sel, x, y) => {
      const el = document.querySelector(sel);
      const top = document.elementFromPoint(x, y);
      return !!top && !!el && (top === el || el.contains(top) || top.contains(el));
    }, selector, info.cx, info.cy);
    if (!hit) throw new Error(`Element center obscured: ${selector} at (${Math.round(info.cx)}, ${Math.round(info.cy)})`);
    await this.mouseClick(info.cx, info.cy, { button, modifiers });
    if (settleMs) await sleep(settleMs);
    return info;
  }

  async tapSelector(selector, { timeout = 6000, settleMs = 90 } = {}) {
    const info0 = await this.elementInfo(selector);
    if (!info0) throw new Error(`Element not found: ${selector}`);
    await this.scrollIntoView(selector);
    const info = await this.waitVisible(selector, timeout);
    await this.touchTap(info.cx, info.cy);
    if (settleMs) await sleep(settleMs);
    return info;
  }

  async captureScreenshot(name) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    const buf = Buffer.from(res.data, 'base64');
    const file = path.join(this.outDir, name);
    fs.writeFileSync(file, buf);
    let stats = null;
    try { stats = pngStats(buf); } catch (err) { stats = { error: String(err) }; }
    const rec = { name, path: file, bytes: buf.length, stats };
    this.screenshots.push(rec);
    return rec;
  }

  async close() {
    for (const fn of this.extraCleanup.splice(0)) {
      try { await fn(); } catch { /* ignore */ }
    }
    try { await this.cdp.send('Target.closeTarget', { targetId: this.targetId }); } catch { /* ignore */ }
    this.cdp.close();
  }
}

// ---------------------------------------------------------------------------
// Check helpers
// ---------------------------------------------------------------------------

function addCheck(suite, name, pass, detail) {
  const entry = { name, pass: !!pass };
  if (detail !== undefined) {
    entry.detail = typeof detail === 'string' ? truncate(detail, 700) : detail;
  }
  suite.checks.push(entry);
  const suffix = !pass && detail !== undefined ? ` :: ${truncate(detail, 360)}` : '';
  console.log(`  [${pass ? 'PASS' : 'FAIL'}] ${suite.name} :: ${name}${suffix}`);
  return !!pass;
}

function requireCheck(suite, name, pass, detail) {
  if (!addCheck(suite, name, pass, detail)) {
    throw new Error(`Required check failed: ${name}${detail !== undefined ? ` — ${truncate(detail, 300)}` : ''}`);
  }
}

function checkNoErrors(driver, suite, mark, labelPrefix = 'no console/page errors') {
  const errs = driver.errorsSince(mark);
  addCheck(suite, `${labelPrefix} (console.error + pageerror)`, errs.all.length === 0, errs.all.length ? errs.all.slice(0, 6) : `errors=${errs.all.length}`);
  return errs;
}

function checkOffline(driver, suite, mark, { allowedOrigin = null, label = 'no external http(s) network requests' } = {}) {
  const external = driver.externalRequestsSince(mark, allowedOrigin);
  const requests = driver.netSince(mark);
  addCheck(suite, label, external.length === 0, external.length
    ? { externalRequests: external.slice(0, 8).map((r) => ({ url: r.url, type: r.type })) }
    : { totalRequestsSeen: requests.length, schemes: summarizeSchemes(requests) });
  return external;
}

function summarizeSchemes(requests) {
  const counts = {};
  for (const r of requests) {
    let scheme = 'other';
    const m = /^([a-z][a-z0-9+.-]*):/i.exec(r.url);
    if (m) scheme = m[1].toLowerCase();
    counts[scheme] = (counts[scheme] || 0) + 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Gameplay / puzzle helpers
// ---------------------------------------------------------------------------

async function findSafeCanvasPoint(driver) {
  return driver.evalFn(() => {
    const c = document.getElementById('board-canvas');
    const candidates = [
      [innerWidth * 0.5, innerHeight * 0.45],
      [innerWidth * 0.5, innerHeight * 0.32],
      [innerWidth * 0.28, innerHeight * 0.45],
      [innerWidth * 0.72, innerHeight * 0.45],
      [innerWidth * 0.5, innerHeight * 0.6],
    ];
    for (const [x, y] of candidates) {
      if (document.elementFromPoint(x, y) === c) return { x, y };
    }
    return null;
  });
}

/**
 * Real CDP click on an edge midpoint. If the edge currently falls under a UI
 * overlay (e.g. the bottom toolbar) or outside the viewport, pan the board via
 * a real mouse drag until the edge sits in a clear central area, mirroring what
 * a touch/mouse user does, then click.
 */
async function clickEdge(driver, edge, { button = 'left' } = {}) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const point = await driver.getEdgePoint(edge);
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new Error(`Edge ${edge}: no client point`);
    }
    const hit = await driver.evalFn((x, y) => {
      const c = document.getElementById('board-canvas');
      const w = window.innerWidth, h = window.innerHeight;
      const inView = x >= 10 && x <= w - 10 && y >= 10 && y <= h - 10;
      const top = inView ? document.elementFromPoint(x, y) : null;
      return { inView, onCanvas: top === c, topDesc: top ? (top.id || top.tagName || 'el') : 'none', w, h };
    }, point.x, point.y);
    if (hit.inView && hit.onCanvas) {
      await driver.mouseMove(point.x, point.y);
      await sleep(12);
      await driver.mouseClick(point.x, point.y, { button, move: false });
      await sleep(16);
      return point;
    }
    // Pan the board content so this edge moves into a clear central band.
    const targetY = Math.min(Math.max(180, point.y), hit.h - 260);
    let dx = 0;
    let dy = targetY - point.y;
    if (point.x < 16) dx = 120 - point.x;
    else if (point.x > hit.w - 16) dx = hit.w - 120 - point.x;
    if (Math.abs(dx) < 24 && Math.abs(dy) < 24) dy = -Math.min(200, hit.h * 0.25);
    const start = await findSafeCanvasPoint(driver);
    if (!start) throw new Error(`Edge ${edge}: no safe canvas point to pan from`);
    await driver.drag(start.x, start.y, start.x + dx, start.y + dy, { steps: 6, settleMs: 8 });
    await sleep(90);
  }
  throw new Error(`Edge ${edge}: still covered/out of view after panning`);
}

async function edgeMark(driver, edge) {
  return driver.evaluate(`window.__chimebound.app.board.eMark[${Number(edge)}]`);
}

async function findEditableEdge(driver, { mark = null, preferSolutionLine = false, exclude = [] } = {}) {
  return driver.evalFn((wantMark, preferLine, excluded) => {
    const cb = window.__chimebound;
    const app = cb.app;
    const b = app.board;
    if (!b) return -1;
    const canvas = document.getElementById('board-canvas');
    const excludedSet = new Set(excluded || []);
    let geom = null;
    try { geom = app.renderer.getGeometry(app._buildRenderState(performance.now())); } catch { geom = null; }
    const rect = canvas.getBoundingClientRect();
    const pointFor = (e) => {
      try {
        const p = cb.getEdgeClientPoint(e);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
      } catch { /* fall through */ }
      if (!geom || !geom.px || !geom.py) return null;
      const u = b.ea[e], v = b.eb[e];
      return {
        x: rect.left + ((geom.px[u] + geom.px[v]) * 0.5) * geom.unit,
        y: rect.top + ((geom.py[u] + geom.py[v]) * 0.5) * geom.unit,
      };
    };
    const pickable = (e) => {
      if (excludedSet.has(e)) return false;
      const p = pointFor(e);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
      if (p.x < 12 || p.y < 12 || p.x > window.innerWidth - 12 || p.y > window.innerHeight - 12) return false;
      return document.elementFromPoint(p.x, p.y) === canvas;
    };
    if (preferLine) {
      for (let e = 0; e < b.eCount; e++) {
        if (b.eStart[e] === 0 && b.eSolution[e] === 1 && b.eMark[e] === 0 && pickable(e)) return e;
      }
      for (const a of cb.getSolutionActions()) {
        if (a.want === 1 && a.current === 0 && pickable(a.edge)) return a.edge;
      }
    }
    for (let e = 0; e < b.eCount; e++) {
      if (b.eStart[e] !== 0) continue;
      if (wantMark != null && b.eMark[e] !== wantMark) continue;
      if (pickable(e)) return e;
    }
    return -1;
  }, mark, preferSolutionLine, exclude);
}

async function solveCurrentPuzzle(driver, suite, { label = 'puzzle', timeoutClicks = 600 } = {}) {
  const lightState = () => driver.evaluate(`(() => {
    const s = window.__chimebound.getState();
    return { ready: s.ready, won: s.won, moves: s.moves, progress: s.progress, eCount: s.eCount, level: s.level, mode: s.mode, seed: s.seed, wins: s.wins };
  })()`);
  let state = await lightState();
  requireCheck(suite, `${label}: board ready & unsolved before solve`, !!(state && state.ready && !state.won), state ? { won: state.won, eCount: state.eCount } : null);
  const maxClicks = Math.max(60, Math.min(timeoutClicks, (state.eCount || 60) * 4 + 20));
  let clicks = 0;
  let stuck = 0;
  let lastMoves = state.moves;
  while (!state.won && clicks < maxClicks) {
    const actions = await driver.getSolutionActions();
    if (!actions.length) {
      await sleep(40);
      state = await lightState();
      if (state.won) break;
      const again = await driver.getSolutionActions();
      if (!again.length) throw new Error(`${label}: no solution actions left but state.won is false`);
      actions.push(...again);
    }
    const action = actions[0];
    await clickEdge(driver, action.edge, { button: 'left' });
    clicks++;
    state = await lightState();
    if (state.moves === lastMoves) stuck++;
    else stuck = 0;
    lastMoves = state.moves;
    if (stuck > 6) throw new Error(`${label}: edge ${action.edge} clicks are not changing moves`);
  }
  return { won: state.won, clicks, moves: state.moves, state };
}

async function waitAudioReady(driver, timeout = 40000) {
  return driver.waitUntil(async () => {
    const audio = await driver.getAudio();
    if (!audio) return false;
    if (audio.unlocked && audio.decodedVoices === 72 && audio.decodedAmbience === 10) return audio;
    return false;
  }, { timeout, interval: 150, label: 'audio decoded (72 voices, 10 ambience, unlocked)' });
}

async function snapshotPuzzleState(driver) {
  return driver.evalFn(() => {
    const cb = window.__chimebound;
    const app = cb.app;
    const b = app.board;
    const st = app.storage;
    const marks = {};
    for (let e = 0; e < b.eCount; e++) if (b.eMark[e] !== 0) marks[e] = b.eMark[e];
    return {
      mode: app.mode,
      level: app.level,
      seed: app.seed.toString(),
      scene: app.scene,
      pattern: app.pattern,
      variant: app.variant,
      size: app.size,
      rule: app.rule,
      marks,
      moves: b.moves,
      won: b.won,
      eCount: b.eCount,
      cam: {
        x: +Number(app.cam.x).toFixed(4),
        y: +Number(app.cam.y).toFixed(4),
        zoom: +Number(app.cam.zoom).toFixed(4),
      },
      wins: st.getWins(),
      favorites: st.getFavorites(),
      keepsakes: st.getKeepsakes().map((k) => ({
        pattern: k.pattern,
        variant: k.variant,
        size: k.size,
        rule: k.rule,
        difficulty: k.difficulty,
        seed: k.seed.toString(),
        scene: k.scene,
        style: k.style,
        afterHours: !!k.afterHours,
        original: !!k.original,
      })),
      settings: {
        style: st.getStyle(),
        afterHours: st.getAfterHours(),
        volumes: st.getVolumes(),
        fade: st.getFade(),
        conflicts: st.getConflicts(),
        motion: st.getMotion(),
      },
    };
  });
}

function compareSnapshots(suite, prefix, expected, actual) {
  const eq = (name, a, b) => addCheck(suite, `${prefix}: ${name} persists`, deepEqual(a, b), deepEqual(a, b) ? undefined : { expected: a, actual: b });
  eq('mode', expected.mode, actual.mode);
  eq('level', expected.level, actual.level);
  eq('seed', expected.seed, actual.seed);
  eq('scene', expected.scene, actual.scene);
  eq('pattern/variant/size/rule', [expected.pattern, expected.variant, expected.size, expected.rule], [actual.pattern, actual.variant, actual.size, actual.rule]);
  eq('marks (non-empty edges)', sortedObject(expected.marks), sortedObject(actual.marks));
  eq('moves', expected.moves, actual.moves);
  eq('wins', expected.wins, actual.wins);
  eq('favorites', expected.favorites, actual.favorites);
  eq('keepsakes', expected.keepsakes, actual.keepsakes);
  eq('settings (style/afterHours/volumes/toggles)', expected.settings, actual.settings);
  const camOk = Math.abs(expected.cam.x - actual.cam.x) <= 0.01
    && Math.abs(expected.cam.y - actual.cam.y) <= 0.01
    && Math.abs(expected.cam.zoom - actual.cam.zoom) <= 0.01;
  addCheck(suite, `${prefix}: camera view (x, y, zoom) persists`, camOk, camOk ? undefined : { expected: expected.cam, actual: actual.cam });
}

async function resetCameraHome(driver) {
  await driver.pressKey('Escape', { code: 'Escape', vk: 27 });
  await driver.waitUntil(async () => {
    const atHome = await driver.evaluate(`window.__chimebound.app._isAtHome()`);
    return atHome === true;
  }, { timeout: 4000, interval: 60, label: 'camera at layout home' });
}

async function ensurePanelClosed(driver) {
  const open = await driver.evaluate(`!!window.__chimebound.app.panelOpen`);
  if (open) {
    await driver.evaluate(`window.__chimebound.app.ui.closePanel()`);
    await sleep(80);
  }
}

// ---------------------------------------------------------------------------
// Suite 1: Offline & Boot Check
// ---------------------------------------------------------------------------

async function suiteOfflineBoot(driver, suite, ctx) {
  const out = ctx.outDir;
  driver.phase = 'offlineBoot';
  const errMark = driver.errMark();
  const netMark = driver.netMark();

  const navStart = Date.now();
  await driver.navigate(ctx.fileUrl, { waitReady: true, timeout: 60000 });
  const bootMs = Date.now() - navStart;
  ctx.bootMs = bootMs;

  const canvas = await driver.waitCanvasNonBlank(15000);
  const state = await driver.getState();
  const audio = await driver.getAudio();

  addCheck(suite, 'file:// target loads and app becomes ready', !!(state && state.ready), { bootMs, url: ctx.fileUrl });
  addCheck(suite, 'load-to-ready time measured', Number.isFinite(bootMs) && bootMs >= 0, { bootMs });
  addCheck(suite, 'Level 1 intro-5x5 / Lantern Lake renders', state.mode === 0 && state.level === 1 && state.seed === '18' && state.sceneName === 'Lantern Lake', {
    mode: state.mode, level: state.level, seed: state.seed, scene: state.scene, sceneName: state.sceneName, eCount: state.eCount,
  });
  addCheck(suite, 'board canvas is non-blank (sampled pixels)', canvas.nonBlank, canvas);

  // Wait for the scene print (top header artwork) to decode, then force one
  // redraw so the freshly decoded print is included in the initial screenshot.
  let printReady = false;
  try {
    await driver.waitUntil(() => driver.evaluate(`!!(window.__chimebound.app.renderer._printFor(0))`), { timeout: 6000, interval: 80, label: 'scene 0 print artwork ready' });
    printReady = true;
  } catch { printReady = false; }
  await driver.evaluate(`window.__chimebound.app.requestRender()`);
  await driver.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  await sleep(80);
  const canvasWithHeader = await driver.canvasStats();

  // Header + toolbar. At 1280x800 (wide desktop layout) the renderer uses its
  // compact-caption mode: scene artwork print + the toolbar's compact title
  // ("LEVEL 1" / "Lantern Lake"). Tall/narrow layouts draw the full canvas caption.
  const ui = await driver.evalFn(() => {
    const root = document.querySelector('[data-testid="chimebound-ui"]');
    const toolbar = document.querySelector('[data-testid="toolbar"]');
    const compact = document.querySelector('[data-testid="compact-title"]');
    const buttons = Array.from(document.querySelectorAll('[data-testid="toolbar"] button')).map((b) => {
      const r = b.getBoundingClientRect();
      const style = getComputedStyle(b);
      return {
        testid: b.getAttribute('data-testid'),
        w: +r.width.toFixed(1),
        h: +r.height.toFixed(1),
        visible: style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      };
    });
    const tRect = toolbar ? toolbar.getBoundingClientRect() : null;
    const cStyle = compact ? getComputedStyle(compact) : null;
    const app = window.__chimebound.app;
    const geom = app.renderer.getGeometry(app._buildRenderState(performance.now()));
    const lay = (geom && geom.layout) || {};
    const print = app.renderer.prints ? app.renderer.prints[app.scene] : null;
    return {
      uiPresent: !!root,
      toolbarPresent: !!toolbar,
      toolbarVisible: !!toolbar && tRect.width > 0 && tRect.height > 0 && getComputedStyle(toolbar).visibility !== 'hidden' && Number(getComputedStyle(toolbar).opacity) > 0.5,
      toolbarRect: tRect ? { x: +tRect.x.toFixed(1), y: +tRect.y.toFixed(1), w: +tRect.width.toFixed(1), h: +tRect.height.toFixed(1) } : null,
      compactCaption: !!lay.compactCaption,
      wide: lay.wide || 0,
      captionOpacity: lay.captionOpacity,
      artOpacity: lay.artOpacity,
      compactVisible: !!compact && cStyle.display !== 'none' && cStyle.visibility !== 'hidden' && compact.classList.contains('is-visible'),
      compactLevel: (document.querySelector('[data-testid="compact-level"]') || {}).textContent || null,
      compactScene: (document.querySelector('[data-testid="compact-scene"]') || {}).textContent || null,
      printReady: !!(print && print.ready),
      buttons,
      desktop: app.desktop,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
  const requiredButtons = ['btn-menu', 'btn-undo', 'btn-redo', 'btn-hint', 'btn-zoom', 'btn-zen'];
  const allButtons = requiredButtons.every((id) => ui.buttons.some((b) => b.testid === id && b.visible));
  addCheck(suite, 'desktop 1280x800 layout active (desktop mode)', ui.desktop === true && ui.innerWidth === 1280 && ui.innerHeight === 800, {
    desktop: ui.desktop, innerWidth: ui.innerWidth, innerHeight: ui.innerHeight, wide: ui.wide, compactCaption: ui.compactCaption,
  });
  const headerTextOk = ui.compactCaption
    ? (ui.compactVisible && /1/.test(ui.compactLevel || '') && ui.compactScene === 'Lantern Lake')
    : (ui.captionOpacity > 0 && ui.artOpacity > 0);
  addCheck(suite, 'Level 1 header rendered (scene art print + level/scene title)', headerTextOk && printReady && ui.printReady, {
    compactCaption: ui.compactCaption, compactVisible: ui.compactVisible, compactLevel: ui.compactLevel, compactScene: ui.compactScene,
    captionOpacity: ui.captionOpacity, artOpacity: ui.artOpacity, printReady, printObjectReady: ui.printReady,
  });
  addCheck(suite, 'toolbar visible with all 6 buttons', ui.toolbarVisible && allButtons, { toolbarRect: ui.toolbarRect, buttons: ui.buttons });

  const shot = await driver.captureScreenshot('desktop-level1.png');
  addCheck(suite, 'screenshot desktop-level1.png captured & non-blank', shot.bytes > 1000 && shot.stats && shot.stats.nonBlank !== false && (shot.stats.width === 1280 && shot.stats.height === 800), shot.stats);
  addCheck(suite, 'canvas pixels remain non-blank with header art', canvasWithHeader.nonBlank === true, canvasWithHeader);

  checkNoErrors(driver, suite, errMark, 'offline boot: no console.error/pageerror');
  checkOffline(driver, suite, netMark, { label: 'offline boot: zero http:// or https:// requests' });

  suite.bootMs = bootMs;
  suite.canvas = canvas;
  suite.screenshot = shot.name;
  suite.audioAtBoot = audio ? { decodedVoices: audio.decodedVoices, decodedAmbience: audio.decodedAmbience, unlocked: audio.unlocked } : null;
}

// ---------------------------------------------------------------------------
// Suite 2: Desktop gameplay, audio, undo/redo, hint, zen, zoom/pan, win
// ---------------------------------------------------------------------------

async function suiteDesktopGameplay(driver, suite) {
  driver.phase = 'desktopGameplay';
  const errMark = driver.errMark();
  const netMark = driver.netMark();

  await driver.waitCanvasNonBlank();
  const s0 = await driver.getState();
  const moves0 = s0.moves;

  // --- hover over editable edge ---
  const hoverEdge = await findEditableEdge(driver, { mark: 0, preferSolutionLine: true });
  requireCheck(suite, 'found editable edge for hover test', hoverEdge >= 0, { hoverEdge });
  const hp = await driver.getEdgePoint(hoverEdge);
  await driver.mouseMove(hp.x, hp.y);
  await sleep(80);
  const hovered = await driver.waitUntil(async () => {
    const v = await driver.evaluate(`window.__chimebound.app.hoverEdge`);
    return v >= 0 ? { edge: v } : false;
  }, { timeout: 2000, interval: 40, label: 'hover preview edge' });
  addCheck(suite, 'mouse hover over edge sets app.hoverEdge preview state', hovered.edge >= 0 && hovered.edge === hoverEdge, { hoverEdge, appHoverEdge: hovered.edge, point: { x: +hp.x.toFixed(1), y: +hp.y.toFixed(1) } });

  // --- right-click edge -> x mark + audio event ---
  const edge1 = hoverEdge;
  const markBeforeRight = await edgeMark(driver, edge1);
  const tRight = await driver.perfNow();
  await driver.mouseClick(hp.x, hp.y, { button: 'right', move: false });
  await sleep(120);
  const sAfterRight = await driver.getState();
  const markAfterRight = await edgeMark(driver, edge1);
  const rightEvents = await driver.audioEventsSince(tRight);
  addCheck(suite, 'right-click places × mark (eMark === -1)', markBeforeRight === MARK_EMPTY && markAfterRight === MARK_CROSS && sAfterRight.moves === moves0 + 1, {
    edge: edge1, markBefore: markBeforeRight, markAfter: markAfterRight, moves: sAfterRight.moves,
  });
  addCheck(suite, 'right-click emits audio event', rightEvents.length > 0, {
    eventTypes: rightEvents.map((e) => e.type).slice(0, 12),
  });

  // Ordinary play should retain one landscape. Explicit preloading still verifies every asset.
  let audio = null;
  try {
    await driver.waitUntil(() => driver.evaluate(`window.__chimebound.app.audio.decodedAmbience >= 1`),
      { timeout: 15000, label: 'active ambience ready' });
    const sceneAssets = await driver.evalFn(() => {
      const { audio, renderer, scene } = window.__chimebound.app;
      return {
        prints: renderer.prints.filter(Boolean).length,
        buffers: audio._ambienceBuffers.filter(Boolean).length,
        current: !!audio._ambienceBuffers[scene] && !!renderer._printFor(scene),
      };
    });
    addCheck(suite, 'only the active landscape and its soundscape are loaded',
      sceneAssets.prints === 1 && sceneAssets.buffers === 1 && sceneAssets.current, sceneAssets);
    await driver.waitUntil(() => driver.evaluate('window.__chimebound.app.rafId == null'),
      { timeout: 5000, label: 'animation settled' });
    const idle = await driver.evalFn(async () => {
      const app = window.__chimebound.app;
      const previous = app.renderer.lastState;
      await new Promise(resolve => setTimeout(resolve, 200));
      return { pendingFrame: app.rafId != null, painted: previous !== app.renderer.lastState };
    });
    addCheck(suite, 'idle board stops requesting frames', !idle.pendingFrame && !idle.painted, idle);
    // Mute the soundscape between taps, then verify automatic wake on unmute.
    await driver.evaluate('window.__chimebound.app.audio.setVolume("ambience", 0)');
    await driver.waitUntil(() => driver.evaluate('window.__chimebound.app.audio.ctx.state === "suspended"'),
      { timeout: 5000, label: 'silent audio context suspended' });
    const silent = await driver.getAudio();
    addCheck(suite, 'silent audio context sleeps', silent.state === 'suspended' && !silent.activeVoices, { state: silent.state });
    await driver.evaluate('window.__chimebound.app.audio.setVolume("ambience", 100)');
    await driver.waitUntil(() => driver.evaluate('window.__chimebound.app.audio.getDiagnostics().ambienceGain > 0.05'),
      { timeout: 5000, label: 'ambience resumed' });
    const resumed = await driver.getAudio();
    addCheck(suite, 'unmuting wakes audio and restores the soundscape', resumed.unlocked && resumed.ambienceGain > 0,
      { state: resumed.state, gain: resumed.ambienceGain });
    await driver.evaluate('window.__chimebound.app.audio.whenReady()', { timeoutMs: 45000 });
    audio = await waitAudioReady(driver, 45000);
    addCheck(suite, 'audio unlocked with decodedVoices === 72 and decodedAmbience === 10', audio.decodedVoices === 72 && audio.decodedAmbience === 10 && audio.unlocked === true, {
      unlocked: audio.unlocked, state: audio.state, decodedVoices: audio.decodedVoices, decodedAmbience: audio.decodedAmbience,
    });
  } catch (err) {
    audio = await driver.getAudio();
    addCheck(suite, 'audio unlocked with decodedVoices === 72 and decodedAmbience === 10', false, {
      error: err.message, unlocked: audio?.unlocked, decodedVoices: audio?.decodedVoices, decodedAmbience: audio?.decodedAmbience,
      recentEvents: (audio?.lastEvents || []).slice(-10).map((e) => ({ type: e.type, ...(e.message ? { message: e.message } : {}) })),
    });
  }

  // --- left-click cycles mark and emits tap cue ---
  const tLeft = await driver.perfNow();
  await driver.mouseClick(hp.x, hp.y, { button: 'left', move: false });
  await sleep(80);
  const markAfterLeft1 = await edgeMark(driver, edge1);
  const leftEvents = await driver.audioEventsSince(tLeft);
  addCheck(suite, 'left-click cycles edge mark (× -> empty)', markAfterLeft1 === MARK_EMPTY, { edge: edge1, expected: MARK_EMPTY, actual: markAfterLeft1 });
  addCheck(suite, 'left-click emits tap cue audio event', leftEvents.some((e) => e.type === 'tap' && (e.count > 0 || e.scheduled > 0)), {
    eventTypes: leftEvents.map((e) => e.type).slice(0, 10),
  });
  await driver.mouseClick(hp.x, hp.y, { button: 'left', move: false });
  await sleep(80);
  const markAfterLeft2 = await edgeMark(driver, edge1);
  addCheck(suite, 'left-click cycles edge mark again (empty -> line)', markAfterLeft2 === MARK_LINE, { edge: edge1, expected: MARK_LINE, actual: markAfterLeft2 });

  // peakRms > 0 (taps are audible through the analyser)
  let peakAudio = null;
  try {
    peakAudio = await driver.waitUntil(async () => {
      const a = await driver.getAudio();
      return a && a.peakRms > 0 ? a : false;
    }, { timeout: 6000, interval: 100, label: 'audio peakRms > 0' });
  } catch { /* handled in check below */ }
  const audioNow = await driver.getAudio();
  const diag = audioNow || {};
  addCheck(suite, 'audio diagnostics: lastEvents.length > 0, peakRms > 0, decoded 72/10', diag.lastEvents.length > 0 && diag.peakRms > 0 && diag.decodedVoices === 72 && diag.decodedAmbience === 10, {
    lastEventsLength: diag.lastEvents?.length,
    peakRms: diag.peakRms,
    currentRms: diag.currentRms,
    decodedVoices: diag.decodedVoices,
    decodedAmbience: diag.decodedAmbience,
    state: diag.state,
    recentTypes: (diag.lastEvents || []).slice(-8).map((e) => e.type),
  });

  // --- Undo / Redo (buttons + keyboard) ---
  // Verify by board mark + undo/redo history depth (the core's `moves` counter is
  // a cumulative commit counter and does not decrement on undo).
  const beforeUndo = await driver.getState();
  const undoLenBefore = beforeUndo.undoLen;
  const redoLenBefore = beforeUndo.redoLen;
  await driver.clickSelector('[data-testid="btn-undo"]');
  await sleep(60);
  const afterUndo = await driver.getState();
  const markAfterUndo = await edgeMark(driver, edge1);
  addCheck(suite, 'Undo button reverts last move (mark line -> empty, undoLen decreases)', undoLenBefore > 0 && markAfterUndo === MARK_EMPTY && afterUndo.undoLen === undoLenBefore - 1 && afterUndo.redoLen === redoLenBefore + 1, {
    mark: markAfterUndo, undoLenBefore, undoLenAfter: afterUndo.undoLen, redoLenBefore, redoLenAfter: afterUndo.redoLen, moves: afterUndo.moves,
  });
  await driver.clickSelector('[data-testid="btn-redo"]');
  await sleep(60);
  const afterRedo = await driver.getState();
  const markAfterRedo = await edgeMark(driver, edge1);
  addCheck(suite, 'Redo button restores move (mark empty -> line, undoLen restores)', markAfterRedo === MARK_LINE && afterRedo.undoLen === undoLenBefore && afterRedo.redoLen === redoLenBefore, {
    mark: markAfterRedo, undoLenAfter: afterRedo.undoLen, redoLenAfter: afterRedo.redoLen, moves: afterRedo.moves,
  });
  // Keyboard Ctrl+Z / Ctrl+Y
  await driver.pressKey('z', { code: 'KeyZ', vk: 90, modifiers: 2 });
  await sleep(80);
  const afterCtrlZ = await driver.getState();
  const markCtrlZ = await edgeMark(driver, edge1);
  await driver.pressKey('y', { code: 'KeyY', vk: 89, modifiers: 2 });
  await sleep(80);
  const afterCtrlY = await driver.getState();
  const markCtrlY = await edgeMark(driver, edge1);
  addCheck(suite, 'Ctrl+Z / Ctrl+Y undo/redo work', markCtrlZ === MARK_EMPTY && afterCtrlZ.undoLen === undoLenBefore - 1 && markCtrlY === MARK_LINE && afterCtrlY.undoLen === undoLenBefore, {
    markCtrlZ, undoLenCtrlZ: afterCtrlZ.undoLen, markCtrlY, undoLenCtrlY: afterCtrlY.undoLen,
  });

  // --- Hint ---
  const tHint = await driver.perfNow();
  // The previous action was a keyboard gesture; use pointer to hover off the button.
  await driver.clickSelector('[data-testid="btn-hint"]');
  await sleep(120);
  const hintInfo = await driver.evalFn(() => {
    const app = window.__chimebound.app;
    const n = app.nudge;
    return {
      nudge: n ? { edge: n.edge, mark: n.mark, tier: n.tier } : null,
      hints: app.board ? app.board.hints : null,
      cam: { ...app.cam },
      renderNudge: !!(app._buildRenderState(performance.now()).nudge),
    };
  });
  addCheck(suite, 'Hint button highlights a nudge edge', !!(hintInfo.nudge && hintInfo.nudge.edge >= 0 && hintInfo.nudge.tier >= 1 && Number.isInteger(hintInfo.nudge.mark) && hintInfo.nudge.mark >= -1 && hintInfo.nudge.mark <= 1 && hintInfo.renderNudge), hintInfo);
  await resetCameraHome(driver);

  // --- Zen mode ---
  await driver.clickSelector('[data-testid="btn-zen"]');
  await driver.waitUntil(async () => {
    const s = await driver.getState();
    const toolbarHidden = await driver.evaluate(`(() => { const t = document.querySelector('[data-testid="toolbar"]'); const st = getComputedStyle(t); return st.visibility === 'hidden' || Number(st.opacity) < 0.05; })()`);
    return s.zen === true && toolbarHidden;
  }, { timeout: 3000, interval: 60, label: 'zen mode toolbar hidden' });
  await sleep(300);
  const zenVisible = await driver.elementInfo('[data-testid="zen-handle"]');
  const zenShot = await driver.captureScreenshot('desktop-zen.png');
  addCheck(suite, 'Zen mode hides controls and shows restore handle', zenVisible.visible === true, { handle: zenVisible.rect });
  addCheck(suite, 'screenshot desktop-zen.png captured & non-blank', zenShot.bytes > 1000 && zenShot.stats && zenShot.stats.nonBlank !== false, zenShot.stats);
  await driver.clickSelector('[data-testid="zen-handle"]');
  await driver.waitUntil(async () => (await driver.getState()).zen === false, { timeout: 3000, interval: 60, label: 'zen restored' });
  await driver.waitVisible('[data-testid="toolbar"]').catch(() => null);
  await sleep(280);
  const restored = await driver.elementInfo('[data-testid="toolbar"]');
  addCheck(suite, 'restoring via zen-handle exits Zen and shows toolbar', restored.visible === true, { toolbar: restored.rect });

  // --- Wheel zoom, drag pan, magnifier fit (btn-zoom) ---
  await resetCameraHome(driver);
  const camHome = await driver.evaluate(`({ ...window.__chimebound.app.cam })`);
  await driver.mouseMove(640, 380);
  await driver.mouseWheel(640, 380, -300);
  await sleep(120);
  const camZoomed = await driver.evaluate(`({ ...window.__chimebound.app.cam })`);
  addCheck(suite, 'mouse wheel zooms camera in', camZoomed.zoom > camHome.zoom + 0.1, { before: camHome, after: camZoomed });

  const movesBeforePan = (await driver.getState()).moves;
  await driver.drag(600, 380, 670, 430, { steps: 8 });
  await sleep(120);
  const camPanned = await driver.evaluate(`({ ...window.__chimebound.app.cam })`);
  const stateAfterPan = await driver.getState();
  addCheck(suite, 'drag pans camera without editing marks', (Math.abs(camPanned.x - camZoomed.x) > 2 || Math.abs(camPanned.y - camZoomed.y) > 2) && stateAfterPan.moves === movesBeforePan, {
    before: camZoomed, after: camPanned, movesBefore: movesBeforePan, movesAfter: stateAfterPan.moves,
  });

  await driver.clickSelector('[data-testid="btn-zoom"]');
  await driver.waitUntil(async () => {
    return driver.evaluate(`window.__chimebound.app._isAtHome()`);
  }, { timeout: 3000, interval: 60, label: 'btn-zoom fits camera home' });
  const camFit = await driver.evaluate(`(() => {
    const a = window.__chimebound.app;
    const g = a.renderer.getGeometry(a._buildRenderState(performance.now()));
    return { ...a.cam, homeZoom: g?.layout?.homeZoom ?? 1, atHome: a._isAtHome() };
  })()`);
  addCheck(suite, 'magnifier/zoom button fits zoomed+panned camera home', camFit.atHome === true && Math.abs(camFit.x) < 1.5 && Math.abs(camFit.y) < 1.5 && Math.abs(camFit.zoom - camFit.homeZoom) < 0.05, camFit);

  // Magnifier zoom-in from home (at least 2.2, further on large boards) then fit again
  await driver.clickSelector('[data-testid="btn-zoom"]');
  await driver.waitUntil(async () => (await driver.evaluate(`window.__chimebound.app.cam.zoom`)) > 2.0, { timeout: 3000, interval: 60, label: 'btn-zoom magnifies from home' });
  const camMagnified = await driver.evaluate(`({ ...window.__chimebound.app.cam })`);
  addCheck(suite, 'zoom button magnifies from home view', camMagnified.zoom > 2.0, camMagnified);
  await resetCameraHome(driver);

  // --- Solve Level 1 completely via real mouse clicks on solution edges ---
  const solve = await solveCurrentPuzzle(driver, suite, { label: 'Level 1' });
  await sleep(120);
  const winState = await driver.getState();
  addCheck(suite, 'Level 1 solved completely via real CDP mouse clicks', solve.won === true && winState.won === true && winState.progress >= 1, {
    clicks: solve.clicks, moves: winState.moves, progress: winState.progress, won: winState.won,
  });
  addCheck(suite, 'win state: wins >= 1, finishPlaying, celebrationActive', winState.wins >= 1 && winState.finishPlaying === true && winState.celebrationActive === true, {
    wins: winState.wins, finishPlaying: winState.finishPlaying, celebrationActive: winState.celebrationActive,
  });
  const winAudio = winState.audio || {};
  addCheck(suite, 'win audio: finish event playing with peakRms > 0', winAudio.peakRms > 0 && (winAudio.lastEvents || []).some((e) => e.type === 'finish'), {
    peakRms: winAudio.peakRms,
    finishPlaying: winAudio.finishPlaying,
    recentTypes: (winAudio.lastEvents || []).slice(-10).map((e) => e.type),
  });
  const finishBar = await driver.elementInfo('[data-testid="finish-bar"]');
  addCheck(suite, 'Win bar ([data-testid="finish-bar"]) visible', finishBar && finishBar.visible === true, finishBar ? { rect: finishBar.rect, summaryText: finishBar.text } : null);

  // Wait ~900ms into the celebration & finish music, verify still active, capture screenshot
  await sleep(900);
  const celebrateState = await driver.getState();
  const celebrateShot = await driver.captureScreenshot('desktop-win-celebration.png');
  addCheck(suite, 'celebration still active ~900ms in at screenshot', celebrateState.celebrationActive === true && celebrateState.finishPlaying === true, {
    celebrationActive: celebrateState.celebrationActive, finishPlaying: celebrateState.finishPlaying, peakRms: celebrateState.audio?.peakRms,
  });
  addCheck(suite, 'screenshot desktop-win-celebration.png captured & non-blank', celebrateShot.bytes > 1000 && celebrateShot.stats && celebrateShot.stats.nonBlank !== false, celebrateShot.stats);

  // --- Replay ---
  const tReplay = await driver.perfNow();
  await driver.clickSelector('[data-testid="finish-replay"]');
  await sleep(140);
  const replayState = await driver.getState();
  const replayEvents = await driver.audioEventsSince(tReplay);
  addCheck(suite, 'Replay restarts finish playback & celebration', replayState.finishPlaying === true && replayState.celebrationActive === true && replayEvents.some((e) => e.type === 'finish'), {
    finishPlaying: replayState.finishPlaying, celebrationActive: replayState.celebrationActive, events: replayEvents.map((e) => e.type).slice(0, 8),
  });

  // --- Save keepsake ---
  await driver.clickSelector('[data-testid="finish-keepsake"]');
  await sleep(120);
  const keepsakeInfo = await driver.evalFn(() => {
    const app = window.__chimebound.app;
    const btn = document.querySelector('[data-testid="finish-keepsake"]');
    return {
      pressed: btn.getAttribute('aria-pressed'),
      label: (document.querySelector('[data-testid="finish-keepsake-label"]') || {}).textContent,
      star: (document.querySelector('[data-testid="finish-keepsake-star"]') || {}).textContent,
      keepsakes: app.storage.getKeepsakes().map((k) => ({ pattern: k.pattern, variant: k.variant, seed: k.seed.toString(), scene: k.scene })),
    };
  });
  addCheck(suite, 'Save keepsake toggles aria-pressed=true and persists keepsake', keepsakeInfo.pressed === 'true' && keepsakeInfo.keepsakes.length === 1 && keepsakeInfo.star === '★', keepsakeInfo);

  // --- Switch sound: landscape changes live ---
  const beforeSound = await driver.evalFn(() => {
    const app = window.__chimebound.app;
    const root = document.querySelector('[data-testid="chimebound-ui"]');
    return {
      scene: app.scene,
      sceneName: app.scene !== null ? ['Lantern Lake', 'Moonlit Shrine', 'Winter Hollow', 'Clover Garden', 'Starfall Ridge', 'Sunlit Cove', 'Rainy Quarter', 'Outer Orbit', 'Midnight Reef', 'Ember Canyon'][app.scene] : null,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cssGround: root.style.getPropertyValue('--cb-ground'),
      music: window.__chimebound.getState().music,
    };
  });
  const tSound = await driver.perfNow();
  await driver.clickSelector('[data-testid="finish-switch-sound"]');
  await sleep(160);
  const afterSound = await driver.evalFn(() => {
    const app = window.__chimebound.app;
    const root = document.querySelector('[data-testid="chimebound-ui"]');
    return {
      scene: app.scene,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cssGround: root.style.getPropertyValue('--cb-ground'),
      music: window.__chimebound.getState().music,
      finishPlaying: window.__chimebound.getState().finishPlaying,
    };
  });
  const soundEvents = await driver.audioEventsSince(tSound);
  addCheck(suite, 'Switch sound advances scene and changes palette live', afterSound.scene === (beforeSound.scene + 1) % 10 && afterSound.bodyBg !== beforeSound.bodyBg && afterSound.cssGround !== beforeSound.cssGround, {
    beforeScene: beforeSound.scene, afterScene: afterSound.scene,
    beforeBg: beforeSound.bodyBg, afterBg: afterSound.bodyBg,
    beforeGroundVar: beforeSound.cssGround, afterGroundVar: afterSound.cssGround,
  });
  addCheck(suite, 'Switch sound recomposes music and logs ambience event', !deepEqual(beforeSound.music, afterSound.music) && soundEvents.some((e) => e.type === 'ambience' && e.scene === afterSound.scene), {
    beforeMusic: beforeSound.music, afterMusic: afterSound.music,
    soundEvents: soundEvents.map((e) => e.type).slice(0, 10),
  });

  // --- Next puzzle advances to Level 2 ---
  await driver.clickSelector('[data-testid="finish-next"]');
  await driver.waitUntil(async () => {
    const s = await driver.getState();
    return s && s.ready && s.level === 2 && s.mode === 0 && s.won === false;
  }, { timeout: 6000, interval: 80, label: 'Level 2 loaded via Next puzzle' });
  await driver.waitVisible('[data-testid="toolbar"]').catch(() => null);
  await sleep(280);
  const l2 = await driver.getState();
  const l2Canvas = await driver.canvasStats();
  const l2Finish = await driver.elementInfo('[data-testid="finish-bar"]');
  const l2Toolbar = await driver.elementInfo('[data-testid="toolbar"]');
  addCheck(suite, 'Next puzzle advances to Level 2 (Journey)', l2.mode === 0 && l2.level === 2 && l2.seed !== '18' && l2.won === false && l2.eCount > 0, {
    mode: l2.mode, level: l2.level, seed: l2.seed, sceneName: l2.sceneName, eCount: l2.eCount,
  });
  // Chromium mirrors a blurred backdrop when its layer is scaled, so each one must end up at scale 1.
  const blurs = await driver.evaluate(`(() => {
    const scale = (e, pseudo) => { let s = 1; const t = (el, p) => { const m = getComputedStyle(el, p).transform; if (m !== 'none') s *= new DOMMatrix(m).a; };
      if (pseudo) t(e, pseudo); for (; e; e = e.parentElement) t(e); return s; };
    const out = [], hidden = [...document.querySelectorAll('.cb-scrim[hidden], .cb-finish-bar[hidden]')];
    for (const e of hidden) e.hidden = false; // Hidden elements report no transform.
    for (const e of document.querySelectorAll('.cb-ui, .cb-ui *')) for (const p of [undefined, '::before'])
      if ((getComputedStyle(e, p).backdropFilter || 'none') !== 'none') out.push([String(e.className) + (p || ''), scale(e, p)]);
    for (const e of hidden) e.hidden = true;
    return { layout: getComputedStyle(document.querySelector('.cb-ui')).zoom, out }; })()`);
  addCheck(suite, 'blurred backdrops are not drawn in a scaled layer', blurs.out.length === 3 && blurs.out.every(([, s]) => Math.abs(s - 1) < .001), blurs);
  addCheck(suite, 'Level 2 board renders non-blank with toolbar restored, finish bar hidden', l2Canvas.nonBlank === true && l2Toolbar.visible === true && l2Finish.visible === false, {
    canvas: l2Canvas, toolbarVisible: l2Toolbar.visible, finishVisible: l2Finish.visible,
  });

  checkNoErrors(driver, suite, errMark, 'desktop gameplay: no console.error/pageerror');
  checkOffline(driver, suite, netMark, { label: 'desktop gameplay: zero http(s) requests' });

  suite.summary = {
    winClicks: solve.clicks,
    winPeakRms: winState.audio?.peakRms,
    celebrationScreenshot: celebrateShot.name,
  };
}

// ---------------------------------------------------------------------------
// Suite 3: Menu, All Shapes gallery, Rainy Quarter piano, settings preview &
// sliders, Daily
// ---------------------------------------------------------------------------

async function suiteMenuGallerySettingsDaily(driver, suite) {
  driver.phase = 'menuGallerySettingsDaily';
  const errMark = driver.errMark();
  const netMark = driver.netMark();

  await driver.waitCanvasNonBlank();
  // --- Menu ---
  await driver.clickSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  const menuInfo = await driver.evalFn(() => {
    const body = document.querySelector('[data-testid="menu-body"]');
    const wins = document.querySelector('[data-testid="menu-wins"]');
    const ids = ['menu-resume', 'mode-journey', 'mode-daily', 'mode-new', 'menu-settings', 'menu-rules'];
    return {
      bodyVisible: !!body && body.getBoundingClientRect().height > 0,
      winsText: wins ? wins.textContent.trim() : null,
      ids: Object.fromEntries(ids.map((id) => [id, !!document.querySelector(`[data-testid="${id}"]`)])),
      panelTestId: document.querySelector('.cb-panel')?.getAttribute('data-testid'),
      panelLabel: document.querySelector('.cb-panel')?.getAttribute('aria-label'),
      brand: document.querySelector('.cb-brand')?.textContent?.trim() || null,
    };
  });
  addCheck(suite, 'Menu opens with all mode/settings controls and wins count', menuInfo.bodyVisible && menuInfo.panelTestId === 'panel-menu' && menuInfo.panelLabel === 'Menu' && menuInfo.brand === 'Chimebound' && Object.values(menuInfo.ids).every(Boolean) && /1 loop completed/.test(menuInfo.winsText || ''), menuInfo);

  // --- All Shapes gallery ---
  await driver.clickSelector('[data-testid="mode-new"]');
  await driver.waitVisible('[data-testid="custom-body"]');
  await driver.waitUntil(async () => {
    return driver.evaluate(`(() => { const p = document.querySelector('[data-testid="preview-wireframe"] svg.cb-wire-svg path'); return !!(p && (p.getAttribute('d') || '').length > 60); })()`);
  }, { timeout: 6000, interval: 80, label: 'preview wireframe mesh' });
  const galleryInitial = await driver.evalFn(() => ({
    familyCount: document.querySelectorAll('[data-testid="family-grid"] [data-action="family"]').length,
    title: document.querySelector('.cb-panel-title')?.textContent,
    previewName: document.querySelector('[data-testid="preview-name"]')?.textContent,
    pathDLength: (document.querySelector('[data-testid="preview-wireframe"] svg.cb-wire-svg path')?.getAttribute('d') || '').length,
  }));
  addCheck(suite, 'All Shapes browser lists all 18 families with wireframe preview', galleryInitial.familyCount === 18 && galleryInitial.title === 'New puzzle' && galleryInitial.pathDLength > 60, galleryInitial);

  // pick family/variation/size/rule/favorite star
  await driver.clickSelector('[data-testid="family-1"]');
  await driver.waitUntil(async () => (await driver.elementInfo('[data-testid="preview-name"]'))?.text === 'Honeycomb', { timeout: 4000, interval: 60, label: 'Honeycomb preview' });
  await driver.waitUntil(async () => {
    const d = await driver.evaluate(`(document.querySelector('[data-testid="preview-wireframe"] svg.cb-wire-svg path')?.getAttribute('d') || '')`);
    return d.length > 60;
  }, { timeout: 4000, interval: 60, label: 'preview mesh updates for family' });
  await driver.clickSelector('[data-testid="variant-1"]');
  await driver.waitUntil(async () => (await driver.elementInfo('[data-testid="preview-variant"]'))?.text === 'Halo', { timeout: 4000, interval: 60, label: 'Halo variant' });
  await driver.clickSelector('[data-testid="size-1"]');
  await driver.waitUntil(async () => (await driver.elementInfo('[data-preview-chip="size"]'))?.text === 'Medium', { timeout: 4000, interval: 60, label: 'Medium size chip' });
  await driver.clickSelector('[data-testid="rule-1"]');
  await driver.waitUntil(async () => (await driver.elementInfo('[data-preview-chip="rule"]'))?.text === 'Fireflies', { timeout: 4000, interval: 60, label: 'Fireflies rule chip' });
  await driver.clickSelector('[data-testid="favorite-star"]');
  await sleep(120);
  const galleryPicked = await driver.evalFn(() => {
    const wire = document.querySelector('[data-testid="preview-wireframe"]');
    const svg = wire ? wire.querySelector('svg.cb-wire-svg') : null;
    const pathEl = svg ? svg.querySelector('path') : null;
    const d = pathEl ? pathEl.getAttribute('d') || '' : '';
    const rect = svg ? svg.getBoundingClientRect() : null;
    const star = document.querySelector('[data-testid="favorite-star"]');
    const picker = window.__chimebound.app.ui.picker;
    const favs = window.__chimebound.app.storage.getFavorites();
    return {
      previewName: document.querySelector('[data-testid="preview-name"]')?.textContent,
      previewVariant: document.querySelector('[data-testid="preview-variant"]')?.textContent,
      wireframeHasSvg: !!svg,
      wireframeSegments: (d.match(/M/g) || []).length,
      wireframePathChars: d.length,
      wireframeBox: rect ? { w: Math.round(rect.width), h: Math.round(rect.height) } : null,
      wireframeWaitGone: !wire.querySelector('.cb-preview-wait'),
      starPressed: star ? star.getAttribute('aria-pressed') : null,
      starText: star ? star.textContent : null,
      picker: { pattern: picker.pattern, variant: picker.variant, size: picker.size, rule: picker.rule },
      favorites: favs,
      favFilterLabel: document.querySelector('[data-testid="filter-favorites"]')?.textContent,
    };
  });
  addCheck(suite, 'Gallery family/variation/size/rule selections apply', galleryPicked.previewName === 'Honeycomb' && galleryPicked.previewVariant === 'Halo' && galleryPicked.picker.pattern === 1 && galleryPicked.picker.variant === 1 && galleryPicked.picker.size === 1 && galleryPicked.picker.rule === 1, galleryPicked.picker);
  addCheck(suite, 'Wireframe preview canvas is non-blank (SVG mesh with segments)', galleryPicked.wireframeHasSvg && galleryPicked.wireframeWaitGone && galleryPicked.wireframeSegments >= 8 && galleryPicked.wireframeBox && galleryPicked.wireframeBox.w > 40 && galleryPicked.wireframeBox.h > 40, {
    segments: galleryPicked.wireframeSegments, pathChars: galleryPicked.wireframePathChars, box: galleryPicked.wireframeBox,
  });
  addCheck(suite, 'Favorite star marks pattern as favorite (variant remembered)', galleryPicked.starPressed === 'true' && galleryPicked.starText === '★' && galleryPicked.favorites.some((f) => f.pattern === 1 && f.variant === 1), galleryPicked.favorites);

  const galleryShot = await driver.captureScreenshot('desktop-gallery.png');
  addCheck(suite, 'screenshot desktop-gallery.png captured & non-blank', galleryShot.bytes > 1000 && galleryShot.stats && galleryShot.stats.nonBlank !== false, galleryShot.stats);

  // Switch landscape to scene 6 (Rainy Quarter)
  await driver.evalFn(() => {
    const sel = document.querySelector('[data-testid="landscape-select"]');
    if (!sel) throw new Error('landscape select missing');
    sel.value = '6';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await driver.waitUntil(async () => (await driver.elementInfo('[data-testid="landscape-hint"]'))?.text === 'Rainy Quarter', { timeout: 4000, interval: 60, label: 'Rainy Quarter landscape hint' });
  const pickerBeforePlay = await driver.evalFn(() => {
    const p = window.__chimebound.app.ui.picker;
    return { pattern: p.pattern, variant: p.variant, size: p.size, rule: p.rule, scene: p.scene, automatic: p.automatic };
  });
  addCheck(suite, 'Landscape select switches preview to Rainy Quarter (scene 6)', pickerBeforePlay.scene === 6 && pickerBeforePlay.automatic === false, pickerBeforePlay);

  // Play puzzle -> Free play board loads
  await driver.clickSelector('[data-testid="play-puzzle"]');
  await driver.waitUntil(async () => {
    const s = await driver.getState();
    return s && s.ready && s.mode === 2 && s.scene === 6 && s.pattern === 1 && s.variant === 1 && s.size === 1 && s.rule === 1 && s.won === false;
  }, { timeout: 10000, interval: 80, label: 'Free play board loads (Rainy Quarter Honeycomb Medium Fireflies)' });
  await sleep(160);
  const freeState = await driver.getState();
  const freeCanvas = await driver.canvasStats();
  const freePanel = await driver.evaluate(`window.__chimebound.app.panelOpen`);
  const freePalette = await driver.evaluate(`({ ground: document.querySelector('[data-testid="chimebound-ui"]').style.getPropertyValue('--cb-ground'), bodyBg: getComputedStyle(document.body).backgroundColor })`);
  addCheck(suite, 'Play puzzle loads Free play board with chosen shape/size/rule/landscape', freeState.mode === 2 && freeState.scene === 6 && freeState.sceneName === 'Rainy Quarter' && freeState.pattern === 1 && freeState.variant === 1 && freeState.size === 1 && freeState.rule === 1 && freeCanvas.nonBlank === true && freePanel === false, {
    mode: freeState.mode, scene: freeState.scene, sceneName: freeState.sceneName, pattern: freeState.pattern, variant: freeState.variant,
    size: freeState.size, rule: freeState.rule, eCount: freeState.eCount, canvas: { nonBlank: freeCanvas.nonBlank, colors: freeCanvas.distinctColors }, panelOpen: freePanel,
  });
  addCheck(suite, 'Rainy Quarter palette applied to UI and body', freePalette.ground.toLowerCase() === '#212334' && freePalette.bodyBg === 'rgb(33, 35, 52)', freePalette);

  // --- Rainy Quarter Settings: Piano + Preview + live Upbeat/Relaxed + slider keys ---
  await driver.clickSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  await driver.clickSelector('[data-testid="menu-settings"]');
  await driver.waitVisible('[data-testid="settings-body"]');
  const pianoButtons = await driver.evalFn(() => ({
    afterHours: !!document.querySelector('[data-testid="piano-after-hours"]'),
    upright: !!document.querySelector('[data-testid="piano-upright"]'),
    afterHoursText: document.querySelector('[data-testid="piano-after-hours"]')?.textContent?.trim(),
    uprightText: document.querySelector('[data-testid="piano-upright"]')?.textContent?.trim(),
  }));
  addCheck(suite, 'Rainy Quarter Settings shows Piano After hours / Upright buttons', pianoButtons.afterHours && pianoButtons.upright && pianoButtons.afterHoursText === 'After hours' && pianoButtons.uprightText === 'Upright', pianoButtons);

  // switch Upright -> verify chord cue
  const tPiano1 = await driver.perfNow();
  await driver.clickSelector('[data-testid="piano-upright"]');
  await driver.waitUntil(async () => (await driver.evaluate(`window.__chimebound.app.storage.getAfterHours()`)) === false, { timeout: 3000, interval: 60, label: 'afterHours false' });
  await sleep(80);
  const piano1 = await driver.evalFn(() => ({
    afterHours: window.__chimebound.app.storage.getAfterHours(),
    uprightPressed: document.querySelector('[data-testid="piano-upright"]')?.getAttribute('aria-pressed'),
    afterPressed: document.querySelector('[data-testid="piano-after-hours"]')?.getAttribute('aria-pressed'),
  }));
  const piano1Events = await driver.audioEventsSince(tPiano1);
  addCheck(suite, 'Piano Upright switches cleanly and plays chord cue', piano1.afterHours === false && piano1.uprightPressed === 'true' && piano1.afterPressed === 'false' && piano1Events.some((e) => e.type === 'tap'), { ...piano1, events: piano1Events.map((e) => ({ type: e.type, count: e.count, scheduled: e.scheduled })).slice(0, 8) });

  // switch After hours -> verify chord cue
  const tPiano2 = await driver.perfNow();
  await driver.clickSelector('[data-testid="piano-after-hours"]');
  await driver.waitUntil(async () => (await driver.evaluate(`window.__chimebound.app.storage.getAfterHours()`)) === true, { timeout: 3000, interval: 60, label: 'afterHours true' });
  await sleep(80);
  const piano2 = await driver.evalFn(() => ({
    afterHours: window.__chimebound.app.storage.getAfterHours(),
    uprightPressed: document.querySelector('[data-testid="piano-upright"]')?.getAttribute('aria-pressed'),
    afterPressed: document.querySelector('[data-testid="piano-after-hours"]')?.getAttribute('aria-pressed'),
  }));
  const piano2Events = await driver.audioEventsSince(tPiano2);
  addCheck(suite, 'Piano After hours switches cleanly and plays chord cue', piano2.afterHours === true && piano2.afterPressed === 'true' && piano2.uprightPressed === 'false' && piano2Events.some((e) => e.type === 'tap'), { ...piano2, events: piano2Events.map((e) => ({ type: e.type, count: e.count, scheduled: e.scheduled })).slice(0, 8) });

  // Preview music + live switch Upbeat/Relaxed
  async function ensurePreviewPlaying() {
    const playing = await driver.evaluate(`window.__chimebound.app.audio.getDiagnostics().previewPlaying`);
    if (!playing) {
      await driver.clickSelector('[data-testid="preview-music"]');
      await driver.waitUntil(async () => (await driver.evaluate(`window.__chimebound.app.audio.getDiagnostics().previewPlaying`)) === true, { timeout: 4000, interval: 60, label: 'previewPlaying true' });
    }
  }
  const tPrev = await driver.perfNow();
  await driver.clickSelector('[data-testid="preview-music"]');
  await driver.waitUntil(async () => (await driver.evaluate(`window.__chimebound.app.audio.getDiagnostics().previewPlaying`)) === true, { timeout: 5000, interval: 60, label: 'music preview playing' });
  const previewBtn = await driver.elementInfo('[data-testid="preview-music"]');
  const previewEvents0 = await driver.audioEventsSince(tPrev);
  addCheck(suite, 'Preview button starts finish-music preview with audio event', previewBtn.ariaPressed === 'true' && /Stop/.test(previewBtn.text) && previewEvents0.some((e) => e.type === 'preview' || e.type === 'previewQueued'), {
    pressed: previewBtn.ariaPressed, text: previewBtn.text, events: previewEvents0.map((e) => e.type).slice(0, 8),
  });

  // Ensure notes loaded before style switches (in case preview was queued)
  await driver.waitUntil(async () => (await driver.evaluate(`window.__chimebound.app.audio.getDiagnostics().decodedVoices`)) === 72, { timeout: 30000, interval: 100, label: 'voices still loaded' });

  // Switch to Relaxed while previewing
  await ensurePreviewPlaying();
  const tStyleR = await driver.perfNow();
  await driver.clickSelector('[data-testid="style-relaxed"]');
  await sleep(100);
  const styleR = await driver.evalFn(() => ({
    style: window.__chimebound.app.storage.getStyle(),
    relaxedPressed: document.querySelector('[data-testid="style-relaxed"]')?.getAttribute('aria-pressed'),
    upbeatPressed: document.querySelector('[data-testid="style-upbeat"]')?.getAttribute('aria-pressed'),
    previewPlaying: window.__chimebound.app.audio.getDiagnostics().previewPlaying,
  }));
  const styleREvents = await driver.audioEventsSince(tStyleR);
  addCheck(suite, 'Live switch to Relaxed restarts preview with previewSwitch event', styleR.style === 1 && styleR.relaxedPressed === 'true' && styleR.previewPlaying === true && styleREvents.some((e) => e.type === 'previewSwitch' && e.style === 1), {
    ...styleR, events: styleREvents.map((e) => e.type).slice(0, 8),
  });

  // Switch back to Upbeat while previewing
  await ensurePreviewPlaying();
  const tStyleU = await driver.perfNow();
  await driver.clickSelector('[data-testid="style-upbeat"]');
  await sleep(100);
  const styleU = await driver.evalFn(() => ({
    style: window.__chimebound.app.storage.getStyle(),
    relaxedPressed: document.querySelector('[data-testid="style-relaxed"]')?.getAttribute('aria-pressed'),
    upbeatPressed: document.querySelector('[data-testid="style-upbeat"]')?.getAttribute('aria-pressed'),
    previewPlaying: window.__chimebound.app.audio.getDiagnostics().previewPlaying,
  }));
  const styleUEvents = await driver.audioEventsSince(tStyleU);
  addCheck(suite, 'Live switch back to Upbeat restarts preview with previewSwitch event', styleU.style === 0 && styleU.upbeatPressed === 'true' && styleU.previewPlaying === true && styleUEvents.some((e) => e.type === 'previewSwitch' && e.style === 0), {
    ...styleU, events: styleUEvents.map((e) => e.type).slice(0, 8),
  });

  // Leave Relaxed active (for screenshot + persistence), then stop preview.
  // Previews are short, so verify state before clicking; if the preview already
  // ended naturally, restart it so the stop button is genuinely exercised.
  await ensurePreviewPlaying();
  await driver.clickSelector('[data-testid="style-relaxed"]');
  await sleep(60);
  let stopEvents = [];
  let stopVerified = false;
  async function previewSnap() {
    return driver.evalFn(() => ({
      playing: window.__chimebound.app.audio.getDiagnostics().previewPlaying,
      pressed: document.querySelector('[data-testid="preview-music"]')?.getAttribute('aria-pressed'),
    }));
  }
  for (let attempt = 0; attempt < 4 && !stopVerified; attempt++) {
    const pre = await previewSnap();
    if (!pre.playing && pre.pressed !== 'true') {
      await ensurePreviewPlaying();
      await sleep(30);
      continue;
    }
    const tStop = await driver.perfNow();
    await driver.clickSelector('[data-testid="preview-music"]', { settleMs: 30 });
    await sleep(90);
    const post = await previewSnap();
    const evs = await driver.audioEventsSince(tStop);
    if (!post.playing && post.pressed === 'false') {
      stopVerified = true;
      stopEvents = evs;
    }
  }
  const stopBtn = await driver.elementInfo('[data-testid="preview-music"]');
  addCheck(suite, 'Preview stop button halts playback and logs previewStop', stopVerified && stopBtn.ariaPressed === 'false' && /Preview/.test(stopBtn.text) && stopEvents.some((e) => e.type === 'previewStop' || e.type === 'previewEnd'), {
    stopVerified, pressed: stopBtn.ariaPressed, text: stopBtn.text, events: stopEvents.map((e) => e.type).slice(0, 8),
  });

  // --- Slider keyboard navigation: ArrowLeft / Home / End + ArrowDown/Up focus ---
  const focusMaster = await driver.evalFn(() => {
    const el = document.querySelector('[data-testid="slider-master"]');
    el.focus();
    return document.activeElement === el;
  });
  addCheck(suite, 'Master volume slider can receive keyboard focus', focusMaster === true, { active: await driver.evaluate(`document.activeElement?.getAttribute('data-testid')`) });

  async function sliderSnap() {
    return driver.evalFn(() => {
      const el = document.querySelector('[data-testid="slider-master"]');
      const out = document.querySelector('[data-testid="volume-master-value"]');
      return {
        value: Number(el.value),
        ariaValueNow: el.getAttribute('aria-valuenow'),
        outputText: out ? out.textContent.trim() : null,
        outputZero: out ? out.classList.contains('is-zero') : null,
        stored: window.__chimebound.app.storage.getVolume(0),
        activeTestId: document.activeElement?.getAttribute('data-testid'),
      };
    });
  }

  const vStart = await sliderSnap();
  const tKey1 = await driver.perfNow();
  await driver.pressKey('ArrowLeft', { code: 'ArrowLeft', vk: 37 });
  await sleep(90);
  const vLeft = await sliderSnap();
  const keyEvents1 = await driver.audioEventsSince(tKey1);
  addCheck(suite, 'Slider ArrowLeft decreases volume by 5 with live output/storage/audio update', vLeft.value === Math.max(0, vStart.value - 5) && vLeft.ariaValueNow === String(vLeft.value) && vLeft.outputText === `${vLeft.value}%` && vLeft.stored === vLeft.value && keyEvents1.some((e) => e.type === 'volume'), {
    start: vStart, after: vLeft, events: keyEvents1.map((e) => e.type).slice(0, 6),
  });

  await driver.pressKey('Home', { code: 'Home', vk: 36 });
  await sleep(90);
  const vHome = await sliderSnap();
  addCheck(suite, 'Slider Home jumps to 0%', vHome.value === 0 && vHome.ariaValueNow === '0' && vHome.outputText === '0%' && vHome.outputZero === true && vHome.stored === 0, vHome);

  await driver.pressKey('End', { code: 'End', vk: 35 });
  await sleep(90);
  const vEnd = await sliderSnap();
  addCheck(suite, 'Slider End jumps to 100%', vEnd.value === 100 && vEnd.ariaValueNow === '100' && vEnd.outputText === '100%' && vEnd.outputZero === false && vEnd.stored === 100, vEnd);

  await driver.pressKey('ArrowLeft', { code: 'ArrowLeft', vk: 37 });
  await sleep(60);
  await driver.pressKey('ArrowLeft', { code: 'ArrowLeft', vk: 37 });
  await sleep(90);
  const v90 = await sliderSnap();
  addCheck(suite, 'Two ArrowLeft presses set Master to 90%', v90.value === 90 && v90.ariaValueNow === '90' && v90.outputText === '90%' && v90.stored === 90, v90);

  await driver.pressKey('ArrowDown', { code: 'ArrowDown', vk: 40 });
  await sleep(80);
  const focusNext = await driver.evaluate(`document.activeElement?.getAttribute('data-testid')`);
  await driver.pressKey('ArrowUp', { code: 'ArrowUp', vk: 38 });
  await sleep(80);
  const focusPrev = await driver.evaluate(`document.activeElement?.getAttribute('data-testid')`);
  addCheck(suite, 'ArrowDown/ArrowUp move focus between volume sliders', focusNext === 'slider-taps' && focusPrev === 'slider-master', { focusNext, focusPrev });

  const settingsShot = await driver.captureScreenshot('desktop-settings-rainy.png');
  addCheck(suite, 'screenshot desktop-settings-rainy.png captured & non-blank', settingsShot.bytes > 1000 && settingsShot.stats && settingsShot.stats.nonBlank !== false, settingsShot.stats);

  await driver.clickSelector('[data-testid="settings-done"]');
  await driver.waitHidden('[data-testid="settings-body"]');
  addCheck(suite, 'Settings Done closes panel and returns to board', (await driver.getState()).panelOpen === false, null);

  // --- Daily mode ---
  await driver.clickSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  const dailyCard = await driver.elementInfo('[data-testid="mode-daily"]');
  addCheck(suite, 'Menu Daily card is present with local date label', dailyCard.visible === true && /Daily puzzle/.test(dailyCard.text) && dailyCard.text.length > 15, { text: dailyCard.text });
  await driver.clickSelector('[data-testid="mode-daily"]');
  await driver.waitUntil(async () => {
    const s = await driver.getState();
    return s && s.ready && s.mode === 1 && s.panelOpen === false && s.eCount > 0;
  }, { timeout: 10000, interval: 80, label: 'Daily mode loads' });
  await sleep(160);
  const daily = await driver.evalFn(() => {
    const cb = window.__chimebound;
    const s = cb.getState();
    const now = new Date();
    const epochDay = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    return {
      state: s,
      label: cb.app._getLevelLabel(),
      epochDay,
      sceneName: s.sceneName,
      canvas: null,
    };
  });
  const dailyCanvas = await driver.canvasStats();
  addCheck(suite, 'Daily mode loads today\'s local-date puzzle cleanly', daily.state.mode === 1 && daily.state.seed === String(daily.epochDay) && daily.state.won === false && daily.state.eCount > 0 && dailyCanvas.nonBlank === true && daily.label === 'DAILY PUZZLE', {
    mode: daily.state.mode, seed: daily.state.seed, localEpochDay: daily.epochDay, levelLabel: daily.label, sceneName: daily.sceneName, eCount: daily.state.eCount, canvas: { nonBlank: dailyCanvas.nonBlank, colors: dailyCanvas.distinctColors },
  });

  checkNoErrors(driver, suite, errMark, 'menu/gallery/settings/daily: no console.error/pageerror');
  checkOffline(driver, suite, netMark, { label: 'menu/gallery/settings/daily: zero http(s) requests' });
}

// ---------------------------------------------------------------------------
// Suite 4: Save & Reload Persistence (file:// AND 127.0.0.1 static server)
// ---------------------------------------------------------------------------

async function setupPersistenceMovesAndCamera(driver, suite, prefix) {
  await resetCameraHome(driver);
  const edgeA = await findEditableEdge(driver, { mark: 0, preferSolutionLine: true });
  const edgeB = await findEditableEdge(driver, { mark: 0, exclude: [edgeA] });
  requireCheck(suite, `${prefix}: editable edges found for move persistence`, edgeA >= 0 && edgeB >= 0, { edgeA, edgeB });
  const movesBefore = (await driver.getState()).moves;
  await clickEdge(driver, edgeA, { button: 'left' }); // empty -> line
  await clickEdge(driver, edgeB, { button: 'right' }); // empty -> cross
  await sleep(80);
  const afterMoves = await driver.getState();
  addCheck(suite, `${prefix}: made left-click line + right-click cross moves`, afterMoves.moves === movesBefore + 2 && (await edgeMark(driver, edgeA)) === MARK_LINE && (await edgeMark(driver, edgeB)) === MARK_CROSS, {
    movesBefore, movesAfter: afterMoves.moves, edgeA: { edge: edgeA, mark: await edgeMark(driver, edgeA) }, edgeB: { edge: edgeB, mark: await edgeMark(driver, edgeB) },
  });
  // Pan + zoom camera slightly
  await driver.mouseMove(640, 380);
  await driver.mouseWheel(640, 380, -240);
  await sleep(90);
  const camZoom = await driver.evaluate(`({ ...window.__chimebound.app.cam })`);
  await driver.drag(600, 380, 668, 428, { steps: 7 });
  await sleep(160);
  const camFinal = await driver.evaluate(`({ ...window.__chimebound.app.cam })`);
  const afterCam = await driver.getState();
  addCheck(suite, `${prefix}: camera zoomed + panned (not at home) without changing moves`, camFinal.zoom > 1.05 && (Math.abs(camFinal.x) > 1 || Math.abs(camFinal.y) > 1) && afterCam.moves === afterMoves.moves, {
    afterZoom: camZoom, final: camFinal, moves: afterCam.moves,
  });
  await sleep(160);
}

async function runFilePersistence(driver, suite, ctx) {
  driver.phase = 'persistence-file';
  const errMark = driver.errMark();
  const netMark = driver.netMark();

  // Return to Journey Level 2 (unsolved fresh board)
  await ensurePanelClosed(driver);
  await driver.clickSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  await driver.clickSelector('[data-testid="mode-journey"]');
  await driver.waitUntil(async () => {
    const s = await driver.getState();
    return s && s.ready && s.mode === 0 && s.level === 2 && s.panelOpen === false;
  }, { timeout: 10000, interval: 80, label: 'Journey Level 2 board' });
  await sleep(120);
  let start = await driver.getState();
  requireCheck(suite, 'file persistence: boarded unsolved Journey Level 2', start.won === false && start.eCount > 0, { mode: start.mode, level: start.level, won: start.won, eCount: start.eCount });

  await setupPersistenceMovesAndCamera(driver, suite, 'file');
  const expected = await snapshotPuzzleState(driver);
  addCheck(suite, 'file persistence: baseline has wins>=1, favorite, keepsake, non-default settings', expected.wins >= 1 && expected.favorites.length >= 1 && expected.keepsakes.length >= 1 && expected.settings.style === 1 && expected.settings.afterHours === true && expected.settings.volumes[0] === 90, {
    wins: expected.wins, favorites: expected.favorites, keepsakesCount: expected.keepsakes.length, settings: expected.settings,
  });

  const rawKeysBefore = await driver.evaluate(`({ ...window.__chimebound.app.storage.snapshot() })`);
  const reloadMark = driver.errMark();
  const reloadNetMark = driver.netMark();
  const t0 = Date.now();
  await driver.reload({ timeout: 60000 });
  const reloadBootMs = Date.now() - t0;
  await sleep(150);
  const actual = await snapshotPuzzleState(driver);
  compareSnapshots(suite, 'file://', expected, actual);
  const postCanvas = await driver.canvasStats();
  addCheck(suite, 'file persistence: reloaded board renders non-blank and clears finish state', postCanvas.nonBlank === true && actual.won === false, { reloadBootMs, canvas: { nonBlank: postCanvas.nonBlank, colors: postCanvas.distinctColors } });
  const errsReload = driver.errorsSince(reloadMark);
  addCheck(suite, 'file persistence: no console/page errors during reload', errsReload.all.length === 0, errsReload.all.slice(0, 5));
  const extReload = driver.externalRequestsSince(reloadNetMark);
  addCheck(suite, 'file persistence: zero http(s) requests during reload', extReload.length === 0, { external: extReload.map((r) => r.url).slice(0, 5) });
  void errMark; void netMark;

  return {
    url: ctx.fileUrl,
    pass: suite.checks.filter((c) => c.name.startsWith('file')).every((c) => c.pass),
    reloadBootMs,
    expected,
    actual,
    localStorageKeyCount: Object.keys(rawKeysBefore).length,
    localStorageKeys: Object.keys(rawKeysBefore).sort(),
  };
}

async function runLocalServerPersistence(driver, suite, ctx) {
  driver.phase = 'persistence-localServer';
  const htmlBytes = fs.readFileSync(ctx.targetHtml);
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/chimebound.html' || urlPath === '/' || urlPath === '/index.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': htmlBytes.length,
        'Cache-Control': 'no-store',
      });
      res.end(htmlBytes);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  driver.extraCleanup.push(() => new Promise((resolve) => server.close(() => resolve())));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const url = `${origin}/chimebound.html`;
  const errMark = driver.errMark();
  const netMark = driver.netMark();

  await driver.navigate(url, { waitReady: true, timeout: 60000 });
  await driver.waitCanvasNonBlank();
  const fresh = await driver.evalFn(() => {
    const st = window.__chimebound.app.storage;
    const save = st.getSave(0);
    const markCount = save && Array.isArray(save.marks) ? save.marks.filter((v) => v !== 0).length : 0;
    return {
      wins: st.getWins(),
      keepsakes: st.getKeepsakes().length,
      favorites: st.getFavorites().length,
      savePresent: !!save,
      saveMoves: save ? save.moves : null,
      saveWon: save ? !!save.won : null,
      saveNonEmptyMarks: markCount,
      mode: st.getMode(),
      level: st.getLevel(),
    };
  });
  // A fresh Level 1 opening may carry fixed starter marks, but zero moves/wins/keepsakes/favorites.
  addCheck(suite, 'localServer: fresh origin starts with empty progress (wins 0, no keepsakes/favorites/moves)', fresh.wins === 0 && fresh.keepsakes === 0 && fresh.favorites === 0 && (fresh.saveMoves == null || fresh.saveMoves === 0) && fresh.saveWon !== true && fresh.mode === 0, fresh);

  // Populate: solve Level 1 (first click unlocks audio), save keepsake, advance to Level 2
  const solve = await solveCurrentPuzzle(driver, suite, { label: 'localServer Level 1' });
  requireCheck(suite, 'localServer: Level 1 solved', solve.won === true, { clicks: solve.clicks });
  await sleep(150);
  await driver.clickSelector('[data-testid="finish-keepsake"]');
  await sleep(120);
  await driver.clickSelector('[data-testid="finish-next"]');
  await driver.waitUntil(async () => {
    const s = await driver.getState();
    return s && s.ready && s.mode === 0 && s.level === 2 && s.won === false;
  }, { timeout: 8000, interval: 80, label: 'localServer Level 2' });
  await sleep(120);

  // Favorite via New Puzzle gallery, then back out without starting a free puzzle
  await driver.clickSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  await driver.clickSelector('[data-testid="mode-new"]');
  await driver.waitVisible('[data-testid="custom-body"]');
  await driver.clickSelector('[data-testid="family-2"]');
  await waitPreviewMesh(driver);
  await driver.clickSelector('[data-testid="variant-1"]');
  await waitPreviewMesh(driver);
  await driver.clickSelector('[data-testid="favorite-star"]');
  await sleep(100);
  const favOk = await driver.evaluate(`window.__chimebound.app.storage.isFavorite(2) && window.__chimebound.app.storage.getFavoriteVariant(2, 0) === 1`);
  addCheck(suite, 'localServer: favorite pattern set in gallery', favOk === true, { favorite2: await driver.evaluate(`window.__chimebound.app.storage.getFavorites()`) });
  await driver.clickSelector('[data-testid="panel-back"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  await driver.clickSelector('[data-testid="panel-close"]');
  await driver.waitHidden('[data-testid="menu-body"]');
  await sleep(100);

  // Settings: style relaxed, fade toggle off, master volume 80 via keyboard
  await driver.clickSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  await driver.clickSelector('[data-testid="menu-settings"]');
  await driver.waitVisible('[data-testid="settings-body"]');
  await driver.clickSelector('[data-testid="style-relaxed"]');
  await driver.clickSelector('[data-testid="toggle-fade"]');
  await driver.evalFn(() => { document.querySelector('[data-testid="slider-master"]').focus(); });
  await driver.pressKey('End', { code: 'End', vk: 35 });
  await sleep(70);
  for (let i = 0; i < 4; i++) {
    await driver.pressKey('ArrowLeft', { code: 'ArrowLeft', vk: 37 });
    await sleep(50);
  }
  await sleep(80);
  const settingsSet = await driver.evalFn(() => {
    const st = window.__chimebound.app.storage;
    return { style: st.getStyle(), fade: st.getFade(), master: st.getVolume(0), slider: document.querySelector('[data-testid="slider-master"]')?.getAttribute('aria-valuenow') };
  });
  addCheck(suite, 'localServer: settings changed via UI (Relaxed, fade off, master 80)', settingsSet.style === 1 && settingsSet.fade === false && settingsSet.master === 80 && settingsSet.slider === '80', settingsSet);
  await driver.clickSelector('[data-testid="settings-done"]');
  await driver.waitHidden('[data-testid="settings-body"]');
  await sleep(100);

  // Moves + camera on Level 2
  const sBefore = await driver.getState();
  requireCheck(suite, 'localServer: still on unsolved Journey Level 2 before moves', sBefore.level === 2 && sBefore.mode === 0 && sBefore.won === false, { level: sBefore.level, mode: sBefore.mode });
  await setupPersistenceMovesAndCamera(driver, suite, 'localServer');
  const expected = await snapshotPuzzleState(driver);
  addCheck(suite, 'localServer: baseline has wins=1, keepsake, favorite, settings', expected.wins === 1 && expected.keepsakes.length === 1 && expected.favorites.some((f) => f.pattern === 2 && f.variant === 1) && expected.settings.style === 1 && expected.settings.fade === false && expected.settings.volumes[0] === 80, {
    wins: expected.wins, favorites: expected.favorites, keepsakesCount: expected.keepsakes.length, settings: expected.settings,
  });

  const reloadMark = driver.errMark();
  const reloadNetMark = driver.netMark();
  const t0 = Date.now();
  await driver.reload({ timeout: 60000 });
  const reloadBootMs = Date.now() - t0;
  await sleep(150);
  const actual = await snapshotPuzzleState(driver);
  compareSnapshots(suite, '127.0.0.1', expected, actual);
  const postCanvas = await driver.canvasStats();
  addCheck(suite, 'localServer: reloaded board renders non-blank', postCanvas.nonBlank === true, { reloadBootMs, canvas: { nonBlank: postCanvas.nonBlank, colors: postCanvas.distinctColors } });
  const errsReload = driver.errorsSince(reloadMark);
  addCheck(suite, 'localServer: no console/page errors during reload', errsReload.all.length === 0, errsReload.all.slice(0, 5));
  const extReload = driver.externalRequestsSince(reloadNetMark, origin);
  addCheck(suite, 'localServer: zero external (non-127.0.0.1) http(s) requests during reload', extReload.length === 0, { external: extReload.map((r) => r.url).slice(0, 5) });

  const errsAll = driver.errorsSince(errMark);
  addCheck(suite, 'localServer: no console/page errors in localhost session', errsAll.all.length === 0, errsAll.all.slice(0, 5));
  const extAll = driver.externalRequestsSince(netMark, origin);
  addCheck(suite, 'localServer: zero external (non-127.0.0.1) network requests in session', extAll.length === 0, { external: extAll.slice(0, 5).map((r) => r.url) });

  return {
    url,
    pass: suite.checks.filter((c) => c.name.startsWith('localServer') || c.name.startsWith('127.0.0.1')).every((c) => c.pass),
    reloadBootMs,
    expected,
    actual,
  };
}

async function waitPreviewMesh(driver) {
  await driver.waitUntil(async () => {
    return driver.evaluate(`(() => { const p = document.querySelector('[data-testid="preview-wireframe"] svg.cb-wire-svg path'); const w = document.querySelector('[data-testid="preview-wireframe"] .cb-preview-wait'); return !!(p && !w && (p.getAttribute('d') || '').length > 60); })()`);
  }, { timeout: 5000, interval: 60, label: 'preview mesh rendered' });
}

async function suitePersistence(driver, suite, ctx) {
  // Part A: file:// persistence
  const fileResult = await runFilePersistence(driver, suite, ctx);
  // Part B: 127.0.0.1 static server persistence
  const localResult = await runLocalServerPersistence(driver, suite, ctx);
  suite.persistence = {
    file: { url: fileResult.url, pass: fileResult.pass, reloadBootMs: fileResult.reloadBootMs, localStorageKeyCount: fileResult.localStorageKeyCount, expected: fileResult.expected, actual: fileResult.actual },
    localServer: { url: localResult.url, pass: localResult.pass, reloadBootMs: localResult.reloadBootMs, expected: localResult.expected, actual: localResult.actual },
  };
  addCheck(suite, 'file:// localStorage persistence works', fileResult.pass === true, fileResult.pass ? undefined : 'see file:// checks above');
  addCheck(suite, '127.0.0.1 ephemeral static server (single HTML) persistence works', localResult.pass === true, localResult.pass ? undefined : 'see localServer checks above');

  // Return to file:// target for mobile suite
  driver.phase = 'returnToFile';
  await driver.navigate(ctx.fileUrl, { waitReady: true, timeout: 60000 });
  await driver.waitReady();
}

// ---------------------------------------------------------------------------
// Suite 5: Mobile / Touch Viewport (390x844)
// ---------------------------------------------------------------------------

async function suiteMobileTouch(driver, suite) {
  driver.phase = 'mobileTouch';
  const errMark = driver.errMark();
  const netMark = driver.netMark();

  await driver.setViewport(390, 844, { mobile: true, dsf: 2, touch: true });
  await driver.waitReady(30000);
  await sleep(220);
  const viewport = await driver.evaluate(`({ innerWidth: window.innerWidth, innerHeight: window.innerHeight, dpr: window.devicePixelRatio })`);
  addCheck(suite, 'mobile viewport override applied (390x844, mobile=true, DPR 2)', viewport.innerWidth === 390 && viewport.innerHeight === 844, viewport);

  // Reset camera home; check board spacing for touch picking
  await resetCameraHome(driver);
  let spacing = await driver.evaluate(`(() => { const a = window.__chimebound.app; const g = a.renderer.getGeometry(a._buildRenderState(performance.now())); return g ? g.spacing : 0; })()`);
  if (spacing < 26) {
    // Fall back to a fresh Small Squares free-play board so touch targets are comfortably spaced.
    await driver.tapSelector('[data-testid="btn-menu"]');
    await driver.waitVisible('[data-testid="menu-body"]');
    await driver.tapSelector('[data-testid="mode-new"]');
    await driver.waitVisible('[data-testid="custom-body"]');
    await driver.tapSelector('[data-testid="family-0"]');
    await waitPreviewMesh(driver);
    await driver.tapSelector('[data-testid="size-0"]');
    await waitPreviewMesh(driver);
    await driver.evalFn(() => { const sel = document.querySelector('[data-testid="landscape-select"]'); sel.value = 'auto'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await driver.tapSelector('[data-testid="play-puzzle"]');
    await driver.waitUntil(async () => {
      const s = await driver.getState();
      return s && s.ready && s.mode === 2 && s.pattern === 0 && s.size === 0 && s.won === false;
    }, { timeout: 8000, interval: 80, label: 'mobile fallback Small Squares free play' });
    await sleep(150);
    await resetCameraHome(driver);
    spacing = await driver.evaluate(`(() => { const a = window.__chimebound.app; const g = a.renderer.getGeometry(a._buildRenderState(performance.now())); return g ? g.spacing : 0; })()`);
  }
  addCheck(suite, 'mobile board has touchable edge spacing (>= 22px)', spacing >= 22, { spacing: +Number(spacing).toFixed(2) });

  // Layout: no horizontal overflow, toolbar buttons >= 44px targets
  const layout = await driver.evalFn(() => {
    const doc = document.documentElement;
    const body = document.body;
    const toolbar = document.querySelector('[data-testid="toolbar"]');
    const tRect = toolbar ? toolbar.getBoundingClientRect() : null;
    const buttons = Array.from(document.querySelectorAll('[data-testid="toolbar"] button')).map((b) => {
      const r = b.getBoundingClientRect();
      const style = getComputedStyle(b);
      return {
        testid: b.getAttribute('data-testid'),
        w: +r.width.toFixed(2),
        h: +r.height.toFixed(2),
        left: +r.left.toFixed(2),
        right: +r.right.toFixed(2),
        visible: style.visibility !== 'hidden' && style.display !== 'none' && r.width > 0 && r.height > 0,
      };
    });
    const overflowing = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      if (r.width > 0 && (r.right > window.innerWidth + 0.6 || r.left < -0.6)) {
        const id = el.getAttribute('data-testid') || el.id || el.className || el.tagName;
        overflowing.push({ el: String(id).slice(0, 40), left: +r.left.toFixed(1), right: +r.right.toFixed(1) });
        if (overflowing.length >= 8) break;
      }
    }
    return {
      innerWidth: window.innerWidth,
      scrollWidthDoc: doc.scrollWidth,
      scrollWidthBody: body.scrollWidth,
      clientWidthDoc: doc.clientWidth,
      toolbarRect: tRect ? { x: +tRect.x.toFixed(2), y: +tRect.y.toFixed(2), w: +tRect.width.toFixed(2), h: +tRect.height.toFixed(2) } : null,
      toolbarFits: !!tRect && tRect.left >= -0.5 && tRect.right <= window.innerWidth + 0.5,
      buttons,
      overflowing,
      zen: window.__chimebound.app.zenTarget > 0.5,
    };
  });
  addCheck(suite, 'zero horizontal overflow (scrollWidth <= innerWidth)', layout.scrollWidthDoc <= layout.innerWidth && layout.scrollWidthBody <= layout.innerWidth && layout.overflowing.length === 0, {
    innerWidth: layout.innerWidth, scrollWidthDoc: layout.scrollWidthDoc, scrollWidthBody: layout.scrollWidthBody, overflowing: layout.overflowing,
  });
  const smallTargets = layout.buttons.filter((b) => !b.visible || b.w < 44 || b.h < 44);
  addCheck(suite, 'all toolbar buttons are >= 44px touch targets and fit viewport', layout.buttons.length === 6 && smallTargets.length === 0 && layout.toolbarFits, {
    toolbarRect: layout.toolbarRect, toolbarFits: layout.toolbarFits, buttons: layout.buttons,
  });

  // --- Touch tap on editable edge cycles mark 0 -> 1 ---
  const edgeTap = await findEditableEdge(driver, { mark: 0 });
  requireCheck(suite, 'mobile: editable edge found for touch tap', edgeTap >= 0, { edgeTap });
  const ptTap = await driver.getEdgePoint(edgeTap);
  const movesBeforeTap = (await driver.getState()).moves;
  await driver.touchTap(ptTap.x, ptTap.y);
  await sleep(160);
  const afterTap = await driver.getState();
  const markTap = await edgeMark(driver, edgeTap);
  addCheck(suite, 'touch tap cycles edge mark (empty -> line) and increments moves', markTap === MARK_LINE && afterTap.moves === movesBeforeTap + 1, {
    edge: edgeTap, point: { x: +ptTap.x.toFixed(1), y: +ptTap.y.toFixed(1) }, markAfter: markTap, movesBefore: movesBeforeTap, movesAfter: afterTap.moves,
  });

  // --- Touch long-press (~450ms) toggles x mark; repeat toggles it back ---
  const edgeHold = await findEditableEdge(driver, { mark: 0, exclude: [edgeTap] });
  requireCheck(suite, 'mobile: second editable edge found for long-press', edgeHold >= 0, { edgeHold });
  const ptHold = await driver.getEdgePoint(edgeHold);
  const movesBeforeHold = (await driver.getState()).moves;
  await driver.touchLongPress(ptHold.x, ptHold.y, 450);
  await sleep(160);
  const markHold1 = await edgeMark(driver, edgeHold);
  const movesAfterHold1 = (await driver.getState()).moves;
  addCheck(suite, 'touch long-press (~450ms) places × mark (eMark === -1)', markHold1 === MARK_CROSS && movesAfterHold1 === movesBeforeHold + 1, {
    edge: edgeHold, markAfterLongPress: markHold1, movesBefore: movesBeforeHold, movesAfter: movesAfterHold1,
  });
  await driver.touchLongPress(ptHold.x, ptHold.y, 450);
  await sleep(160);
  const markHold2 = await edgeMark(driver, edgeHold);
  const movesAfterHold2 = (await driver.getState()).moves;
  addCheck(suite, 'second touch long-press toggles × mark off (back to empty)', markHold2 === MARK_EMPTY && movesAfterHold2 === movesAfterHold1 + 1, {
    edge: edgeHold, markAfterSecondLongPress: markHold2, movesBefore: movesAfterHold1, movesAfter: movesAfterHold2,
  });

  // --- Closing a panel with a key gives focus back to the board without a ring around the screen ---
  await driver.evaluate(`(() => { document.getElementById('board-canvas').focus(); window.__chimebound.app.ui.openPanel('menu'); })()`);
  await driver.pressKey('Escape', { code: 'Escape', vk: 27 });
  const ring = await driver.evaluate(`(() => { const c = document.getElementById('board-canvas');
    return { focused: document.activeElement === c, keyboard: c.matches(':focus-visible'), outline: getComputedStyle(c).outlineStyle }; })()`);
  addCheck(suite, 'board shows no focus ring after a panel closes', ring.focused && ring.keyboard && ring.outline === 'none', ring);

  // --- Swipe to draw: off by default (a swipe pans), then draws and erases a run of sides ---
  const swipe = async (points) => {
    await driver.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]] });
    for (let i = 1; i < points.length; i++) for (let k = 1; k <= 8; k++) {
      const a = points[i - 1], b = points[i], t = k / 8;
      await driver.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }] });
    }
    await driver.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(200);
  };
  await driver.evaluate(`(window.__chimebound.app._handleClearBoard?.(), 1)`);
  await resetCameraHome(driver);
  // Three connected sides, followed dot by dot like a finger would.
  const run = await driver.evalFn(() => {
    const { app, getEdgeClientPoint } = window.__chimebound;
    const b = app.board;
    const free = (e) => b.eStart[e] === 0 && b.eMark[e] === 0;
    const canvas = app.canvas.getBoundingClientRect();
    const g = app.renderer.getGeometry(app._buildRenderState(performance.now()));
    const dot = (v) => ({ x: canvas.left + g.px[v] * g.unit, y: canvas.top + g.py[v] * g.unit });
    const next = (v, used) => { for (let e = 0; e < b.eCount; e++) if (!used.includes(e) && free(e) && (b.ea[e] === v || b.eb[e] === v)) return e; return -1; };
    for (let e0 = 0; e0 < b.eCount; e0++) {
      if (!free(e0)) continue;
      const v1 = b.eb[e0], e1 = next(v1, [e0]);
      if (e1 < 0) continue;
      const v2 = b.ea[e1] + b.eb[e1] - v1, e2 = next(v2, [e0, e1]);
      if (e2 < 0) continue;
      const mid = (e) => { const q = getEdgeClientPoint(e); return { x: q.x, y: q.y }; };
      return { edges: [e0, e1, e2], path: [mid(e0), dot(v1), mid(e1), dot(v2), mid(e2)] };
    }
    return { edges: [], path: [] };
  });
  requireCheck(suite, 'mobile: three connected editable sides exist', run.edges.length === 3, { run });
  const runMarks = () => driver.evaluate(`[${run.edges.join(',')}].map((e) => window.__chimebound.app.board.eMark[e])`);
  await swipe(run.path);
  const panned = { marks: await runMarks(), atHome: await driver.evaluate('window.__chimebound.app._isAtHome()') };
  addCheck(suite, 'swipe pans and draws nothing while Swipe to draw is off', panned.marks.every((m) => m === MARK_EMPTY) && panned.atHome === false, panned);
  await resetCameraHome(driver);
  await driver.tapSelector('[data-testid="btn-menu"]');
  await driver.waitVisible('[data-testid="menu-body"]');
  await driver.evaluate(`(window.__chimebound.app.ui.openPanel('settings'), 1)`);
  await driver.waitVisible('[data-testid="settings-body"]');
  await driver.tapSelector('[data-testid="toggle-swipeDraw"]');
  const swipeOn = await driver.evaluate(`window.__chimebound.app.storage.getSwipeDraw()`);
  const hapticsRow = await driver.evaluate(`!!document.querySelector('[data-testid="toggle-haptics"]')`);
  addCheck(suite, 'settings: Swipe to draw toggles on, Haptics is hidden on the web', swipeOn === true && hapticsRow === false, { swipeOn, hapticsRow });
  await driver.evaluate(`(window.__chimebound.app.ui.closePanel(), 1)`);
  await sleep(350);
  await swipe(run.path);
  const drawn = { marks: await runMarks(), atHome: await driver.evaluate('window.__chimebound.app._isAtHome()') };
  addCheck(suite, 'swipe draws every side along its path without moving the board', drawn.marks.every((m) => m === MARK_LINE) && drawn.atHome === true, drawn);
  await swipe(run.path);
  const erased = await runMarks();
  addCheck(suite, 'swipe that starts on a line erases the run', erased.every((m) => m === MARK_EMPTY), { erased });
  await driver.evaluate(`(window.__chimebound.app.storage.setSwipeDraw(false), 1)`);

  const mobileShot = await driver.captureScreenshot('mobile-portrait.png');
  addCheck(suite, 'screenshot mobile-portrait.png captured (390x844 @2x = 780x1688) & non-blank', mobileShot.bytes > 1000 && mobileShot.stats && mobileShot.stats.nonBlank !== false && mobileShot.stats.width === 780 && mobileShot.stats.height === 1688, mobileShot.stats);

  checkNoErrors(driver, suite, errMark, 'mobile/touch: no console.error/pageerror');
  checkOffline(driver, suite, netMark, { label: 'mobile/touch: zero http:// or https:// requests on file:// page' });
  suite.summary = { spacing: +Number(spacing).toFixed(2), edgeTap, edgeHold, screenshot: mobileShot.name };
}

// ---------------------------------------------------------------------------
// Suite 6: Size & Performance Metrics
// ---------------------------------------------------------------------------

async function suiteMetrics(driver, suite, ctx) {
  driver.phase = 'metrics';
  // Restore desktop viewport for performance measurements
  await driver.setViewport(1280, 800, { mobile: false, dsf: 1, touch: false });
  await sleep(250);
  const viewport = await driver.evaluate(`({ innerWidth: window.innerWidth, innerHeight: window.innerHeight })`);

  // ---- HTML & WASM sizes ----
  const htmlBuf = fs.readFileSync(ctx.targetHtml);
  const htmlGzip = zlib.gzipSync(htmlBuf);
  const html = { path: ctx.targetHtml, rawBytes: htmlBuf.length, gzipBytes: htmlGzip.length, rawLabel: formatBytes(htmlBuf.length), gzipLabel: formatBytes(htmlGzip.length) };

  let diskWasm = null;
  const wasmCandidates = [
    path.join(WEB_DIR, 'build', 'chimebound_core.wasm'),
    path.join(path.dirname(ctx.targetHtml), 'chimebound_core.wasm'),
  ];
  for (const p of wasmCandidates) {
    try {
      const st = fs.statSync(p);
      if (st.isFile() && st.size > 0) {
        const buf = fs.readFileSync(p);
        const gz = zlib.gzipSync(buf);
        diskWasm = { path: p, rawBytes: buf.length, gzipBytes: gz.length };
        break;
      }
    } catch { /* continue */ }
  }
  let embeddedWasm = null;
  try {
    const b64 = await driver.evaluate(`(window.__CHIMEBOUND_ASSETS__ && typeof window.__CHIMEBOUND_ASSETS__.wasm === 'string') ? window.__CHIMEBOUND_ASSETS__.wasm : ''`, { timeoutMs: 20000 });
    if (b64 && b64.length > 0) {
      const buf = Buffer.from(b64, 'base64');
      const gz = zlib.gzipSync(buf);
      embeddedWasm = { rawBytes: buf.length, gzipBytes: gz.length, base64Bytes: b64.length };
    } else {
      embeddedWasm = { rawBytes: 0, gzipBytes: 0, note: 'window.__CHIMEBOUND_ASSETS__.wasm is empty/missing in target HTML' };
    }
  } catch (err) {
    embeddedWasm = { rawBytes: null, gzipBytes: null, error: String(err) };
  }
  const wasmPrimary = embeddedWasm && embeddedWasm.rawBytes > 0 ? {
    source: 'embedded in standalone HTML (window.__CHIMEBOUND_ASSETS__.wasm)',
    rawBytes: embeddedWasm.rawBytes,
    gzipBytes: embeddedWasm.gzipBytes,
    rawLabel: formatBytes(embeddedWasm.rawBytes),
    gzipLabel: formatBytes(embeddedWasm.gzipBytes),
  } : diskWasm ? {
    source: `disk file ${diskWasm.path}`,
    rawBytes: diskWasm.rawBytes,
    gzipBytes: diskWasm.gzipBytes,
    rawLabel: formatBytes(diskWasm.rawBytes),
    gzipLabel: formatBytes(diskWasm.gzipBytes),
  } : {
    source: 'unavailable',
    rawBytes: 0,
    gzipBytes: 0,
    note: 'No embedded WASM and no web/build/chimebound_core.wasm found',
  };
  addCheck(suite, 'standalone HTML & WASM sizes measured', html.rawBytes > 0 && (wasmPrimary.rawBytes > 0 || !!wasmPrimary.note), { html: { raw: html.rawLabel, gzip: html.gzipLabel }, wasm: wasmPrimary });
  addCheck(suite, 'embedded WASM present in standalone HTML', !!(embeddedWasm && embeddedWasm.rawBytes > 0), embeddedWasm);

  // ---- Average RAF frame render time ----
  const perf = await driver.evalFn(async () => {
    const app = window.__chimebound.app;
    const renderer = app.renderer;
    const orig = renderer.render.bind(renderer);
    const times = [];
    let recording = true;
    let frames = 0;
    let firstRaf = 0;
    let lastRaf = 0;
    renderer.render = (state) => {
      const t0 = performance.now();
      const out = orig(state);
      const dt = performance.now() - t0;
      if (recording) times.push(dt);
      return out;
    };
    await new Promise((resolve) => {
      const step = (now) => {
        if (!frames) firstRaf = now;
        lastRaf = now;
        frames++;
        if (recording) app.requestRender();
        if (frames < 100) requestAnimationFrame(step);
        else {
          recording = false;
          renderer.render = orig;
          resolve();
        }
      };
      app.requestRender();
      requestAnimationFrame(step);
    });
    const n = times.length || 1;
    const sorted = [...times].sort((a, b) => a - b);
    const sum = times.reduce((a, b) => a + b, 0);
    return {
      samples: times.length,
      rafFrames: frames,
      avgFrameRenderMs: +(sum / n).toFixed(3),
      p95FrameRenderMs: +(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0).toFixed(3),
      minFrameRenderMs: +(sorted[0] || 0).toFixed(3),
      maxFrameRenderMs: +(sorted[sorted.length - 1] || 0).toFixed(3),
      avgRafIntervalMs: frames > 1 ? +((lastRaf - firstRaf) / (frames - 1)).toFixed(3) : 0,
    };
  });
  addCheck(suite, 'RAF frame render timing measured (~100 frames)', perf.samples >= 50 && perf.avgFrameRenderMs >= 0 && perf.avgFrameRenderMs < 100, perf);

  // ---- core.generate benchmark across Small / Medium / Large / Huge ----
  let bench = [];
  try {
    bench = await driver.evaluate(`(async () => {
      const app = window.__chimebound.app;
      const core = app.core;
      const names = ['Small', 'Medium', 'Large', 'Huge'];
      const out = [];
      for (let size = 0; size < 4; size++) {
        const iterations = size >= 2 ? 2 : 3;
        const warm = core.generate({
          pattern: 0, variant: 0, size, rule: 0, difficulty: 0,
          seed: 1000003n + BigInt(size) * 10000n,
          original: false, scene: 0, style: 0, afterHours: true, opening: false,
        });
        const times = [];
        let info = { eCount: warm.eCount, fCount: warm.fCount, vCount: warm.vCount, typical: warm.typical != null ? warm.typical : null };
        for (let i = 0; i < iterations; i++) {
          const t0 = performance.now();
          const board = core.generate({
            pattern: 0, variant: 0, size, rule: 0, difficulty: 0,
            seed: 1000007n + BigInt(size) * 10000n + BigInt(i),
            original: false, scene: 0, style: 0, afterHours: true, opening: false,
          });
          const dt = performance.now() - t0;
          times.push(dt);
          info = { eCount: board.eCount, fCount: board.fCount, vCount: board.vCount, typical: board.typical != null ? board.typical : null };
        }
        const sum = times.reduce((a, b) => a + b, 0);
        out.push({
          size,
          name: names[size],
          iterations,
          avgMs: +(sum / times.length).toFixed(3),
          minMs: +Math.min(...times).toFixed(3),
          maxMs: +Math.max(...times).toFixed(3),
          timesMs: times.map((t) => +t.toFixed(3)),
          ...info,
        });
      }
      return out;
    })()`, { timeoutMs: 180000 });
  } catch (err) {
    addCheck(suite, 'core.generate benchmark completed for Small/Medium/Large/Huge', false, String(err));
  }
  if (Array.isArray(bench) && bench.length === 4) {
    const allOk = bench.every((b, i) => b.size === i && Number.isFinite(b.avgMs) && b.avgMs >= 0 && b.eCount > 0);
    addCheck(suite, 'core.generate benchmark completed for Small/Medium/Large/Huge', allOk, bench);
  }

  // The generation benchmark leaves a Huge puzzle in the core. Solve it in
  // memory, then compare the same celebration frame with and without caching.
  const layer = await driver.evalFn(() => {
    const app = window.__chimebound.app;
    const { core, renderer, canvas } = app;
    const marks = Array.from(core.getBoardView().eSolution, v => v === 1 ? 1 : 0);
    core.loadMarks(marks, [], 0, 0);
    const board = core.getBoardView();
    const score = core.getMusicScore();
    const state = {
      board, score, scene: 0, complete: true, settings: { motion: true },
      finish: { elapsedMs: 1000, timeMs: 820, resolutionMs: score.resolutionMs },
    };
    const pixels = () => renderer.ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    renderer.render(state);
    const reference = pixels();
    state.reuseSolvedBoard = true;
    renderer.render(state);
    const first = renderer._solved;
    renderer.render(state);
    const reused = !!first && first === renderer._solved;
    const actual = pixels();
    let delta = 0;
    for (let i = 0; i < actual.length; i++) delta += Math.abs(actual[i] - reference[i]);
    state.reuseSolvedBoard = false;
    renderer.render(state);
    return { won: !!board.won, reused, released: !renderer._solved, meanDelta: delta / actual.length };
  });
  // Alpha compositing the transparent board can round individual channels differently.
  addCheck(suite, 'large celebration reuses and releases the solved board with matching pixels',
    layer.won && layer.reused && layer.released && layer.meanDelta < 1, layer);

  suite.viewport = viewport;
  suite.metrics = {
    html,
    wasm: wasmPrimary,
    wasmDisk: diskWasm,
    wasmEmbedded: embeddedWasm,
    bootMs: ctx.bootMs,
    performance: perf,
    generateBenchmarks: bench,
  };
  ctx.metrics = suite.metrics;
}

// ---------------------------------------------------------------------------
// Smoke mode: proves Chrome + CDP + mouse/right-click/wheel/keyboard/touch/audio
// ---------------------------------------------------------------------------

const SMOKE_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>smoke</title></head>
<body style="margin:0;background:#102030;color:#fff;font:16px sans-serif">
<div id="hit" style="position:fixed;inset:0;display:grid;place-items:center;background:linear-gradient(135deg,#102030 0%,#3060a0 50%,#e0b060 100%)">CDP smoke target</div>
<script>
window.__smoke = { log: [], clicks: 0 };
const el = document.getElementById('hit');
el.addEventListener('click', () => { window.__smoke.clicks++; });
for (const ev of ['pointerdown','pointerup','pointermove','wheel','contextmenu','touchstart','touchend','mousedown','mouseup']) {
  el.addEventListener(ev, (e) => {
    if (e.type === 'pointermove' || e.type === 'mousemove') {
      if (window.__smoke.log.filter(x => x.ev === e.type).length > 20) return;
    }
    window.__smoke.log.push({
      ev, pointerType: e.pointerType || null, button: e.button, key: e.key || null, ctrl: !!e.ctrlKey,
      deltaY: e.deltaY != null ? e.deltaY : null, x: Math.round(e.clientX || 0), y: Math.round(e.clientY || 0),
    });
  }, { passive: false });
}
window.addEventListener('keydown', (e) => {
  window.__smoke.log.push({ ev: 'keydown', pointerType: null, button: e.button, key: e.key, ctrl: !!e.ctrlKey, deltaY: null, x: 0, y: 0 });
});
el.addEventListener('contextmenu', (e) => e.preventDefault());
window.__smoke.audio = async () => {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  g.gain.value = 0.2;
  osc.frequency.value = 440;
  osc.connect(g); g.connect(an); an.connect(ctx.destination);
  osc.start();
  const buf = new Float32Array(an.fftSize);
  let peak = 0;
  let t0 = ctx.currentTime;
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 40));
    an.getFloatTimeDomainData(buf);
    let s = 0;
    for (let j = 0; j < buf.length; j++) s += buf[j] * buf[j];
    peak = Math.max(peak, Math.sqrt(s / buf.length));
  }
  const elapsed = ctx.currentTime - t0;
  const state = ctx.state;
  osc.stop();
  await ctx.close();
  return { state, peak, elapsed };
};
</script></body></html>`;

async function runSmoke() {
  console.log(`[smoke] launching Chrome: ${CHROME}`);
  const chromeInfo = await launchChrome();
  let driver = null;
  const result = { smoke: true, chromeVersion: null, checks: [] };
  const check = (name, pass, detail) => {
    result.checks.push({ name, pass: !!pass, detail });
    console.log(`[smoke] ${pass ? 'PASS' : 'FAIL'} ${name}${!pass && detail !== undefined ? ' :: ' + truncate(detail) : ''}`);
  };
  try {
    const cdp = new CDP(chromeInfo.wsUrl);
    await cdp.connect();
    const version = await cdp.send('Browser.getVersion');
    result.chromeVersion = version.product;
    result.userAgent = version.userAgent;
    result.protocolVersion = version.protocolVersion;
    check('native WebSocket + CDP handshake', true, { browser: version.product, protocolVersion: version.protocolVersion });

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const outDir = fs.mkdtempSync(path.join('/tmp', 'chimebound-qa-smoke-'));
    driver = new BrowserDriver({ cdp, sessionId, targetId, outDir, chromeInfo });
    driver._wireEvents();
    await driver._initPage();
    check('CDP page session + Page/Runtime/Network/Log enabled', true, { sessionId: sessionId.slice(0, 8) + '…' });

    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(SMOKE_HTML)}`;
    const loadPromise = driver.waitForEvent('Page.loadEventFired', 15000);
    await driver.send('Page.navigate', { url: dataUrl });
    await loadPromise;
    await sleep(100);
    const evalResult = await driver.evaluate('1 + 1');
    check('Runtime.evaluate works', evalResult === 2, { result: evalResult });

    // Mouse
    await driver.mouseMove(200, 150);
    await driver.mouseClick(200, 150, { button: 'left', move: false });
    await driver.mouseClick(210, 160, { button: 'right' });
    await driver.mouseWheel(220, 170, -120);
    await sleep(120);
    // Keyboard Ctrl+Z
    await driver.pressKey('z', { code: 'KeyZ', vk: 90, modifiers: 2 });
    await sleep(80);
    const log1 = await driver.evaluate(`window.__smoke.log`);
    const types1 = log1.map((l) => l.ev);
    check('mouse move/left click/right click/contextmenu/wheel events delivered', types1.includes('pointermove') && log1.some((l) => l.ev === 'pointerdown' && l.button === 0) && log1.some((l) => l.ev === 'pointerdown' && l.button === 2) && log1.some((l) => l.ev === 'pointerup' && l.button === 2) && types1.includes('wheel') && log1.some((l) => l.ev === 'wheel' && l.deltaY === -120), { types: types1.slice(0, 30) });
    check('keyboard Ctrl+Z delivered with key/ctrl', log1.some((l) => l.ev === 'keydown' && l.key === 'z' && l.ctrl === true), log1.filter((l) => l.ev === 'keydown'));

    // Touch after emulation
    await driver.setViewport(390, 844, { mobile: true, dsf: 2, touch: true });
    await sleep(100);
    await driver.evaluate(`window.__smoke.clicks = 0`);
    await driver.touchTap(120, 200);
    await sleep(80);
    await driver.touchStart(140, 220, 1);
    await sleep(440);
    await driver.touchEnd();
    await sleep(100);
    const log2 = await driver.evaluate(`window.__smoke.log`);
    const smokeClicks = await driver.evaluate(`window.__smoke.clicks`);
    check('touch tap and long-press dispatched as touch pointer events + tap synthesizes click', log2.some((l) => l.ev === 'pointerdown' && l.pointerType === 'touch') && log2.some((l) => l.ev === 'touchstart') && log2.some((l) => l.ev === 'touchend') && smokeClicks >= 1, { clicks: smokeClicks, touchEvents: log2.filter((l) => String(l.ev).startsWith('touch') || l.pointerType === 'touch').slice(-12) });

    // Sound in headless (autoplay flag)
    const audioRes = await driver.evaluate(`window.__smoke.audio()`, { timeoutMs: 15000 });
    check('headless Web Audio renders non-silent signal (analyser RMS > 0)', audioRes && audioRes.peak > 0 && audioRes.elapsed > 0, audioRes);

    // Screenshot
    const res = await driver.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const buf = Buffer.from(res.data, 'base64');
    const stats = pngStats(buf);
    check('Page.captureScreenshot PNG non-blank', buf.length > 500 && stats.width === 780 && stats.height === 1688 && stats.nonBlank, { bytes: buf.length, ...stats });

    fs.rmSync(outDir, { recursive: true, force: true });
    result.pass = result.checks.every((c) => c.pass);
  } catch (err) {
    result.error = err && err.stack ? err.stack : String(err);
    result.pass = false;
    console.error('[smoke] error:', result.error);
  } finally {
    try { await driver?.close(); } catch { /* ignore */ }
    await cleanupChrome();
  }
  console.log(JSON.stringify(result, null, 2));
  return result.pass;
}

// ---------------------------------------------------------------------------
// Main QA runner
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Usage: node web/tools/qa-browser.mjs [target.html] [--out-dir <dir>] [--report <file>] [--smoke]

  target.html   Standalone HTML to test (default: web/dist/chimebound.html)
  --out-dir     Screenshot output directory (default: web/build/qa-screenshots)
  --report      JSON report path (default: web/build/qa-report.json)
  --smoke       Run Chrome/CDP/pointer/audio self-test against a tiny data: page`);
    process.exit(0);
  }
  if (opts.smoke) {
    const ok = await runSmoke();
    process.exitCode = ok ? 0 : 1;
    return;
  }

  if (!fs.existsSync(opts.target)) {
    console.error(`Target HTML not found: ${opts.target}`);
    console.error('Build it first with: node web/tools/bundle.mjs');
    process.exitCode = 2;
    return;
  }
  fs.mkdirSync(opts.outDir, { recursive: true });
  fs.mkdirSync(path.dirname(opts.report), { recursive: true });

  const ctx = {
    targetHtml: opts.target,
    fileUrl: pathToFileURL(opts.target).href,
    outDir: opts.outDir,
    reportPath: opts.report,
    bootMs: null,
    metrics: null,
  };

  const startedAt = new Date().toISOString();
  const runStart = Date.now();
  let chromeInfo = null;
  let driver = null;
  const suites = {};
  let fatal = null;

  try {
    chromeInfo = await launchChrome();
    console.log(`[qa] Chrome launched (pid ${chromeInfo.proc.pid}, port ${chromeInfo.port}, user-data-dir ${chromeInfo.userDataDir})`);
    driver = await BrowserDriver.create({ outDir: opts.outDir, chromeInfo: chromeInfo });
    console.log(`[qa] target: ${opts.target}`);
    console.log(`[qa] file URL: ${ctx.fileUrl}`);
    console.log(`[qa] out-dir: ${opts.outDir}`);
    console.log(`[qa] report: ${ctx.reportPath}`);

    async function runSuite(name, fn) {
      const suite = {
        name,
        pass: false,
        startedAt: new Date().toISOString(),
        durationMs: 0,
        checks: [],
        error: null,
      };
      console.log(`\n=== Suite: ${name} ===`);
      driver.phase = name;
      const t0 = Date.now();
      try {
        await fn(suite);
      } catch (err) {
        suite.error = err && err.stack ? String(err.stack).split('\n').slice(0, 5).join(' | ') : String(err);
        console.error(`  [SUITE ERROR] ${suite.error}`);
      }
      suite.durationMs = Date.now() - t0;
      suite.pass = !suite.error && suite.checks.length > 0 && suite.checks.every((c) => c.pass);
      suite.passedChecks = suite.checks.filter((c) => c.pass).length;
      suite.totalChecks = suite.checks.length;
      suites[name] = suite;
      console.log(`=== ${name}: ${suite.pass ? 'PASS' : 'FAIL'} (${suite.passedChecks}/${suite.totalChecks} checks, ${suite.durationMs}ms) ===`);
      return suite;
    }

    await runSuite('offlineBoot', (s) => suiteOfflineBoot(driver, s, ctx));
    await runSuite('desktopGameplay', (s) => suiteDesktopGameplay(driver, s));
    await runSuite('menuGallerySettingsDaily', (s) => suiteMenuGallerySettingsDaily(driver, s));
    await runSuite('persistence', (s) => suitePersistence(driver, s, ctx));
    await runSuite('mobileTouch', (s) => suiteMobileTouch(driver, s));
    await runSuite('metrics', (s) => suiteMetrics(driver, s, ctx));

    // Capture final Chrome stderr tail for diagnostics (not part of pass/fail)
    ctx.chromeStderrTail = chromeInfo.stderr().split('\n').slice(-6).join('\n');
  } catch (err) {
    fatal = err && err.stack ? String(err.stack) : String(err);
    console.error('[qa] FATAL:', fatal);
  } finally {
    try { await driver?.close(); } catch { /* ignore */ }
    await cleanupChrome();
  }

  const suiteList = Object.values(suites);
  const allChecks = suiteList.flatMap((s) => s.checks.map((c) => ({ suite: s.name, ...c })));
  const failures = allChecks.filter((c) => !c.pass);
  const report = {
    generatedAt: new Date().toISOString(),
    tool: 'web/tools/qa-browser.mjs',
    node: process.version,
    chrome: chromeInfo ? { product: 'Google Chrome', executable: CHROME, port: chromeInfo.port } : null,
    target: ctx.targetHtml,
    fileUrl: ctx.fileUrl,
    outDir: opts.outDir,
    reportPath: opts.reportPath,
    durationMs: Date.now() - runStart,
    startedAt,
    pass: !fatal && suiteList.length > 0 && suiteList.every((s) => s.pass) && failures.length === 0,
    summary: {
      suites: suiteList.length,
      suitesPassed: suiteList.filter((s) => s.pass).length,
      checks: allChecks.length,
      checksPassed: allChecks.filter((c) => c.pass).length,
      checksFailed: failures.length,
    },
    failures: failures.map((f) => ({ suite: f.suite, check: f.name, detail: f.detail })),
    suites,
    persistence: suites.persistence?.persistence || null,
    metrics: ctx.metrics || null,
    bootMs: ctx.bootMs,
    screenshots: driver ? driver.screenshots : [],
    fatal: fatal || null,
  };

  try {
    fs.writeFileSync(ctx.reportPath, JSON.stringify(report, null, 2));
  } catch (err) {
    console.error(`[qa] Failed to write report ${ctx.reportPath}: ${err.message}`);
  }

  // ---- stdout summary ----
  console.log('\n================ CHIMEBOUND BROWSER QA SUMMARY ================');
  for (const s of suiteList) {
    console.log(`${s.pass ? 'PASS' : 'FAIL'}  ${s.name.padEnd(28)} ${String(s.passedChecks ?? 0).padStart(3)}/${String(s.totalChecks ?? 0).padEnd(3)} checks  ${s.durationMs}ms${s.error ? '  (suite error)' : ''}`);
  }
  if (failures.length) {
    console.log('\nFailures:');
    for (const f of failures.slice(0, 40)) {
      console.log(`  - [${f.suite}] ${f.name}: ${truncate(f.detail, 400)}`);
    }
    if (failures.length > 40) console.log(`  … and ${failures.length - 40} more`);
  }
  console.log('\nKey metrics:');
  console.log(`  Boot to ready: ${ctx.bootMs != null ? ctx.bootMs + ' ms' : 'n/a'}`);
  if (ctx.metrics) {
    const m = ctx.metrics;
    console.log(`  Standalone HTML: raw ${m.html.rawLabel} (${m.html.rawBytes} B), gzip ${m.html.gzipLabel} (${m.html.gzipBytes} B)`);
    console.log(`  WASM: raw ${m.wasm.rawLabel || '0 B'} (${m.wasm.rawBytes ?? 'n/a'} B), gzip ${m.wasm.gzipLabel || '0 B'} (${m.wasm.gzipBytes ?? 'n/a'} B) [${m.wasm.source}]`);
    if (m.performance) console.log(`  RAF render: avg ${m.performance.avgFrameRenderMs} ms, p95 ${m.performance.p95FrameRenderMs} ms over ${m.performance.samples} frames (avg RAF interval ${m.performance.avgRafIntervalMs} ms)`);
    if (m.generateBenchmarks?.length) {
      console.log(`  core.generate: ${m.generateBenchmarks.map((b) => `${b.name} ${b.avgMs}ms (${b.eCount} edges)`).join(' | ')}`);
    }
  }
  if (report.persistence) {
    console.log(`  Persistence: file:// ${report.persistence.file.pass ? 'PASS' : 'FAIL'}, 127.0.0.1 server ${report.persistence.localServer.pass ? 'PASS' : 'FAIL'}`);
  }
  console.log(`  Screenshots (${report.screenshots.length}):`);
  for (const sc of report.screenshots) {
    console.log(`    - ${sc.name}: ${formatBytes(sc.bytes)} @ ${sc.path}`);
  }
  console.log(`\nReport: ${ctx.reportPath}`);
  console.log(`Overall: ${report.pass ? 'PASS' : 'FAIL'} (${report.summary.checksPassed}/${report.summary.checks} checks across ${report.summary.suites} suites, ${(report.durationMs / 1000).toFixed(1)}s)`);
  console.log('==============================================================');

  process.exitCode = report.pass ? 0 : 1;
}

main().catch(async (err) => {
  console.error('[qa] Unhandled error:', err);
  await cleanupChrome();
  process.exitCode = 1;
});

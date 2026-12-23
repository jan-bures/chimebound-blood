#!/usr/bin/env node
// Focused real-browser Web Audio playback fidelity verifier.
//
// Loads web/dist/chimebound.html directly via file:// in headless Chrome (CDP),
// hooks AudioContext.prototype.createBufferSource / createGain / connect / start /
// stop / setValueCurveAtTime BEFORE page load, and asserts that actual browser
// Web Audio scheduling matches Java golden-fixtures.json note-for-note across:
//   - Real edge clicks (solution LINE, LINE->X, X->EMPTY, unused edge, rapid tap)
//   - Full Level 1 completion finish + Replay through finishEnd (Upbeat & Relaxed)
//   - Rainy Quarter After hours vs Upright (opening chord preview, Settings preview,
//     Upbeat & Relaxed finishes + BRUSH percussion through finishEnd)
//   - Sunlit Cove (THUMP+SHAKER) & Ember Canyon (THUMP+CHUCK) percussion finishes
//   - Grouped 604-edge board (64 groups, multi-instrument layering, <=30s Upbeat cap)
//   - Solved-board pluck stopping finish and sounding the edge's exact chord

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '..');
const HTML_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.join(WEB_DIR, 'dist', 'chimebound.html');
const FIXTURES_PATH = process.argv[3] ? path.resolve(process.argv[3]) : path.join(WEB_DIR, 'fixtures', 'golden-fixtures.json');
const REPORT_PATH = path.join(WEB_DIR, 'build', 'playback-fidelity-report.json');

const VOICES = [
  'harp', 'flute', 'celesta', 'pizz', 'strings', 'marimba',
  'electric', 'synth', 'reef', 'banjo', 'piano', 'swell',
];
const ANCHORS = [40, 48, 55, 62, 69, 76];
const INSTRUMENT_TAIL_MS = [250, 85, 420, 175, 145, 100, 285, 145, 360, 175, 250, 300];

const fixtures = JSON.parse(fs.readFileSync(FIXTURES_PATH, 'utf8'));
const compById = new Map(fixtures.music.compositions.map((c) => [c.compositionId, c]));
const puzzleById = new Map(fixtures.puzzles.map((p) => [p.id, p]));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function anchorForMidi(midi) {
  let i = 0;
  while (i + 1 < ANCHORS.length && 2 * midi > ANCHORS[i] + ANCHORS[i + 1]) i++;
  return ANCHORS[i];
}

function ratioForMidi(midi, anchor) {
  return Math.pow(2, (midi - anchor) / 12);
}

function combineUnisonsExpected(notes) {
  if (notes.length <= 16) return notes;
  const out = [];
  for (const n of notes) {
    let found = null;
    for (const o of out) {
      if (o.midi === n.midi && o.instrument === n.instrument && o.holdMs === n.holdMs) {
        found = o;
        break;
      }
    }
    if (!found) {
      out.push({ ...n });
    } else {
      const g = found.gain + n.gain;
      found.pan = g > 0 ? (found.gain * found.pan + n.gain * n.pan) / g : found.pan;
      found.gain = g;
    }
  }
  return out;
}

// Injected before page boot to observe real Web Audio API scheduling directly.
const WEBAUDIO_SPY_SCRIPT = `(() => {
  const spy = {
    started: [],
    clear() { this.started.length = 0; },
    mark() { return this.started.length; },
    slice(from) { return this.started.slice(from); },
  };
  window.__webaudioSpy = spy;

  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;

  const gainMeta = new WeakMap();
  const origCreateGain = AC.prototype.createGain;
  AC.prototype.createGain = function() {
    const g = origCreateGain.apply(this, arguments);
    const meta = { initialValue: 1, curves: [], setCalls: [] };
    gainMeta.set(g, meta);
    const origCurve = g.gain.setValueCurveAtTime;
    g.gain.setValueCurveAtTime = function(values, startTime, duration) {
      meta.curves.push({ startTime, duration, first: values[0], last: values[values.length - 1] });
      return origCurve.apply(this, arguments);
    };
    const origSetVal = g.gain.setValueAtTime;
    g.gain.setValueAtTime = function(val, t) {
      meta.setCalls.push({ val, t });
      return origSetVal.apply(this, arguments);
    };
    return g;
  };

  const srcMeta = new WeakMap();
  const origCreateBufSrc = AC.prototype.createBufferSource;
  AC.prototype.createBufferSource = function() {
    const src = origCreateBufSrc.apply(this, arguments);
    srcMeta.set(src, { ctx: this, connectedGains: [], startedAt: null, stoppedAt: null });
    return src;
  };

  const origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(dest) {
    const sm = srcMeta.get(this);
    if (sm && gainMeta.has(dest)) {
      sm.connectedGains.push(dest);
    }
    return origConnect.apply(this, arguments);
  };

  const origStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(when, offset, duration) {
    const sm = srcMeta.get(this);
    if (sm && !this.loop) {
      const ctxTime = sm.ctx.currentTime;
      const t0 = typeof when === 'number' ? when : ctxTime;
      const audio = window.__chimebound && window.__chimebound.app && window.__chimebound.app.audio;
      let bufferKey = 'unknown';
      let bufferKind = 'unknown';
      if (audio && this.buffer) {
        if (audio._voiceBuffers) {
          const idx = audio._voiceBuffers.indexOf(this.buffer);
          if (idx >= 0) {
            const v = Math.floor(idx / 6);
            const a = idx % 6;
            const voices = ['harp','flute','celesta','pizz','strings','marimba','electric','synth','reef','banjo','piano','swell'];
            const anchors = [40,48,55,62,69,76];
            bufferKey = voices[v] + '_' + anchors[a];
            bufferKind = 'note';
          }
        }
        if (bufferKind === 'unknown' && audio._percussionBuffers) {
          for (const [k, b] of Object.entries(audio._percussionBuffers)) {
            if (b === this.buffer) {
              bufferKey = k;
              bufferKind = 'percussion';
              break;
            }
          }
        }
      }
      const gains = sm.connectedGains.map((g) => {
        const gm = gainMeta.get(g);
        return {
          value: g.gain.value,
          curves: gm ? gm.curves.slice() : [],
        };
      });
      const rec = {
        bufferKind,
        bufferKey,
        playbackRate: this.playbackRate.value,
        whenSec: t0,
        stopSec: null,
        bufferDuration: this.buffer ? this.buffer.duration : 0,
        sampleRate: this.buffer ? this.buffer.sampleRate : 0,
        leftGain: gains[0] ? gains[0].value : null,
        rightGain: gains[1] ? gains[1].value : (gains[0] ? gains[0].value : null),
        hasReleaseCurve: gains.some((g) => g.curves.length > 0),
        releaseCurveStartSec: gains[0] && gains[0].curves[0] ? gains[0].curves[0].startTime : null,
        releaseCurveDurSec: gains[0] && gains[0].curves[0] ? gains[0].curves[0].duration : null,
        _src: this,
      };
      sm.rec = rec;
      spy.started.push(rec);
    }
    return origStart.apply(this, arguments);
  };

  const origStop = AudioBufferSourceNode.prototype.stop;
  AudioBufferSourceNode.prototype.stop = function(when) {
    const sm = srcMeta.get(this);
    if (sm && sm.rec && typeof when === 'number') {
      sm.rec.stopSec = when;
    }
    return origStop.apply(this, arguments);
  };
})();`;

class CdpDriver {
  constructor() {
    this.proc = null;
    this.ws = null;
    this.dir = null;
    this.id = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.externalRequests = [];
  }

  async launch() {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-fidelity-'));
    this.proc = spawn(
      '/usr/bin/google-chrome',
      [
        '--headless=new',
        '--remote-debugging-port=0',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-gpu-sandbox',
        '--no-sandbox',
        '--allow-file-access-from-files',
        `--user-data-dir=${this.dir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let port = null;
    this.proc.stderr.on('data', (chunk) => {
      const m = String(chunk).match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m && !port) port = Number(m[1]);
    });
    for (let i = 0; i < 200 && !port; i++) await sleep(50);
    if (!port) throw new Error('Chrome failed to start CDP server');

    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page') || targets[0];
    this.ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params.exceptionDetails?.text || 'exception');
      } else if (msg.method === 'Network.requestWillBeSent') {
        const url = msg.params.request?.url || '';
        if (/^https?:\/\//i.test(url)) this.externalRequests.push(url);
      }
    };

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: WEBAUDIO_SPY_SCRIPT });
  }

  send(method, params = {}) {
    return new Promise((res, rej) => {
      const myId = this.id++;
      this.pending.set(myId, { res, rej });
      this.ws.send(JSON.stringify({ id: myId, method, params }));
    });
  }

  async evalVal(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`Eval error: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ''}`);
    }
    return r.result?.value;
  }

  async waitUntil(fn, timeoutMs = 20000, label = 'condition') {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = await fn();
      if (val) return val;
      await sleep(50);
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
  }

  async clickPoint(x, y, button = 'left') {
    const mask = button === 'right' ? 2 : 1;
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse',
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button, buttons: mask, clickCount: 1, pointerType: 'mouse',
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, pointerType: 'mouse',
    });
  }

  async clickSelector(sel) {
    const box = await this.evalVal(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    })()`);
    if (!box) throw new Error(`Selector not clickable: ${sel}`);
    await this.clickPoint(box.x, box.y, 'left');
  }

  async spyMark() {
    return this.evalVal(`window.__webaudioSpy.mark()`);
  }

  async spySince(mark) {
    return this.evalVal(`window.__webaudioSpy.slice(${mark}).map(({ _src, ...rest }) => rest)`);
  }

  async close() {
    try { this.ws?.close(); } catch {}
    try { this.proc?.kill('SIGTERM'); } catch {}
    if (this.dir) {
      try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch {}
    }
  }
}

const checks = [];
const observations = [];
function check(suite, name, pass, detail) {
  checks.push({ suite, name, pass: !!pass, detail: pass ? undefined : detail });
  const tag = pass ? 'PASS' : 'FAIL';
  console.log(`  [${tag}] ${suite} :: ${name}${pass ? '' : ' :: ' + JSON.stringify(detail)}`);
}

// Install an isolated read-only AnalyserNode directly on audio.finishBus (completely
// isolated from ambienceBus and tapBus) and a 25ms telemetry sampler.
async function installFinishBusProbe(driver) {
  return driver.evalVal(`(() => {
    const audio = window.__chimebound.app.audio;
    const ctx = audio.ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    audio.finishBus.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    function readFinishRms() {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      return Math.sqrt(sum / buf.length);
    }
    window.__finishProbe = {
      readFinishRms,
      active: null,
      start(meta) {
        this.stop();
        const state = {
          meta,
          bodyPeakRms: 0,
          finalNoteWindowPeakRms: 0,
          lateTailWindowPeakRms: 0,
          fadeTailPeakRms: 0,
          lastFadeSampleRms: 0,
          postEndRms: null,
          duckObserved: false,
          minAmbienceGain: 1,
          maxAmbienceGainDuringFinish: 0,
          samples: 0,
          timer: null,
        };
        const sample = () => {
          const rms = readFinishRms();
          const f = audio._finish;
          const posMs = f && ctx ? (ctx.currentTime - f.startTime) * 1000 : -1;
          const ambDucked = !!audio._amb.ducked;
          const ambGain = Number(audio._amb.gain) || 0;
          state.samples++;
          if (f && posMs >= 0) {
            if (ambDucked) state.duckObserved = true;
            if (ambGain < state.minAmbienceGain) state.minAmbienceGain = ambGain;
            if (ambGain > state.maxAmbienceGainDuringFinish) state.maxAmbienceGainDuringFinish = ambGain;
            if (posMs >= meta.startDelayMs && posMs <= meta.startDelayMs + meta.lastOnsetMs) {
              if (rms > state.bodyPeakRms) state.bodyPeakRms = rms;
            }
            if (posMs >= meta.startDelayMs + meta.lastOnsetMs && posMs <= meta.startDelayMs + meta.resolutionMs + 600) {
              if (rms > state.finalNoteWindowPeakRms) state.finalNoteWindowPeakRms = rms;
            }
            if (posMs >= meta.startDelayMs + meta.resolutionMs + 150 && posMs <= meta.totalDurationMs - 400) {
              if (rms > state.lateTailWindowPeakRms) state.lateTailWindowPeakRms = rms;
            }
            if (posMs >= meta.totalDurationMs - 350 && posMs <= meta.totalDurationMs) {
              if (rms > state.fadeTailPeakRms) state.fadeTailPeakRms = rms;
              state.lastFadeSampleRms = rms;
            }
          }
        };
        state.timer = setInterval(sample, 25);
        this.active = state;
      },
      stop() {
        if (this.active && this.active.timer) {
          clearInterval(this.active.timer);
          this.active.timer = null;
        }
      },
      snapshot() {
        const s = this.active;
        if (!s) return null;
        return {
          bodyPeakRms: s.bodyPeakRms,
          finalNoteWindowPeakRms: s.finalNoteWindowPeakRms,
          lateTailWindowPeakRms: s.lateTailWindowPeakRms,
          fadeTailPeakRms: s.fadeTailPeakRms,
          lastFadeSampleRms: s.lastFadeSampleRms,
          postEndRms: s.postEndRms,
          duckObserved: s.duckObserved,
          minAmbienceGain: s.minAmbienceGain,
          maxAmbienceGainDuringFinish: s.maxAmbienceGainDuringFinish,
          samples: s.samples,
        };
      },
    };
    return { installed: true, idleFinishBusRms: readFinishRms() };
  })()`);
}

async function runFullFinishCase(driver, suite, label, fixtureComp, triggerFn, prevToken) {
  const startDelayMs = 180;
  const releaseMs = 1500;
  const totalDurationMs = startDelayMs + fixtureComp.resolutionMs + releaseMs;
  const lastOnsetMs = fixtureComp.groups[fixtureComp.groups.length - 1].onsetMs;

  await driver.evalVal(`window.__finishProbe.start(${JSON.stringify({
    startDelayMs,
    lastOnsetMs,
    resolutionMs: fixtureComp.resolutionMs,
    totalDurationMs,
  })})`);

  const mark = await driver.spyMark();
  await triggerFn();

  const trace = await driver.waitUntil(async () => {
    const tr = await driver.evalVal(`(() => {
      const fs = window.__chimebound.app.audio.getPlaybackTrace().finishes;
      const last = fs[fs.length - 1];
      return last && last.token > ${prevToken} && last.completed ? last : null;
    })()`);
    return tr;
  }, totalDurationMs + 8000, `${label} finishEnd`);

  await sleep(100);
  const postEnd = await driver.evalVal(`(() => {
    window.__finishProbe.stop();
    const snap = window.__finishProbe.snapshot();
    snap.postEndRms = window.__finishProbe.readFinishRms();
    const d = window.__chimebound.app.audio.getDiagnostics();
    return { snap, finishPlaying: d.finishPlaying, ambienceDucked: d.ambienceDucked, ambienceGainAtEnd: d.ambienceGain };
  })()`);

  // Allow ambience fade-back to recover after finishEnd (~650ms)
  await sleep(650);
  const afterRestore = await driver.evalVal(`(() => {
    const d = window.__chimebound.app.audio.getDiagnostics();
    return { ambienceDucked: d.ambienceDucked, ambienceGain: d.ambienceGain, finishBusRms: window.__finishProbe.readFinishRms() };
  })()`);

  const allNodes = await driver.spySince(mark);
  const finishNodes = allNodes.filter((n) => n.hasReleaseCurve === true || n.bufferKind === 'percussion');
  compareFinishAgainstFixture(suite, label, finishNodes, trace, fixtureComp, { requireCompleted: true });

  const s = postEnd.snap;
  const lastStep = trace.stepsFired[trace.stepsFired.length - 1] || null;
  const timingDeltaMs = (trace.completedAtMs ?? 0) - totalDurationMs;
  const lastStepExpectedMs = startDelayMs + lastOnsetMs;
  const lastStepDeltaMs = lastStep ? (lastStep.actualMs - lastStepExpectedMs) : null;

  check(suite, `${label}: isolated finishBus renders final chord & tail audio (no ambience leakage)`,
    s.bodyPeakRms > 1e-4 && s.finalNoteWindowPeakRms > 1e-4 && s.lateTailWindowPeakRms > 1e-5,
    { bodyPeakRms: s.bodyPeakRms, finalNoteWindowPeakRms: s.finalNoteWindowPeakRms, lateTailWindowPeakRms: s.lateTailWindowPeakRms });

  check(suite, `${label}: end-of-fade reaches silence on isolated finishBus & timing within ±150ms`,
    postEnd.snap.postEndRms < 1e-4 && afterRestore.finishBusRms < 1e-4 && Math.abs(timingDeltaMs) <= 150,
    { postEndRms: s.postEndRms, afterRestoreFinishRms: afterRestore.finishBusRms, timingDeltaMs, completedAtMs: trace.completedAtMs, expectedTotalMs: totalDurationMs });

  check(suite, `${label}: ambience ducks during finish and restores afterward`,
    s.duckObserved === true &&
    s.minAmbienceGain <= 0.055 &&
    postEnd.ambienceDucked === false &&
    afterRestore.ambienceDucked === false &&
    afterRestore.ambienceGain >= 0.085 &&
    afterRestore.ambienceGain > s.minAmbienceGain + 0.025,
    { duckObserved: s.duckObserved, minAmbGain: s.minAmbienceGain, ambGainAtEnd: postEnd.ambienceGainAtEnd, restoredAmbGain: afterRestore.ambienceGain });

  const obs = {
    case: label,
    compositionId: fixtureComp.compositionId,
    steps: trace.stepsFired.length,
    notes: finishNodes.filter((n) => n.bufferKind === 'note').length,
    percussion: finishNodes.filter((n) => n.bufferKind === 'percussion').length,
    expectedTotalMs: totalDurationMs,
    actualCompletedAtMs: trace.completedAtMs,
    timingDeltaMs,
    lastStepExpectedMs,
    lastStepActualMs: lastStep ? lastStep.actualMs : null,
    lastStepDeltaMs,
    bodyPeakRms: +s.bodyPeakRms.toFixed(6),
    finalNoteWindowPeakRms: +s.finalNoteWindowPeakRms.toFixed(6),
    lateTailWindowPeakRms: +s.lateTailWindowPeakRms.toFixed(6),
    postEndRms: +s.postEndRms.toFixed(6),
    minAmbienceGain: +s.minAmbienceGain.toFixed(5),
    restoredAmbienceGain: +afterRestore.ambienceGain.toFixed(5),
  };
  observations.push(obs);
  console.log(`  [OBS] ${label}: completed=${obs.actualCompletedAtMs}/${obs.expectedTotalMs}ms (dt=${obs.timingDeltaMs}ms) | finalRms=${obs.finalNoteWindowPeakRms} lateTailRms=${obs.lateTailWindowPeakRms} postEndRms=${obs.postEndRms} | amb=${obs.minAmbienceGain}->${obs.restoredAmbienceGain}`);
  return trace;
}

function approx(a, b, eps = 1e-3) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
}

function compareTapAgainstExpected(suite, label, actualNodes, expectedNotes, strength = 1.0) {
  check(suite, `${label}: scheduled Web Audio node count (${expectedNotes.length})`, actualNodes.length === expectedNotes.length, {
    actual: actualNodes.length, expected: expectedNotes.length, actualNodes,
  });
  if (actualNodes.length !== expectedNotes.length) return;
  let allMatch = true;
  let mismatch = null;
  for (let i = 0; i < expectedNotes.length; i++) {
    const a = actualNodes[i];
    const e = expectedNotes[i];
    const expAnchor = anchorForMidi(e.midi);
    const expKey = `${VOICES[e.instrument]}_${expAnchor}`;
    const expRatio = ratioForMidi(e.midi, expAnchor);
    const expGain = e.gain * strength;
    const expLeft = Math.max(0, expGain * (1 - 0.38 * e.pan));
    const expRight = Math.max(0, expGain * (1 + 0.38 * e.pan));
    const ok =
      a.bufferKind === 'note' &&
      a.bufferKey === expKey &&
      approx(a.playbackRate, expRatio, 1e-4) &&
      approx(a.leftGain, expLeft, 1e-3) &&
      approx(a.rightGain, expRight, 1e-3) &&
      a.hasReleaseCurve === false;
    if (!ok) {
      allMatch = false;
      mismatch = { index: i, actual: a, expected: { expKey, expRatio, expLeft, expRight, hasReleaseCurve: false } };
      break;
    }
  }
  check(suite, `${label}: exact voice/anchor/rate/stereo-gain/natural-ring`, allMatch, mismatch);
}

function compareFinishAgainstFixture(suite, label, actualNodes, finishTrace, fixtureComp, { requireCompleted = true } = {}) {
  const startDelayMs = 180;
  const releaseMs = 1500;
  const expectedNotes = [];
  for (const grp of fixtureComp.groups) {
    const combined = combineUnisonsExpected(grp.notes);
    for (const n of combined) {
      expectedNotes.push({
        step: grp.index,
        offsetMs: startDelayMs + grp.onsetMs,
        instrument: n.instrument,
        midi: n.midi,
        gain: n.gain,
        pan: n.pan,
        holdMs: n.holdMs,
      });
    }
  }
  const expectedPerc = (fixtureComp.percussion || []).map((p) => ({
    step: p.groupIndex,
    offsetMs: startDelayMs + p.onsetMs,
    accent: p.accent,
    gain: p.level,
  }));

  const actualNotes = actualNodes.filter((n) => n.bufferKind === 'note');
  const actualPerc = actualNodes.filter((n) => n.bufferKind === 'percussion');

  check(suite, `${label}: scheduled note count (${expectedNotes.length})`, actualNotes.length === expectedNotes.length, {
    actual: actualNotes.length, expected: expectedNotes.length,
  });
  check(suite, `${label}: scheduled percussion count (${expectedPerc.length})`, actualPerc.length === expectedPerc.length, {
    actual: actualPerc.length, expected: expectedPerc.length,
  });

  const baseSec = finishTrace.startTimeSec;
  let noteMismatch = null;
  if (actualNotes.length === expectedNotes.length) {
    for (let i = 0; i < expectedNotes.length; i++) {
      const a = actualNotes[i];
      const e = expectedNotes[i];
      const expAnchor = anchorForMidi(e.midi);
      const expKey = `${VOICES[e.instrument]}_${expAnchor}`;
      const expRatio = ratioForMidi(e.midi, expAnchor);
      const expLeft = Math.max(0, e.gain * (1 - 0.38 * e.pan));
      const expRight = Math.max(0, e.gain * (1 + 0.38 * e.pan));
      const actualOffsetMs = (a.whenSec - baseSec) * 1000;
      const actualHoldMs = a.releaseCurveStartSec != null ? (a.releaseCurveStartSec - a.whenSec) * 1000 : -1;
      const actualTailMs = a.releaseCurveDurSec != null ? a.releaseCurveDurSec * 1000 : -1;
      const expTailMs = INSTRUMENT_TAIL_MS[e.instrument];

      const ok =
        a.bufferKey === expKey &&
        approx(a.playbackRate, expRatio, 1e-4) &&
        approx(a.leftGain, expLeft, 1e-3) &&
        approx(a.rightGain, expRight, 1e-3) &&
        approx(actualOffsetMs, e.offsetMs, 2.0) &&
        a.hasReleaseCurve === true &&
        approx(actualHoldMs, e.holdMs, 2.0) &&
        approx(actualTailMs, expTailMs, 2.0);
      if (!ok) {
        noteMismatch = {
          index: i,
          step: e.step,
          actual: {
            bufferKey: a.bufferKey,
            playbackRate: a.playbackRate,
            leftGain: a.leftGain,
            rightGain: a.rightGain,
            actualOffsetMs,
            actualHoldMs,
            actualTailMs,
          },
          expected: {
            expKey,
            expRatio,
            expLeft,
            expRight,
            offsetMs: e.offsetMs,
            holdMs: e.holdMs,
            expTailMs,
          },
        };
        break;
      }
    }
  }
  check(suite, `${label}: every note matches Java voice/anchor/rate/gain/pan/onset/hold/tail`, noteMismatch === null, noteMismatch);

  let percMismatch = null;
  if (actualPerc.length === expectedPerc.length) {
    for (let i = 0; i < expectedPerc.length; i++) {
      const a = actualPerc[i];
      const e = expectedPerc[i];
      const actualOffsetMs = (a.whenSec - baseSec) * 1000;
      const ok =
        a.bufferKey === e.accent &&
        approx(a.leftGain, e.gain, 1e-3) &&
        approx(a.rightGain, e.gain, 1e-3) &&
        approx(actualOffsetMs, e.offsetMs, 2.0);
      if (!ok) {
        percMismatch = { index: i, actual: { bufferKey: a.bufferKey, leftGain: a.leftGain, actualOffsetMs }, expected: e };
        break;
      }
    }
  }
  check(suite, `${label}: every percussion hit matches Java accent/gain/timing`, percMismatch === null, percMismatch);

  check(suite, `${label}: resolutionMs (${fixtureComp.resolutionMs}) & totalDurationMs (${startDelayMs + fixtureComp.resolutionMs + releaseMs})`,
    finishTrace.resolutionMs === fixtureComp.resolutionMs &&
    finishTrace.totalDurationMs === startDelayMs + fixtureComp.resolutionMs + releaseMs,
    { actualRes: finishTrace.resolutionMs, expRes: fixtureComp.resolutionMs, actualTotal: finishTrace.totalDurationMs },
  );

  if (requireCompleted) {
    const expectedSteps = fixtureComp.groups.map((g) => g.index);
    const actualSteps = finishTrace.stepsFired.map((s) => s.step);
    const stepsExact =
      actualSteps.length === expectedSteps.length &&
      actualSteps.every((v, i) => v === expectedSteps[i]);
    check(suite, `${label}: all ${expectedSteps.length} onStep callbacks fired in order through finishEnd`,
      finishTrace.completed === true && stepsExact,
      { completed: finishTrace.completed, firedCount: actualSteps.length, expectedCount: expectedSteps.length, completedAtMs: finishTrace.completedAtMs },
    );
  }
}

async function main() {
  const driver = new CdpDriver();
  const startedAt = Date.now();
  try {
    await driver.launch();
    await driver.send('Page.navigate', { url: `file://${HTML_PATH}` });
    await driver.waitUntil(() => driver.evalVal(`!!(window.__chimebound && window.__chimebound.app && window.__chimebound.app.board)`), 15000, 'app ready');

    // Unlock Web Audio and wait until all 72 voice + 10 ambience buffers are decoded
    await driver.evalVal(`window.__chimebound.app.audio.unlock({ waitAll: true })`);
    await driver.evalVal(`window.__chimebound.app.audio.setAmbience(0)`);
    await sleep(400);
    const probeInfo = await installFinishBusProbe(driver);
    const audioInit = await driver.evalVal(`window.__chimebound.app.audio.getDiagnostics()`);
    check('setup', 'all 72 voice & 10 ambience buffers decoded on file://',
      audioInit.unlocked && audioInit.decodedVoices === 72 && audioInit.decodedAmbience === 10,
      audioInit);
    check('setup', 'isolated finishBus reads 0 RMS while ambience is active at 100%',
      probeInfo.installed && probeInfo.idleFinishBusRms === 0 && audioInit.ambienceGain > 0.05,
      { probeInfo, ambienceGain: audioInit.ambienceGain });

    // =========================================================================
    // SUITE 1: Real Edge Clicks vs Java edgeTapMap & Chimes (intro-5x5, Lantern Lake)
    // =========================================================================
    console.log('\n=== Suite 1: Real Edge Clicks vs Java Fixtures (intro-5x5, Lantern Lake) ===');
    const lakeUp = compById.get('intro-5x5/0/Upbeat/afterHours');
    const tapMapLake = new Map(lakeUp.edgeTapMap.map((e) => [e.edge, e]));

    // Pick a real editable solution edge (empty right now) and a real unused edge (empty right now)
    const testEdges = await driver.evalVal(`(() => {
      const b = window.__chimebound.app.board;
      let solEdge = -1, unusedEdge = -1;
      for (let e = 0; e < b.eCount; e++) {
        if (b.eStart[e] !== 0 || b.eMark[e] !== 0) continue;
        if (b.eSolution[e] === 1 && solEdge < 0) solEdge = e;
        if (b.eSolution[e] === 0 && unusedEdge < 0) unusedEdge = e;
      }
      return {
        solEdge,
        unusedEdge,
        solPt: window.__chimebound.getEdgeClientPoint(solEdge),
        unusedPt: window.__chimebound.getEdgeClientPoint(unusedEdge),
      };
    })()`);

    // Helper: compute expected Chimes.touch notes for a clean LINE tap (no tension/merge/firefly)
    function expectedLineTapNotes(entry) {
      const raw = entry.notes;
      return raw.map((n) => {
        const level = raw.length === 1 ? Math.max(0.35, n.gain) / n.gain : 1;
        return { instrument: n.instrument, midi: n.midi, gain: n.gain * level, pan: n.pan };
      });
    }

    // 1a. Click solution edge: EMPTY -> LINE (check if merge/tension triggered in Play!)
    await sleep(210);
    let m = await driver.spyMark();
    await driver.clickPoint(testEdges.solPt.x, testEdges.solPt.y, 'left');
    await sleep(80);
    let nodes = await driver.spySince(m);
    const solTapInfo = await driver.evalVal(`(() => {
      const ib = window.__chimebound.app.core.ibuf;
      return { flags: ib[29], mark: window.__chimebound.app.board.eMark[${testEdges.solEdge}] };
    })()`);
    const solEntry = tapMapLake.get(testEdges.solEdge);
    const expSolLine = expectedLineTapNotes(solEntry);
    if ((solTapInfo.flags & 4) !== 0) {
      // Merge bloom appended if this edge merged two paths
      const highest = Math.max(...solEntry.notes.map((n) => n.midi));
      expSolLine.push({ instrument: solEntry.notes[0].instrument, midi: Math.min(81, highest + 7), gain: 0.24, pan: solEntry.notes[0].pan });
    }
    compareTapAgainstExpected('edgeClicks', `solution edge ${testEdges.solEdge} EMPTY->LINE`, nodes, expSolLine, 1.0);

    // 1b. Click same edge: LINE -> CROSS (MARIMBA at lead.midi, gain 0.20, lead.pan)
    await sleep(210);
    m = await driver.spyMark();
    await driver.clickPoint(testEdges.solPt.x, testEdges.solPt.y, 'left');
    await sleep(80);
    nodes = await driver.spySince(m);
    compareTapAgainstExpected('edgeClicks', `solution edge ${testEdges.solEdge} LINE->CROSS`, nodes, [
      { instrument: 5, midi: solEntry.notes[0].midi, gain: 0.20, pan: solEntry.notes[0].pan },
    ], 1.0);

    // 1c. Click same edge: CROSS -> EMPTY (PIANO at lead.midi, gain 0.13, lead.pan)
    await sleep(210);
    m = await driver.spyMark();
    await driver.clickPoint(testEdges.solPt.x, testEdges.solPt.y, 'left');
    await sleep(80);
    nodes = await driver.spySince(m);
    compareTapAgainstExpected('edgeClicks', `solution edge ${testEdges.solEdge} CROSS->EMPTY`, nodes, [
      { instrument: 10, midi: solEntry.notes[0].midi, gain: 0.13, pan: solEntry.notes[0].pan },
    ], 1.0);

    // 1d. Click unused edge: EMPTY -> LINE (matches Java edgeTapMap for unused edge; check tension!)
    await sleep(210);
    m = await driver.spyMark();
    await driver.clickPoint(testEdges.unusedPt.x, testEdges.unusedPt.y, 'left');
    await sleep(80);
    nodes = await driver.spySince(m);
    const unusedTapInfo = await driver.evalVal(`(() => {
      const ib = window.__chimebound.app.core.ibuf;
      return { flags: ib[29], mark: window.__chimebound.app.board.eMark[${testEdges.unusedEdge}] };
    })()`);
    const unusedEntry = tapMapLake.get(testEdges.unusedEdge);
    let expUnusedLine;
    if ((unusedTapInfo.flags & 8) !== 0) {
      // Conflict/tension rule: MARIMBA max(40, lead-5) gain 0.22, then lead gain*0.38
      const lead0 = unusedEntry.notes[0];
      expUnusedLine = [
        { instrument: 5, midi: Math.max(40, lead0.midi - 5), gain: 0.22, pan: lead0.pan },
        { instrument: lead0.instrument, midi: lead0.midi, gain: lead0.gain * 0.38, pan: lead0.pan },
      ];
    } else {
      expUnusedLine = expectedLineTapNotes(unusedEntry);
    }
    compareTapAgainstExpected('edgeClicks', `unused edge ${testEdges.unusedEdge} EMPTY->LINE`, nodes, expUnusedLine, 1.0);

    // 1e. Rapid second click (<155ms) on unused edge (EMPTY->LINE then immediately LINE->CROSS) applies 0.68 rapid-tap damping
    await sleep(210);
    await driver.clickPoint(testEdges.unusedPt.x, testEdges.unusedPt.y, 'left'); // LINE -> CROSS
    await sleep(210);
    await driver.clickPoint(testEdges.unusedPt.x, testEdges.unusedPt.y, 'left'); // CROSS -> EMPTY
    await sleep(210);
    await driver.clickPoint(testEdges.unusedPt.x, testEdges.unusedPt.y, 'left'); // EMPTY -> LINE (t0)
    m = await driver.spyMark();
    await driver.clickPoint(testEdges.unusedPt.x, testEdges.unusedPt.y, 'left'); // LINE -> CROSS immediately (<155ms)
    await sleep(80);
    nodes = await driver.spySince(m);
    compareTapAgainstExpected('edgeClicks', `rapid tap (<155ms) applies 0.68 strength`, nodes, [
      { instrument: 5, midi: unusedEntry.notes[0].midi, gain: 0.20, pan: unusedEntry.notes[0].pan },
    ], 0.68);

    // Cleanly clear unused edge back to EMPTY (× -> EMPTY)
    await sleep(210);
    await driver.clickPoint(testEdges.unusedPt.x, testEdges.unusedPt.y, 'left');
    await sleep(60);

    // =========================================================================
    // SUITE 2: Real Solve + Finish + Replay THROUGH THE END (Lantern Lake Upbeat & Relaxed)
    // =========================================================================
    console.log('\n=== Suite 2: Full Solve, Finish & Replay Through End (Lantern Lake Upbeat & Relaxed) ===');
    const actions = await driver.evalVal(`window.__chimebound.getSolutionActions()`);
    // Click all but last action first
    for (let i = 0; i < actions.length - 1; i++) {
      const act = actions[i];
      const pt = await driver.evalVal(`window.__chimebound.getEdgeClientPoint(${act.edge})`);
      await driver.clickPoint(pt.x, pt.y, 'left');
      await sleep(20);
    }
    // Now click the FINAL winning edge and monitor the entire finish through finishEnd!
    await sleep(100);
    const lastAct = actions[actions.length - 1];
    const lastPt = await driver.evalVal(`window.__chimebound.getEdgeClientPoint(${lastAct.edge})`);
    const trace1 = await runFullFinishCase(
      driver, 'finishLanternLake', 'Lantern Lake Upbeat win finish', lakeUp,
      () => driver.clickPoint(lastPt.x, lastPt.y, 'left'),
      0,
    );

    // Real Replay button click -> verify identical finish runs through finishEnd a second time!
    const traceReplay = await runFullFinishCase(
      driver, 'finishLanternLake', 'Lantern Lake Upbeat Replay', lakeUp,
      () => driver.clickSelector('[data-testid="finish-replay"]'),
      trace1.token,
    );

    // Switch to Relaxed via real Settings UI -> Replay -> verify exact Relaxed finish through end!
    const lakeRel = compById.get('intro-5x5/0/Relaxed/afterHours');
    await driver.clickSelector('[data-testid="finish-menu"]');
    await sleep(100);
    await driver.clickSelector('[data-testid="menu-settings"]');
    await sleep(100);
    await driver.clickSelector('[data-testid="style-relaxed"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="settings-done"]');
    await sleep(100);

    const traceLakeRel = await runFullFinishCase(
      driver, 'finishLanternLake', 'Lantern Lake Relaxed Replay', lakeRel,
      () => driver.clickSelector('[data-testid="finish-replay"]'),
      traceReplay.token,
    );

    // =========================================================================
    // SUITE 3: Rainy Quarter (scene 6) — After hours vs Upright, Upbeat & Relaxed,
    //          Opening Chord Preview, Settings Preview, & BRUSH Percussion Through End
    // =========================================================================
    console.log('\n=== Suite 3: Rainy Quarter (After hours vs Upright, Upbeat & Relaxed, BRUSH Percussion) ===');
    // Switch back to Upbeat and switch scene to Rainy Quarter (scene 6) via 6 clicks of Switch sound (0 -> 6)
    await driver.clickSelector('[data-testid="finish-menu"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="menu-settings"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="style-upbeat"]');
    await sleep(60);
    await driver.clickSelector('[data-testid="settings-done"]');
    await sleep(80);

    for (let s = 0; s < 6; s++) {
      await driver.clickSelector('[data-testid="finish-switch-sound"]');
      await sleep(60);
    }
    const rainyScene = await driver.evalVal(`window.__chimebound.app.scene`);
    check('rainyQuarter', 'Switch sound reached Rainy Quarter (scene 6)', rainyScene === 6, { rainyScene });

    // Let Rainy Quarter Upbeat After hours finish run all the way through finishEnd!
    const rainyUpAh = compById.get('intro-5x5/6/Upbeat/afterHours');
    const rainyUpUp = compById.get('intro-5x5/6/Upbeat/upright');
    const rainyRelAh = compById.get('intro-5x5/6/Relaxed/afterHours');

    const prevTokenBeforeRainy = await driver.evalVal(`(() => {
      const fs = window.__chimebound.app.audio.getPlaybackTrace().finishes;
      return fs.length ? fs[fs.length - 1].token : 0;
    })()`);
    const traceRainyUpAh = await runFullFinishCase(
      driver, 'rainyQuarter', 'Rainy Quarter Upbeat After hours (7 BRUSH)', rainyUpAh,
      () => driver.clickSelector('[data-testid="finish-replay"]'),
      prevTokenBeforeRainy,
    );

    // Open Settings -> test Piano toggle Upright chord preview & Settings Preview!
    await driver.clickSelector('[data-testid="finish-menu"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="menu-settings"]');
    await sleep(100);

    // Toggle to Upright -> verify opening chord schedules piano (10) + pizz (3) + piano (10)!
    await sleep(200);
    const chordMarkUp = await driver.spyMark();
    await driver.clickSelector('[data-testid="piano-upright"]');
    await sleep(120);
    const chordNodesUp = await driver.spySince(chordMarkUp);
    compareTapAgainstExpected('rainyQuarter', 'Settings Piano->Upright opening chord', chordNodesUp, rainyUpUp.groups[0].notes, 1.0);

    // Test Settings ▶ Preview in Upright Upbeat -> verify exact previewSize beats + BRUSH percussion!
    const prevMark = await driver.spyMark();
    await driver.clickSelector('[data-testid="preview-music"]');
    const prevTrace = await driver.waitUntil(async () => {
      const tr = await driver.evalVal(`(() => {
        const ps = window.__chimebound.app.audio.getPlaybackTrace().previews;
        const last = ps[ps.length - 1];
        return last && last.completed ? last : null;
      })()`);
      return tr;
    }, 6000, 'Rainy Quarter Upright Preview end');
    const prevNodes = await driver.spySince(prevMark);
    const expPrevNotes = rainyUpUp.groups.slice(0, rainyUpUp.previewSize).reduce((sum, g) => sum + g.notes.length, 0);
    const expPrevPerc = rainyUpUp.percussion.filter((p) => p.groupIndex < rainyUpUp.previewSize).length;
    check('rainyQuarter', `Settings Preview Upright Upbeat schedules exact ${rainyUpUp.previewSize} beats (${expPrevNotes} notes, ${expPrevPerc} BRUSH)`,
      prevTrace.beats === rainyUpUp.previewSize &&
      prevNodes.filter((n) => n.bufferKind === 'note').length === expPrevNotes &&
      prevNodes.filter((n) => n.bufferKind === 'percussion').length === expPrevPerc &&
      prevNodes.filter((n) => n.bufferKind === 'note').every((n) => !n.bufferKey.startsWith('electric_')),
      { prevTraceBeats: prevTrace.beats, expBeats: rainyUpUp.previewSize, notes: prevNodes.filter((n) => n.bufferKind === 'note').length, perc: prevNodes.filter((n) => n.bufferKind === 'percussion').length });

    // Close Settings, Replay Rainy Quarter Upbeat Upright -> full duration through finishEnd!
    await driver.clickSelector('[data-testid="settings-done"]');
    await sleep(80);
    const traceRainyUpUp = await runFullFinishCase(
      driver, 'rainyQuarter', 'Rainy Quarter Upbeat Upright (7 BRUSH)', rainyUpUp,
      () => driver.clickSelector('[data-testid="finish-replay"]'),
      traceRainyUpAh.token,
    );

    // Switch to Relaxed + After hours -> verify Relaxed opening chord & Relaxed finish through finishEnd!
    await driver.clickSelector('[data-testid="finish-menu"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="menu-settings"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="style-relaxed"]');
    await sleep(200);
    const chordMarkAh = await driver.spyMark();
    await driver.clickSelector('[data-testid="piano-after-hours"]');
    await sleep(120);
    const chordNodesAh = await driver.spySince(chordMarkAh);
    compareTapAgainstExpected('rainyQuarter', 'Settings Piano->After hours opening chord (Relaxed)', chordNodesAh, rainyRelAh.groups[0].notes, 1.0);
    await driver.clickSelector('[data-testid="settings-done"]');
    await sleep(80);

    const traceRainyRelAh = await runFullFinishCase(
      driver, 'rainyQuarter', 'Rainy Quarter Relaxed After hours (7 BRUSH @ 0.54)', rainyRelAh,
      () => driver.clickSelector('[data-testid="finish-replay"]'),
      traceRainyUpUp.token,
    );

    // =========================================================================
    // SUITE 4: Full-Duration Percussion Landscapes (Ember Canyon, Sunlit Cove),
    //          Separate Pluck Check, & Full-Duration Grouped 604-Edge Board (Both Pianos)
    // =========================================================================
    console.log('\n=== Suite 4: Full-Duration Ember Canyon, Sunlit Cove, Separate Pluck, & Grouped-604 Both Pianos ===');
    // Switch back to Upbeat
    await driver.clickSelector('[data-testid="finish-menu"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="menu-settings"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="style-upbeat"]');
    await sleep(60);
    await driver.clickSelector('[data-testid="settings-done"]');
    await sleep(80);

    // 4a. Ember Canyon (scene 9) — full real-time run through finishEnd!
    const canyonUp = compById.get('intro-5x5/9/Upbeat/afterHours');
    await driver.clickSelector('[data-testid="finish-switch-sound"]');
    await sleep(40);
    await driver.clickSelector('[data-testid="finish-switch-sound"]');
    await sleep(40);
    const tokBeforeCanyon = await driver.evalVal(`(() => {
      const fs = window.__chimebound.app.audio.getPlaybackTrace().finishes;
      return fs.length ? fs[fs.length - 1].token : 0;
    })()`);
    const traceCanyon = await runFullFinishCase(
      driver, 'percussionAndGrouped', 'Ember Canyon Upbeat (banjo + pizz + 21 THUMP/CHUCK)', canyonUp,
      () => driver.clickSelector('[data-testid="finish-switch-sound"]'),
      tokBeforeCanyon,
    );

    // 4b. Separate solved-board Pluck check: start Replay briefly, pluck a line edge, verify stop + exact chord!
    await driver.clickSelector('[data-testid="finish-replay"]');
    await sleep(320);
    const playingBeforePluck = await driver.evalVal(`window.__chimebound.app.finishPlaying`);
    const pluckEdge = await driver.evalVal(`(() => {
      const b = window.__chimebound.app.board;
      for (let e = 0; e < b.eCount; e++) if (b.eMark[e] === 1) return e;
      return -1;
    })()`);
    const pluckPt = await driver.evalVal(`window.__chimebound.getEdgeClientPoint(${pluckEdge})`);
    const pluckMark = await driver.spyMark();
    await driver.clickPoint(pluckPt.x, pluckPt.y, 'left');
    await sleep(120);
    const pluckNodes = await driver.spySince(pluckMark);
    const pluckState = await driver.evalVal(`({
      finishPlaying: window.__chimebound.app.finishPlaying,
      finishBusRms: window.__finishProbe.readFinishRms(),
    })`);
    const canyonTapEntry = canyonUp.edgeTapMap.find((e) => e.edge === pluckEdge);
    check('percussionAndGrouped', 'Separate solved-board pluck stops active Replay & silences finishBus',
      playingBeforePluck === true && pluckState.finishPlaying === false && pluckState.finishBusRms < 1e-4,
      { playingBeforePluck, ...pluckState });
    compareTapAgainstExpected('percussionAndGrouped', `Solved-board pluck edge ${pluckEdge} (Ember Canyon)`, pluckNodes, expectedLineTapNotes(canyonTapEntry), 1.0);

    // 4c. Sunlit Cove (scene 5, marimba + 21 THUMP/SHAKER) — full real-time run through finishEnd!
    const coveUp = compById.get('intro-5x5/5/Upbeat/afterHours');
    for (let s = 0; s < 5; s++) {
      await driver.clickSelector('[data-testid="finish-switch-sound"]');
      await sleep(35);
    }
    const tokBeforeCove = await driver.evalVal(`(() => {
      const fs = window.__chimebound.app.audio.getPlaybackTrace().finishes;
      return fs.length ? fs[fs.length - 1].token : 0;
    })()`);
    const traceCove = await runFullFinishCase(
      driver, 'percussionAndGrouped', 'Sunlit Cove Upbeat (marimba + 21 THUMP/SHAKER)', coveUp,
      () => driver.clickSelector('[data-testid="finish-switch-sound"]'),
      tokBeforeCove,
    );

    // 4d. Grouped 604-edge board — Rainy Quarter Upbeat After hours — full real-time run through finishEnd!
    const groupedPuzzle = puzzleById.get('grouped-604');
    const groupedRainyUpAh = compById.get('grouped-604/6/Upbeat/afterHours');
    const groupedRainyUpUp = compById.get('grouped-604/6/Upbeat/upright');
    const gp = groupedPuzzle.params;

    const traceGrpAh = await runFullFinishCase(
      driver, 'percussionAndGrouped', 'grouped-604 Rainy Quarter Upbeat After hours (64 groups + 15 BRUSH)', groupedRainyUpAh,
      () => driver.evalVal(`(() => {
        const app = window.__chimebound.app;
        app._activatePuzzle({
          pattern: ${gp.pattern}, variant: ${gp.variant}, size: ${gp.size},
          rule: ${gp.rule}, difficulty: ${gp.difficulty}, seed: ${gp.seed}n,
          original: ${!!gp.original}, scene: 6, opening: false, fillSolution: true,
        });
        app._startFinishPlayback();
      })()`),
      traceCove.token,
    );
    check('percussionAndGrouped', 'grouped-604 Upbeat After hours fits <= 30,000 ms cap',
      traceGrpAh.totalDurationMs <= 30000 && (traceGrpAh.completedAtMs ?? 99999) <= 30150,
      { totalDurationMs: traceGrpAh.totalDurationMs, completedAtMs: traceGrpAh.completedAtMs, resolutionMs: traceGrpAh.resolutionMs });

    // 4e. Grouped 604-edge board — switch to Upright via real Settings UI -> Replay — full real-time run through finishEnd!
    await driver.clickSelector('[data-testid="finish-menu"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="menu-settings"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="piano-upright"]');
    await sleep(80);
    await driver.clickSelector('[data-testid="settings-done"]');
    await sleep(80);

    const traceGrpUp = await runFullFinishCase(
      driver, 'percussionAndGrouped', 'grouped-604 Rainy Quarter Upbeat Upright (64 groups + piano swap + 15 BRUSH)', groupedRainyUpUp,
      () => driver.clickSelector('[data-testid="finish-replay"]'),
      traceGrpAh.token,
    );
    check('percussionAndGrouped', 'grouped-604 Upbeat Upright fits <= 30,000 ms cap',
      traceGrpUp.totalDurationMs <= 30000 && (traceGrpUp.completedAtMs ?? 99999) <= 30150,
      { totalDurationMs: traceGrpUp.totalDurationMs, completedAtMs: traceGrpUp.completedAtMs, resolutionMs: traceGrpUp.resolutionMs });

    // Zero console errors / page errors / external requests across the entire session
    check('integrity', 'zero console.error / pageerror across full playback fidelity session',
      driver.consoleErrors.length === 0 && driver.pageErrors.length === 0,
      { consoleErrors: driver.consoleErrors, pageErrors: driver.pageErrors });
    check('integrity', 'zero external http(s) network requests on file://',
      driver.externalRequests.length === 0,
      { externalRequests: driver.externalRequests });
  } finally {
    await driver.close();
  }

  const passed = checks.filter((c) => c.pass).length;
  const failed = checks.filter((c) => !c.pass).length;
  const report = {
    target: HTML_PATH,
    fixtures: FIXTURES_PATH,
    durationMs: Date.now() - startedAt,
    passed,
    failed,
    observations,
    checks,
  };
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log(`\n================ PLAYBACK FIDELITY SUMMARY ================`);
  console.log(`Passed: ${passed}/${checks.length}, Failed: ${failed}, Duration: ${(report.durationMs / 1000).toFixed(1)}s`);
  console.log(`Report: ${REPORT_PATH}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Playback fidelity verifier crashed:', err);
  process.exit(1);
});

#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChimeboundCore, ABI, ANCHOR_MIDIS } from '../src/wasm-abi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '..');
const WASM_PATH = process.argv[2] || path.join(WEB_DIR, 'build', 'chimebound_core.wasm');
const FIXTURES_PATH = process.argv[3] || path.join(WEB_DIR, 'fixtures', 'golden-fixtures.json');

const wasmBytes = fs.readFileSync(WASM_PATH);
const fixtures = JSON.parse(fs.readFileSync(FIXTURES_PATH, 'utf8'));
const core = await ChimeboundCore.load(wasmBytes);

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, msg) {
  if (cond) {
    passed++;
  } else {
    failed++;
    if (failures.length < 40) failures.push(msg);
  }
}

function approx(a, b, eps = 1e-3) {
  return Math.abs(a - b) <= eps;
}

// 1. Volumes
if (fixtures.volumes?.matrix) {
  for (const row of fixtures.volumes.matrix) {
    const got = core.volumeGain(row.master, row.channel);
    check(approx(got, row.gain, 1e-6), `volume(${row.master},${row.channel}): got ${got} != ${row.gain}`);
  }
}

// 2. SceneColors
if (Array.isArray(fixtures.sceneColors)) {
  for (const sc of fixtures.sceneColors) {
    const got = core.sceneColors(sc.scene);
    check(got.groundInt === (sc.ground >>> 0), `sceneColor[${sc.scene}].ground: ${got.groundInt.toString(16)} != ${(sc.ground>>>0).toString(16)}`);
    check(got.gridInt === (sc.grid >>> 0), `sceneColor[${sc.scene}].grid`);
    check(got.dotsInt === (sc.dots >>> 0), `sceneColor[${sc.scene}].dots`);
    check(got.panelInt === (sc.panel >>> 0), `sceneColor[${sc.scene}].panel`);
    check(got.surfaceInt === (sc.surface >>> 0), `sceneColor[${sc.scene}].surface`);
    check(got.borderInt === (sc.border >>> 0), `sceneColor[${sc.scene}].border`);
  }
}

// 3. BoardCamera
if (fixtures.boardCamera?.limits) {
  for (const c of fixtures.boardCamera.limits) {
    const got = core.cameraLimit(c.offset, c.base, c.span, c.center);
    check(approx(got, c.expected, 1e-3), `cameraLimit: got ${got} != ${c.expected}`);
  }
}
if (fixtures.boardCamera?.pinches) {
  for (const c of fixtures.boardCamera.pinches) {
    const got = core.cameraPinch(c.offset, c.base, c.anchor, c.focus, c.ratio);
    check(approx(got, c.expected, 1e-3), `cameraPinch: got ${got} != ${c.expected}`);
  }
}

// 4. Journey & Daily specs
if (Array.isArray(fixtures.journey?.levels)) {
  for (const lv of fixtures.journey.levels) {
    const got = core.journeySpec(lv.level, 3);
    check(
      got.pattern === lv.pattern && got.variant === lv.variant &&
      got.size === lv.size && got.rule === lv.rule &&
      got.difficulty === lv.difficulty && got.scene === lv.scene &&
      got.original === !!lv.original && got.seed === BigInt(lv.seed),
      `journey lv ${lv.level}: got ${JSON.stringify({...got, seed: got.seed.toString()})} != ${JSON.stringify(lv)}`
    );
  }
}
if (Array.isArray(fixtures.daily)) {
  for (const d of fixtures.daily) {
    const got = core.dailySpec(d.epochDay, 3);
    check(
      got.pattern === d.pattern && got.variant === d.variant &&
      got.size === d.size && got.rule === d.rule &&
      got.difficulty === d.difficulty && got.scene === d.scene &&
      got.seed === BigInt(d.seed),
      `daily ${d.date} (${d.epochDay}): got ${JSON.stringify({...got, seed: got.seed.toString()})} != ${JSON.stringify(d)}`
    );
  }
}

// 5. SceneLayout
if (Array.isArray(fixtures.sceneLayout)) {
  for (const sl of fixtures.sceneLayout) {
    const got = core.sceneLayout(sl.width, sl.height, sl.boardWidth, sl.boardHeight, !!sl.complete, sl.hidden ?? 0, sl.boardTop ?? 0);
    if (sl.homeZoom !== undefined) check(approx(got.homeZoom, sl.homeZoom, 2e-3), `sceneLayout homeZoom`);
    if (sl.boardScale !== undefined) check(approx(got.boardScale, sl.boardScale, 2e-3), `sceneLayout boardScale`);
    if (sl.artTop !== undefined) check(approx(got.artTop, sl.artTop, 2e-2), `sceneLayout artTop`);
    if (sl.artOpacity !== undefined) check(approx(got.artOpacity, sl.artOpacity, 2e-3), `sceneLayout artOpacity`);
    if (sl.compactCaption !== undefined) check(got.compactCaption === !!sl.compactCaption, `sceneLayout compactCaption`);
  }
}

// 6. All 83 Puzzles (Board + Generator + Guide + Play)
const puzzleById = new Map();
for (const p of fixtures.puzzles) {
  puzzleById.set(p.id, p);
  const pr = p.params;
  const view = core.generate({
    pattern: pr.pattern,
    variant: pr.variant,
    size: pr.size,
    rule: pr.rule,
    difficulty: pr.difficulty,
    seed: BigInt(pr.seed),
    original: !!pr.original,
    scene: pr.scene ?? 0,
    style: 0,
    afterHours: true,
    opening: !!pr.opening,
  });

  const b = p.board;
  check(view.vCount === b.vertexCount, `${p.id}: vCount ${view.vCount} != ${b.vertexCount}`);
  check(view.eCount === b.edgeCount, `${p.id}: eCount ${view.eCount} != ${b.edgeCount}`);
  check(view.fCount === b.faceCount, `${p.id}: fCount ${view.fCount} != ${b.faceCount}`);

  if (view.vCount === b.vertexCount && view.eCount === b.edgeCount && view.fCount === b.faceCount) {
    let vOk = true;
    for (let i = 0; i < b.vertexCount; i++) {
      const vx = Array.isArray(b.vertices[i]) ? b.vertices[i][0] : b.vertices[i].x;
      const vy = Array.isArray(b.vertices[i]) ? b.vertices[i][1] : b.vertices[i].y;
      if (!approx(view.vx[i], vx, 1e-4) || !approx(view.vy[i], vy, 1e-4)) {
        vOk = false; break;
      }
    }
    check(vOk, `${p.id}: vertex coordinates mismatch`);

    let eOk = true;
    for (let i = 0; i < b.edgeCount; i++) {
      const ed = b.edges[i];
      const ea = ed.v0 ?? ed.a;
      const eb = ed.v1 ?? ed.b;
      const es = ed.solutionMark ?? (ed.solution ? 1 : 0);
      if (view.ea[i] !== ea || view.eb[i] !== eb || view.eStart[i] !== ed.start || view.eSolution[i] !== es) {
        eOk = false; break;
      }
    }
    check(eOk, `${p.id}: edge/start/solution mismatch`);

    let fOk = true;
    for (let i = 0; i < b.faceCount; i++) {
      if (view.fClue[i] !== b.faces[i].clue) { fOk = false; break; }
    }
    check(fOk, `${p.id}: face clue mismatch`);

    let starOk = true;
    const starSet = new Set(b.fireflies || []);
    for (let i = 0; i < b.vertexCount; i++) {
      if ((view.vStars[i] !== 0) !== starSet.has(i)) { starOk = false; break; }
    }
    check(starOk, `${p.id}: firefly stars mismatch`);

    // Check Guide states (initial, mid, prematureLoop, solved)
    for (const stateName of ['initial', 'mid', 'prematureLoop', 'solved']) {
      const st = p.states?.[stateName];
      if (!st || !st.marks) continue;
      const won = core.loadMarks(st.marks, st.closures || [], st.movesCount || 0, st.hints || 0);
      const gv = core.getBoardView();
      check(won === !!st.solved, `${p.id}.${stateName}: solved ${won} != ${!!st.solved}`);
      const blockedArr = st.guide?.blocked || st.blocked;
      if (Array.isArray(blockedArr)) {
        let blkOk = true;
        if (blockedArr.length === gv.eCount) {
          for (let e = 0; e < gv.eCount; e++) {
            if ((gv.eBlocked[e] !== 0) !== Boolean(blockedArr[e])) { blkOk = false; break; }
          }
        } else {
          const bSet = new Set(blockedArr);
          for (let e = 0; e < gv.eCount; e++) {
            if ((gv.eBlocked[e] !== 0) !== bSet.has(e)) { blkOk = false; break; }
          }
        }
        check(blkOk, `${p.id}.${stateName}: blocked edges mismatch`);
      }
      if (st.guide) {
        if (Array.isArray(st.guide.conflict) && st.guide.conflict.length === gv.fCount) {
          let cfOk = true;
          for (let f = 0; f < gv.fCount; f++) {
            if ((gv.fConflict[f] !== 0) !== Boolean(st.guide.conflict[f])) { cfOk = false; break; }
          }
          check(cfOk, `${p.id}.${stateName}: conflict faces mismatch`);
        }
        if (Array.isArray(st.guide.stranded) && st.guide.stranded.length === gv.vCount) {
          let strOk = true;
          for (let v = 0; v < gv.vCount; v++) {
            if ((gv.vStranded[v] !== 0) !== Boolean(st.guide.stranded[v])) { strOk = false; break; }
          }
          check(strOk, `${p.id}.${stateName}: stranded vertices mismatch`);
        }
        if (st.guide.pathCount !== undefined) {
          check(gv.pathCount === st.guide.pathCount, `${p.id}.${stateName}: pathCount ${gv.pathCount} != ${st.guide.pathCount}`);
        }
        if (st.guide.progress !== undefined) {
          check(approx(gv.progress, st.guide.progress, 1e-4), `${p.id}.${stateName}: progress ${gv.progress} != ${st.guide.progress}`);
        }
      }
      if (Array.isArray(st.closures)) {
        const cSet = new Set(st.closures);
        let clOk = true;
        for (let e = 0; e < gv.eCount; e++) {
          if ((gv.eClosure[e] !== 0) !== cSet.has(e)) { clOk = false; break; }
        }
        check(clOk, `${p.id}.${stateName}: closures mismatch`);
      }
      if (st.hintEdge !== undefined) {
        const gotHint = core.hint();
        check(gotHint === st.hintEdge, `${p.id}.${stateName}: hint ${gotHint} != ${st.hintEdge}`);
      }
      if (st.nudge !== undefined) {
        const gotNudge = core.nudge();
        if (st.nudge === null) {
          check(gotNudge === null, `${p.id}.${stateName}: nudge expected null`);
        } else {
          check(
            gotNudge !== null && gotNudge.edge === st.nudge.edge && gotNudge.mark === st.nudge.mark && gotNudge.tier === st.nudge.tier,
            `${p.id}.${stateName}: nudge ${JSON.stringify(gotNudge)} != ${JSON.stringify(st.nudge)}`
          );
        }
      }
    }
  }
}

// 7. All 46 Music Compositions
for (const mc of fixtures.music.compositions || []) {
  const p = puzzleById.get(mc.puzzleId);
  if (!p) continue;
  const pr = p.params;
  core.generate({
    pattern: pr.pattern,
    variant: pr.variant,
    size: pr.size,
    rule: pr.rule,
    difficulty: pr.difficulty,
    seed: BigInt(pr.seed),
    original: !!pr.original,
    scene: mc.scene,
    style: mc.style,
    afterHours: !!mc.afterHours,
    opening: false,
  });
  const got = core.getMusicScore();
  const id = mc.compositionId;
  check(got.lead === mc.lead, `${id}: lead ${got.lead} != ${mc.lead}`);
  check(got.key === mc.key, `${id}: key ${got.key} != ${mc.key}`);
  check(got.tempo === mc.tempo, `${id}: tempo ${got.tempo} != ${mc.tempo}`);
  check(got.minor === !!mc.minor, `${id}: minor`);
  check(got.grouped === !!mc.grouped, `${id}: grouped`);
  check(got.stepCount === mc.size, `${id}: stepCount ${got.stepCount} != ${mc.size}`);
  check(got.previewSize === mc.previewSize, `${id}: previewSize ${got.previewSize} != ${mc.previewSize}`);
  check(got.resolutionMs === mc.resolutionMs, `${id}: resolutionMs ${got.resolutionMs} != ${mc.resolutionMs}`);
  check(got.edges.length === mc.edges.length && got.edges.every((e, i) => e === mc.edges[i]), `${id}: ordered edges mismatch`);
  check(got.onsets.length === mc.onsets.length && got.onsets.every((t, i) => t === mc.onsets[i]), `${id}: onsets mismatch`);

  // Verify every step's notes (inst, midi, gain, pan, holdMs)
  let stepNotesOk = got.steps.length === mc.groups.length;
  for (let s = 0; stepNotesOk && s < got.steps.length; s++) {
    const gn = got.steps[s].notes;
    const en = mc.groups[s].notes;
    if (gn.length !== en.length) { stepNotesOk = false; break; }
    for (let k = 0; k < gn.length; k++) {
      if (gn[k].inst !== en[k].instrument || gn[k].midi !== en[k].midi ||
          gn[k].holdMs !== en[k].holdMs || !approx(gn[k].gain, en[k].gain, 1e-3) ||
          !approx(gn[k].pan, en[k].pan, 1e-3)) {
        stepNotesOk = false; break;
      }
    }
  }
  check(stepNotesOk, `${id}: finish step notes mismatch`);

  // Verify per-edge tap mapping
  if (Array.isArray(mc.edgeTapMap)) {
    let tapOk = true;
    for (const item of mc.edgeTapMap) {
      const gn = got.edgeTapNotes(item.edge);
      const en = item.notes || [];
      if (gn.length !== en.length) { tapOk = false; break; }
      for (let k = 0; k < gn.length; k++) {
        if (gn[k].inst !== en[k].instrument || gn[k].midi !== en[k].midi ||
            !approx(gn[k].gain, en[k].gain, 1e-3) || !approx(gn[k].pan, en[k].pan, 1e-3)) {
          tapOk = false; break;
        }
      }
      if (!tapOk) break;
    }
    check(tapOk, `${id}: edgeTapMap mismatch`);
  }
}

console.log(JSON.stringify({ passed, failed, sampleFailures: failures }, null, 2));
process.exit(failed === 0 ? 0 : 1);

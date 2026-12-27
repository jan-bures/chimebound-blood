#!/usr/bin/env node
// Every cell of every shape must have room for a readable clue.
// Clues shrink to 1.2 times the cell's clearance, so a flattened cell hides its number.
import fs from 'node:fs';
import { ChimeboundCore } from '../src/wasm-abi.js';

const wasm = process.argv[2] || new URL('../build/chimebound_core.wasm', import.meta.url);
const core = await ChimeboundCore.load(fs.readFileSync(wasm));
const cramped = [];
for (let pattern = 0; pattern < 18; pattern++) for (let variant = 0; variant < 3; variant++) for (let size = 0; size < 4; size++) {
  core.generate({ pattern, variant, size, rule: 0, difficulty: 0, seed: 1n, original: false, scene: 0, style: 0, afterHours: false, opening: false });
  const b = core.getBoardView();
  const smallest = Math.min(...b.fClearance) * 1.2 / b.typical;
  if (!(smallest >= 0.24)) cramped.push(`pattern ${pattern} variant ${variant} size ${size}: ${smallest.toFixed(3)}`);
}
if (cramped.length) {
  console.error(`Cells too small for their clue:\n  ${cramped.join('\n  ')}`);
  process.exit(1);
}
console.log('PASS  every cell in all 216 boards has room for its clue');

#!/usr/bin/env node
// The Android and Windows apps take over progress saved by the earlier Java app.
// fixtures/lake.prefs was written by the Java version itself.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const script = fs.readFileSync(new URL('../shells/native-shell.js', import.meta.url), 'utf8');
const prefs = fs.readFileSync(new URL('./fixtures/lake.prefs', import.meta.url), 'utf8');

function launch(native, stored = {}) {
  const items = { ...stored };
  const localStorage = new Proxy({
    getItem: (key) => items[key] ?? null,
    setItem: (key, value) => { items[key] = String(value); },
  }, { ownKeys: () => Object.keys(items), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  const errors = [];
  vm.runInNewContext(script, { window: { ChimeboundNative: native }, localStorage, console: { error: (...e) => errors.push(e) } });
  return { items, errors };
}

// Windows
const windows = launch({ legacyProperties: () => prefs });
assert.equal(windows.errors.length, 0);
const expected = {
  level: '49', wins: '57', mode: '0', fade: 'false', warnings: 'false', 'volume.taps': '40',
  seed: '-1234567890123456789', view0zoom: '1.75', keepsakes: '13,1,0,2,2,987654321,7,1,0,0',
  save0: '0.18', save0closures: '', '0lastWin': '18', 'odd key:=#': 'é \\ "x"\n♫',
  save0marks: 'AAEAAAEAAQEAAAEBAAAAAQAAAAEBAAAAAAEAAQEAAAD/AAABAQEAAQEAAQEAAAAAAAAAAAEAAQEAAAAA',
};
for (const [key, value] of Object.entries(expected)) assert.equal(windows.items[`chimebound:${key}`], value, key);
assert.ok(Math.abs(Number(windows.items['chimebound:view0x']) + 0.3) < 1e-6);

// Later launches, and progress already made here, are left alone.
const later = launch({ legacyProperties: () => prefs }, { ...windows.items, 'chimebound:level': '60' });
assert.equal(later.items['chimebound:level'], '60');
assert.equal(launch({ legacyProperties: () => prefs }, { 'chimebound:level': '3' }).items['chimebound:wins'], undefined);

// Android
assert.equal(launch({ legacySave: () => '{"level":49,"fade":false}' }).items['chimebound:fade'], 'false');

// No earlier save, and a failed read that must be retried on the next launch.
assert.deepEqual(Object.keys(launch({ legacyProperties: () => '' }).items), ['chimebound-shell:legacy-imported']);
assert.deepEqual(launch({ legacySave: () => { throw new Error('read'); } }).items, {});

console.log('PASS  progress from the Java app carries over');

// Runs before the game inside the Android and Windows apps, never on the web.
// The native side provides window.ChimeboundNative with some of:
//   legacySave()        Android: JSON object of everything the earlier Java app saved, or "{}"
//   legacyProperties()  Windows: text of the earlier Java app's lake.prefs file, or ""
//   haptic()            Android: light tap feedback
(() => {
  'use strict';
  const native = window.ChimeboundNative;
  if (!native) return;
  const PREFIX = 'chimebound:';
  const DONE = 'chimebound-shell:legacy-imported';

  // java.util.Properties text with a type letter before each value, such as "level=i\:49".
  function parseProperties(text) {
    const unescape = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c) =>
      c.length === 5 ? String.fromCharCode(Number.parseInt(c.slice(1), 16)) : ({ n: '\n', r: '\r', t: '\t', f: '\f' })[c] ?? c);
    const saved = {};
    for (const line of text.split(/\r?\n/)) {
      const parts = /^((?:\\.|[^\\=:#!])(?:\\.|[^\\=:])*)[=:](.*)$/.exec(line);
      if (!parts) continue;
      const typed = unescape(parts[2]);
      let value = typed.slice(2);
      if (typed[0] === 'f') {
        const bits = new DataView(new ArrayBuffer(4));
        bits.setUint32(0, Number.parseInt(value, 16));
        value = bits.getFloat32(0);
      }
      saved[unescape(parts[1])] = value;
    }
    return saved;
  }

  // The browser version keeps the Java key names and encodings, so progress copies over
  // as is. Do it once, and never on top of progress made in this version.
  try {
    if (localStorage.getItem(DONE) === null) {
      const started = Object.keys(localStorage).some((key) => key.startsWith(PREFIX));
      const saved = started ? {}
        : native.legacySave ? JSON.parse(native.legacySave() || '{}')
        : parseProperties(native.legacyProperties?.() ?? '');
      for (const [key, value] of Object.entries(saved)) localStorage.setItem(PREFIX + key, String(value));
      localStorage.setItem(DONE, '1');
    }
  } catch (error) {
    // Leave the flag unset: the next launch tries again.
    console.error('Could not import the earlier save', error);
  }

  // Android's Back button, and Escape in full screen on Windows.
  // Returns false when there is nothing left to close.
  window.__chimeboundBack = () => !!window.__chimebound?.app?.ui?.back();
})();

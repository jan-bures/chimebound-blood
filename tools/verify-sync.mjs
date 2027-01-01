#!/usr/bin/env node
// Verifies Chimebound encrypted cross-device progress sync (crypto, merge,
// optimistic concurrency retry, and local-setting isolation).

import assert from "node:assert/strict";
import { ChimeboundStorage } from "../src/storage.js";
import {
  ChimeboundSync,
  applyProgress,
  decryptPayload,
  deriveSyncCredentials,
  encryptPayload,
  exportProgress,
  generateSyncCode,
  mergeSnapshots,
  normalizeSyncCode,
} from "../src/sync.js";
import worker from "../sync-worker/src/index.js";

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  get length() { return this.map.size; }
  key(i) { return Array.from(this.map.keys())[i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

function makeWorkerFetch() {
  const kv = new Map();
  const env = {
    SYNC_KV: {
      async get(k, type) {
        const val = kv.get(k);
        if (!val) return null;
        return type === "json" ? JSON.parse(val) : val;
      },
      async put(k, v) {
        kv.set(k, String(v));
      },
    },
  };
  return {
    kv,
    async fetch(url, init = {}) {
      const req = new Request(url, init);
      return worker.fetch(req, env);
    },
  };
}

async function run() {
  // 1. Code generation & normalization
  const generated = generateSyncCode();
  assert.match(generated, /^[a-z]+-[a-z]+-\d{4}$/);
  assert.equal(normalizeSyncCode("  Lantern Shrine 4829 "), "lantern-shrine-4829");

  // 2. Crypto round-trip & wrong-code rejection
  const c1 = await deriveSyncCredentials("Lantern Shrine 4829");
  const c2 = await deriveSyncCredentials("lantern-shrine-4829");
  const wrong = await deriveSyncCredentials("wrong-code-9999");
  assert.equal(c1.roomId, c2.roomId);
  assert.notEqual(c1.roomId, wrong.roomId);
  assert.match(c1.roomId, /^[0-9a-f]{64}$/);

  const payload = { v: 1, updatedAt: 1000, data: { level: "68", wins: "67" } };
  const blob = await encryptPayload(c1.key, payload);
  assert.ok(blob.startsWith("v1:"));
  assert.deepEqual(await decryptPayload(c2.key, blob), payload);
  await assert.rejects(() => decryptPayload(wrong.key, blob), /decrypt/i);

  // 3. Merge: PC level 68 + phone level 34 keeps level 68 & unions favorites/keepsakes
  const pcSnap = {
    v: 1,
    updatedAt: 2000,
    data: {
      level: "68",
      wins: "67",
      save0: "0.2206793324",
      save0moves: "14",
      favorite0: "1",
      keepsakes: "0,0,0,0,0,111,0,0,1,0",
      dailyDate: "20800",
      dailyDone: "false",
    },
  };
  const phoneSnap = {
    v: 1,
    updatedAt: 3000, // newer clock on phone, lower level!
    data: {
      level: "34",
      wins: "33",
      save0: "0.1103396662",
      save0moves: "9",
      favorite5: "2",
      keepsakes: "1,0,0,0,0,222,1,0,1,0",
      dailyDate: "20800",
      dailyDone: "true",
    },
  };
  const { merged, changedLocal, changedRemote } = mergeSnapshots(phoneSnap, pcSnap);
  assert.equal(changedLocal, true);
  assert.equal(changedRemote, true);
  assert.equal(merged.data.level, "68");
  assert.equal(merged.data.wins, "67");
  assert.equal(merged.data.save0, "0.2206793324");
  assert.equal(merged.data.favorite0, "1");
  assert.equal(merged.data.favorite5, "2");
  assert.equal(merged.data.dailyDone, "true");
  assert.equal(merged.data.keepsakes.split(";").length, 2);

  // 4. Local settings never leave or get overwritten
  const sA = new ChimeboundStorage({ storage: new MemoryStorage() });
  sA.setLevel(68);
  sA.setWins(67);
  sA.setVolume(0, 42);
  sA.setSwipeDraw(true);
  const exp = exportProgress(sA, 5000);
  assert.equal(exp.data.level, "68");
  assert.equal(exp.data["volume.master"], undefined);
  assert.equal(exp.data.swipeDraw, undefined);

  const sB = new ChimeboundStorage({ storage: new MemoryStorage() });
  sB.setLevel(34);
  sB.setVolume(0, 95);
  sB.setSwipeDraw(false);
  applyProgress(sB, exp);
  assert.equal(sB.getLevel(), 68);
  assert.equal(sB.getVolume(0), 95);
  assert.equal(sB.getSwipeDraw(), false);

  // 5. End-to-end sync between PC and phone via the real Cloudflare Worker handler
  const mock = makeWorkerFetch();
  const pcStore = new ChimeboundStorage({ storage: new MemoryStorage() });
  const phoneStore = new ChimeboundStorage({ storage: new MemoryStorage() });
  pcStore.setLevel(68);
  pcStore.setWins(67);
  pcStore.setFavorite(2, 1);
  phoneStore.setLevel(34);
  phoneStore.setWins(33);
  phoneStore.setFavorite(7, 0);

  let phoneApplied = false;
  const pcSync = new ChimeboundSync({
    storage: pcStore,
    configStore: new MemoryStorage(),
    fetch: mock.fetch,
  });
  const phoneSync = new ChimeboundSync({
    storage: phoneStore,
    configStore: new MemoryStorage(),
    fetch: mock.fetch,
    onRemoteApplied: () => { phoneApplied = true; },
  });

  await pcSync.enable("lantern-shrine-4829", "https://sync.example");
  assert.equal(mock.kv.size, 1);
  const storedRaw = Array.from(mock.kv.values())[0];
  assert.ok(!storedRaw.includes("favorite2") && !storedRaw.includes("\"level\""), "plaintext keys must never appear on server");

  await phoneSync.enable("Lantern Shrine 4829", "https://sync.example");
  assert.equal(phoneApplied, true);
  assert.equal(phoneStore.getLevel(), 68);
  assert.equal(phoneStore.getWins(), 67);
  assert.equal(phoneStore.isFavorite(2), true);
  assert.equal(phoneStore.isFavorite(7), true);

  await pcSync.syncNow();
  assert.equal(pcStore.getLevel(), 68);
  assert.equal(pcStore.isFavorite(7), true);

  console.log("PASS verify-sync.mjs");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

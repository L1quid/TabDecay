import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createSyncCode, deriveKeys } from "../../shared/src/crypto.ts";
import type { Content, EntryContent } from "../../shared/src/protocol.ts";
import { createSyncServer } from "../../server/src/server.ts";
import { normalizeServer, SETTINGS_ID, SyncClient, SyncError, syncOnce, type LocalRecord, type SyncStore } from "../src/sync.ts";

const server = createSyncServer({ databasePath: ":memory:", requestsPerMinute: 100_000, accountsPerHour: 1000 });
let address = "";
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); server.closeAllConnections(); });

class Device implements SyncStore {
  records = new Map<string, LocalRecord>();
  cursor = 0;
  onPush: (() => void) | undefined;
  code: string;
  constructor(code: string) { this.code = code; }
  async dirty(limit: number) {
    const list = [...this.records.values()].filter((r) => r.dirty).slice(0, limit);
    // Lets a test change a record while its last version is being sent.
    if (this.onPush) { const change = this.onPush; this.onPush = undefined; setTimeout(change, 0); }
    return structuredClone(list);
  }
  async update(id: string, change: (old: LocalRecord | undefined) => LocalRecord | undefined) {
    const next = change(this.records.get(id));
    if (next) this.records.set(id, next);
  }
  edit(id: string, content: Content) {
    const old = this.records.get(id);
    this.records.set(id, { id, content, version: (old?.version ?? 0) + 1, base: old?.base ?? 0, dirty: 1 });
  }
  async sync(create = false) {
    const keys = await deriveKeys(this.code, address);
    const client = new SyncClient(address, keys.token);
    if (create) await client.createAccount("");
    const result = await syncOnce(client, keys, this, this.cursor);
    this.cursor = result.cursor;
    return result;
  }
  view() {
    return Object.fromEntries([...this.records].sort().map(([id, r]) => [id, r.content]));
  }
}

const entry = (n: number): EntryContent => ({ type: "entry", url: `https://example.com/${n}`, title: `Page ${n}`, leftAt: n, closedAt: n, device: "Test" });
const uuid = () => crypto.randomUUID();

async function pair() {
  const code = await createSyncCode();
  const a = new Device(code);
  const b = new Device(code);
  await a.sync(true);
  return [a, b] as const;
}

test("many entries reach the other computer, in several pages", async () => {
  const [a, b] = await pair();
  for (let n = 0; n < 450; n++) a.edit(uuid(), entry(n));
  await a.sync();
  await b.sync();
  assert.equal(b.records.size, 450);
  assert.deepEqual(b.view(), a.view());
  assert.ok([...a.records.values(), ...b.records.values()].every((r) => r.dirty === 0));
});

test("a deletion wins over any other change, and removes the address", async () => {
  const [a, b] = await pair();
  const id = uuid();
  a.edit(id, entry(1));
  await a.sync();
  await b.sync();
  b.edit(id, { type: "deleted" });
  a.edit(id, entry(1));
  await b.sync();
  await a.sync();
  await b.sync();
  assert.deepEqual(a.view(), { [id]: { type: "deleted" } });
  assert.deepEqual(b.view(), a.view());
});

test("the latest settings win, whichever computer syncs first", async () => {
  for (const newestFirst of [true, false]) {
    const [a, b] = await pair();
    a.edit(SETTINGS_ID, { type: "settings", limitMs: 1e8, updatedAt: 1 });
    // More local edits must not beat a later change.
    a.edit(SETTINGS_ID, { type: "settings", limitMs: 2e8, updatedAt: 2 });
    b.edit(SETTINGS_ID, { type: "settings", limitMs: 3e8, updatedAt: 3 });
    for (const d of newestFirst ? [b, a, b] : [a, b, a]) await d.sync();
    assert.equal((a.view()[SETTINGS_ID] as { limitMs: number }).limitMs, 3e8);
    assert.deepEqual(a.view(), b.view());
  }
});

test("a change made while syncing is not lost", async () => {
  const [a, b] = await pair();
  a.edit(SETTINGS_ID, { type: "settings", limitMs: 1e8, updatedAt: 1 });
  a.onPush = () => a.edit(SETTINGS_ID, { type: "settings", limitMs: 2e8, updatedAt: 2 });
  await a.sync();
  await a.sync();
  await b.sync();
  assert.equal((b.view()[SETTINGS_ID] as { limitMs: number }).limitMs, 2e8);
});

test("joining with an existing list combines both lists", async () => {
  const [a, b] = await pair();
  a.edit(uuid(), entry(1));
  b.edit(uuid(), entry(2));
  await a.sync();
  await b.sync();
  await a.sync();
  assert.equal(a.records.size, 2);
  assert.deepEqual(a.view(), b.view());
});

test("records that can't be read are counted and don't replace local ones", async () => {
  const [a, b] = await pair();
  const id = uuid();
  a.edit(id, entry(1));
  await a.sync();
  await b.sync();
  const keys = await deriveKeys(a.code, address);
  await new SyncClient(address, keys.token).push([{ id, base: 1, version: 2, data: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }]);
  assert.equal((await b.sync()).unreadable, 1);
  assert.deepEqual(b.view()[id], entry(1));
});

test("a code with no data on the server is reported", async () => {
  const stranger = new Device(await createSyncCode());
  await assert.rejects(stranger.sync(), (e: SyncError) => e.code === "unknown-code");
});

test("an unreachable server is reported", async () => {
  await assert.rejects(new SyncClient("http://127.0.0.1:1", "x").info(), (e: SyncError) => e.code === "offline");
});

test("server addresses are checked", () => {
  assert.equal(normalizeServer(" Sync.Example.com/ "), "https://sync.example.com");
  assert.equal(normalizeServer("https://example.com/tabdecay/"), "https://example.com/tabdecay");
  assert.equal(normalizeServer("http://localhost:8787"), "http://localhost:8787");
  for (const bad of ["http://example.com", "https://a:b@example.com", "ftp://x", ""]) {
    assert.throws(() => normalizeServer(bad), SyncError, bad);
  }
});

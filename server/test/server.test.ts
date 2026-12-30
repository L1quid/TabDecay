import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createSyncServer, type ServerOptions } from "../src/server.ts";

const token = (c: string) => c.repeat(43);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function start(t: TestContext, options: Partial<ServerOptions> = {}) {
  const server: Server = createSyncServer({ databasePath: ":memory:", ...options });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (method: string, path: string, who?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, {
      method,
      headers: { ...headers, ...(who && { Authorization: `Bearer ${token(who)}` }) },
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
}

const write = (n: number, version: number, base: number, data = "AAAA") => ({ id: id(n), version, base, data });

test("accounts are separate, and deleting one removes only its data", async (t) => {
  const call = await start(t);
  for (const who of ["a", "b"]) await call("POST", "/v1/account", who, {});
  await call("POST", "/v1/records", "a", { records: [write(1, 1, 0)] });
  assert.equal((await call("GET", "/v1/records", "a")).body.records.length, 1);
  assert.equal((await call("GET", "/v1/records", "b")).body.records.length, 0);
  await call("POST", "/v1/records", "b", { records: [write(1, 1, 0, "BBBB")] });
  await call("DELETE", "/v1/account", "a");
  assert.equal((await call("GET", "/v1/records", "a")).status, 401);
  assert.equal((await call("GET", "/v1/records", "b")).body.records[0].data, "BBBB");
});

test("requests without a valid sign-in key are refused", async (t) => {
  const call = await start(t);
  assert.equal((await call("GET", "/v1/records")).status, 401);
  assert.equal((await call("GET", "/v1/records", "z")).body.error, "unknown-code");
  assert.equal((await call("POST", "/v1/records", "z", { records: [] })).status, 401);
});

test("a write with an old base is a conflict and changes nothing", async (t) => {
  const call = await start(t);
  await call("POST", "/v1/account", "a", {});
  await call("POST", "/v1/records", "a", { records: [write(1, 1, 0)] });
  const { body } = await call("POST", "/v1/records", "a", { records: [write(1, 5, 0, "BBBB"), write(2, 1, 0)] });
  assert.deepEqual(body.accepted, [id(2)]);
  assert.deepEqual(body.conflicts, [{ id: id(1), version: 1, data: "AAAA" }]);
});

test("changes are listed once after the cursor", async (t) => {
  const call = await start(t);
  await call("POST", "/v1/account", "a", {});
  await call("POST", "/v1/records", "a", { records: [write(1, 1, 0), write(2, 1, 0)] });
  const { cursor } = (await call("GET", "/v1/records?since=0", "a")).body;
  await call("POST", "/v1/records", "a", { records: [write(1, 2, 1, "CCCC")] });
  const next = (await call("GET", `/v1/records?since=${cursor}`, "a")).body;
  assert.deepEqual(next.records.map((r: any) => r.data), ["CCCC"]);
  // A browser that is ahead of a restored backup is told to start over.
  assert.deepEqual((await call("GET", "/v1/records?since=999", "a")).body, { records: [], cursor: 0, more: true });
});

test("the storage limit applies, but a full account can still shrink", async (t) => {
  const call = await start(t, { quotaBytes: 1000 });
  await call("POST", "/v1/account", "a", {});
  assert.equal((await call("POST", "/v1/records", "a", { records: [write(1, 1, 0, "A".repeat(996))] })).status, 200);
  const full = await call("POST", "/v1/records", "a", { records: [write(2, 1, 0, "A".repeat(8))] });
  assert.equal(full.status, 413);
  assert.equal(full.body.error, "quota");
  assert.equal((await call("GET", "/v1/records", "a")).body.records.length, 1);
  assert.equal((await call("POST", "/v1/records", "a", { records: [write(1, 2, 1)] })).status, 200);
  assert.equal((await call("POST", "/v1/records", "a", { records: [write(2, 1, 0, "A".repeat(8))] })).status, 200);
});

test("an invite code is needed when one is set", async (t) => {
  const call = await start(t, { inviteCode: "secret" });
  assert.equal((await call("GET", "/v1/info")).body.inviteRequired, true);
  assert.equal((await call("POST", "/v1/account", "a", { invite: "wrong" })).body.error, "invite");
  assert.equal((await call("GET", "/v1/records", "a")).status, 401);
  assert.equal((await call("POST", "/v1/account", "a", { invite: "secret" })).status, 200);
});

test("malformed requests are refused", async (t) => {
  const call = await start(t, { maxRecordBytes: 100 });
  await call("POST", "/v1/account", "a", {});
  const bad = [
    "not json", "null", {}, { records: [null] }, { records: [{ ...write(1, 1, 0), id: "../x" }] },
    { records: [write(1, 1, 1)] }, { records: [write(1, 1.5, 0)] }, { records: [write(1, 1, 0, "<b>")] },
    { records: [write(1, 1, 0), write(1, 2, 0)] }, { records: Array.from({ length: 101 }, (_, n) => write(n, 1, 0)) },
  ];
  for (const body of bad) assert.equal((await call("POST", "/v1/records", "a", body)).status, 400, JSON.stringify(body));
  assert.equal((await call("POST", "/v1/records", "a", { records: [write(1, 1, 0, "A".repeat(104))] })).status, 413);
  assert.equal((await call("GET", "/v1/records?since=-1", "a")).status, 400);
  assert.equal((await call("GET", "/v1/nothing", "a")).status, 404);
});

test("request limits apply, and visitors can't fake their address", async (t) => {
  const call = await start(t, { requestsPerMinute: 3, trustProxy: true });
  const from = (address: string) => call("GET", "/v1/info", undefined, undefined, { "X-Forwarded-For": address });
  for (let n = 0; n < 3; n++) assert.equal((await from(`9.9.9.${n}, 1.1.1.1`)).status, 200);
  assert.equal((await from("8.8.8.8, 1.1.1.1")).status, 429);
  assert.equal((await from("2.2.2.2")).status, 200);
});

test("the sign-in key itself is never stored", async (t) => {
  const databasePath = join(mkdtempSync(join(tmpdir(), "tabdecay-")), "db.sqlite");
  const call = await start(t, { databasePath });
  await call("POST", "/v1/account", "k", {});
  const bytes = readFileSync(databasePath).toString("latin1") + readFileSync(`${databasePath}-wal`).toString("latin1");
  assert.ok(!bytes.includes(token("k")));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncCode, decryptContent, deriveKeys, encryptContent, fromBase64, normalizeSyncCode, toBase64 } from "../src/crypto.ts";
import type { Content } from "../src/protocol.ts";

const server = "https://sync.example.com";
const id = "11111111-1111-4111-8111-111111111111";
const entry: Content = { type: "entry", url: "https://example.com/a", title: "Ünïcode 🙂", leftAt: 1, closedAt: 2, device: "Test" };

test("sync codes survive retyping and reject mistakes", async () => {
  const code = await createSyncCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){8}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(await normalizeSyncCode(` ${code.toLowerCase().replaceAll("-", " ")} `), code);
  assert.equal(await normalizeSyncCode(code.replaceAll("0", "O").replaceAll("1", "l")), code);
  const wrong = (code[0] === "A" ? "B" : "A") + code.slice(1);
  assert.equal(await normalizeSyncCode(wrong), null);
  assert.equal(await normalizeSyncCode(code.slice(1)), null);
  assert.notEqual(await createSyncCode(), code);
});

test("the same code opens the data on another computer", async () => {
  const code = await createSyncCode();
  const a = await deriveKeys(code, server);
  const b = await deriveKeys(code, server);
  assert.equal(a.token, b.token);
  assert.equal(a.settingsId, b.settingsId);
  const data = await encryptContent(a.encryption, id, 3, entry);
  assert.deepEqual(await decryptContent(b.encryption, id, 3, data), entry);
});

test("a server's sign-in key is useless on another server", async () => {
  const code = await createSyncCode();
  assert.notEqual((await deriveKeys(code, server)).token, (await deriveKeys(code, "https://other.example")).token);
});

test("changed, swapped or relabelled records are refused", async () => {
  const { encryption } = await deriveKeys(await createSyncCode(), server);
  const data = await encryptContent(encryption, id, 3, entry);
  const bytes = fromBase64(data);
  bytes[40]! ^= 1;
  await assert.rejects(decryptContent(encryption, id, 3, toBase64(bytes)));
  await assert.rejects(decryptContent(encryption, id, 4, data));
  await assert.rejects(decryptContent(encryption, id.replace("1", "2"), 3, data));
  const other = await deriveKeys(await createSyncCode(), server);
  await assert.rejects(decryptContent(other.encryption, id, 3, data));
});

test("ciphertext never repeats and hides small length differences", async () => {
  const { encryption } = await deriveKeys(await createSyncCode(), server);
  const a = await encryptContent(encryption, id, 1, entry);
  const b = await encryptContent(encryption, id, 1, entry);
  const longer = await encryptContent(encryption, id, 1, { ...entry, title: "A somewhat longer title" });
  assert.notEqual(a, b);
  assert.equal(a.length, longer.length);
});

test("unsafe or unknown content is refused after decryption", async () => {
  const { encryption } = await deriveKeys(await createSyncCode(), server);
  for (const bad of [{ ...entry, url: "javascript:alert(1)" }, { type: "future" }, { type: "settings", limitMs: 0, updatedAt: 1 }]) {
    const data = await encryptContent(encryption, id, 1, bad as Content);
    await assert.rejects(decryptContent(encryption, id, 1, data), /unknown format/);
  }
});

// The sync engine. It works on any store and any fetch, so tests can run it against a real server.

import { decryptContent, encryptContent, type SyncKeys } from "../../shared/src/crypto.ts";
import {
  MAX_BATCH,
  PROTOCOL_VERSION,
  type Content,
  type InfoResponse,
  type PullResponse,
  type PushResponse,
  type WireRecord,
  type WireWrite,
} from "../../shared/src/protocol.ts";

export const SETTINGS_ID = "settings";

export interface LocalRecord {
  id: string;
  content: Content;
  /** Goes up by one with every local change. */
  version: number;
  /** The version the server holds, as far as this browser knows. 0 if none. */
  base: number;
  /** 1 while there are changes to send. A number, because IndexedDB can't index booleans. */
  dirty: 0 | 1;
}

export interface SyncStore {
  dirty(limit: number): Promise<LocalRecord[]>;
  /** Changes one record in a single step. Returning undefined leaves it as it is. */
  update(id: string, change: (old: LocalRecord | undefined) => LocalRecord | undefined): Promise<void>;
}

export class SyncError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Checks and tidies a server address. Plain HTTP is only allowed on this computer. */
export function normalizeServer(input: string): string {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new SyncError("address", "That server address is not valid.");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new SyncError("address", "The server address must start with https://");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new SyncError("address", "The server address can't contain a sign-in, a query or a fragment.");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export class SyncClient {
  readonly #server: string;
  readonly #token: string;

  constructor(server: string, token: string) {
    this.#server = server;
    this.#token = token;
  }

  info = () => this.#call<InfoResponse>("GET", "/v1/info");
  createAccount = (invite: string) => this.#call<object>("POST", "/v1/account", { invite });
  deleteAccount = () => this.#call<object>("DELETE", "/v1/account");
  pull = (since: number) => this.#call<PullResponse>("GET", `/v1/records?since=${since}`);
  push = (records: WireWrite[]) => this.#call<PushResponse>("POST", "/v1/records", { records });

  async #call<T>(method: string, path: string, body?: object): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.#server + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.#token}`,
          ...(body && { "Content-Type": "application/json" }),
        },
        ...(body && { body: JSON.stringify(body) }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new SyncError("offline", "The sync server could not be reached.");
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new SyncError("not-tabdecay", "That address did not answer like a TabDecay sync server.");
    }
    if (response.ok) return json as T;
    const error = json as { error?: string; message?: string };
    throw new SyncError(error.error ?? "server", error.message ?? `The sync server answered ${response.status}.`);
  }
}

export async function checkServer(client: SyncClient): Promise<InfoResponse> {
  const info = await client.info();
  if (info.protocol !== PROTOCOL_VERSION) {
    throw new SyncError("protocol", "That sync server runs a version this extension can't use.");
  }
  return info;
}

/** Combines two versions of a record that changed in two places. */
export function merge(local: Content, remote: Content): Content {
  if (local.type === "deleted" || remote.type === "deleted") return { type: "deleted" };
  if (local.type === "settings" && remote.type === "settings") {
    return local.updatedAt > remote.updatedAt ? local : remote;
  }
  return remote; // Entries never change after they are written.
}

const same = (a: Content, b: Content) =>
  a.type === b.type &&
  (a.type !== "settings" || a.updatedAt === (b as typeof a).updatedAt);

/** What a local record becomes after the server's version arrives. Undefined means no change. */
export function applyRemote(
  local: LocalRecord | undefined,
  id: string,
  version: number,
  content: Content,
): LocalRecord | undefined {
  const synced: LocalRecord = { id, content, version, base: version, dirty: 0 };
  if (!local) return synced;
  // Already known, or an older version that the server should no longer have.
  if (version < local.base || (version === local.base && !local.dirty)) return undefined;
  if (!local.dirty) return { ...local, ...synced };
  const merged = merge(local.content, content);
  if (same(merged, content)) return { ...local, ...synced };
  return { ...local, content: merged, base: version, version: Math.max(local.version, version) + 1 };
}

export interface SyncResult {
  cursor: number;
  /** Records that could not be decrypted. They are left alone. */
  unreadable: number;
}

/** Fetches what changed on the server, then sends what changed here. */
export async function syncOnce(
  client: SyncClient,
  keys: SyncKeys,
  store: SyncStore,
  cursor: number,
): Promise<SyncResult> {
  let unreadable = 0;
  const toWire = (id: string) => (id === SETTINGS_ID ? keys.settingsId : id);
  const toLocal = (id: string) => (id === keys.settingsId ? SETTINGS_ID : id);

  const receive = async (record: WireRecord): Promise<boolean> => {
    let content: Content;
    try {
      content = await decryptContent(keys.encryption, record.id, record.version, record.data);
    } catch {
      unreadable++;
      return false;
    }
    const id = toLocal(record.id);
    // The settings record holds settings, and only that record does.
    if ((content.type === "settings") !== (id === SETTINGS_ID)) {
      unreadable++;
      return false;
    }
    await store.update(id, (local) => applyRemote(local, id, record.version, content));
    return true;
  };

  let restarted = false;
  for (;;) {
    const page = await client.pull(cursor);
    if (page.cursor < cursor && !restarted) {
      restarted = true;
      cursor = page.cursor;
      continue;
    }
    for (const record of page.records) await receive(record);
    if (page.cursor <= cursor) break;
    cursor = page.cursor;
    if (!page.more) break;
  }

  // Each round either clears records or merges conflicts. The limit stops a faulty server from looping.
  for (let round = 0; round < 1000; round++) {
    const batch = await store.dirty(MAX_BATCH);
    if (batch.length === 0) break;
    const writes = await Promise.all(
      batch.map(async (r): Promise<WireWrite> => {
        const id = toWire(r.id);
        const data = await encryptContent(keys.encryption, id, r.version, r.content);
        return { id, version: r.version, base: r.base, data };
      }),
    );
    const result = await client.push(writes);
    const sent = new Map(writes.map((w) => [w.id, w.version]));
    let progress = 0;
    for (const wireId of result.accepted) {
      const version = sent.get(wireId);
      if (version === undefined) continue;
      progress++;
      // If the record changed again while this was in flight, it stays dirty.
      await store.update(
        toLocal(wireId),
        (r) => r && { ...r, base: version, dirty: r.version === version ? 0 : 1 },
      );
    }
    for (const record of result.conflicts) if (await receive(record)) progress++;
    if (progress === 0) {
      throw new SyncError("stuck", "The sync server did not accept some changes.");
    }
  }
  return { cursor, unreadable };
}

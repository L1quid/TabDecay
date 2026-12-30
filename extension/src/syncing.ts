// Turns sync on and off, and runs it in the background.

import { createSyncCode, deriveKeys, normalizeSyncCode } from "../../shared/src/crypto.ts";
import { markAllUnsynced, syncStore } from "./db.ts";
import type { SyncStatus } from "./messages.ts";
import { checkServer, normalizeServer, SyncClient, SyncError, syncOnce } from "./sync.ts";

const KEY = "sync";

interface SyncState extends SyncStatus {
  cursor: number;
}

export async function getSync(): Promise<SyncState | null> {
  return (await chrome.storage.local.get<Record<string, SyncState>>(KEY))[KEY] ?? null;
}

let running: Promise<void> | undefined;

/** Syncs now if sync is on. If a sync is already running, waits for it and then runs again. */
export async function sync(): Promise<void> {
  while (running) await running.catch(() => {});
  running = run().finally(() => (running = undefined));
  return running;
}

/** For after a change. A failure is recorded and tried again later, never shown as an error. */
export const syncSoon = () => void sync().catch(() => {});

async function run(): Promise<void> {
  const state = await getSync();
  if (!state) return;
  try {
    const keys = await deriveKeys(state.code, state.server);
    const { cursor, unreadable } = await syncOnce(
      new SyncClient(state.server, keys.token),
      keys,
      syncStore,
      state.cursor,
    );
    const error = unreadable ? `${unreadable} synced records could not be read. Try updating TabDecay.` : null;
    await finish({ ...state, cursor, lastSync: Date.now(), error });
  } catch (error) {
    await finish({ ...state, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

/** Sync may have been turned off while this ran. If so, it stays off. */
async function finish(state: SyncState): Promise<void> {
  const current = await getSync();
  if (current?.code === state.code && current.server === state.server) await save(state);
}

const save = (state: SyncState) => chrome.storage.local.set({ [KEY]: state });

export async function turnOn(options: {
  server: string;
  code: string;
  invite: string;
  join: boolean;
}): Promise<void> {
  if (await getSync()) throw new Error("Sync is already on.");
  const server = normalizeServer(options.server);
  const code = options.join ? await normalizeSyncCode(options.code) : await createSyncCode();
  if (!code) throw new Error("That sync code is not valid. Check it for typing mistakes.");
  const client = new SyncClient(server, (await deriveKeys(code, server)).token);
  await checkServer(client);
  // Joining must find existing data. Otherwise a wrong address would quietly start an empty copy.
  if (options.join) await client.pull(0);
  else await client.createAccount(options.invite);
  await markAllUnsynced();
  await save({ server, code, cursor: 0, lastSync: null, error: null });
  syncSoon();
}

export async function turnOff(deleteServerCopy: boolean): Promise<void> {
  while (running) await running.catch(() => {});
  const state = await getSync();
  if (!state) return;
  if (deleteServerCopy) {
    const { token } = await deriveKeys(state.code, state.server);
    try {
      await new SyncClient(state.server, token).deleteAccount();
    } catch (error) {
      if (!(error instanceof SyncError && error.code === "unknown-code")) throw error;
    }
  }
  await chrome.storage.local.remove(KEY);
}

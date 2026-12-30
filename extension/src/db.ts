import type { EntryContent } from "../../shared/src/protocol.ts";
import type { LocalRecord, SyncStore } from "./sync.ts";

/** A record plus what only this browser needs to know. */
export interface StoredRecord extends LocalRecord {
  /** Set while the tab is being closed. The entry isn't shown or synced until that is confirmed. */
  closing?: boolean;
  /** Tabs closed in the same check share a batch, so Undo can bring them back together. */
  batch?: string;
  /** The bookmark made for this entry, if one was made. */
  bookmarkId?: string;
}

export type Entry = StoredRecord & { content: EntryContent };

export const isEntry = (r: StoredRecord): r is Entry => r.content.type === "entry" && !r.closing;

const wrap = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("tabdecay", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("records", { keyPath: "id" }).createIndex("dirty", "dirty");
    };
    request.onsuccess = () => {
      request.result.onclose = () => (opening = undefined);
      resolve(request.result);
    };
    request.onerror = () => {
      opening = undefined;
      reject(request.error);
    };
  });
  return opening;
}

async function write(work: (store: IDBObjectStore) => void): Promise<void> {
  const tx = (await open()).transaction("records", "readwrite", { durability: "strict" });
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The change could not be saved."));
    work(tx.objectStore("records"));
  });
}

async function read<T>(work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return wrap(work((await open()).transaction("records").objectStore("records")));
}

export const get = (id: string) => read<StoredRecord | undefined>((s) => s.get(id));
export const all = () => read<StoredRecord[]>((s) => s.getAll());
export const remove = (id: string) => write((s) => s.delete(id));

export function update(
  id: string,
  change: (old: StoredRecord | undefined) => StoredRecord | undefined,
): Promise<void> {
  return write((store) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const next = change(request.result as StoredRecord | undefined);
      if (next) store.put(next);
    };
  });
}

/** Prepares every record to be sent to a server that may not have them. */
export function markAllUnsynced(): Promise<void> {
  return write((store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const record = cursor.value as StoredRecord;
      cursor.update({ ...record, base: 0, dirty: record.closing ? 0 : 1 });
      cursor.continue();
    };
  });
}

export const syncStore: SyncStore = {
  dirty: (limit) => read((s) => s.index("dirty").getAll(1, limit)),
  update: (id, change) =>
    update(id, (old) => {
      const next = change(old);
      return next && { ...old, ...next };
    }),
};

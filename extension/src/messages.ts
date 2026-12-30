/** What the extension's pages can ask the background to do. */
export type Request =
  | { type: "status" }
  | { type: "set-enabled"; enabled: boolean }
  | { type: "set-limit"; limitMs: number }
  | { type: "save-page"; url: string; title: string }
  | { type: "undo" }
  | { type: "restore"; id: string }
  | { type: "delete"; id: string }
  | { type: "sync-on"; server: string; code: string; invite: string; join: boolean }
  | { type: "sync-now" }
  | { type: "sync-off"; deleteServerCopy: boolean };

export interface SyncStatus {
  server: string;
  code: string;
  lastSync: number | null;
  error: string | null;
}

export interface Status {
  enabled: boolean;
  limitMs: number;
  recent: { id: string; url: string; title: string; closedAt: number }[];
  /** How many tabs Undo would bring back. */
  undoCount: number;
  sync: SyncStatus | null;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export async function ask<T = void>(request: Request): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(request)) as Reply<T>;
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

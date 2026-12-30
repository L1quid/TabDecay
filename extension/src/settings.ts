import * as db from "./db.ts";
import { DEFAULT_LIMIT_MS } from "./decay.ts";
import { SETTINGS_ID } from "./sync.ts";
import { isLimit } from "../../shared/src/protocol.ts";

/** Pausing applies to this browser only, so it doesn't sync. */
export async function getEnabled(): Promise<boolean> {
  const { enabled } = await chrome.storage.local.get<{ enabled?: boolean }>("enabled");
  return enabled ?? true;
}

export const setEnabled = (enabled: boolean) => chrome.storage.local.set({ enabled });

export async function getLimit(): Promise<number> {
  const content = (await db.get(SETTINGS_ID))?.content;
  return content?.type === "settings" ? content.limitMs : DEFAULT_LIMIT_MS;
}

export async function setLimit(limitMs: number): Promise<void> {
  if (!isLimit(limitMs)) throw new Error("Choose a time between 1 minute and 1 year.");
  await db.update(SETTINGS_ID, (old) => ({
    id: SETTINGS_ID,
    content: { type: "settings", limitMs, updatedAt: Date.now() },
    version: (old?.version ?? 0) + 1,
    base: old?.base ?? 0,
    dirty: 1,
  }));
}

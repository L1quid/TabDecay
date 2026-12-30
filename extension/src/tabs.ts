// Watches tabs and closes the ones whose time is up.

import { isEntry, type StoredRecord } from "./db.ts";
import * as db from "./db.ts";
import { removeBookmark, saveDecayed } from "./bookmarks.ts";
import {
  beginSession,
  dueTabs,
  emptyState,
  isExempt,
  noteUse,
  reconcile,
  type DecayState,
  type TabInfo,
  type TabRecord,
} from "./decay.ts";
import { getEnabled, getLimit } from "./settings.ts";

const STATE_KEY = "decay";
const SESSION_KEY = "sessionStarted";
const CLOSE_TIMEOUT_MS = 5_000;

const toInfo = (t: chrome.tabs.Tab): TabInfo => ({
  id: t.id!,
  url: t.url || t.pendingUrl || "",
  title: t.title ?? "",
  active: t.active,
  pinned: t.pinned,
  audible: t.audible ?? false,
  incognito: t.incognito,
  grouped: (t.groupId ?? -1) !== -1,
  discarded: t.discarded ?? false,
});

const openTabs = async () =>
  (await chrome.tabs.query({})).filter((t) => t.id !== undefined && t.id !== -1).map(toInfo);

async function getTab(id: number): Promise<TabInfo | undefined> {
  try {
    return toInfo(await chrome.tabs.get(id));
  } catch {
    return undefined;
  }
}

// Tab events overlap, and each one reads and writes the same state, so they take turns.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

async function loadState(now: number): Promise<DecayState> {
  const stored = await chrome.storage.local.get<Record<string, DecayState>>(STATE_KEY);
  const state = stored[STATE_KEY] ?? emptyState();
  // Session storage is cleared when the browser or the extension restarts.
  if ((await chrome.storage.session.get(SESSION_KEY))[SESSION_KEY]) return state;
  const fresh = beginSession(state, now);
  await saveState(fresh);
  await chrome.storage.session.set({ [SESSION_KEY]: true });
  return fresh;
}

const saveState = (state: DecayState) => chrome.storage.local.set({ [STATE_KEY]: state });

/** Brings the records up to date. `used` says whether the person just did something. */
export function refresh(used: boolean): Promise<void> {
  return inTurn(async () => {
    await update(used);
  });
}

async function update(used: boolean): Promise<{ state: DecayState; tabs: TabInfo[] }> {
  const now = Date.now();
  let state = await loadState(now);
  if (used) state = noteUse(state, now);
  const tabs = await openTabs();
  state = reconcile(state, tabs, now);
  await saveState(state);
  return { state, tabs };
}

/** Gives every tab a fresh clock, so turning TabDecay back on doesn't close many tabs at once. */
export function restartClocks(): Promise<void> {
  return inTurn(async () => {
    const { state } = await update(true);
    const now = Date.now();
    for (const record of state.records) if (record.leftAt !== null) record.leftAt = now;
    await saveState(state);
  });
}

/** Closes every tab that is due. Returns how many closed. */
export function sweep(used: boolean): Promise<number> {
  return inTurn(async () => {
    await settleClosing();
    const { state, tabs } = await update(used);
    if (!(await getEnabled())) return 0;
    const due = dueTabs(state, tabs, await getLimit(), Date.now());
    const batch = crypto.randomUUID();
    let closed = 0;
    for (const record of due) {
      try {
        const result = await decay(record, batch);
        if (result === "closed") closed++;
        if (result === "refused") record.refused = true;
      } catch (error) {
        console.error("TabDecay kept a tab open because it could not be saved.", error);
      }
    }
    await saveState(state);
    return closed;
  });
}

const stillDue = (tab: TabInfo | undefined, url: string) => tab !== undefined && tab.url === url && !isExempt(tab);

/** Saves a tab, then closes it. */
async function decay(record: TabRecord, batch: string): Promise<"closed" | "refused" | "in use"> {
  const { id: tabId, url, title } = record;
  const leftAt = record.leftAt!;
  if (!stillDue(await getTab(tabId), url)) return "in use";

  const bookmark = await saveDecayed(url, title, leftAt);
  const entry: StoredRecord = {
    id: crypto.randomUUID(),
    content: { type: "entry", url, title, leftAt, closedAt: Date.now(), device: deviceName() },
    version: 1,
    base: 0,
    dirty: 0,
    closing: true,
    batch,
    ...(bookmark.created && { bookmarkId: bookmark.id }),
  };
  await db.update(entry.id, () => entry);

  // Saving takes a moment, and the person may have come back to the tab.
  if (!stillDue(await getTab(tabId), url)) {
    await discardEntry(entry);
    return "in use";
  }
  if (await close(tabId)) {
    await confirmClosed(entry.id);
    return "closed";
  }
  // The browser may still be asking whether to leave the page. The next check settles the entry.
  return "refused";
}

async function discardEntry(entry: StoredRecord): Promise<void> {
  if (entry.bookmarkId && entry.content.type === "entry") {
    await removeBookmark(entry.bookmarkId, entry.content.url);
  }
  await db.remove(entry.id);
}

const confirmClosed = (id: string) =>
  db.update(id, (r) => r && { ...r, closing: false, dirty: 1 });

/** A page can ask to stay open, for example to protect a half-written form. */
async function close(tabId: number): Promise<boolean> {
  const timeout = new Promise((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS));
  await Promise.race([chrome.tabs.remove(tabId).catch(() => {}), timeout]);
  return (await getTab(tabId)) === undefined;
}

/** Settles entries whose tab had not closed yet, because the page objected or the browser stopped. */
async function settleClosing(): Promise<void> {
  const stuck = (await db.all()).filter((r) => r.closing);
  if (stuck.length === 0) return;
  const open = new Set((await openTabs()).map((t) => t.url));
  for (const record of stuck) {
    const isOpen = record.content.type === "entry" && open.has(record.content.url);
    if (isOpen) await discardEntry(record);
    else await confirmClosed(record.id);
  }
}

/** Finished entries, newest first. */
export async function entries() {
  return (await db.all()).filter(isEntry).sort((a, b) => b.content.closedAt - a.content.closedAt);
}

/** The tabs that Undo would bring back: the last group this browser closed. */
export async function lastBatch() {
  const mine = (await entries()).filter((e) => e.batch);
  return mine.filter((e) => e.batch === mine[0]?.batch);
}

/** Reopens a tab, then removes its entry and the bookmark made for it. */
export async function restore(id: string): Promise<void> {
  const record = await db.get(id);
  if (!record || !isEntry(record)) throw new Error("That tab is no longer in the list.");
  const { url } = record.content;
  await chrome.tabs.create({ url, active: false });
  if (record.bookmarkId) await removeBookmark(record.bookmarkId, url);
  await deleteEntry(id);
}

/** Leaves an empty marker behind, so other computers learn about the deletion. */
export const deleteEntry = (id: string) =>
  db.update(id, (r) =>
    r && { id, content: { type: "deleted" }, version: r.version + 1, base: r.base, dirty: 1 },
  );

function deviceName(): string {
  const ua = navigator.userAgent;
  const pick = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(ua))?.[1];
  const browser = pick([[/OPR\//, "Opera"], [/Edg\//, "Edge"], [/Firefox\//, "Firefox"], [/Chrome\//, "Chrome"]]);
  const system = pick([[/Windows/, "Windows"], [/Mac OS/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]]);
  return `${browser ?? "Browser"} on ${system ?? "a computer"}`;
}

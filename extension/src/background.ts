import { saveOnDemand } from "./bookmarks.ts";
import type { Reply, Request, Status } from "./messages.ts";
import { getEnabled, getLimit, setEnabled, setLimit } from "./settings.ts";
import { getSync, sync, syncSoon, turnOff, turnOn } from "./syncing.ts";
import { deleteEntry, entries, lastBatch, refresh, restartClocks, restore, sweep } from "./tabs.ts";
import { isWebUrl } from "../../shared/src/protocol.ts";

const TICK = "tick";
const SYNC = "sync";
const RECENT = 8;

// The browser stops this script when it is idle. Listeners must be added right away on every start.
chrome.tabs.onCreated.addListener(() => void refresh(false));
chrome.tabs.onRemoved.addListener(() => void refresh(false));
chrome.tabs.onReplaced.addListener(() => void refresh(false));
chrome.tabs.onActivated.addListener(() => void refresh(true));
chrome.tabs.onUpdated.addListener((_id, change) => {
  const matters = ["url", "title", "pinned", "audible", "discarded", "groupId"] as const;
  if (matters.some((key) => key in change)) void refresh(false);
});
chrome.runtime.onStartup.addListener(() => void refresh(false).then(syncSoon));
chrome.runtime.onInstalled.addListener(() => void refresh(true));

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name === SYNC) return syncSoon();
  if (name !== TICK) return;
  const used = (await chrome.idle.queryState(60)) === "active";
  if ((await sweep(used)) > 0) syncSoon();
});

// Browsers can drop alarms, so check for them on every start.
void ensureAlarm(TICK, 1);
void ensureAlarm(SYNC, 15);

async function ensureAlarm(name: string, periodInMinutes: number): Promise<void> {
  if (!(await chrome.alarms.get(name))) await chrome.alarms.create(name, { periodInMinutes });
}

async function status(): Promise<Status> {
  const [enabled, limitMs, list, batch, state] = await Promise.all([
    getEnabled(),
    getLimit(),
    entries(),
    lastBatch(),
    getSync(),
  ]);
  return {
    enabled,
    limitMs,
    recent: list.slice(0, RECENT).map(({ id, content: { url, title, closedAt } }) => ({ id, url, title, closedAt })),
    undoCount: batch.length,
    sync: state && { server: state.server, code: state.code, lastSync: state.lastSync, error: state.error },
  };
}

async function handle(request: Request): Promise<unknown> {
  switch (request.type) {
    case "status":
      return status();
    case "set-enabled":
      if (request.enabled && !(await getEnabled())) await restartClocks();
      return setEnabled(request.enabled);
    case "set-limit":
      await setLimit(request.limitMs);
      return syncSoon();
    case "save-page":
      if (!isWebUrl(request.url)) throw new Error("This kind of page can't be saved.");
      await saveOnDemand(request.url, request.title);
      return;
    case "undo":
      for (const entry of await lastBatch()) await restore(entry.id);
      return syncSoon();
    case "restore":
      await restore(request.id);
      return syncSoon();
    case "delete":
      await deleteEntry(request.id);
      return syncSoon();
    case "sync-on":
      return turnOn(request);
    case "sync-now":
      return sync();
    case "sync-off":
      return turnOff(request.deleteServerCopy);
  }
}

chrome.runtime.onMessage.addListener((request: Request, sender, respond: (reply: Reply<unknown>) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(request).then(
    (value) => respond({ ok: true, value }),
    (error: unknown) => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
  return true;
});

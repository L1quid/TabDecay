import { dayName } from "./decay.ts";

const ROOT_TITLE = "Decayed Tabs";
const ON_DEMAND = "On demand";
const ROOT_KEY = "bookmarkRoot";

type Node = chrome.bookmarks.BookmarkTreeNode;

export interface SavedBookmark {
  id: string;
  /** False if the page was already bookmarked in that folder. */
  created: boolean;
}

async function find(id: string): Promise<Node | undefined> {
  try {
    return (await chrome.bookmarks.get(id))[0];
  } catch {
    return undefined;
  }
}

async function rootFolder(): Promise<string> {
  const stored = (await chrome.storage.local.get<Record<string, string>>(ROOT_KEY))[ROOT_KEY];
  // Found by id first, so the person can rename or move the folder.
  if (stored && (await find(stored))) return stored;
  const matches = await chrome.bookmarks.search({ title: ROOT_TITLE });
  const folder =
    matches.find((n) => !n.url) ?? (await chrome.bookmarks.create({ title: ROOT_TITLE })); // In Other Bookmarks.
  await chrome.storage.local.set({ [ROOT_KEY]: folder.id });
  return folder.id;
}

async function save(folderTitle: string, url: string, title: string): Promise<SavedBookmark> {
  const parentId = await rootFolder();
  const folder =
    (await chrome.bookmarks.getChildren(parentId)).find((n) => !n.url && n.title === folderTitle) ??
    (await chrome.bookmarks.create({ parentId, title: folderTitle }));
  const existing = (await chrome.bookmarks.getChildren(folder.id)).find((n) => n.url === url);
  if (existing) return { id: existing.id, created: false };
  const made = await chrome.bookmarks.create({ parentId: folder.id, title: title || url, url });
  if (!(await find(made.id))) throw new Error("The bookmark could not be saved.");
  return { id: made.id, created: true };
}

export const saveDecayed = (url: string, title: string, leftAt: number) => save(dayName(leftAt), url, title);
export const saveOnDemand = (url: string, title: string) => save(ON_DEMAND, url, title);

/** Removes a bookmark that TabDecay made, unless it now points somewhere else. */
export async function removeBookmark(id: string, url: string): Promise<void> {
  if ((await find(id))?.url === url) await chrome.bookmarks.remove(id);
}

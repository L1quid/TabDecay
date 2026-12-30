// The decay rules. Nothing here calls the browser, so every rule can be tested directly.

import { isWebUrl } from "../../shared/src/protocol.ts";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const DEFAULT_LIMIT_MS = 2 * DAY;

/** Time without browser use counts up to this point. After it, clocks pause. */
export const AWAY_AFTER_MS = DAY;

/** How long after a restart a reopened tab can still get its old clock back. */
export const RESTORE_WINDOW_MS = 10 * 60_000;

const MAX_URL_LENGTH = 32_768;

export interface TabInfo {
  id: number;
  url: string;
  title: string;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  incognito: boolean;
  grouped: boolean;
  discarded: boolean;
}

export interface TabRecord {
  id: number;
  url: string;
  title: string;
  /** When the tab was left, or null while it is in use or exempt. */
  leftAt: number | null;
  /** Set when the page asked to stay open. It is not asked again until it goes to another address. */
  refused?: boolean;
}

export interface DecayState {
  records: TabRecord[];
  /** Records from before a restart, waiting for their tab to reappear under a new id. */
  orphans: TabRecord[];
  orphansUntil: number;
  /** When the browser was last used. 0 means never. */
  lastUse: number;
}

export const emptyState = (): DecayState => ({ records: [], orphans: [], orphansUntil: 0, lastUse: 0 });

/** Tabs that never close. Their clock doesn't run either, so it starts fresh afterwards. */
export function isExempt(tab: TabInfo): boolean {
  return (
    tab.active ||
    tab.pinned ||
    tab.audible ||
    tab.incognito ||
    tab.grouped ||
    !isWebUrl(tab.url) ||
    tab.url.length > MAX_URL_LENGTH
  );
}

/** Call when the browser restarts. Tab ids from the last session mean nothing now. */
export function beginSession(state: DecayState, now: number): DecayState {
  const waiting = state.orphansUntil > now ? state.orphans : [];
  return {
    ...state,
    records: [],
    orphans: [...waiting, ...state.records.map(({ refused: _, ...record }) => record)],
    orphansUntil: now + RESTORE_WINDOW_MS,
  };
}

/** Call when the person uses the browser. Moves clocks forward past any long absence. */
export function noteUse(state: DecayState, now: number): DecayState {
  const paused = state.lastUse === 0 ? 0 : Math.max(0, now - state.lastUse - AWAY_AFTER_MS);
  const shift = (r: TabRecord): TabRecord =>
    paused === 0 || r.leftAt === null ? r : { ...r, leftAt: Math.min(now, r.leftAt + paused) };
  return {
    ...state,
    records: state.records.map(shift),
    orphans: state.orphans.map(shift),
    lastUse: now,
  };
}

/** Brings the records in line with the tabs that are open now. */
export function reconcile(state: DecayState, tabs: TabInfo[], now: number): DecayState {
  const open = new Set(tabs.map((t) => t.id));
  const known = new Map(state.records.map((r) => [r.id, r]));
  const gone = state.records.filter((r) => !open.has(r.id));
  const orphans = state.orphansUntil > now ? [...state.orphans] : [];
  const records: TabRecord[] = [];

  for (const tab of tabs) {
    let prior = known.get(tab.id);
    if (!tab.url) {
      // Still loading. Keep what is known until the address arrives.
      if (prior) records.push(prior);
      continue;
    }
    // Unloading a tab can give it a new id.
    if (!prior && tab.discarded) prior = claim(gone, tab);
    if (!prior) prior = claim(orphans, tab);
    const leftAt = isExempt(tab) ? null : Math.min(prior?.leftAt ?? now, now);
    const refused = prior?.refused && prior.url === tab.url;
    records.push({ id: tab.id, url: tab.url, title: tab.title, leftAt, ...(refused && { refused }) });
  }
  return { ...state, records, orphans };
}

/**
 * Takes the record that matches a tab. If several share the address, the title decides,
 * then the newest clock, so an unclear match keeps the tab open longer.
 */
function claim(pool: TabRecord[], tab: TabInfo): TabRecord | undefined {
  const rank = (r: TabRecord) => (r.title === tab.title ? 1 : 0);
  const best = pool
    .filter((r) => r.url === tab.url)
    .sort((a, b) => rank(b) - rank(a) || (b.leftAt ?? Infinity) - (a.leftAt ?? Infinity) || 0)[0];
  if (best) pool.splice(pool.indexOf(best), 1);
  return best;
}

/** The tabs whose time is up, longest unused first. */
export function dueTabs(state: DecayState, tabs: TabInfo[], limitMs: number, now: number): TabRecord[] {
  const clock = state.lastUse === 0 ? now : Math.min(now, state.lastUse + AWAY_AFTER_MS);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  return state.records
    .filter((r) => {
      const tab = byId.get(r.id);
      if (!tab || tab.url !== r.url || isExempt(tab) || r.refused) return false;
      return r.leftAt !== null && clock - r.leftAt >= limitMs;
    })
    .sort((a, b) => a.leftAt! - b.leftAt!);
}

/** A date as a folder name, in the person's own time zone. */
export function dayName(time: number): string {
  const d = new Date(time);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

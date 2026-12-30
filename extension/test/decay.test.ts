import assert from "node:assert/strict";
import { test } from "node:test";
import { beginSession, DAY, dueTabs, emptyState, HOUR, noteUse, reconcile, type DecayState, type TabInfo } from "../src/decay.ts";

const T0 = 1_800_000_000_000;
const LIMIT = 2 * DAY;

const tab = (id: number, more: Partial<TabInfo> = {}): TabInfo => ({
  id, url: `https://example.com/${id}`, title: `Page ${id}`,
  active: false, pinned: false, audible: false, incognito: false, grouped: false, discarded: false, ...more,
});

/** The person uses the browser every hour, with these tabs open. */
function use(state: DecayState, tabs: TabInfo[], from: number, until: number): DecayState {
  for (let now = from; now <= until; now += HOUR) state = reconcile(noteUse(state, now), tabs, now);
  return state;
}

const due = (s: DecayState, tabs: TabInfo[], now: number) => dueTabs(s, tabs, LIMIT, now).map((r) => r.id);

test("a tab closes once it has been unused for the limit, not before", () => {
  const tabs = [tab(1), tab(2, { active: true })];
  const state = use(emptyState(), tabs, T0, T0 + LIMIT);
  assert.deepEqual(due(state, tabs, T0 + LIMIT - 1), []);
  assert.deepEqual(due(state, tabs, T0 + LIMIT), [1]);
});

test("the clock starts when a tab is left, however long it was in use", () => {
  let state = use(emptyState(), [tab(1, { active: true })], T0, T0 + 5 * DAY);
  const left = T0 + 5 * DAY;
  const tabs = [tab(1), tab(2, { active: true })];
  state = use(state, tabs, left, left + LIMIT);
  assert.deepEqual(due(state, tabs, left + LIMIT - 1), []);
  assert.deepEqual(due(state, tabs, left + LIMIT), [1]);
});

test("pinned, audible, grouped, private and browser pages never close, and get a fresh clock afterwards", () => {
  const cases: Partial<TabInfo>[] = [{ pinned: true }, { audible: true }, { grouped: true }, { incognito: true }, { url: "chrome://settings" }, { url: "file:///a" }];
  for (const exempt of cases) {
    let state = use(emptyState(), [tab(1)], T0, T0 + DAY); // Its clock was already running.
    state = use(state, [tab(1, exempt)], T0 + DAY, T0 + 9 * DAY);
    assert.deepEqual(due(state, [tab(1, exempt)], T0 + 9 * DAY), [], JSON.stringify(exempt));
    state = use(state, [tab(1)], T0 + 9 * DAY, T0 + 10 * DAY);
    assert.deepEqual(due(state, [tab(1)], T0 + 10 * DAY), [], JSON.stringify(exempt));
  }
});

test("a long weekend closes nothing", () => {
  const tabs = [tab(1)];
  let state = use(emptyState(), tabs, T0, T0 + HOUR);
  const back = T0 + 4 * DAY;
  // The computer stays on, but nobody uses it.
  assert.deepEqual(due(state, tabs, back), []);
  state = reconcile(noteUse(state, back), tabs, back);
  assert.deepEqual(due(state, tabs, back), []);
  // One hour and one day had counted, so 23 hours are left.
  state = use(state, tabs, back, back + 23 * HOUR);
  assert.deepEqual(due(state, tabs, back + 23 * HOUR - 1), []);
  assert.deepEqual(due(state, tabs, back + 23 * HOUR), [1]);
});

test("nights count towards the limit", () => {
  let state = use(emptyState(), [tab(1)], T0, T0 + 10 * HOUR);
  state = noteUse(state, T0 + DAY);
  assert.equal(state.records[0]!.leftAt, T0);
});

test("clocks survive a restart, although every tab id changes", () => {
  let state = use(emptyState(), [tab(1), tab(2)], T0, T0 + DAY);
  const restart = T0 + DAY + HOUR;
  state = beginSession(state, restart);
  // Id 1 now belongs to another page.
  const tabs = [tab(1, { url: "https://other.example/" }), tab(77, { url: "https://example.com/1", title: "Page 1" })];
  state = reconcile(state, tabs, restart);
  assert.equal(state.records.find((r) => r.id === 77)!.leftAt, T0);
  assert.equal(state.records.find((r) => r.id === 1)!.leftAt, restart);
});

test("tabs restored slowly after a restart still get their clocks, for a while", () => {
  let state = beginSession(use(emptyState(), [tab(1), tab(2)], T0, T0), T0 + HOUR);
  state = reconcile(state, [tab(8, { url: "" })], T0 + HOUR);
  state = reconcile(state, [tab(8, { url: "https://example.com/1" })], T0 + HOUR + 60_000);
  assert.equal(state.records[0]!.leftAt, T0);
  const late = T0 + HOUR + 11 * 60_000;
  state = reconcile(state, [tab(9, { url: "https://example.com/2" })], late);
  assert.equal(state.records[0]!.leftAt, late);
});

test("the same page open twice gets the newest clock first", () => {
  const url = "https://example.com/same";
  let state = reconcile(emptyState(), [tab(1, { url })], T0);
  state = reconcile(state, [tab(1, { url }), tab(2, { url })], T0 + DAY);
  state = beginSession(state, T0 + DAY);
  state = reconcile(state, [tab(5, { url })], T0 + DAY);
  assert.equal(state.records[0]!.leftAt, T0 + DAY);
});

test("an unloaded tab keeps its clock when its id changes", () => {
  let state = reconcile(emptyState(), [tab(1)], T0);
  state = reconcile(state, [tab(50, { url: "https://example.com/1", discarded: true })], T0 + DAY);
  assert.equal(state.records[0]!.leftAt, T0);
});

test("reopening a page in a new tab starts a new clock", () => {
  let state = reconcile(emptyState(), [tab(1)], T0);
  state = reconcile(state, [tab(50, { url: "https://example.com/1" })], T0 + DAY);
  assert.equal(state.records[0]!.leftAt, T0 + DAY);
});

test("a page that asked to stay open is left alone until it goes elsewhere", () => {
  let state = reconcile(emptyState(), [tab(1)], T0);
  state.records[0]!.refused = true;
  state = use(state, [tab(1)], T0, T0 + 5 * DAY);
  assert.deepEqual(due(state, [tab(1)], T0 + 5 * DAY), []);
  const moved = [tab(1, { url: "https://example.com/next" })];
  state = use(state, moved, T0 + 5 * DAY, T0 + 5 * DAY);
  assert.deepEqual(due(state, moved, T0 + 5 * DAY), [1]);
});

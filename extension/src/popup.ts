import { attempt, byId, describe, make, showMessage } from "./dom.ts";
import { ask, type Status } from "./messages.ts";

async function draw(): Promise<void> {
  const status = await ask<Status>({ type: "status" });
  byId<HTMLInputElement>("enabled").checked = status.enabled;
  byId("summary").textContent = status.enabled
    ? `Closes tabs unused for ${describe(status.limitMs)}.${status.sync?.error ? ` Sync problem: ${status.sync.error}` : ""}`
    : "Paused. No tabs will close.";
  const undo = byId<HTMLButtonElement>("undo");
  undo.disabled = status.undoCount === 0;
  undo.textContent = status.undoCount > 1 ? `Undo last ${status.undoCount} closes` : "Undo last close";
  byId("empty").hidden = status.recent.length > 0;
  byId("recent").replaceChildren(
    ...status.recent.map(({ id, url, title }) => {
      const button = make("button", { className: "link", textContent: "Restore" });
      button.setAttribute("aria-label", `Restore ${title || url}`);
      button.onclick = () => attempt(async () => {
        await ask({ type: "restore", id });
        await draw();
      });
      return make(
        "li",
        {},
        make("div", { className: "what", title: url }, make("div", { className: "cut", textContent: title || url })),
        button,
      );
    }),
  );
}

byId<HTMLInputElement>("enabled").onchange = (event) => attempt(async () => {
  await ask({ type: "set-enabled", enabled: (event.target as HTMLInputElement).checked });
  await draw();
});

byId("save").onclick = () => attempt(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await ask({ type: "save-page", url: tab?.url ?? "", title: tab?.title ?? "" });
  showMessage("Bookmarked in Decayed Tabs, On demand.");
});

byId("undo").onclick = () => attempt(async () => {
  await ask({ type: "undo" });
  await draw();
});

void attempt(draw);

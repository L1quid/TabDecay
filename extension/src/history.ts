import { dayName } from "./decay.ts";
import { attempt, byId, make } from "./dom.ts";
import { ask } from "./messages.ts";
import { entries } from "./tabs.ts";
import type { Entry } from "./db.ts";

const PAGE = 500;
let list: Entry[] = [];

async function load(): Promise<void> {
  list = (await entries()).sort((a, b) => b.content.leftAt - a.content.leftAt);
  draw();
}

function draw(): void {
  const words = byId<HTMLInputElement>("search").value.toLowerCase().split(/\s+/).filter(Boolean);
  const found = list.filter(({ content: { title, url } }) => {
    const text = `${title} ${url}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const days = Map.groupBy(found.slice(0, PAGE), (e) => dayName(e.content.leftAt));
  byId("list").replaceChildren(
    ...[...days].flatMap(([day, tabs]) => [
      make("h2", { className: "day", textContent: day }),
      make("ul", {}, ...tabs.map(row)),
    ]),
  );
  const empty = byId("empty");
  empty.hidden = found.length > 0 && found.length <= PAGE;
  empty.textContent =
    found.length > PAGE
      ? `Showing the latest ${PAGE} of ${found.length}. Search to find older tabs.`
      : words.length > 0
        ? "No closed tabs match your search."
        : "Tabs that TabDecay closes will be listed here.";
}

function row({ id, content: { title, url, device } }: Entry): HTMLLIElement {
  const remove = make("button", { className: "link", textContent: "Delete" });
  remove.setAttribute("aria-label", `Delete ${title || url}`);
  remove.onclick = () => attempt(async () => {
    await ask({ type: "delete", id });
    await load();
  });
  return make(
    "li",
    {},
    make(
      "div",
      { className: "what" },
      make("a", { className: "cut", href: url, target: "_blank", rel: "noreferrer", textContent: title || url }),
      make("div", { className: "cut quiet small", textContent: `${url} · ${device}` }),
    ),
    remove,
  );
}

byId("search").oninput = draw;
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void attempt(load);
});
void attempt(load);

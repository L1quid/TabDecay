export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** Builds an element. Text is always set as text, because titles come from web pages. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

export function showMessage(text: string, isError = false): void {
  const box = byId("message");
  box.textContent = text;
  box.classList.toggle("error", isError);
  box.hidden = text === "";
}

/** Runs an action and shows its error, if any. */
export async function attempt(work: () => Promise<void>): Promise<void> {
  showMessage("");
  try {
    await work();
  } catch (error) {
    showMessage(error instanceof Error ? error.message : String(error), true);
  }
}

export function describe(ms: number): string {
  const units: [number, string][] = [[604_800_000, "week"], [86_400_000, "day"], [3_600_000, "hour"], [60_000, "minute"]];
  const [size, name] = units.find(([unit]) => ms % unit === 0) ?? [60_000, "minute"];
  const count = Math.round(ms / size);
  return `${count} ${name}${count === 1 ? "" : "s"}`;
}

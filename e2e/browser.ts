// Runs the real extension in Chromium. Time is simulated by moving stored clocks back.
import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const EXTENSION = new URL("../extension/dist/e2e", import.meta.url).pathname;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const newProfile = () => mkdtempSync(join(tmpdir(), "tabdecay-profile-"));

/** A website where every path is a page, and /form asks before it closes. */
export async function startSite() {
  const server = createServer((req, res) => {
    const name = req.url!.slice(1);
    const guard = name.startsWith("form") ? "<script>onbeforeunload = (e) => e.preventDefault()</script><input id=i>" : "";
    res.setHeader("Content-Type", "text/html");
    res.end(`<title>Page ${name}</title><h1>${name}</h1>${guard}`);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => { server.close(); server.closeAllConnections(); },
  };
}

export async function until<T>(what: string, check: () => Promise<T | false | undefined | null>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export class Browser {
  readonly context: BrowserContext;
  readonly worker: Worker;
  readonly id: string;

  private constructor(context: BrowserContext, worker: Worker) {
    this.context = context;
    this.worker = worker;
    this.id = new URL(worker.url()).host;
  }

  static async start(profile = newProfile(), ...args: string[]): Promise<Browser> {
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      // Playwright would otherwise resize every tab to 1280x720, which can crash Chromium 153 on an unloaded tab.
      viewport: null,
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, ...args],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await until("the extension to start", () => worker.evaluate(() => Boolean(globalThis.chrome?.storage)));
    return new Browser(context, worker);
  }

  stop = () => this.context.close();

  async open(...urls: string[]): Promise<Page[]> {
    const pages: Page[] = [];
    for (const url of urls) {
      const page = await this.context.newPage();
      await page.goto(url);
      pages.push(page);
    }
    return pages;
  }

  /** Opens one of the extension's own pages. */
  async extensionPage(name: string): Promise<Page> {
    return (await this.open(`chrome-extension://${this.id}/${name}.html`))[0]!;
  }

  urls = () => this.worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url!));

  records = () =>
    this.worker.evaluate(async () => (await chrome.storage.local.get<any>("decay")).decay?.records ?? []) as Promise<
      { id: number; url: string; leftAt: number | null }[]
    >;

  /** Makes it look as if a tab was left this long ago. */
  async age(url: string, ms: number): Promise<void> {
    const isOld = async () => (await this.records()).some((r) => r.url === url && Date.now() - r.leftAt! >= ms);
    await until(`the clock of ${url}`, async () =>
      (await this.records()).some((r) => r.url === url && r.leftAt !== null));
    // The extension can save its own copy at the same moment, so write until the change stays.
    await until(`an older clock for ${url}`, async () => {
      await this.worker.evaluate(async ([url, ms]) => {
        const { decay } = await chrome.storage.local.get<any>("decay");
        for (const r of decay.records) if (r.url === url) r.leftAt = Date.now() - ms;
        await chrome.storage.local.set({ decay });
      }, [url, ms] as const);
      await new Promise((r) => setTimeout(r, 300));
      return isOld();
    });
  }

  setLastUse = (ago: number) =>
    this.worker.evaluate(async (ago) => {
      const { decay } = await chrome.storage.local.get<any>("decay");
      decay.lastUse = Date.now() - ago;
      await chrome.storage.local.set({ decay });
    }, ago);

  /** Runs the minute check now and waits for it to finish. */
  async check(): Promise<void> {
    const before = await this.worker.evaluate(async () => {
      const { decay } = await chrome.storage.local.get<any>("decay");
      await chrome.alarms.create("tick", { when: Date.now() });
      return decay.lastUse as number;
    });
    await until("the check", () =>
      this.worker.evaluate(async (before) => {
        const { decay } = await chrome.storage.local.get<any>("decay");
        return decay.lastUse > before;
      }, before));
    // The check holds its turn until every due tab has been dealt with.
    await new Promise((r) => setTimeout(r, 1000));
  }

  /** Bookmarks inside Decayed Tabs, as "folder/title". */
  bookmarks = () =>
    this.worker.evaluate(async () => {
      const root = (await chrome.bookmarks.search({ title: "Decayed Tabs" }))[0];
      if (!root) return [];
      const [tree] = await chrome.bookmarks.getSubTree(root.id);
      return tree!.children!.flatMap((f) => f.children!.map((b) => `${f.title}/${b.title}`));
    });

  ask = async (request: object): Promise<any> => {
    const page = this.context.pages().find((p) => p.url().endsWith("/history.html")) ?? (await this.extensionPage("history"));
    return page.evaluate((r) => chrome.runtime.sendMessage(r), request);
  };
}

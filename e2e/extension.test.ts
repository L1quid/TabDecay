import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { dayName } from "../extension/src/decay.ts";
import { Browser, DAY, HOUR, newProfile, startSite, until } from "./browser.ts";

let site: Awaited<ReturnType<typeof startSite>>;
before(async () => { site = await startSite(); });
after(() => site.stop());

async function withBrowser(work: (b: Browser) => Promise<void>): Promise<void> {
  const browser = await Browser.start();
  try {
    await work(browser);
  } finally {
    await browser.stop();
  }
}

describe("extension", { concurrency: 4 }, () => {
  test("an unused tab is bookmarked by date and closed, and undo brings it back", () => withBrowser(async (b) => {
    const [old, recent] = [`${site.url}/old`, `${site.url}/recent`];
    await b.open(old, recent, `${site.url}/active`);
    await b.age(old, 2 * DAY + HOUR);
    await b.age(recent, 2 * DAY - HOUR);
    await b.check();
    await until("the tab to close", async () => !(await b.urls()).includes(old));
    assert.ok((await b.urls()).includes(recent));
    assert.deepEqual(await b.bookmarks(), [`${dayName(Date.now() - 2 * DAY - HOUR)}/Page old`]);

    const popup = await b.extensionPage("popup");
    await popup.getByText("Page old").waitFor();
    await popup.getByRole("button", { name: "Undo last close" }).click();
    await until("the tab to return", async () => (await b.urls()).includes(old));
    assert.deepEqual(await b.bookmarks(), []);
    await until("a fresh clock", async () => (await b.records()).some((r) => r.url === old && Date.now() - r.leftAt! < 60_000));
  }));

  test("pinned, grouped and active tabs stay open", () => withBrowser(async (b) => {
    const [pinned, grouped, active] = ["pinned", "grouped", "active"].map((n) => `${site.url}/${n}`) as [string, string, string];
    await b.open(pinned, grouped, active);
    await b.age(pinned, 9 * DAY);
    await b.age(grouped, 9 * DAY);
    await b.worker.evaluate(async ([pinned, grouped]) => {
      const tabs = await chrome.tabs.query({});
      await chrome.tabs.update(tabs.find((t) => t.url === pinned)!.id!, { pinned: true });
      await chrome.tabs.group({ tabIds: tabs.find((t) => t.url === grouped)!.id! });
    }, [pinned, grouped]);
    await b.check();
    const urls = await b.urls();
    for (const url of [pinned, grouped, active]) assert.ok(urls.includes(url), url);
    assert.deepEqual(await b.bookmarks(), []);
  }));

  test("a page that asks before closing stays open and leaves nothing behind", () => withBrowser(async (b) => {
    const form = `${site.url}/form`;
    const [page] = await b.open(form);
    await page!.fill("#i", "half-written"); // Browsers only honour the request after input.
    page!.on("dialog", (d) => d.dismiss());
    await b.open(`${site.url}/active`);
    await b.age(form, 9 * DAY);
    await b.check();
    // The first check gives the page five seconds, and the next one tidies up.
    await until("the refusal", async () => (await b.records()).some((r: any) => r.url === form && r.refused));
    await b.check();
    assert.ok((await b.urls()).includes(form));
    assert.deepEqual(await b.bookmarks(), []);
    assert.equal((await b.ask({ type: "status" })).value.recent.length, 0);
  }));

  test("clocks survive a browser restart", async () => {
    const profile = newProfile();
    const url = `${site.url}/restart`;
    let b = await Browser.start(profile);
    await b.open(url, `${site.url}/active`);
    await b.age(url, 2 * DAY + HOUR);
    const oldId = (await b.records()).find((r) => r.url === url)!.id;
    await b.stop();
    b = await Browser.start(profile, "--restore-last-session");
    try {
      // The browser itself reopens the tabs.
      const record = await until("the old clock", async () =>
        (await b.records()).find((r) => r.url === url && Date.now() - r.leftAt! > 2 * DAY && r.leftAt));
      assert.notEqual(record.id, oldId);
      await b.check();
      await until("the tab to close", async () => !(await b.urls()).includes(url));
      assert.equal((await b.bookmarks()).length, 1);
    } finally {
      await b.stop();
    }
  });

  test("an unloaded tab keeps its clock and closes on time", () => withBrowser(async (b) => {
    const url = `${site.url}/unloaded`;
    await b.open(url, `${site.url}/active`);
    await b.age(url, DAY);
    const changed = await b.worker.evaluate(async (url) => {
      const id = (await chrome.tabs.query({})).find((t) => t.url === url)!.id!;
      return (await chrome.tabs.discard(id))!.id !== id;
    }, url);
    assert.ok(changed, "the browser gave the unloaded tab a new id");
    await new Promise((r) => setTimeout(r, 1000));
    const record = (await b.records()).find((r) => r.url === url)!;
    assert.ok(Date.now() - record.leftAt! >= DAY);
    await b.age(url, 3 * DAY);
    await b.check();
    await until("the tab to close", async () => !(await b.urls()).includes(url));
  }));

  test("coming back after a long weekend closes nothing", () => withBrowser(async (b) => {
    const url = `${site.url}/weekend`;
    await b.open(url, `${site.url}/active`);
    await b.age(url, 4 * DAY);
    await b.setLastUse(4 * DAY - HOUR);
    await b.check();
    assert.ok((await b.urls()).includes(url));
  }));

  test("turning TabDecay back on gives tabs a fresh clock", () => withBrowser(async (b) => {
    const url = `${site.url}/paused`;
    await b.open(url, `${site.url}/active`);
    await b.ask({ type: "set-enabled", enabled: false });
    await b.age(url, 9 * DAY);
    await b.check();
    assert.ok((await b.urls()).includes(url));
    await b.ask({ type: "set-enabled", enabled: true });
    await b.check();
    assert.ok((await b.urls()).includes(url));
  }));

  test("two browsers share closed tabs through a server that holds only encrypted data", async () => {
    const data = mkdtempSync(join(tmpdir(), "tabdecay-server-"));
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const server = spawn(process.execPath, [new URL("../server/src/main.ts", import.meta.url).pathname], {
      env: { ...process.env, PORT: String(port), DATABASE_PATH: join(data, "db.sqlite") },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await once(server.stdout, "data");
    const [a, b] = await Promise.all([Browser.start(), Browser.start()]);
    try {
      const url = `${site.url}/very-secret-address`;
      await a.open(url, `${site.url}/active`);

      const setup = await a.extensionPage("options");
      await setup.fill("#server", `http://127.0.0.1:${port}`);
      await setup.click("#sync-start");
      await setup.click("#show-code");
      const code = await until("the code", () => setup.textContent("#shown-code"));

      const join_ = await b.extensionPage("options");
      await join_.fill("#server", `http://127.0.0.1:${port}`);
      await join_.getByLabel("I have a sync code").check();
      await join_.fill("#code", code.toLowerCase());
      await join_.click("#sync-start");
      await join_.getByText("Last synced").waitFor();

      await setup.fill("#amount", "3");
      await setup.click("#limit-form button");
      await a.age(url, 4 * DAY);
      await a.check();
      await until("the entry on the other computer", async () => {
        await b.ask({ type: "sync-now" });
        const { value } = await b.ask({ type: "status" });
        return value.limitMs === 3 * DAY && value.recent.some((e: any) => e.url === url);
      });

      const files = readdirSync(data).map((f) => readFileSync(join(data, f)).toString("latin1")).join("");
      assert.ok(files.length > 1000);
      for (const secret of ["very-secret", "127.0.0.1", "entry", "settings", code, code.replaceAll("-", "")]) {
        assert.ok(!files.includes(secret), `the server's files contain "${secret}"`);
      }

      // Deleting on one computer deletes on the other.
      const { value } = await b.ask({ type: "status" });
      await b.ask({ type: "delete", id: value.recent[0].id });
      await until("the deletion on the first computer", async () => {
        await b.ask({ type: "sync-now" });
        await a.ask({ type: "sync-now" });
        return (await a.ask({ type: "status" })).value.recent.length === 0;
      });

      await setup.reload();
      await setup.click("#stop-delete");
      await setup.click("#confirm-delete");
      await setup.getByText("the server's copy is deleted").waitFor();
      assert.equal((await b.ask({ type: "sync-now" })).error, "This server has no data for this sync code.");
    } finally {
      await Promise.all([a.stop(), b.stop()]);
      server.kill();
    }
  });
});

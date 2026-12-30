// Usage: node extension/build.mjs [--e2e]
// TABDECAY_SYNC_URL sets the sync server that is filled in by default.
import { build } from "esbuild";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";

const e2e = process.argv.includes("--e2e");
const root = new URL(".", import.meta.url).pathname;
const out = `${root}dist/${e2e ? "e2e" : "chromium"}`;

const manifest = {
  manifest_version: 3,
  name: "TabDecay",
  description: "Bookmarks and closes tabs you stopped using. Undo any time, and sync the list with encryption.",
  version: "2.0.0",
  minimum_chrome_version: "123",
  icons: icons(),
  action: { default_title: "TabDecay", default_popup: "popup.html", default_icon: icons() },
  options_page: "options.html",
  background: { service_worker: "background.js", type: "module" },
  permissions: ["tabs", "bookmarks", "storage", "unlimitedStorage", "alarms", "idle"],
  // Asked for one address at a time, when the person picks a sync server.
  optional_host_permissions: ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"],
  incognito: "not_allowed",
  // A test can't click the browser's permission prompt.
  ...(e2e && { host_permissions: ["http://127.0.0.1/*"] }),
};

function icons() {
  return Object.fromEntries([16, 32, 48, 128].map((n) => [n, `icons/${n}.png`]));
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(`${root}static`, out, { recursive: true });
await cp(`${root}LICENSE`, `${out}/LICENSE`);
await writeFile(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
// Never minified: Opera's store doesn't accept minified code.
await build({
  entryPoints: ["background", "popup", "options", "history"].map((n) => `${root}src/${n}.ts`),
  outdir: out,
  bundle: true,
  format: "esm",
  target: "chrome123",
  define: { DEFAULT_SYNC_SERVER: JSON.stringify(process.env.TABDECAY_SYNC_URL ?? "") },
});
console.log(`Built ${out}`);

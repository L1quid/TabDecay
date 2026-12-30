import { attempt, byId, describe, showMessage } from "./dom.ts";
import { ask, type Status } from "./messages.ts";
import { normalizeServer } from "./sync.ts";

declare const DEFAULT_SYNC_SERVER: string;

const input = (id: string) => byId<HTMLInputElement>(id);
let status: Status;

async function draw(): Promise<void> {
  status = await ask<Status>({ type: "status" });
  const { sync } = status;
  byId("sync-off").hidden = sync !== null;
  byId("sync-on").hidden = sync === null;
  byId("confirm").hidden = true;
  byId("shown-code").hidden = true;
  byId("show-code").textContent = "Show sync code";
  if (!sync) return;
  const when = sync.lastSync ? `Last synced ${new Date(sync.lastSync).toLocaleString()}.` : "Not synced yet.";
  byId("sync-status").textContent = `Using ${sync.server}. ${when}${sync.error ? ` ${sync.error}` : ""}`;
  byId("sync-status").classList.toggle("error", sync.error !== null);
}

function drawLimit(): void {
  const unit = [...byId<HTMLSelectElement>("unit").options].map((o) => Number(o.value)).findLast((ms) => status.limitMs % ms === 0) ?? 60_000;
  input("amount").value = String(Math.round(status.limitMs / unit));
  byId<HTMLSelectElement>("unit").value = String(unit);
}

/** The permission covers one host, on any port. */
const permissionFor = (server: string) => {
  const url = new URL(server);
  return { origins: [`${url.protocol}//${url.hostname}/*`] };
};

byId<HTMLFormElement>("limit-form").onsubmit = (event) => {
  event.preventDefault();
  void attempt(async () => {
    const limitMs = Number(input("amount").value) * Number(byId<HTMLSelectElement>("unit").value);
    await ask({ type: "set-limit", limitMs });
    await draw();
    showMessage(`Saved. Tabs close after ${describe(limitMs)} without use.`);
  });
};

for (const radio of document.querySelectorAll<HTMLInputElement>("input[name=mode]")) {
  radio.onchange = () => {
    const join = radio.value === "join";
    byId("code-field").hidden = !join;
    byId("invite-field").hidden = join;
    input("code").required = join;
  };
}

byId<HTMLFormElement>("sync-form").onsubmit = (event) => {
  event.preventDefault();
  void attempt(async () => {
    const server = normalizeServer(input("server").value);
    // This must come first: browsers only allow the prompt right after a click.
    if (!(await chrome.permissions.request(permissionFor(server)))) {
      throw new Error("Sync needs permission to contact that server.");
    }
    const join = document.querySelector<HTMLInputElement>("input[name=mode]:checked")!.value === "join";
    const button = byId<HTMLButtonElement>("sync-start");
    button.disabled = true;
    try {
      await ask({ type: "sync-on", server, join, code: input("code").value, invite: input("invite").value.trim() });
    } finally {
      button.disabled = false;
    }
    await draw();
  });
};

byId("show-code").onclick = () => {
  const box = byId("shown-code");
  box.textContent = status.sync?.code ?? "";
  box.hidden = !box.hidden;
  byId("show-code").textContent = box.hidden ? "Show sync code" : "Hide sync code";
};

byId("copy-code").onclick = () => attempt(async () => {
  await navigator.clipboard.writeText(status.sync?.code ?? "");
  showMessage("Sync code copied.");
});

byId("sync-now").onclick = () => attempt(async () => {
  try {
    await ask({ type: "sync-now" });
  } finally {
    await draw();
  }
});

async function stop(deleteServerCopy: boolean): Promise<void> {
  const server = status.sync?.server;
  await ask({ type: "sync-off", deleteServerCopy });
  if (server) await chrome.permissions.remove(permissionFor(server)).catch(() => {});
  await draw();
  showMessage(deleteServerCopy ? "Sync is off and the server's copy is deleted." : "Sync is off on this computer.");
}

byId("stop").onclick = () => attempt(() => stop(false));
byId("stop-delete").onclick = () => (byId("confirm").hidden = false);
byId("cancel-delete").onclick = () => (byId("confirm").hidden = true);
byId("confirm-delete").onclick = () => attempt(() => stop(true));

// While a first sync runs, the background updates the status.
chrome.storage.local.onChanged.addListener((changes) => {
  if ("sync" in changes) void draw();
});

input("server").value = DEFAULT_SYNC_SERVER;
void attempt(async () => {
  await draw();
  drawLimit();
});

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createSyncServer, defaults } from "./server.ts";

const env = process.env;

function number(name: string, fallback: number): number {
  const text = env[name];
  if (!text) return fallback;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a whole number above 0.`);
  return value;
}

const databasePath = env.DATABASE_PATH || defaults.databasePath;
mkdirSync(dirname(databasePath), { recursive: true });

const server = createSyncServer({
  databasePath,
  inviteCode: env.INVITE_CODE ?? "",
  quotaBytes: number("QUOTA_MB", defaults.quotaBytes / 1e6) * 1e6,
  requestsPerMinute: number("REQUESTS_PER_MINUTE", defaults.requestsPerMinute),
  accountsPerHour: number("ACCOUNTS_PER_HOUR", defaults.accountsPerHour),
  trustProxy: env.TRUST_PROXY === "1",
});

const port = number("PORT", 8787);
const host = env.HOST || "127.0.0.1";
server.listen(port, host, () => console.log(`TabDecay sync server on http://${host}:${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
  });
}

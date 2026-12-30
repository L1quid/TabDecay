import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import {
  MAX_BATCH,
  PROTOCOL_VERSION,
  type InfoResponse,
  type WireWrite,
} from "../../shared/src/protocol.ts";
import { RateLimiter } from "./limits.ts";
import { QuotaError, Store } from "./store.ts";

export interface ServerOptions {
  databasePath: string;
  /** If set, creating an account needs this code. */
  inviteCode: string;
  quotaBytes: number;
  maxRecordBytes: number;
  requestsPerMinute: number;
  accountsPerHour: number;
  /** Read the visitor's address from X-Forwarded-For. Only safe behind a proxy that sets it. */
  trustProxy: boolean;
}

export const defaults: ServerOptions = {
  databasePath: "data/tabdecay.sqlite",
  inviteCode: "",
  quotaBytes: 100_000_000,
  maxRecordBytes: 2_000_000,
  requestsPerMinute: 300,
  accountsPerHour: 20,
  trustProxy: false,
};

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sha256 = (text: string) => createHash("sha256").update(text).digest();
const RECORD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TOKEN = /^Bearer ([A-Za-z0-9_-]{43})$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function createSyncServer(overrides: Partial<ServerOptions> = {}): Server {
  const options = { ...defaults, ...overrides };
  const maxBody = Math.max(4_000_000, options.maxRecordBytes * 2);
  const store = new Store(options.databasePath, options.quotaBytes);
  const requests = new RateLimiter(options.requestsPerMinute, 60_000);
  const signups = new RateLimiter(options.accountsPerHour, 3_600_000);

  async function handle(req: IncomingMessage): Promise<object> {
    const ip = visitor(req, options.trustProxy);
    if (!requests.allow(ip)) throw tooMany();
    const url = new URL(req.url ?? "/", "http://server");
    const route = `${req.method} ${url.pathname}`;

    if (route === "GET /v1/info") {
      return {
        protocol: PROTOCOL_VERSION,
        inviteRequired: options.inviteCode !== "",
        maxRecordBytes: options.maxRecordBytes,
        quotaBytes: options.quotaBytes,
      } satisfies InfoResponse;
    }

    const token = TOKEN.exec(req.headers.authorization ?? "")?.[1];
    if (!token) throw new HttpError(401, "signed-out", "A sign-in key is needed.");
    const account = sha256(token).toString("hex");

    if (route === "POST /v1/account") {
      const { invite } = (await readJson(req, 10_000)) as { invite?: unknown };
      if (store.hasAccount(account)) return {};
      // Counted before the code is checked, which also limits guessing.
      if (!signups.allow(ip)) throw tooMany();
      if (options.inviteCode && !sameText(String(invite ?? ""), options.inviteCode)) {
        throw new HttpError(403, "invite", "This server needs a valid invite code.");
      }
      store.createAccount(account);
      return {};
    }

    if (!store.hasAccount(account)) {
      throw new HttpError(401, "unknown-code", "This server has no data for this sync code.");
    }
    switch (route) {
      case "DELETE /v1/account":
        store.deleteAccount(account);
        return {};
      case "GET /v1/records": {
        const since = Number(url.searchParams.get("since") ?? 0);
        if (!Number.isSafeInteger(since) || since < 0) throw invalid("since");
        return store.pull(account, since);
      }
      case "POST /v1/records": {
        const writes = checkWrites(await readJson(req, maxBody), options.maxRecordBytes);
        // The account can be deleted while the body is still arriving.
        if (!store.hasAccount(account)) {
          throw new HttpError(401, "unknown-code", "This server has no data for this sync code.");
        }
        return store.push(account, writes);
      }
    }
    throw new HttpError(404, "not-found", "There is nothing here.");
  }

  const server = createServer(async (req, res) => {
    let status = 200;
    let body: object;
    try {
      body = await handle(req);
    } catch (error) {
      let known = error;
      if (error instanceof QuotaError) {
        known = new HttpError(413, "quota", "The storage limit for this sync code has been reached.");
      }
      if (!(known instanceof HttpError)) {
        console.error(error);
        known = new HttpError(500, "server", "The server had a problem.");
      }
      const e = known as HttpError;
      status = e.status;
      body = { error: e.code, message: e.message };
    }
    // An unread body would otherwise be taken for the next request.
    if (!req.complete) res.setHeader("Connection", "close");
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(body));
  });
  server.on("close", () => store.close());
  return server;
}

function visitor(req: IncomingMessage, trustProxy: boolean): string {
  const forwarded = trustProxy ? String(req.headers["x-forwarded-for"] ?? "") : "";
  // The proxy adds the last address. Anything before it can be made up by the visitor.
  return forwarded.split(",").at(-1)!.trim() || req.socket.remoteAddress || "unknown";
}

const sameText = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));
const tooMany = () => new HttpError(429, "too-many", "Too many requests. Try again later.");
const invalid = (what: string) => new HttpError(400, "invalid", `The request has an invalid ${what}.`);

async function readJson(req: IncomingMessage, limit: number): Promise<object> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "too-large", "The request is too large.");
    chunks.push(chunk);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof value === "object" && value !== null) return value;
  } catch {
    // Handled below.
  }
  throw invalid("body");
}

function checkWrites(body: object, maxRecordBytes: number): WireWrite[] {
  const { records } = body as { records?: unknown };
  if (!Array.isArray(records) || records.length > MAX_BATCH) throw invalid("record list");
  const seen = new Set<string>();
  return records.map((r: Partial<WireWrite> | null) => {
    if (typeof r?.id !== "string" || !RECORD_ID.test(r.id) || seen.has(r.id)) throw invalid("record id");
    if (!Number.isSafeInteger(r.version) || !Number.isSafeInteger(r.base)) throw invalid("version");
    if (r.base! < 0 || r.version! <= r.base!) throw invalid("version");
    if (typeof r.data !== "string" || !BASE64.test(r.data)) throw invalid("record");
    if (r.data.length > maxRecordBytes) throw new HttpError(413, "too-large", "A record is too large.");
    seen.add(r.id);
    return { id: r.id, version: r.version!, base: r.base!, data: r.data };
  });
}

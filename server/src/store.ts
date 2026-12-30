import { DatabaseSync } from "node:sqlite";
import type { PullResponse, PushResponse, WireRecord, WireWrite } from "../../shared/src/protocol.ts";

const PAGE_RECORDS = 200;
const PAGE_BYTES = 4_000_000;

export class QuotaError extends Error {}

/** Holds encrypted records. Accounts are known only by a hash of their sign-in key. */
export class Store {
  readonly #db: DatabaseSync;
  readonly #quota: number;

  constructor(path: string, quotaBytes: number) {
    this.#quota = quotaBytes;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL DEFAULT 0,
        bytes INTEGER NOT NULL DEFAULT 0,
        created_day TEXT NOT NULL DEFAULT (date('now'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS records (
        account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        version INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (account, id)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS records_by_seq ON records (account, seq);
    `);
  }

  close(): void {
    this.#db.close();
  }

  hasAccount(account: string): boolean {
    return this.#db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(account) !== undefined;
  }

  createAccount(account: string): void {
    this.#db.prepare("INSERT OR IGNORE INTO accounts (id) VALUES (?)").run(account);
  }

  deleteAccount(account: string): void {
    this.#db.prepare("DELETE FROM accounts WHERE id = ?").run(account);
  }

  pull(account: string, since: number): PullResponse {
    const latest = this.#db.prepare("SELECT seq FROM accounts WHERE id = ?").get(account) as { seq: number };
    // The database was restored from a backup, so the browser has to start over.
    if (since > latest.seq) return { records: [], cursor: 0, more: true };
    const rows = this.#db
      .prepare("SELECT id, version, data, seq FROM records WHERE account = ? AND seq > ? ORDER BY seq LIMIT ?")
      .iterate(account, since, PAGE_RECORDS + 1) as Iterable<WireRecord & { seq: number }>;
    const records: WireRecord[] = [];
    let cursor = since;
    let bytes = 0;
    let more = false;
    for (const { seq, id, version, data } of rows) {
      bytes += data.length;
      if (records.length === PAGE_RECORDS || (records.length > 0 && bytes > PAGE_BYTES)) {
        more = true;
        break;
      }
      records.push({ id, version, data });
      cursor = seq;
    }
    return { records, cursor, more };
  }

  /** Accepts a write only if it replaces the version the server holds now. All or nothing on quota. */
  push(account: string, writes: WireWrite[]): PushResponse {
    const find = this.#db.prepare("SELECT id, version, data FROM records WHERE account = ? AND id = ?");
    const save = this.#db.prepare(
      `INSERT INTO records (account, id, version, seq, data) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (account, id) DO UPDATE SET version = excluded.version, seq = excluded.seq, data = excluded.data`,
    );
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.#db.prepare("SELECT seq, bytes FROM accounts WHERE id = ?").get(account) as
        | { seq: number; bytes: number }
        | undefined;
      if (!row) throw new Error("The account does not exist.");
      const before = row.bytes;
      let { seq, bytes } = row;
      const accepted: string[] = [];
      const conflicts: WireRecord[] = [];
      for (const w of writes) {
        const held = find.get(account, w.id) as unknown as WireRecord | undefined;
        // If the server lost the record, there is nothing to conflict with, so the write is accepted.
        if (held && held.version !== w.base) {
          conflicts.push({ id: held.id, version: held.version, data: held.data });
          continue;
        }
        bytes += w.data.length - (held?.data.length ?? 0);
        save.run(account, w.id, w.version, ++seq, w.data);
        accepted.push(w.id);
      }
      // Writes that shrink the account are always allowed, so a full account can still delete.
      if (bytes > this.#quota && bytes > before) throw new QuotaError();
      this.#db.prepare("UPDATE accounts SET seq = ?, bytes = ? WHERE id = ?").run(seq, bytes, account);
      this.#db.exec("COMMIT");
      return { accepted, conflicts };
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}

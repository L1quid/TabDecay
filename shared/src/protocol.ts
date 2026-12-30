// The sync protocol, version 1. See docs/sync-protocol.md.

export const PROTOCOL_VERSION = 1;
export const MAX_BATCH = 100;

/** A record as the server holds it. The server cannot read `data`. */
export interface WireRecord {
  id: string;
  version: number;
  data: string;
}

/** A write. `base` is the version it replaces, or 0 for a new record. */
export interface WireWrite extends WireRecord {
  base: number;
}

export interface InfoResponse {
  protocol: number;
  inviteRequired: boolean;
  maxRecordBytes: number;
  quotaBytes: number;
}

export interface PullResponse {
  records: WireRecord[];
  cursor: number;
  more: boolean;
}

export interface PushResponse {
  accepted: string[];
  /** What the server holds instead, for each write whose `base` was out of date. */
  conflicts: WireRecord[];
}

/** What a record holds once decrypted. */
export type Content = EntryContent | DeletedContent | SettingsContent;

export interface EntryContent {
  type: "entry";
  url: string;
  title: string;
  /** When the tab was last used, in milliseconds since the epoch. */
  leftAt: number;
  closedAt: number;
  device: string;
}

export interface DeletedContent {
  type: "deleted";
}

export interface SettingsContent {
  type: "settings";
  limitMs: number;
  updatedAt: number;
}

export function isWebUrl(url: unknown): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url) && URL.canParse(url);
}

/** Checks decrypted content, which may come from another version or a damaged client. */
export function isContent(value: unknown): value is Content {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case "deleted":
      return true;
    case "settings":
      return isLimit(v.limitMs) && Number.isFinite(v.updatedAt);
    case "entry":
      return (
        isWebUrl(v.url) &&
        typeof v.title === "string" &&
        Number.isFinite(v.leftAt) &&
        Number.isFinite(v.closedAt) &&
        typeof v.device === "string"
      );
    default:
      return false;
  }
}

export const MIN_LIMIT_MS = 60_000;
export const MAX_LIMIT_MS = 366 * 86_400_000;

export function isLimit(ms: unknown): ms is number {
  return typeof ms === "number" && ms >= MIN_LIMIT_MS && ms <= MAX_LIMIT_MS;
}

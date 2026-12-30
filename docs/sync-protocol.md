# Sync protocol, version 1

The server stores encrypted records and hands them back. It can't read them. The code is in
`shared/src/crypto.ts`, `extension/src/sync.ts` and `server/src`.

This design has not had an independent security review yet.

## Sync code

A sync code is 160 random bits, written as 32 characters of Crockford base32 and 4 checksum characters.
It is the only secret. HKDF-SHA-256 derives three values from it, with 32 zero bytes as the salt:

| Info string | Result |
| --- | --- |
| `tabdecay/v1/encryption` | AES-256-GCM key. Never leaves the browser. |
| `tabdecay/v1/auth/<server address>` | 256-bit sign-in key, sent as a bearer token |
| `tabdecay/v1/settings-id` | The id of the settings record |

The sign-in key depends on the server's address, so one server can't use it on another. The server
stores only its SHA-256 hash.

## Records

A record has an `id` (UUID), a `version` (whole number) and `data`. The data is base64 of a random
12-byte IV followed by the AES-GCM ciphertext and tag. The additional data is
`tabdecay/v1/<id>/<version>`, so a record can't pass as another record or version.

The plain text is JSON, padded with spaces to a multiple of 256 bytes. It is one of:

- `{ type: "entry", url, title, leftAt, closedAt, device }`
- `{ type: "settings", limitMs, updatedAt }`
- `{ type: "deleted" }`

## Requests

Every request except `GET /v1/info` needs `Authorization: Bearer <sign-in key>`. Errors are
`{ error, message }`.

| Request | Purpose |
| --- | --- |
| `GET /v1/info` | Protocol version, limits, and whether an invite code is needed |
| `POST /v1/account` `{ invite }` | Starts storing data for a sync code |
| `DELETE /v1/account` | Deletes everything stored for it |
| `GET /v1/records?since=<cursor>` | Records that changed after the cursor, as `{ records, cursor, more }` |
| `POST /v1/records` `{ records }` | Up to 100 writes, as `{ id, version, base, data }` |

`base` is the version that a write replaces, or 0 for a new record. If the server holds another version,
it changes nothing and returns that version in `conflicts`. The browser merges the two and tries again.

If a browser's cursor is ahead of the server, the server was restored from a backup. It answers with
cursor 0, and the browser reads everything again.

## Merging

- A deletion wins over everything.
- For settings, the latest `updatedAt` wins.
- Entries never change after they are written.

## What the server can learn

It sees IP addresses, when each browser syncs, how many records there are, their size in steps of 256
bytes, and which records change. It can withhold records or show a new browser an old version. It can't
read, change or invent them.

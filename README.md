# TabDecay

A browser extension that bookmarks and closes the tabs you stopped using, with encrypted sync between
your computers.

TabDecay 2 is a rewrite of the [2013 Chrome extension](https://github.com/L1quid/TabDecay/tree/eab66d1).
It is in development and not in any store yet.

## What it does

- A tab closes after 2 days without use. You can change the limit in settings.
- Before a tab closes, it is bookmarked in Decayed Tabs, in a folder for the day you last used it.
- Undo in the toolbar popup reopens the last tabs that closed.
- Active, pinned, grouped and private tabs stay open, and so do tabs playing sound.
- Clocks survive a browser restart, and pause when you're away for more than a day.
- If a page asks you to confirm before leaving, it stays open and TabDecay doesn't ask it again.
- Sync is optional and off by default. The server only holds data that it can't read.

## Try it in Chrome, Edge or Opera

You need Node.js 22.18 or later.

```sh
npm ci
npm run build
```

Open the browser's extensions page, turn on developer mode, choose **Load unpacked**, and select
`extension/dist/chromium`.

## Run a sync server

From the repository root:

```sh
docker build -f server/Dockerfile -t tabdecay-sync .
docker run -d --name tabdecay-sync -p 127.0.0.1:8787:8787 -v tabdecay:/data \
  -e INVITE_CODE=choose-something-long -e TRUST_PROXY=1 tabdecay-sync
```

Put a reverse proxy with HTTPS in front of it, because browsers on other computers need an `https://`
address. With [Caddy](https://caddyserver.com), this is enough:

```
sync.example.com {
	reverse_proxy 127.0.0.1:8787
}
```

Then enter `https://sync.example.com` in TabDecay's settings. Use the same address on every computer,
because the sign-in key depends on it.

To try sync on one computer without Docker, run `npm run server` and use `http://localhost:8787`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `INVITE_CODE` | none | If set, new sync codes need it. Set it, or anyone who finds your server can store data on it. |
| `QUOTA_MB` | 100 | Storage for each sync code |
| `REQUESTS_PER_MINUTE` | 300 | Limit for each IP address |
| `ACCOUNTS_PER_HOUR` | 20 | New sync codes for each IP address |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy, so limits use the visitor's address |
| `DATABASE_PATH` | `data/tabdecay.sqlite` | Where data is stored (`/data/tabdecay.sqlite` in Docker) |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Where the server listens (`0.0.0.0` in Docker) |

## Develop

| Command | What it does |
| --- | --- |
| `npm test` | Tests the decay rules, encryption, sync and server |
| `npm run e2e` | Tests the extension in Chromium. Run `npx playwright install chromium` once first. |
| `npm run typecheck` | Checks types |

Set `TABDECAY_SYNC_URL` when building to fill in a default sync server. The sync protocol and its
encryption are described in [docs/sync-protocol.md](docs/sync-protocol.md).

## Licences

- `extension` and `shared`: [MIT](extension/LICENSE)
- `server`: [AGPL 3.0 or later](server/LICENSE)

Written by Daniel Green. Contributors to the 2013 version: Ben Engebreth, Lee Cunliffe, Chris Kiahtipes
and Joshua Teitelbaum.

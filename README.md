# Discord Data Browser

A zero-dependency web app for browsing a personal Discord data export. A plain
Node.js backend (`server.js`, stdlib only — no npm packages, no build step)
serves a static vanilla-JS frontend from `public/` and a JSON API that reads
the export directly from disk, with in-memory caching for the channel tree,
per-channel messages, and search results.

## Ready-to-run binaries

If you'd rather not install Node.js, download a prebuilt standalone
executable for your platform from the
[Releases page](https://github.com/sirj0k3r/discord-data-browser/releases):

| File | Platform |
| --- | --- |
| `discord-browser-macos-arm64` | macOS (Apple Silicon) |
| `discord-browser-macos-x64` | macOS (Intel) |
| `discord-browser-linux-x64` | Linux (x86-64) |
| `discord-browser-windows-x64.exe` | Windows (x86-64) |

1. Download the binary for your OS.
2. Put it in a folder that also contains your `data/` directory — the binary
   looks for the export right next to itself. (Don't have an export yet? See
   [Getting your Discord data](#getting-your-discord-data) below.)
3. Run it: double-click it on Windows, or run
   `./discord-browser-macos-arm64` (adjust for your platform) from a terminal
   on macOS/Linux — you may need `chmod +x <file>` once. Then open
   <http://localhost:3000>. The `PORT` environment variable works as usual.

Notes:

- The macOS binaries are **not signed or notarized**, so the first launch may
  be blocked by Gatekeeper. Right-click the file → **Open** (or run
  `xattr -d com.apple.quarantine <file>` in Terminal) to allow it once.
- The binaries are built with [Bun](https://bun.sh)
  (`bun build --compile`); the frontend from `public/` is embedded inside the
  executable, so all you need is the binary plus your `data/` folder. Running
  with `node server.js` (below) is unaffected.

## Getting your Discord data

The app reads a **personal Discord data export** that you place in the `data/`
directory of this project.

1. Request your data from Discord:
   - In the app or on the web: **User Settings → Privacy & Safety →
     "Request All of My Data"** (web entry point:
     <https://discord.com/settings/privacy>).
   - Official help article ("Requesting Your Data"):
     <https://support.discord.com/hc/articles/360004957991>.
2. Discord emails you a download link for a zip file. Unzip it — you get a
   `package` folder.
3. **Move the *contents* of the `package` folder into this project's `data`
   directory.** That means `data/Account/`, `data/Messages/`,
   `data/Servers/`, etc. directly under `data/` — *not* a nested
   `data/package/` folder. (There's a `.place-your-package-contents-here`
   placeholder in `data/` as a hint.)

The server expects the layout shown in [Expected data layout](#expected-data-layout)
below; it tolerates missing files and falls back gracefully.

## Requirements

- Node.js 18 or newer (tested on Node 26)
- A Discord data package laid out as described below, placed in `data/`

## Running

```sh
node server.js
```

Then open <http://localhost:3000>. Set a different port with the `PORT`
environment variable:

```sh
PORT=8080 node server.js
```

There is no build step and nothing to install — no `package.json`, no
dependencies.

## Expected data layout

Only the files marked *required* are strictly needed; everything else has
graceful fallbacks.

```
data/
├── Account/
│   ├── user.json            # required — account owner (id, username,
│   │                        #   global_name, avatar_hash) + relationships
│   │                        #   and private notes used for DM/contact names
│   └── avatar.png           # the account owner's avatar
├── Servers/
│   ├── index.json           # required — guild id → name map
│   └── <guildId>/
│       ├── guild.json       # optional — icon_hash used for CDN icon fallback
│       └── icon.png         # optional — local guild icon (served offline)
└── Messages/
    ├── index.json           # optional — channel id → name fallback for
    │                        #   channels whose channel.json lacks a name
    └── c<channelId>/
        ├── channel.json     # channel metadata (id, name, type, guild,
        │                    #   recipients for DMs)
        └── messages.json    # the messages for that channel
```

## Data privacy

- `data/` is a **personal Discord export**. It is gitignored — **never commit
  it**, and never paste its contents into issues or logs.
- The server reads `data/` read-only and never writes to it.
- Heads-up: `server.listen(PORT)` in `server.js` does **not** restrict the
  bind address, so the server is reachable from other machines on the network
  by default. Run it only on machines/networks you trust (or put it behind a
  reverse proxy / firewall if you need tighter control).
- The server logs only errors to stderr; it never logs message contents.

## API summary

All JSON endpoints respond with `Content-Type: application/json; charset=utf-8`
and `Cache-Control: no-cache`.

| Endpoint | Description |
| --- | --- |
| `GET /api/me` | Account owner: id, username, global name, avatar url/hash. `500 {"error":"account_unavailable"}` if `data/Account/user.json` is missing or invalid. |
| `GET /api/tree` | Full navigation tree: `servers` (with channels), `dms`, `unassigned`. Cached in memory; add `?refresh=1` to rebuild. |
| `GET /api/channels/:id/messages?before=<messageId>&limit=<n>` | Paginated messages, newest-first within the page. `before` is exclusive; non-numeric `before` → `400 {"error":"invalid_before"}`. Default limit 50, clamped 1–100. |
| `GET /api/search?q=<query>&limit=<n>` | Case-insensitive substring search across all channels. Default limit 25, clamped 1–100. Results sorted newest-first; `total` counts all matches, at most 200 are kept in memory. |
| `GET /guild-icons/<guildId>.png` | Local guild icon from `data/Servers/<guildId>/icon.png` (cached 24 h). 404 if absent. |
| `GET /account/avatar.png` | The account owner's avatar (also `/account/avatar` redirects here). |

Anything else returns `404 {"error": "not_found"}` (including non-GET/HEAD
requests to any route).

## Contacts & avatars

DM names are resolved from `data/Account/user.json` (`relationships` and
private `notes`); recipients that can't be resolved keep their ID-based
fallback names ("DM with \<id\>", "Group DM"). When a contact has an avatar
hash, the avatar loads from Discord's CDN (external request, optional — it
falls back to the initial-circle placeholder when unavailable). Guild icons
prefer the local `data/Servers/<guildId>/icon.png` and fall back to the
Discord CDN using the `icon_hash` from `guild.json`.

## Known data limitation

The export's messages carry **no author information** — every message in
`messages.json` belongs to the account owner. The UI therefore shows all
messages as if sent by you; replies from other users are not present in the
data.

# AGENTS.md — guidance for AI coding agents

## Project summary

Discord Data Browser: a zero-dependency web app for browsing a personal
Discord data export. A stdlib-only Node.js backend (`server.js`, ~790 lines)
serves the static frontend in `public/` plus a JSON API that reads the export
from `data/`.

## Hard constraints

- **No npm dependencies.** Do not add dependencies, do not create or edit a
  `package.json` (there intentionally is none), no lockfiles.
- **No build step, no frameworks.** Backend is pure Node stdlib
  (`http`, `fs`, `path`); frontend is vanilla JS — `public/` is plain
  `index.html` + `app.js` + `style.css`, with `app.js` loaded as a plain
  script (not an ES module).
- **Node 18+ only**, CommonJS (`require`) on the backend. `BigInt` is used for
  snowflake ordering, which is fine on 18+.
- Keep changes minimal and match existing conventions — read `server.js` and
  `public/app.js` before editing.

## Repo layout

- `server.js` — backend: static file serving + all API routes + caches.
- `public/` — vanilla frontend (`index.html`, `app.js`, `style.css`).
- `data/` — **personal Discord export, gitignored user data.** Treat as
  strictly read-only. Never commit anything under it, never copy its contents
  into code/tests/docs, never log message contents. The server never writes
  to it.
- `README.md` — user-facing docs (how to get your export, layout, API table).
  Keep it in sync if you change routes or the expected `data/` layout.

## Critical gotchas

- **64-bit snowflake IDs must stay strings.** Discord IDs exceed 2^53, so
  `JSON.parse` would silently round them. `server.js` has a custom parser
  (`parseJsonPreservingBigInts`) that quotes ≥16-digit integer literals
  (after `:`, `[`, or `,`, optionally negative) before parsing. Do **not**
  "simplify" or replace it without understanding why. Message sorting/paging
  uses `BigInt(id)` as the sort key; channel resolution accepts both `c<id>`
  and `<id>` forms.
- **Caches are in-memory and intentionally bounded — keep them that way.**
  Message cache: LRU, max 10 channels. Search cache: LRU, max 20 queries,
  60 s TTL, hard cap of 200 stored results. Tree: single cached build,
  `?refresh=1` rebuilds. Search deliberately loads messages *uncached* to
  avoid LRU thrash — preserve that.
- **Limit clamping:** message/search `limit` defaults to 50/25 and is clamped
  to 1–100 (`clampLimit`). Keep new list endpoints consistent.
- **API conventions:** all JSON responses go through `sendJson`
  (`application/json; charset=utf-8`, `Cache-Control: no-cache`). Errors are
  `{"error": "<code>"}`; unknown routes and non-GET/HEAD methods return
  `404 {"error": "not_found"}`.
- **Path traversal guards matter:** channel dirs and static files are
  resolved and then checked to stay under their root (`resolveChannelDir`,
  `safeResolveUnder`). Keep these checks on any new file-serving route.
- `data/` files are optional/tolerated: missing or malformed
  `user.json`/`index.json`/`channel.json` fall back gracefully (sometimes with
  a stderr log line via `logErr`); only `/api/me` hard-fails (500
  `account_unavailable`) when `user.json` is unusable.

## Privacy

`data/` is someone's real personal export. Never commit it, never print or
log its message contents, and be aware `server.listen(PORT)` has no host
argument — it binds all interfaces, so the app is not localhost-only in
practice. Don't add features that exfiltrate data or hit external services
with export contents (existing Discord-CDN avatar/icon URLs use only IDs and
hashes, which is the accepted pattern).

## How to run / verify

```sh
node server.js          # default port 3000; PORT=8080 node server.js to override
```

Open <http://localhost:3000>. **There is no test suite.** Verify manually:

```sh
curl -s localhost:3000/api/me
curl -s localhost:3000/api/tree
curl -s 'localhost:3000/api/channels/<id>/messages?limit=5'
curl -s 'localhost:3000/api/search?q=test&limit=5'
curl -si localhost:3000/nope   # expect 404 {"error":"not_found"}
```

For frontend changes, reload the page and exercise the UI (channel switch,
message paging, search modal).

## Style

- Backend: `'use strict'`, CommonJS, 2-space indent, section banner comments
  (`// ---...`), small helper functions, `{ data } | { error }` result style
  for file reads.
- Frontend: plain script, `'use strict'`, string-concatenated HTML with
  `escapeHtml` on all interpolated values — keep escaping anything user- or
  export-derived to avoid XSS in the viewer.

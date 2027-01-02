#!/usr/bin/env node
'use strict';

/**
 * Discord Data Browser — zero-dependency backend.
 * Serves the static frontend from ./public and a JSON API over the local
 * Discord data export in ./data. Pure Node stdlib (http, fs, path).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number.parseInt(process.env.PORT, 10) || 3000;

// Compiled mode (`bun build --compile`): the entry point runs from Bun's
// virtual FS and __dirname is frozen to the build-time source dir, so data/
// is resolved next to the executable and public/ is served from the embedded
// copy under the virtual root (embedded via `--asset=public`). Plain node/bun
// runs keep the original __dirname-based layout.
const BUN_MAIN = typeof Bun !== 'undefined' ? String(Bun.main) : '';
// Bun.main reveals the compiled binary's virtual-FS entry: `/$bunfs/root/<entry>`
// on POSIX, `<drive>:/~BUN/root/<entry>` on win32. (Bun.main is the reliable
// discriminator — Bun.embeddedFiles is an empty array, i.e. truthy, even under
// plain `bun`.) Residual risk: a future Bun could change these forms; the CI
// smoke tests (linux + windows) would catch that on the next release.
const IS_COMPILED = BUN_MAIN.startsWith('/$bunfs/') || /^[A-Za-z]:[/\\]~BUN[/\\]/.test(BUN_MAIN);
// Embedded-asset virtual root in its native form (e.g. `/$bunfs/root` or
// `B:/~BUN/root`) — Bun's fs (including on win32) is keyed by exactly this
// form, so do NOT path.join/path.resolve it (that rewrites separators).
const EMBEDDED_ROOT = IS_COMPILED
  ? BUN_MAIN.slice(0, Math.max(BUN_MAIN.lastIndexOf('/'), BUN_MAIN.lastIndexOf('\\')))
  : null;
const ROOT = IS_COMPILED ? path.dirname(process.execPath) : __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PUBLIC_DIR = IS_COMPILED ? EMBEDDED_ROOT + '/public' : path.join(ROOT, 'public');
const MESSAGES_DIR = path.join(DATA_DIR, 'Messages');
const MESSAGES_INDEX_PATH = path.join(MESSAGES_DIR, 'index.json');
const SERVERS_DIR = path.join(DATA_DIR, 'Servers');
const SERVERS_INDEX_PATH = path.join(SERVERS_DIR, 'index.json');
const USER_JSON_PATH = path.join(DATA_DIR, 'Account', 'user.json');
const AVATAR_PATH = path.join(DATA_DIR, 'Account', 'avatar.png');

const MSG_CACHE_MAX = 10;                // LRU channels cached in memory
const SEARCH_CACHE_MAX = 20;             // LRU cached queries
const SEARCH_CACHE_TTL_MS = 60 * 1000;
const SEARCH_RESULT_CAP = 200;           // defensive cap on stored search results
const DEFAULT_MSG_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 25;
const LIMIT_MAX = 100;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function logErr(msg) {
  process.stderr.write(`[discord-browser] ${msg}\n`);
}

function readJsonFile(file) {
  // Returns { data } on success, { error } on any failure.
  try {
    return { data: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (err) {
    return { error: err };
  }
}

function clampLimit(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, 1), LIMIT_MAX);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

function sendError(res, status, error) {
  sendJson(res, status, { error });
}

// ---------------------------------------------------------------------------
// JSON parsing that preserves big integer snowflakes.
//
// Discord IDs are 64-bit snowflakes (> 2^53), so JSON.parse would silently
// round them. We walk the raw text and quote any >=16-digit integer literal
// that appears as an object value (right after a colon) or array element
// (after `[` or `,`), optionally negative, while outside of strings, so the
// parser keeps full precision as strings.
// ---------------------------------------------------------------------------

function parseJsonPreservingBigInts(text) {
  let out = '';
  let last = 0;
  let i = 0;
  let inStr = false;
  let esc = false;
  let prev = ''; // last meaningful char outside strings
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      prev = '"';
      i += 1;
      continue;
    }
    if (ch === ':' || ch === '[' || ch === ',') {
      prev = ch;
      i += 1;
      continue;
    }
    if (ch === '-' && i + 1 < n && text[i + 1] >= '0' && text[i + 1] <= '9') {
      // Negative number: scan the digit run after the minus, quote as a whole
      // token (minus included) so large negative ints survive parsing.
      let j = i + 1;
      while (j < n && text[j] >= '0' && text[j] <= '9') j += 1;
      const token = text.slice(i, j);
      if ((prev === ':' || prev === '[' || prev === ',') && token.length >= 16) {
        out += text.slice(last, i) + '"' + token + '"';
        last = j;
      }
      i = j;
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      let j = i;
      while (j < n && text[j] >= '0' && text[j] <= '9') j += 1;
      const token = text.slice(i, j);
      if ((prev === ':' || prev === '[' || prev === ',') && token.length >= 16) {
        out += text.slice(last, i) + '"' + token + '"';
        last = j;
      }
      i = j;
      continue;
    }
    i += 1;
  }
  out += text.slice(last);
  return JSON.parse(out);
}

// ---------------------------------------------------------------------------
// Account / me
// ---------------------------------------------------------------------------

let userCache; // { id, username, global_name, avatar_hash } | undefined

function loadUser() {
  if (userCache !== undefined) return userCache;
  const { data, error } = readJsonFile(USER_JSON_PATH);
  if (error || !data || typeof data !== 'object') {
    logErr(`could not read ${USER_JSON_PATH}: ${error ? error.message : 'invalid'}`);
    userCache = null;
    return null;
  }
  userCache = {
    id: data.id != null ? String(data.id) : '',
    username: data.username != null ? String(data.username) : '',
    global_name: data.global_name != null ? String(data.global_name) : null,
    avatar_hash: data.avatar_hash != null ? String(data.avatar_hash) : '',
  };
  return userCache;
}

// ---------------------------------------------------------------------------
// Contacts (from the account owner's relationships + private notes)
// ---------------------------------------------------------------------------

/**
 * Reads data/Account/user.json and extracts the contact index used to resolve
 * DM recipient names. Tolerates a missing/malformed file by returning empty
 * maps (callers fall back to ID-based DM names).
 * Returns { contactsById: Map<id, {username, global_name, avatar_hash}>,
 *           notesById: Map<id, note> }.
 */
function loadContacts() {
  const contactsById = new Map();
  const notesById = new Map();
  const { data, error } = readJsonFile(USER_JSON_PATH);
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    logErr(`could not read ${USER_JSON_PATH} for contacts: ${error ? error.message : 'invalid'}`);
    return { contactsById, notesById };
  }

  const relationships = Array.isArray(data.relationships) ? data.relationships : [];
  for (const rel of relationships) {
    if (!rel || typeof rel !== 'object' || Array.isArray(rel)) continue;
    const u = rel.user;
    if (!u || typeof u !== 'object' || Array.isArray(u)) continue;
    const uid = u.id != null ? String(u.id) : (rel.id != null ? String(rel.id) : '');
    if (!uid || u.username == null || String(u.username) === '') continue;
    contactsById.set(uid, {
      username: String(u.username),
      global_name: u.global_name != null && String(u.global_name) !== '' ? String(u.global_name) : null,
      avatar_hash: u.avatar != null && String(u.avatar) !== '' ? String(u.avatar) : null,
    });
  }

  const notes = data.notes;
  if (notes && typeof notes === 'object' && !Array.isArray(notes)) {
    for (const [nid, text] of Object.entries(notes)) {
      if (text != null && String(text) !== '') notesById.set(String(nid), String(text));
    }
  }

  return { contactsById, notesById };
}

// ---------------------------------------------------------------------------
// Tree (cached)
// ---------------------------------------------------------------------------

let treeCache = null; // { tree, builtAt }

const GUILD_CHANNEL_TYPES = new Set(['GUILD_TEXT', 'GUILD_VOICE', 'PUBLIC_THREAD', 'GUILD_ANNOUNCEMENT']);

// Discord icon hashes are hex; animated ones are prefixed with `a_`.
const GUILD_ICON_HASH_RE = /^(?:a_)?[0-9a-f]{8,}$/i;

/**
 * Resolve a display icon URL for a guild:
 *  1. local data/Servers/<id>/icon.png, served by the /guild-icons route
 *     (works offline);
 *  2. else the Discord CDN url built from guild.json's icon_hash (external,
 *     same class as the DM avatar CDN urls); `a_`-prefixed hashes are .gif;
 *  3. else null. Missing folder / malformed guild.json -> null, never throws.
 */
function resolveGuildIconUrl(guildId) {
  const gid = String(guildId);
  if (!/^\d{1,20}$/.test(gid)) return null; // same shape the /guild-icons route accepts
  const dir = path.join(SERVERS_DIR, gid);
  if (fs.existsSync(path.join(dir, 'icon.png'))) {
    return '/guild-icons/' + gid + '.png';
  }
  const { data, error } = readJsonFile(path.join(dir, 'guild.json'));
  if (!error && data && typeof data === 'object' && !Array.isArray(data)) {
    const hash = data.icon_hash != null ? String(data.icon_hash) : '';
    if (GUILD_ICON_HASH_RE.test(hash)) {
      const animated = hash.slice(0, 2).toLowerCase() === 'a_';
      return 'https://cdn.discordapp.com/icons/' + gid + '/' + hash + (animated ? '.gif' : '.png');
    }
  }
  return null;
}

function channelDisplayName(ch, indexNames) {
  if (ch.name) return String(ch.name);
  const indexName = indexNames && ch.id != null && indexNames[String(ch.id)] != null
    ? String(indexNames[String(ch.id)]) : '';
  if (indexName) return indexName;
  if (ch.type === 'PUBLIC_THREAD') return `Thread ${ch.id}`;
  return 'unknown-channel';
}

function buildTree() {
  const me = loadUser();
  const meId = me ? me.id : '';

  // channelId -> display name fallback from data/Messages/index.json
  // (tolerates a missing or malformed file; falls back to current behavior).
  let messagesIndex = {};
  const msgIndexRes = readJsonFile(MESSAGES_INDEX_PATH);
  if (msgIndexRes.error || !msgIndexRes.data || typeof msgIndexRes.data !== 'object' || Array.isArray(msgIndexRes.data)) {
    if (msgIndexRes.error) logErr(`could not read ${MESSAGES_INDEX_PATH}: ${msgIndexRes.error.message}`);
  } else {
    messagesIndex = msgIndexRes.data;
  }

  const contacts = loadContacts();

  const indexRes = readJsonFile(SERVERS_INDEX_PATH);
  const index = indexRes.error || !indexRes.data || typeof indexRes.data !== 'object' ? {} : indexRes.data;

  const servers = new Map();
  for (const [gid, name] of Object.entries(index)) {
    servers.set(String(gid), { id: String(gid), name: name != null ? String(name) : String(gid), channels: [] });
  }

  const dms = [];
  const unassigned = [];

  let entries = [];
  try {
    entries = fs.readdirSync(MESSAGES_DIR);
  } catch (err) {
    logErr(`could not read ${MESSAGES_DIR}: ${err.message}`);
  }

  for (const entry of entries) {
    const dir = path.join(MESSAGES_DIR, entry);
    let st;
    try {
      st = fs.statSync(dir);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue; // skip .DS_Store / stray files

    const { data: ch, error } = readJsonFile(path.join(dir, 'channel.json'));
    if (error || !ch || typeof ch !== 'object' || Array.isArray(ch)) {
      logErr(`skipping channel ${entry}: ${error ? error.message : 'invalid channel.json'}`);
      continue;
    }

    const id = ch.id != null ? String(ch.id) : entry.replace(/^c/, '');
    const type = ch.type != null ? String(ch.type) : 'UNKNOWN';

    if (type === 'DM' || type === 'GROUP_DM') {
      const recipients = Array.isArray(ch.recipients) ? ch.recipients.map(String) : [];
      const others = recipients.filter((r) => r !== meId);
      let name;
      let contact = null;

      if (type === 'GROUP_DM') {
        const resolved = [];
        for (const r of others) {
          const c = contacts.contactsById.get(r);
          if (c) resolved.push(c.global_name || c.username);
        }
        name = resolved.length
          ? resolved.slice(0, 3).join(', ') + (resolved.length > 3 ? ', …' : '')
          : 'Group DM';
      } else {
        if (others.length === 1) {
          const c = contacts.contactsById.get(others[0]);
          if (c) {
            contact = {
              username: c.username,
              global_name: c.global_name,
              note: contacts.notesById.get(others[0]) || null,
              avatar_hash: c.avatar_hash,
            };
            name = c.global_name || c.username;
          }
        }
        if (!contact) name = 'DM with ' + others.join(', ');
      }

      dms.push({ id, type, name, recipients, contact });
      continue;
    }

    const node = { id, name: channelDisplayName(ch, messagesIndex), type };

    if (ch.guild && ch.guild.id != null) {
      const gid = String(ch.guild.id);
      let srv = servers.get(gid);
      if (!srv) {
        // Guild referenced by a channel but missing from Servers/index.json —
        // include it defensively so no channel is lost.
        srv = { id: gid, name: ch.guild.name != null ? String(ch.guild.name) : gid, channels: [] };
        servers.set(gid, srv);
      }
      srv.channels.push(node);
    } else if (GUILD_CHANNEL_TYPES.has(type)) {
      unassigned.push(node);
    }
    // any other unknown type without a guild is dropped (none observed)
  }

  // Prefer index.json names over channel.json guild names when they differ.
  // (index names already win because we seed the map from index.json first and
  // only fall back to channel.json guild names for guilds missing from the index.)

  const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const serverList = [...servers.values()].sort((a, b) => collator.compare(a.name, b.name));
  const voiceRank = (t) => (t === 'GUILD_VOICE' ? 1 : 0);
  for (const srv of serverList) {
    srv.icon_url = resolveGuildIconUrl(srv.id);
    srv.channels.sort((a, b) => voiceRank(a.type) - voiceRank(b.type) || collator.compare(a.name, b.name));
  }

  return { me: meId, servers: serverList, dms, unassigned };
}

function getTree(refresh) {
  if (!refresh && treeCache) return treeCache.tree;
  const tree = buildTree();
  treeCache = { tree, builtAt: Date.now() };
  return tree;
}

/** Map of channelId -> { channel_name, server_name|null } derived from the tree. */
function channelInfoMap(tree) {
  const map = new Map();
  for (const srv of tree.servers) {
    for (const ch of srv.channels) {
      map.set(ch.id, { channel_name: ch.name, server_name: srv.name });
    }
  }
  for (const dm of tree.dms) {
    map.set(dm.id, { channel_name: dm.name, server_name: null });
  }
  for (const ch of tree.unassigned) {
    map.set(ch.id, { channel_name: ch.name, server_name: null });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Messages (LRU-cached per channel)
// ---------------------------------------------------------------------------

const msgCache = new Map(); // dirName -> { id, sortKey(BigInt), timestamp, iso, contents, attachments }[]

function normalizeMessage(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const rawId = m.ID != null ? m.ID : m.id;
  if (rawId == null) return null;
  const id = String(rawId);
  if (!/^\d+$/.test(id)) return null;

  const timestamp = m.Timestamp != null ? String(m.Timestamp) : '';
  let iso = '';
  if (timestamp) {
    // Timestamps have no timezone; treat as UTC.
    const d = new Date(timestamp.replace(' ', 'T') + 'Z');
    if (!Number.isNaN(d.getTime())) iso = d.toISOString();
  }

  let attachments = [];
  const att = m.Attachments != null ? m.Attachments : m.attachments;
  if (typeof att === 'string' && att.trim()) {
    attachments = att.split(/\s+/).filter(Boolean);
  } else if (Array.isArray(att)) {
    attachments = att.map((x) => (x == null ? '' : String(x).trim())).filter(Boolean);
  }

  return {
    id,
    sortKey: BigInt(id),
    timestamp,
    iso,
    contents: m.Contents != null ? String(m.Contents) : '',
    attachments,
  };
}

function loadMessages(dirName, useCache) {
  if (useCache && msgCache.has(dirName)) {
    const hit = msgCache.get(dirName);
    msgCache.delete(dirName);
    msgCache.set(dirName, hit);
    return hit;
  }

  let messages = [];
  const file = path.join(MESSAGES_DIR, dirName, 'messages.json');
  try {
    const raw = parseJsonPreservingBigInts(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(raw)) {
      messages = [];
      for (const m of raw) {
        const nm = normalizeMessage(m);
        if (nm) messages.push(nm);
      }
      messages.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      logErr(`could not load messages for ${dirName}: ${err.message}`);
    }
    messages = [];
  }

  if (useCache) {
    msgCache.set(dirName, messages);
    while (msgCache.size > MSG_CACHE_MAX) {
      msgCache.delete(msgCache.keys().next().value);
    }
  }
  return messages;
}

function messageForResponse(m) {
  return {
    id: m.id,
    timestamp: m.timestamp,
    iso: m.iso,
    contents: m.contents,
    attachments: m.attachments,
  };
}

/**
 * Resolve a :id route segment to a channel directory under data/Messages.
 * Returns { dirName, channelId } or null. Tries `c<id>` then `<id>`.
 */
function resolveChannelDir(idParam) {
  if (!/^c?\d+$/.test(idParam)) return null;
  const numeric = idParam.replace(/^c/, '');
  for (const candidate of [`c${numeric}`, idParam]) {
    const resolved = path.resolve(path.join(MESSAGES_DIR, candidate));
    if (!resolved.startsWith(MESSAGES_DIR + path.sep)) continue; // traversal guard
    try {
      if (fs.statSync(resolved).isDirectory()) return { dirName: candidate, channelId: numeric };
    } catch {
      // try next candidate
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

const searchCache = new Map(); // query -> { at, total, results }

function runSearch(q) {
  const tree = getTree(false);
  const info = channelInfoMap(tree);
  const needle = q.toLowerCase();
  const matches = [];

  let entries = [];
  try {
    entries = fs.readdirSync(MESSAGES_DIR);
  } catch {
    return { total: 0, results: [] };
  }

  for (const entry of entries) {
    const resolved = path.resolve(path.join(MESSAGES_DIR, entry));
    if (!resolved.startsWith(MESSAGES_DIR + path.sep)) continue;
    let st;
    try {
      st = fs.statSync(resolved);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;

    const channelId = entry.replace(/^c/, '');
    if (!/^\d+$/.test(channelId)) continue;

    const messages = loadMessages(entry, false); // search reads uncached to avoid LRU thrash
    if (messages.length === 0) continue;

    const meta = info.get(channelId) || { channel_name: channelId, server_name: null };
    for (const m of messages) {
      if (m.contents.toLowerCase().includes(needle)) {
        matches.push({
          channel_id: channelId,
          channel_name: meta.channel_name,
          server_name: meta.server_name,
          message: messageForResponse(m),
        });
      }
    }
  }

  matches.sort((a, b) => {
    const ka = BigInt(a.message.id);
    const kb = BigInt(b.message.id);
    return ka < kb ? 1 : ka > kb ? -1 : 0;
  });

  return { total: matches.length, results: matches.slice(0, SEARCH_RESULT_CAP) };
}

function search(q) {
  const now = Date.now();
  const cached = searchCache.get(q);
  if (cached && now - cached.at < SEARCH_CACHE_TTL_MS) {
    // touch for LRU
    searchCache.delete(q);
    searchCache.set(q, cached);
    return cached;
  }
  const result = runSearch(q);
  searchCache.set(q, { at: now, total: result.total, results: result.results });
  while (searchCache.size > SEARCH_CACHE_MAX) {
    searchCache.delete(searchCache.keys().next().value);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function safeResolveUnder(root, requestPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  const resolved = path.resolve(path.join(root, decoded));
  // Compare in normalized forward-slash form: on win32, path.join/resolve
  // rewrite the embedded root's separators to backslashes.
  const rootN = root.split(path.sep).join('/');
  const resolvedN = resolved.split(path.sep).join('/');
  if (resolvedN !== rootN && !resolvedN.startsWith(rootN + '/')) return null;
  return resolved;
}

// Returns the Bun virtual-FS path of an embedded file (the exact form Bun's
// fs accepts, e.g. /$bunfs/root/public/index.html on POSIX or
// B:/~BUN/root/public/index.html on win32), or null when filePath does not
// point into the embedded copy. On win32 resolved paths use backslashes, so
// normalize separators before comparing.
function embeddedFsPath(filePath) {
  if (!IS_COMPILED) return null;
  const normalized = String(filePath).split(path.sep).join('/');
  return normalized.startsWith(EMBEDDED_ROOT + '/') ? normalized : null;
}

function streamFile(res, filePath, method, cacheControl) {
  const embedded = embeddedFsPath(filePath);
  let st;
  try {
    st = fs.statSync(embedded || filePath);
  } catch {
    return false;
  }
  if (st.isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': cacheControl || 'no-cache',
  });
  if (method === 'HEAD') {
    res.end();
    return true;
  }
  if (embedded) {
    // Bun's embedded files support readFileSync/statSync but not fd-based
    // I/O (createReadStream/open fail with ENOENT) — read whole files.
    // Pass the virtual-FS path in its native form (`/$bunfs/...` or
    // `<drive>:/~BUN/...`): that is how Bun's fs keys embedded assets,
    // regardless of how the request path was resolved.
    try {
      res.end(fs.readFileSync(embedded));
    } catch {
      // Headers may already be sent; the only safe recovery is dropping
      // the socket.
      res.destroy();
    }
    return true;
  }
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function serveStatic(res, method, pathname) {
  const target = safeResolveUnder(PUBLIC_DIR, pathname === '/' ? '/index.html' : pathname);
  if (!target) return sendError(res, 404, 'not_found');
  if (streamFile(res, target, method)) return;
  // try directory index
  try {
    if (fs.statSync(target).isDirectory()) {
      if (streamFile(res, path.join(target, 'index.html'), method)) return;
    }
  } catch {
    // fall through
  }
  return sendError(res, 404, 'not_found');
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

function handleMe(res) {
  const user = loadUser();
  if (!user) return sendError(res, 500, 'account_unavailable');
  return sendJson(res, 200, {
    id: user.id,
    username: user.username,
    global_name: user.global_name,
    avatar_url: '/account/avatar.png',
    avatar_hash: user.avatar_hash,
  });
}

function handleTree(res, query) {
  const refresh = query.searchParams.get('refresh') === '1';
  const tree = getTree(refresh);
  return sendJson(res, 200, tree);
}

function handleChannelMessages(res, idParam, query) {
  const resolvedDir = resolveChannelDir(idParam);
  if (!resolvedDir) return sendError(res, 404, 'not_found');

  const limit = clampLimit(query.searchParams.get('limit'), DEFAULT_MSG_LIMIT);
  const beforeParam = query.searchParams.get('before');
  let beforeKey = null;
  if (beforeParam !== null && beforeParam !== '') {
    if (!/^\d+$/.test(beforeParam)) return sendError(res, 400, 'invalid_before');
    beforeKey = BigInt(beforeParam);
  }

  const messages = loadMessages(resolvedDir.dirName, true);

  // Candidates: strictly older than `before`, newest last.
  let candidates = messages;
  if (beforeKey !== null) {
    candidates = messages.filter((m) => m.sortKey < beforeKey);
  }
  const hasMore = candidates.length > limit;
  const page = hasMore ? candidates.slice(candidates.length - limit) : candidates;
  const ordered = page.slice().reverse(); // newest-first

  return sendJson(res, 200, {
    channel_id: resolvedDir.channelId,
    messages: ordered.map(messageForResponse),
    has_more: hasMore,
  });
}

function handleSearch(res, query) {
  const q = query.searchParams.get('q') || '';
  const limit = clampLimit(query.searchParams.get('limit'), DEFAULT_SEARCH_LIMIT);
  const result = search(q);
  return sendJson(res, 200, {
    query: q,
    results: result.results.slice(0, limit),
    total: result.total,
  });
}

function handleGuildIcon(res, guildId, method) {
  // guildId already matched /^\d{1,20}$/ in the route regex; the safe-resolve
  // check is a second layer against any traversal.
  const resolved = safeResolveUnder(SERVERS_DIR, '/' + guildId + '/icon.png');
  if (!resolved) return sendError(res, 404, 'not_found');
  if (streamFile(res, resolved, method, 'public, max-age=86400')) return;
  return sendError(res, 404, 'not_found');
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return sendError(res, 400, 'bad_request');
  }

  const method = req.method === 'HEAD' ? 'HEAD' : req.method === 'GET' ? 'GET' : null;
  const pathname = url.pathname;

  try {
    if (!method) return sendError(res, 404, 'not_found');

    if (pathname === '/api/me') return handleMe(res);
    if (pathname === '/api/tree') return handleTree(res, url);

    const chMatch = pathname.match(/^\/api\/channels\/([^/]+)\/messages$/);
    if (chMatch) {
      let channelIdParam;
      try {
        channelIdParam = decodeURIComponent(chMatch[1]);
      } catch {
        return sendError(res, 400, 'bad_request');
      }
      return handleChannelMessages(res, channelIdParam, url);
    }

    if (pathname === '/api/search') return handleSearch(res, url);

    const iconMatch = pathname.match(/^\/guild-icons\/(\d{1,20})\.png$/);
    if (iconMatch) return handleGuildIcon(res, iconMatch[1], method);

    if (pathname === '/account/avatar') {
      res.writeHead(302, { Location: '/account/avatar.png', 'Cache-Control': 'no-cache' });
      return res.end();
    }
    if (pathname === '/account/avatar.png') {
      const resolved = path.resolve(AVATAR_PATH);
      if (!resolved.startsWith(path.resolve(DATA_DIR) + path.sep)) return sendError(res, 404, 'not_found');
      if (streamFile(res, resolved, method)) return;
      return sendError(res, 404, 'not_found');
    }

    return serveStatic(res, method, pathname);
  } catch (err) {
    logErr(`unhandled error for ${req.method} ${req.url}: ${err.stack || err.message}`);
    if (!res.headersSent) return sendError(res, 500, 'internal_error');
    return res.end();
  }
});

server.on('error', (err) => {
  console.error(`Discord Data Browser server error (${err.code || 'unknown'}): ${err.message}`);
  process.exit(1);
});

server.listen(PORT, () => {
  process.stdout.write(`Discord Data Browser listening on http://localhost:${PORT}\n`);
});

process.on('SIGINT', () => {
  process.stdout.write('\nShutting down...\n');
  server.close(() => process.exit(0));
  // Force-exit if connections linger.
  setTimeout(() => process.exit(0), 1000).unref();
});
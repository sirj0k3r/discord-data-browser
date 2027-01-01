/* ============================================================
   Discord Data Browser — vanilla JS frontend
   Read-only viewer for a personal Discord data export.
   No frameworks, no build step. Plain script (not a module).
   ============================================================ */
'use strict';

/* ------------------------------------------------------------
   Icons (inline SVG, stroke style, Discord-ish)
   ------------------------------------------------------------ */
const ICON_PATHS = {
  hash: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  speaker: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  thread: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  chevronDown: '<polyline points="6 9 12 15 18 9"/>',
  chevronRight: '<polyline points="9 18 15 12 9 6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>',
  gamepad: '<path d="M17.32 5H6.68a4 4 0 0 0-3.98 3.6l-.5 5.4a3 3 0 0 0 5.3 2.3L9 14h6l1.5 2.3a3 3 0 0 0 5.3-2.3l-.5-5.4A4 4 0 0 0 17.32 5z"/><line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="17" y1="10" x2="17.01" y2="10"/>',
};

function svgIcon(name) {
  const paths = ICON_PATHS[name] || '';
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    paths + '</svg>';
}

function channelIconName(ch) {
  if (!ch) return 'hash';
  switch (ch.type) {
    case 'GUILD_VOICE': return 'speaker';
    case 'GUILD_ANNOUNCEMENT': return 'megaphone';
    case 'PUBLIC_THREAD': return 'thread';
    default: return 'hash';
  }
}

/* ------------------------------------------------------------
   Small utilities
   ------------------------------------------------------------ */
const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESCAPE_MAP[c]);
}

function hashStr(s) {
  let h = 0;
  const str = String(s == null ? '' : s);
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const AVATAR_PALETTE = [
  '#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e',
  '#e67e22', '#1abc9c', '#9b59b6', '#f47b67', '#3498db',
];
function colorFor(seed) {
  return AVATAR_PALETTE[hashStr(seed) % AVATAR_PALETTE.length];
}

function initialOf(name) {
  const s = String(name == null ? '' : name).trim();
  return s ? s.charAt(0).toUpperCase() : '?';
}

function pageOrigin() {
  return (typeof window !== 'undefined' && window.location && window.location.origin)
    ? window.location.origin : 'http://localhost';
}

function cssEscapeId(id) {
  if (typeof window !== 'undefined' && window.CSS && typeof window.CSS.escape === 'function') {
    return window.CSS.escape(String(id));
  }
  return String(id).replace(/["\\]/g, '\\$&');
}

/* Date helpers ------------------------------------------------
   `iso` is UTC ISO; `timestamp` is "YYYY-MM-DD HH:MM:SS" (UTC).
   We format in the browser's local timezone, like the real
   Discord client does. */
function parseIso(iso) {
  if (!iso) return null;
  let s = String(iso).trim();
  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z'; // be defensive
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function parseTimestamp(ts) {
  const m = String(ts == null ? '' : ts).match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}

function msgDate(m) {
  return parseIso(m && m.iso) || parseTimestamp(m && m.timestamp) || new Date();
}

function dayKey(d) {
  return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
}

function formatDivider(d) {
  const now = new Date();
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const k = dayKey(d);
  if (k === today) return 'Today';
  if (k === yesterday) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function formatTime(d) {
  return d.toLocaleTimeString('en-US', {
    hour12: false, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function formatGutterTime(d) {
  return d.toLocaleTimeString('en-US', {
    hour12: false, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  });
}

function formatFullTitle(d) {
  return d.toLocaleString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour12: false, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

/* ------------------------------------------------------------
   Safe markdown renderer
   1. HTML-escape everything first.
   2. Stash code spans/blocks + links behind \u0000N\u0000
      placeholders so later transforms never touch them.
   3. Apply bold/italic/underline/strike/mention transforms on
      the escaped text only.
   4. Restore placeholders.
   Raw HTML from message contents can never survive step 1.
   ------------------------------------------------------------ */
function renderMarkdown(src) {
  if (src == null || src === '') return '';
  let text = escapeHtml(src);
  const stash = [];
  const put = (html) => {
    stash.push(html);
    return '\u0000' + (stash.length - 1) + '\u0000';
  };

  // Fenced code blocks (```lang\n ... ```)
  text = text.replace(/```[a-zA-Z0-9]*\n?([\s\S]*?)```/g,
    (m, code) => put('<pre><code>' + code.replace(/\n$/, '') + '</code></pre>'));

  // Inline code
  text = text.replace(/`([^`\n]+)`/g, (m, code) => put('<code>' + code + '</code>'));

  // Markdown links [text](http...)
  text = text.replace(/\[([^\]\n]*)\]\((https?:\/\/[^\s)\n]+)\)/g,
    (m, label, url) => put('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'));

  // Bare URLs (anchors above are already placeholders, so no double-match)
  text = text.replace(/\bhttps?:\/\/[^\s<]+/g, (m) => {
    let tail = '';
    const mt = m.match(/[.,;:!?)\]'"]+$/);
    if (mt) { tail = mt[0]; m = m.slice(0, m.length - tail.length); }
    return put('<a href="' + m + '" target="_blank" rel="noopener noreferrer">' + m + '</a>') + tail;
  });

  // Emphasis (operate on escaped text; `.` never crosses newlines)
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*(.+?)\*/g, '<em>$1</em>');
  text = text.replace(/__(.+?)__/g, '<u>$1</u>');
  text = text.replace(/~~(.+?)~~/g, '<s>$1</s>');

  // @everyone / @here mentions
  text = text.replace(/@(everyone|here)\b/g, '<span class="mention">@$1</span>');

  // Restore stashed HTML
  return text.replace(/\u0000(\d+)\u0000/g, (m, i) => stash[+i]);
}

/* Highlight matched substring(s) of `query` inside raw text.
   Returns HTML: escaped segments + <mark> around matches. */
function highlightMatches(raw, query) {
  const text = String(raw == null ? '' : raw);
  if (!query) return escapeHtml(text);
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  let out = '';
  let i = 0;
  let idx = lower.indexOf(q, i);
  while (idx !== -1) {
    out += escapeHtml(text.slice(i, idx));
    out += '<mark>' + escapeHtml(text.slice(idx, idx + query.length)) + '</mark>';
    i = idx + query.length;
    idx = lower.indexOf(q, i);
  }
  out += escapeHtml(text.slice(i));
  return out;
}

/* ------------------------------------------------------------
   Attachments
   ------------------------------------------------------------ */
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp)$/i;

function urlPathname(url) {
  try { return new URL(url, pageOrigin()).pathname; }
  catch { return ''; }
}

// Only http(s) URLs may be used in href/src attributes (blocks javascript: etc.).
function isSafeUrl(u) {
  try {
    const p = new URL(u).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
}

function isImageUrl(url) {
  return IMAGE_EXT_RE.test(urlPathname(url));
}

function fileNameFromUrl(url) {
  const path = urlPathname(url);
  const seg = path.split('/').filter(Boolean).pop();
  if (!seg) return 'attachment';
  try { return decodeURIComponent(seg); }
  catch { return seg; }
}

function buildAttachmentNode(url) {
  if (typeof url !== 'string' || !url) return document.createComment('empty-attachment');
  if (!isSafeUrl(url)) return buildAttachmentCard(url);

  if (isImageUrl(url)) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const img = document.createElement('img');
    img.className = 'attach-img';
    img.loading = 'lazy';
    img.alt = 'Image attachment';
    img.src = url;
    // Expired/broken CDN links fall back to a generic attachment card.
    img.onerror = () => { a.replaceWith(buildAttachmentCard(url)); };
    a.appendChild(img);
    return a;
  }
  return buildAttachmentCard(url);
}

function buildAttachmentCard(url) {
  const card = document.createElement('div');
  card.className = 'attach-card';
  card.innerHTML = svgIcon('file');
  const name = fileNameFromUrl(url);
  const label = document.createElement('span');
  label.className = 'attach-name';
  label.textContent = name;
  label.title = name;
  card.appendChild(label);
  if (isSafeUrl(url)) {
    const open = document.createElement('a');
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.textContent = 'Open';
    card.appendChild(open);
  }
  return card;
}

/* ------------------------------------------------------------
   API client (fetch + retry-once on network failure)
   ------------------------------------------------------------ */
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function api(path) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(path, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Request failed (HTTP ' + res.status + ')');
      return await res.json();
    } catch (err) {
      lastErr = err;
      const networkFailure = err instanceof TypeError ||
        /network|failed to fetch|load failed|err_network/i.test(String(err && err.message));
      if (!networkFailure || attempt === 1) break;
      await sleep(350); // retry once after a short pause
    }
  }
  throw lastErr;
}

/* ------------------------------------------------------------
   State
   ------------------------------------------------------------ */
const PAGE_SIZE = 50;
const GROUP_WINDOW_MS = 7 * 60 * 1000; // Discord message grouping window

const state = {
  me: null,
  tree: null,
  view: { type: 'home' }, // {type:'home'} | {type:'server',id} | {type:'dm',id}
  activeChannelId: null,
  loadToken: 0,           // guards against races when switching channels quickly
};

// channelId -> { messages (oldest-first), hasMore, oldestId, loading }
const channelCache = new Map();

const dom = {};

function currentChannel() {
  if (!state.activeChannelId || !state.tree) return null;
  const found = findChannelById(state.activeChannelId);
  return found ? found.channel : null;
}

function currentChannelInfo() {
  if (!state.activeChannelId || !state.tree) return null;
  return findChannelById(state.activeChannelId);
}

function currentCache() {
  return state.activeChannelId ? channelCache.get(state.activeChannelId) : null;
}

function findChannelById(id) {
  if (!state.tree || !id) return null;
  for (const s of state.tree.servers || []) {
    for (const c of s.channels || []) {
      if (c.id === id) return { channel: c, server: s, isDm: false, unassigned: false };
    }
  }
  for (const d of state.tree.dms || []) {
    if (d.id === id) return { channel: d, server: null, isDm: true, unassigned: false };
  }
  for (const u of state.tree.unassigned || []) {
    if (u.id === id) return { channel: u, server: null, isDm: false, unassigned: true };
  }
  return null;
}

function displayName() {
  const me = state.me || {};
  return me.global_name || me.username || 'You';
}

/* ------------------------------------------------------------
   Toasts
   ------------------------------------------------------------ */
function toast(message, ms) {
  const box = dom.toasts;
  if (!box) return;
  while (box.children.length >= 3) box.removeChild(box.firstChild);
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = message;
  box.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 260);
  }, ms || 3200);
}

/* ------------------------------------------------------------
   Server rail
   ------------------------------------------------------------ */
/* Initials fallback for a server button: the letter rendered directly in
   the button, which carries the hashed background color and the centered
   bold-white text styling. Used when there is no icon or the icon fails
   to load, so the fallback looks identical to a plain initials button. */
function serverInitialsNode(server) {
  return document.createTextNode(initialOf(server.name));
}

function serverRailButtonEl(server, active) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'server-btn' + (active ? ' active' : '');
  btn.style.background = colorFor(server.id);

  const tooltip = document.createElement('span');
  tooltip.className = 'tooltip';
  tooltip.textContent = server.name || 'Server';
  btn.appendChild(tooltip);

  if (server.icon_url) {
    const img = document.createElement('img');
    img.className = 'server-icon';
    img.setAttribute('src', String(server.icon_url));
    img.alt = '';
    img.loading = 'lazy';
    // Broken/expired icon -> identical initials-circle fallback.
    img.onerror = () => { img.replaceWith(serverInitialsNode(server)); };
    btn.insertBefore(img, tooltip);
  } else {
    btn.insertBefore(serverInitialsNode(server), tooltip);
  }

  btn.addEventListener('click', () => selectServer(server.id));
  return btn;
}

function renderRail() {
  const rail = dom.rail;
  rail.innerHTML = '';

  const home = document.createElement('button');
  home.type = 'button';
  home.className = 'server-btn home-btn' +
    (state.view.type === 'home' || state.view.type === 'dm' ? ' active' : '');
  home.innerHTML = svgIcon('gamepad') +
    '<span class="tooltip">Direct Messages</span>';
  home.addEventListener('click', goHome);
  rail.appendChild(home);

  const divider = document.createElement('div');
  divider.className = 'rail-divider';
  rail.appendChild(divider);

  for (const server of (state.tree.servers || [])) {
    rail.appendChild(serverRailButtonEl(server,
      state.view.type === 'server' && state.view.id === server.id));
  }
}

/* ------------------------------------------------------------
   Channel sidebar
   ------------------------------------------------------------ */
function channelItemEl(ch, active, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'channel-item' + (active ? ' active' : '');
  btn.dataset.channelId = ch.id;
  btn.innerHTML =
    '<span class="ch-icon">' + svgIcon(channelIconName(ch)) + '</span>' +
    '<span class="ch-name">' + escapeHtml(ch.name || 'unknown-channel') + '</span>';
  btn.addEventListener('click', onClick);
  return btn;
}

/* DM avatar + subtitle helpers ---------------------------------------------
   A DM entry may carry a resolved `contact` ({username, global_name, note,
   avatar_hash}) from the server. When an avatar hash is present we load it
   from Discord's CDN (external URL, like attachment CDNs); on failure we fall
   back to the initial-circle placeholder. */
const AVATAR_HASH_RE = /^(?:a_)?[0-9a-f]{8,}$/i;

function dmInitialAvatarEl(seedId, name) {
  const av = document.createElement('span');
  av.className = 'dm-avatar';
  av.style.background = colorFor(seedId);
  av.textContent = initialOf(name);
  return av;
}

/* Resolved recipient id for a 1:1 DM (the recipient that isn't us). */
function dmOtherRecipientId(dm) {
  const meId = state.tree && state.tree.me != null ? String(state.tree.me) : '';
  const others = (dm.recipients || []).map(String).filter((r) => r && r !== meId);
  return others.length ? others[others.length - 1] : '';
}

function dmAvatarEl(dm, name) {
  const contact = dm && dm.contact;
  if (contact && contact.avatar_hash != null) {
    const hash = String(contact.avatar_hash);
    if (AVATAR_HASH_RE.test(hash)) {
      const otherId = dmOtherRecipientId(dm);
      if (otherId) {
        const animated = hash.slice(0, 2).toLowerCase() === 'a_';
        const img = document.createElement('img');
        img.className = 'dm-avatar dm-avatar-img';
        img.loading = 'lazy';
        img.alt = '';
        img.src = 'https://cdn.discordapp.com/avatars/' + encodeURIComponent(otherId) + '/' +
          encodeURIComponent(hash) + (animated ? '.gif' : '.png');
        img.onerror = () => { img.replaceWith(dmInitialAvatarEl(dm.id, name)); };
        return img;
      }
    }
  }
  return dmInitialAvatarEl(dm.id, name);
}

/* Muted secondary line under a DM name: private note, else @username. */
function dmSubtitleFor(dm) {
  const c = dm && dm.contact;
  if (!c) return '';
  if (c.note) return String(c.note);
  if (c.username) return '@' + c.username;
  return '';
}

function dmItemEl(dm, active) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'channel-item dm-item' + (active ? ' active' : '');
  btn.dataset.channelId = dm.id;
  const name = dm.name || 'Direct Message';
  btn.appendChild(dmAvatarEl(dm, name));
  const text = document.createElement('span');
  text.className = 'ch-text';
  const label = document.createElement('span');
  label.className = 'ch-name';
  label.textContent = name;
  text.appendChild(label);
  const subText = dmSubtitleFor(dm);
  if (subText) {
    btn.classList.add('has-sub');
    const sub = document.createElement('span');
    sub.className = 'dm-subtitle';
    sub.textContent = subText;
    text.appendChild(sub);
  }
  btn.appendChild(text);
  btn.addEventListener('click', () => selectChannel(dm, { type: 'dm', id: dm.id }));
  return btn;
}

function sectionLabelEl(text, collapsible) {
  const el = document.createElement(collapsible ? 'button' : 'div');
  el.className = 'section-label';
  if (collapsible) el.type = 'button';
  el.innerHTML = (collapsible ? svgIcon('chevronRight').replace('class="icon"', 'class="icon chev"') : '') +
    '<span>' + escapeHtml(text) + '</span>';
  return el;
}

function collapsibleSection(labelText, buildBody) {
  const wrap = document.createElement('div');
  wrap.className = 'orphan-section';
  const label = sectionLabelEl(labelText, true);
  const body = document.createElement('div');
  body.className = 'orphan-body';
  buildBody(body);
  label.addEventListener('click', () => {
    const collapsed = body.hasAttribute('hidden');
    if (collapsed) { body.removeAttribute('hidden'); label.classList.remove('collapsed'); }
    else { body.setAttribute('hidden', ''); label.classList.add('collapsed'); }
  });
  wrap.appendChild(label);
  wrap.appendChild(body);
  return wrap;
}

function emptyNoteEl(text) {
  const d = document.createElement('div');
  d.className = 'sidebar-empty';
  d.textContent = text;
  return d;
}

function renderSidebar() {
  const list = dom.channelList;
  list.innerHTML = '';
  const tree = state.tree || { servers: [], dms: [], unassigned: [] };

  // Home + DM views share the same DM list sidebar.
  if (state.view.type !== 'server') {
    dom.sidebarTitle.textContent = 'Direct Messages';

    const dms = tree.dms || [];
    if (!dms.length) {
      list.appendChild(emptyNoteEl('No direct messages in this export.'));
    }
    for (const dm of dms) {
      list.appendChild(dmItemEl(dm, state.activeChannelId === dm.id));
    }

    const unassigned = tree.unassigned || [];
    if (unassigned.length) {
      list.appendChild(collapsibleSection('Orphaned / ungrouped channels', (body) => {
        for (const ch of unassigned) {
          body.appendChild(channelItemEl(ch, state.activeChannelId === ch.id, () =>
            selectChannel(ch, { type: 'home' })));
        }
      }));
    }
    return;
  }

  // Server view
  const server = (tree.servers || []).find((s) => s.id === state.view.id);
  dom.sidebarTitle.textContent = server ? (server.name || 'Server') : 'Server';

  const channels = (server && server.channels) || [];
  if (!channels.length) {
    list.appendChild(emptyNoteEl('No channels with messages in this export.'));
    return;
  }

  const textChans = channels.filter((c) =>
    c.type === 'GUILD_TEXT' || c.type === 'GUILD_ANNOUNCEMENT' || c.type === 'PUBLIC_THREAD');
  const voiceChans = channels.filter((c) => c.type === 'GUILD_VOICE');

  const view = { type: 'server', id: state.view.id };

  if (textChans.length) {
    const section = document.createElement('div');
    section.className = 'channel-section';
    section.appendChild(sectionLabelEl('Text Channels', false));
    for (const ch of textChans) {
      section.appendChild(channelItemEl(ch, state.activeChannelId === ch.id,
        () => selectChannel(ch, view)));
    }
    list.appendChild(section);
  }

  if (voiceChans.length) {
    const section = document.createElement('div');
    section.className = 'channel-section';
    section.appendChild(sectionLabelEl('Voice Channels', false));
    for (const ch of voiceChans) {
      section.appendChild(channelItemEl(ch, state.activeChannelId === ch.id,
        () => selectChannel(ch, view)));
    }
    list.appendChild(section);
  }
}

/* ------------------------------------------------------------
   Chat header
   ------------------------------------------------------------ */
function renderChatHeader() {
  const header = dom.chatHeader;
  header.innerHTML = '';
  const info = currentChannelInfo();

  // Mobile hamburger
  const burger = document.createElement('button');
  burger.type = 'button';
  burger.id = 'hamburger-btn';
  burger.setAttribute('aria-label', 'Toggle channel list');
  burger.innerHTML = svgIcon('menu');
  burger.addEventListener('click', () => document.body.classList.toggle('nav-open'));
  header.appendChild(burger);

  // Channel identity
  const infoWrap = document.createElement('div');
  infoWrap.id = 'chat-header-info';

  if (info) {
    const ch = info.channel;
    if (info.isDm) {
      const name = ch.name || 'Direct Message';
      infoWrap.appendChild(dmAvatarEl(ch, name));
      const nm = document.createElement('span');
      nm.id = 'chat-header-name';
      nm.textContent = name;
      infoWrap.appendChild(nm);
      if (ch.type === 'GROUP_DM') {
        const sub = document.createElement('span');
        sub.id = 'chat-header-sub';
        sub.textContent = 'Group';
        infoWrap.appendChild(sub);
      } else {
        const subText = dmSubtitleFor(ch);
        if (subText) {
          const sub = document.createElement('span');
          sub.id = 'chat-header-sub';
          sub.textContent = subText;
          infoWrap.appendChild(sub);
        }
      }
    } else {
      const ic = document.createElement('span');
      ic.className = 'ch-icon';
      ic.innerHTML = svgIcon(channelIconName(ch));
      infoWrap.appendChild(ic);
      const nm = document.createElement('span');
      nm.id = 'chat-header-name';
      nm.textContent = ch.name || 'unknown-channel';
      infoWrap.appendChild(nm);
      if (info.server) {
        const sub = document.createElement('span');
        sub.id = 'chat-header-sub';
        sub.textContent = info.server.name || '';
        infoWrap.appendChild(sub);
      }
    }
  } else {
    const nm = document.createElement('span');
    nm.id = 'chat-header-name';
    if (state.view.type === 'server') {
      const server = (state.tree.servers || []).find((s) => s.id === state.view.id);
      nm.textContent = server ? server.name : 'Server';
    } else {
      nm.textContent = 'Direct Messages';
    }
    infoWrap.appendChild(nm);
  }
  header.appendChild(infoWrap);

  // Search box
  const searchBox = document.createElement('button');
  searchBox.type = 'button';
  searchBox.id = 'search-box';
  searchBox.setAttribute('aria-label', 'Search');
  searchBox.innerHTML = svgIcon('search') + '<span>Search</span>';
  searchBox.addEventListener('click', openSearch);
  header.appendChild(searchBox);

  // Members toggle
  const membersBtn = document.createElement('button');
  membersBtn.type = 'button';
  membersBtn.id = 'members-toggle';
  membersBtn.className = 'header-btn' +
    (document.body.classList.contains('members-hidden') ? '' : ' active');
  membersBtn.setAttribute('aria-label', 'Toggle member list');
  membersBtn.innerHTML = svgIcon('users');
  membersBtn.addEventListener('click', () => {
    document.body.classList.toggle('members-hidden');
    membersBtn.classList.toggle('active', !document.body.classList.contains('members-hidden'));
  });
  header.appendChild(membersBtn);
}

/* ------------------------------------------------------------
   Member sidebar
   ------------------------------------------------------------ */
function renderMembers() {
  const list = dom.memberList;
  list.innerHTML = '';
  const me = state.me || {};

  const label = document.createElement('div');
  label.className = 'member-section-label';
  label.textContent = 'Members \u2014 1';
  list.appendChild(label);

  const item = document.createElement('div');
  item.className = 'member-item';

  const av = document.createElement('img');
  av.className = 'avatar';
  av.src = '/account/avatar.png';
  av.alt = '';
  av.onerror = () => {
    const ph = document.createElement('span');
    ph.className = 'avatar dm-avatar';
    ph.style.background = colorFor(me.id || 'me');
    ph.textContent = initialOf(me.global_name || me.username || '?');
    av.replaceWith(ph);
  };
  item.appendChild(av);

  const info = document.createElement('div');
  info.className = 'member-info';
  const nm = document.createElement('div');
  nm.className = 'member-name';
  nm.textContent = displayName();
  const hint = document.createElement('div');
  hint.className = 'member-hint';
  hint.textContent = '@' + (me.username || 'you') + ' \u2014 (that\u2019s you!)';
  info.appendChild(nm);
  info.appendChild(hint);
  item.appendChild(info);

  list.appendChild(item);
}

/* ------------------------------------------------------------
   Messages rendering
   ------------------------------------------------------------ */
function buildMessageEl(m, d, compact) {
  const el = document.createElement('div');
  el.className = 'msg' + (compact ? ' compact' : '');
  el.dataset.id = String(m.id);

  if (compact) {
    const gutter = document.createElement('span');
    gutter.className = 'gutter-time';
    gutter.textContent = formatGutterTime(d);
    el.appendChild(gutter);
  } else {
    const av = document.createElement('img');
    av.className = 'avatar';
    av.src = '/account/avatar.png';
    av.alt = '';
    av.loading = 'lazy';
    av.onerror = () => {
      const ph = document.createElement('span');
      ph.className = 'avatar dm-avatar';
      ph.style.background = colorFor((state.me && state.me.id) || 'me');
      ph.textContent = initialOf(displayName());
      av.replaceWith(ph);
    };
    el.appendChild(av);
  }

  const main = document.createElement('div');
  main.className = 'msg-main';

  if (!compact) {
    const head = document.createElement('div');
    head.className = 'msg-head';
    const author = document.createElement('span');
    author.className = 'msg-author';
    author.textContent = displayName();
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = formatTime(d);
    time.title = formatFullTitle(d);
    head.appendChild(author);
    head.appendChild(time);
    main.appendChild(head);
  }

  const body = document.createElement('div');
  body.className = 'msg-contents';
  body.innerHTML = renderMarkdown(m.contents || '');
  main.appendChild(body);

  const attachments = m.attachments;
  if (Array.isArray(attachments) && attachments.length) {
    const wrap = document.createElement('div');
    wrap.className = 'attachments';
    for (const url of attachments) wrap.appendChild(buildAttachmentNode(url));
    main.appendChild(wrap);
  }

  el.appendChild(main);
  return el;
}

function buildDateDivider(d) {
  const el = document.createElement('div');
  el.className = 'date-divider';
  const pill = document.createElement('span');
  pill.textContent = formatDivider(d);
  el.appendChild(pill);
  return el;
}

function ghostEl(title, sub) {
  const el = document.createElement('div');
  el.className = 'ghost-message';
  const t = document.createElement('div');
  t.className = 'ghost-title';
  t.textContent = title;
  const s = document.createElement('div');
  s.className = 'ghost-sub';
  s.textContent = sub;
  el.appendChild(t);
  el.appendChild(s);
  return el;
}

function renderMessages() {
  const root = dom.messages;
  root.innerHTML = '';
  const inner = document.createElement('div');
  inner.id = 'messages-inner';
  root.appendChild(inner);

  const info = currentChannelInfo();

  if (!state.activeChannelId) {
    if (state.view.type === 'server') {
      inner.appendChild(ghostEl('No channels with messages in this export.',
        'Pick another server from the left.'));
    } else {
      inner.appendChild(ghostEl('Your Discord archive',
        'Choose a direct message, server, or channel on the left to start browsing.'));
    }
    return;
  }

  const cache = channelCache.get(state.activeChannelId);
  if (!cache) return; // caller shows skeleton / error state

  if (!cache.messages.length && !cache.hasMore) {
    inner.appendChild(ghostEl('Beginning of channel',
      'No messages in this export.'));
    return;
  }

  if (!cache.hasMore) {
    const marker = document.createElement('div');
    marker.className = 'history-marker';
    marker.textContent = 'You\u2019re caught up! \uD83C\uDF89';
    inner.appendChild(marker);
  }

  let prevDate = null;
  let prevMsg = null;

  for (const m of cache.messages) {
    const d = msgDate(m);
    const key = dayKey(d);
    if (prevDate === null || key !== prevDate) {
      inner.appendChild(buildDateDivider(d));
      prevMsg = null; // never group across a date divider
    }
    let compact = false;
    if (prevMsg) {
      const gap = d.getTime() - msgDate(prevMsg).getTime();
      compact = gap >= 0 && gap <= GROUP_WINDOW_MS;
    }
    inner.appendChild(buildMessageEl(m, d, compact));
    prevDate = key;
    prevMsg = m;
  }
}

function renderSkeleton() {
  const root = dom.messages;
  root.innerHTML = '';
  const sk = document.createElement('div');
  sk.className = 'channel-skeleton';
  for (let i = 0; i < 4; i++) {
    const row = document.createElement('div');
    row.className = 'skel-row';
    row.innerHTML = '<div class="skel-avatar"></div>' +
      '<div class="skel-lines"><div class="skel-line short"></div>' +
      '<div class="skel-line"></div><div class="skel-line med"></div></div>';
    sk.appendChild(row);
  }
  root.appendChild(sk);
}

function renderChannelError(err) {
  const root = dom.messages;
  root.innerHTML = '';
  const ghost = ghostEl('Couldn\u2019t load this channel',
    (err && err.message) ? String(err.message) : 'Unknown error.');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fatal-retry-inline';
  btn.textContent = 'Try again';
  btn.style.cssText = 'margin-top:16px;background:var(--brand-500);color:#fff;padding:8px 16px;border-radius:4px;font-size:14px;font-weight:500;';
  btn.addEventListener('click', () => {
    const info = currentChannelInfo();
    if (info) selectChannel(info.channel, state.view);
  });
  ghost.appendChild(btn);
  root.appendChild(ghost);
}

/* ------------------------------------------------------------
   Scrolling
   ------------------------------------------------------------ */
function scrollToBottom() {
  const el = dom.messages;
  el.scrollTop = el.scrollHeight;
  updateJumpButton();
}

function updateJumpButton() {
  const el = dom.messages;
  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  dom.jumpBtn.hidden = !(distFromBottom > 600 && el.scrollHeight > el.clientHeight + 40);
}

function maybeLoadOlder() {
  const el = dom.messages;
  const cache = currentCache();
  if (!cache || !cache.hasMore || cache.loading) return;
  if (el.scrollTop < 200) loadOlder();
}

async function loadOlder() {
  const cache = currentCache();
  if (!cache || cache.loading || !cache.hasMore || !cache.oldestId) return;
  const token = state.loadToken;
  cache.loading = true;

  // Subtle loading indicator above the message list.
  const indicator = document.createElement('div');
  indicator.className = 'loading-older';
  indicator.innerHTML = '<div class="spinner"></div><span>Loading older messages\u2026</span>';
  dom.messages.insertBefore(indicator, dom.messages.firstChild);

  try {
    const before = cache.oldestId;
    const data = await api('/api/channels/' + encodeURIComponent(cache.channelId || state.activeChannelId) +
      '/messages?before=' + encodeURIComponent(before) + '&limit=' + PAGE_SIZE);
    if (token !== state.loadToken) return;

    const page = (data.messages || []).slice().reverse(); // oldest-first
    if (page.length) {
      cache.messages = page.concat(cache.messages);
      cache.oldestId = page[0].id;
    }
    cache.hasMore = !!data.has_more && page.length > 0;

    const el = dom.messages;
    const prevHeight = el.scrollHeight;
    const prevTop = el.scrollTop;
    renderMessages();
    el.scrollTop = el.scrollHeight - prevHeight + prevTop; // preserve view
  } catch (err) {
    if (token === state.loadToken) toast('Couldn\u2019t load older messages.');
  } finally {
    cache.loading = false;
    indicator.remove();
    updateJumpButton();
  }
}

/* ------------------------------------------------------------
   Channel selection / loading
   ------------------------------------------------------------ */
async function selectChannel(channel, view) {
  if (!channel || !channel.id) return;
  if (view) state.view = view;
  state.activeChannelId = channel.id;
  const token = ++state.loadToken;

  document.body.classList.remove('nav-open');
  renderRail();
  renderSidebar();
  renderChatHeader();
  updateComposerPlaceholder();

  const cached = channelCache.get(channel.id);
  if (cached) {
    renderMessages();
    scrollToBottom();
    return;
  }

  renderSkeleton();
  try {
    const data = await api('/api/channels/' + encodeURIComponent(channel.id) +
      '/messages?limit=' + PAGE_SIZE);
    if (token !== state.loadToken) return;
    const messages = (data.messages || []).slice().reverse(); // newest-first -> oldest-first
    channelCache.set(channel.id, {
      channelId: channel.id,
      messages,
      hasMore: !!data.has_more,
      oldestId: messages.length ? messages[0].id : null,
      loading: false,
    });
    renderMessages();
    scrollToBottom();
  } catch (err) {
    if (token !== state.loadToken) return;
    renderChannelError(err);
  }
}

function selectServer(id) {
  const server = (state.tree.servers || []).find((s) => s.id === id);
  if (!server) return;
  state.view = { type: 'server', id };
  const first = (server.channels || [])[0];
  if (first) {
    selectChannel(first, state.view);
  } else {
    state.activeChannelId = null;
    state.loadToken++;
    renderRail();
    renderSidebar();
    renderChatHeader();
    updateComposerPlaceholder();
    renderMessages();
  }
}

function goHome() {
  state.view = { type: 'home' };
  const info = currentChannelInfo();
  const activeIsDm = !!(info && info.isDm);
  if (!activeIsDm) {
    const firstDm = ((state.tree && state.tree.dms) || [])[0];
    if (firstDm) {
      selectChannel(firstDm, { type: 'dm', id: firstDm.id });
      return;
    }
    state.activeChannelId = null;
    state.loadToken++;
  }
  renderRail();
  renderSidebar();
  renderChatHeader();
  updateComposerPlaceholder();
  renderMessages();
}

function updateComposerPlaceholder() {
  const info = currentChannelInfo();
  let text = 'Message';
  if (info) {
    const ch = info.channel;
    if (info.isDm) text = 'Message ' + (ch.name || 'them');
    else text = 'Message #' + (ch.name || 'channel');
  }
  dom.composerInput.textContent = text;
}

/* ------------------------------------------------------------
   Search (modal)
   ------------------------------------------------------------ */
let searchDebounce = null;
let searchToken = 0;

function openSearch() {
  dom.searchOverlay.hidden = false;
  dom.searchInput.value = '';
  dom.searchMeta.hidden = true;
  dom.searchResults.innerHTML =
    '<div class="search-empty">Type to search your messages.</div>';
  setTimeout(() => dom.searchInput.focus(), 0);
}

function closeSearch() {
  dom.searchOverlay.hidden = true;
  dom.searchInput.value = '';
}

async function doSearch(q) {
  const token = ++searchToken;
  if (!q) {
    dom.searchMeta.hidden = true;
    dom.searchResults.innerHTML = '<div class="search-empty">Type to search your messages.</div>';
    return;
  }
  dom.searchResults.innerHTML =
    '<div class="search-empty"><div class="spinner" style="margin:0 auto 12px"></div>Searching\u2026</div>';
  try {
    const data = await api('/api/search?q=' + encodeURIComponent(q) + '&limit=25');
    if (token !== searchToken) return;
    renderSearchResults(data, q);
  } catch (err) {
    if (token !== searchToken) return;
    dom.searchResults.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'search-empty';
    empty.textContent = 'Search failed \u2014 ' + String((err && err.message) || 'try again.');
    dom.searchResults.appendChild(empty);
  }
}

function renderSearchResults(data, q) {
  const results = (data && data.results) || [];
  const total = (data && typeof data.total === 'number') ? data.total : results.length;

  dom.searchMeta.hidden = false;
  dom.searchMeta.textContent = total + ' result' + (total === 1 ? '' : 's') +
    ' for \u201C' + q + '\u201D';

  if (!results.length) {
    dom.searchResults.innerHTML =
      '<div class="search-empty">No messages matched \u201C' + escapeHtml(q) + '\u201D.</div>';
    return;
  }

  // Group results by channel, preserving API order.
  const groups = new Map();
  for (const r of results) {
    const key = r.channel_id || '?';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const frag = document.createDocumentFragment();
  for (const [channelId, items] of groups) {
    const first = items[0];
    const header = document.createElement('div');
    header.className = 'search-group-header';
    header.innerHTML =
      '<span class="sg-channel"># ' + escapeHtml(first.channel_name || channelId) + '</span>' +
      (first.server_name ? '<span class="sg-server">in ' + escapeHtml(first.server_name) + '</span>' : '');
    frag.appendChild(header);

    for (const r of items) {
      const msg = r.message || {};
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result';
      btn.dataset.channelId = String(channelId);
      btn.dataset.msgId = String(msg.id);

      const time = document.createElement('span');
      time.className = 'sr-time';
      time.textContent = formatFullTitle(msgDate(msg));

      const text = document.createElement('span');
      text.className = 'sr-text';
      text.innerHTML = highlightMatches(msg.contents || '', q);

      btn.appendChild(time);
      btn.appendChild(text);
      btn.addEventListener('click', () => {
        openMessageFromSearch(channelId, msg.id);
      });
      frag.appendChild(btn);
    }
  }

  dom.searchResults.innerHTML = '';
  dom.searchResults.appendChild(frag);
}

async function openMessageFromSearch(channelId, msgId) {
  closeSearch();

  const found = findChannelById(channelId);
  const channel = found
    ? found.channel
    : { id: channelId, name: 'channel', type: 'GUILD_TEXT' };
  let view = state.view;
  if (found) {
    if (found.isDm) view = { type: 'dm', id: channelId };
    else if (found.server) view = { type: 'server', id: found.server.id };
    else view = { type: 'home' };
  }

  await selectChannel(channel, view);
  const token = state.loadToken;

  const ok = await ensureMessageLoaded(channelId, msgId, token);
  if (token !== state.loadToken) return;

  if (!ok) {
    toast('Message not found in this channel \u2014 showing the latest messages.');
    return;
  }

  renderMessages();
  const sel = '.msg[data-id="' + cssEscapeId(msgId) + '"]';
  const el = dom.messages.querySelector(sel);
  if (el) {
    el.scrollIntoView({ block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2300);
  }
  updateJumpButton();
}

// Fetch older pages (up to 20) until the message id is in cache.
async function ensureMessageLoaded(channelId, msgId, token) {
  let cache = channelCache.get(channelId);
  if (!cache) return false;
  if (cache.messages.some((m) => String(m.id) === String(msgId))) return true;

  let tries = 0;
  while (cache.hasMore && cache.oldestId && tries < 20) {
    tries++;
    const before = cache.oldestId;
    try {
      const data = await api('/api/channels/' + encodeURIComponent(channelId) +
        '/messages?before=' + encodeURIComponent(before) + '&limit=' + PAGE_SIZE);
      if (token !== state.loadToken) return false;
      const page = (data.messages || []).slice().reverse();
      if (!page.length) { cache.hasMore = false; break; }
      cache.messages = page.concat(cache.messages);
      cache.oldestId = page[0].id;
      cache.hasMore = !!data.has_more;
      if (cache.messages.some((m) => String(m.id) === String(msgId))) break;
    } catch (err) {
      return cache.messages.some((m) => String(m.id) === String(msgId));
    }
  }
  return cache.messages.some((m) => String(m.id) === String(msgId));
}

/* ------------------------------------------------------------
   Composer (read-only)
   ------------------------------------------------------------ */
let lastReadOnlyToast = 0;
function readOnlyToast() {
  const now = Date.now();
  if (now - lastReadOnlyToast < 2500) return;
  lastReadOnlyToast = now;
  toast('This is a read-only archive of your Discord data.');
}

function hidePlusMenu() {
  dom.plusMenu.hidden = true;
}

/* ------------------------------------------------------------
   Static wiring (runs once)
   ------------------------------------------------------------ */
function cacheDom() {
  dom.rail = document.getElementById('server-rail');
  dom.sidebarTitle = document.getElementById('sidebar-title');
  dom.channelList = document.getElementById('channel-list');
  dom.chatHeader = document.getElementById('chat-header');
  dom.messages = document.getElementById('messages');
  dom.jumpBtn = document.getElementById('jump-btn');
  dom.composerInput = document.getElementById('composer-input');
  dom.plusBtn = document.getElementById('plus-btn');
  dom.plusMenu = document.getElementById('plus-menu');
  dom.memberList = document.getElementById('member-list');
  dom.searchOverlay = document.getElementById('search-overlay');
  dom.searchInput = document.getElementById('search-input');
  dom.searchMeta = document.getElementById('search-meta');
  dom.searchResults = document.getElementById('search-results');
  dom.toasts = document.getElementById('toasts');
}

function bindStaticEvents() {
  // Icons that live in static HTML
  document.getElementById('search-input-icon').innerHTML = svgIcon('search');
  document.getElementById('plus-btn').innerHTML = svgIcon('plus');
  dom.jumpBtn.innerHTML = '<span>Jump to present</span>' + svgIcon('chevronDown');

  // Message list scrolling: infinite history + jump button
  dom.messages.addEventListener('scroll', () => {
    updateJumpButton();
    maybeLoadOlder();
  }, { passive: true });

  // Images in messages load after render and grow scrollHeight; if the user
  // was at/near the bottom, re-pin so the view doesn't drift and the jump
  // button reappear. `load` events don't bubble, hence the capture phase.
  dom.messages.addEventListener('load', () => {
    const el = dom.messages;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist < 600) el.scrollTop = el.scrollHeight; // re-pin only if user was at/near bottom
    updateJumpButton();
  }, true);

  dom.jumpBtn.addEventListener('click', () => {
    dom.messages.scrollTo({ top: dom.messages.scrollHeight, behavior: 'smooth' });
  });

  // Read-only composer
  dom.composerInput.addEventListener('click', readOnlyToast);
  dom.composerInput.addEventListener('keydown', (e) => {
    e.preventDefault();
    readOnlyToast();
  });

  // Plus menu
  dom.plusBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.plusMenu.hidden = !dom.plusMenu.hidden;
  });
  dom.plusMenu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-readonly-item]');
    if (item) { e.stopPropagation(); readOnlyToast(); }
  });
  document.addEventListener('click', (e) => {
    if (!dom.plusMenu.hidden && !dom.plusMenu.contains(e.target) && e.target !== dom.plusBtn) {
      hidePlusMenu();
    }
  });

  // Search modal
  dom.searchOverlay.addEventListener('click', (e) => {
    if (e.target === dom.searchOverlay) closeSearch();
  });
  dom.searchInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    const q = dom.searchInput.value.trim();
    searchDebounce = setTimeout(() => doSearch(q), 300);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
      e.preventDefault();
      openSearch();
      return;
    }
    if (e.key === 'Escape') {
      if (!dom.searchOverlay.hidden) closeSearch();
      else if (!dom.plusMenu.hidden) hidePlusMenu();
      else if (document.body.classList.contains('nav-open')) {
        document.body.classList.remove('nav-open');
      }
    }
  });
}

/* ------------------------------------------------------------
   Fatal error + boot
   ------------------------------------------------------------ */
function renderFatal(err) {
  const app = document.getElementById('app');
  app.innerHTML = '';
  const f = document.createElement('div');
  f.id = 'fatal';
  const card = document.createElement('div');
  card.className = 'fatal-card';
  const h = document.createElement('h1');
  h.textContent = 'Couldn\u2019t load your archive';
  const p = document.createElement('p');
  p.textContent = String((err && err.message) || 'Unknown error') +
    ' \u2014 make sure the data server is running.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Try again';
  btn.addEventListener('click', () => location.reload());
  card.appendChild(h);
  card.appendChild(p);
  card.appendChild(btn);
  f.appendChild(card);
  document.body.appendChild(f);
}

async function init() {
  cacheDom();
  bindStaticEvents();

  try {
    const [me, tree] = await Promise.all([api('/api/me'), api('/api/tree')]);
    state.me = me;
    state.tree = tree || { servers: [], dms: [], unassigned: [] };
  } catch (err) {
    renderFatal(err);
    return;
  }

  renderRail();
  renderSidebar();
  renderMembers();

  // Default selection: first DM, else first server's first channel, else home.
  const dms = state.tree.dms || [];
  const servers = state.tree.servers || [];
  if (dms.length) {
    await selectChannel(dms[0], { type: 'dm', id: dms[0].id });
  } else if (servers.length) {
    const first = (servers[0].channels || [])[0];
    if (first) await selectChannel(first, { type: 'server', id: servers[0].id });
    else selectServer(servers[0].id);
  } else {
    renderMessages();
  }
}

/* Bootstrap (browser only). */
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}

/* Export pure helpers for offline testing (ignored by browsers). */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    escapeHtml, renderMarkdown, highlightMatches, isImageUrl,
    fileNameFromUrl, colorFor, hashStr, initialOf, parseIso, parseTimestamp,
  };
}

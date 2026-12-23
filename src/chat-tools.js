/**
 * Vela local chat tools. Uses ONLY already loaded authorized message data.
 * No network requests, HTML construction, attachment loading, or fetching messages.
 * Bookmarks persist account-scoped chat/message IDs only.
 */

export const SHARED_FILTERS = Object.freeze(["all", "media", "files", "links", "voice"]);
export const MAX_BOOKMARKS = 500;
const MAX_ID_LENGTH = 300;
const MAX_BOOKMARK_JSON_CHARS = 2_000_000;
const MAX_TEXT = 8192;
const MAX_URL_LENGTH = 2048;
const MAX_LINKS = 32;

// Firebase UIDs, chat IDs (possibly UID_UID), auto-ID and fixture IDs.
// Using arrays instead of keyed objects also avoids prototype-key pollution.
function validId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH &&
    id === id.trim() && id !== "." && id !== ".." &&
    !/[\p{Cc}\p{Cf}\/\\\uD800-\uDFFF]/u.test(id) && !/^__.*__$/u.test(id);
}

const obj = x => x != null && typeof x === "object" && !Array.isArray(x);
const nonemptyString = x => typeof x === "string" && /\S/u.test(x);

/**
 * Validate explicit HTTP(S) URL only. No credentials, control/bidi characters,
 * backslashes or non-HTTP protocol. Returns plain metadata (not an HTML link).
 * Always set displayed text through textContent and open only on a user gesture.
 */
export function safeHttpUrl(raw) {
  if (typeof raw !== "string" || raw.length > MAX_URL_LENGTH || !/^https?:\/\/[^/?#]/i.test(raw) ||
      /[\s\p{Cc}\p{Cf}\\<>"'\x60«»“”„‟‘’‹›]/u.test(raw)) return null;
  try {
    const authority = raw.slice(raw.indexOf("//") + 2).split(/[/?#]/u)[0];
    if (authority.includes("@") || authority.includes("%")) return null;
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname ||
        url.username || url.password || url.href.length > MAX_URL_LENGTH) return null;
    const host = url.hostname;
    // Canonical WHATWG parser accepts some characters that aren't DNS host
    // labels. Reject those confusing spellings; literal IPv6 remains supported.
    const labels = host.replace(/\.$/, "").split(".");
    if (!(host.startsWith("[") && /^\[[0-9a-f:]+\]$/i.test(host)) &&
        !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
    return { href: url.href, hostname: host };
  } catch {
    return null;
  }
}

function trimPunctuation(raw) {
  let end = raw;
  // Unmatched closers and end-of-sentence punctuation are usually prose.
  // Keep balanced brackets/parentheses that are part of actual URL paths.
  for (let i = 0; i < 32 && end.length; i++) {
    if (/[.,!?;:\u2026]$/u.test(end)) { end = end.slice(0, -1); continue; }
    const c = end.at(-1);
    const opener = c === ")" ? "(" : c === "]" ? "[" : c === "}" ? "{" : "";
    if (opener) {
      const opens = end.split(opener).length - 1;
      const closes = end.split(c).length - 1;
      if (closes > opens) { end = end.slice(0, -1); continue; }
    }
    break;
  }
  return end;
}

export function extractSharedLinks(text) {
  if (typeof text !== "string" || !text) return [];
  const result = [], seen = new Set();
  // Explicit URL boundary avoids matching substrings of another scheme,
  // email address, or long token. Split at quotes/whitespace/angle brackets.
  const pattern = /(?:^|[^\p{L}\p{N}_@:/])((?:https?:\/\/)[^\s<>"'\x60«»“”„‟‘’‹›]+)/giu;
  for (const match of text.slice(0, MAX_TEXT).matchAll(pattern)) {
    const candidate = trimPunctuation(match[1]);
    const value = safeHttpUrl(candidate);
    if (!value || seen.has(value.href)) continue;
    seen.add(value.href);
    result.push(value);
    if (result.length >= MAX_LINKS) break;
  }
  return result;
}

const FILTER_KINDS = new Map([
  ["all", null],
  ["media", new Set(["photo", "video"])],
  ["files", new Set(["file"])], ["links", new Set(["link"])],
  ["photo", new Set(["photo"])], ["video", new Set(["video"])],
  ["voice", new Set(["voice"])], ["file", new Set(["file"])], ["link", new Set(["link"])]
]);

/**
 * Input order retained. A valid loaded message may produce multiple distinct
 * rows: photo, video (circle), voice, file, link. To show newest first, call
 * with a reversed COPY of the loaded message array. Do not pass messages from
 * multiple chats mixed together: message IDs are scoped to a chat.
 * Large attachment strings are never copied into the result.
 */
export function classifySharedMessages(messages, filter = "all") {
  if (!Array.isArray(messages) || !FILTER_KINDS.has(filter)) return [];
  const wanted = FILTER_KINDS.get(filter);
  const allow = kind => wanted === null || wanted.has(kind);
  const result = [];
  const seen = new Set();
  for (const m of messages) {
    if (!obj(m) || !validId(m.id) || seen.has(m.id)) continue;
    seen.add(m.id);
    const id = m.id;
    if (allow("photo") && nonemptyString(m.img)) result.push({ id, kind: "photo" });
    if (allow("video") && obj(m.circle) && validId(m.circle.id)) result.push({ id, kind: "video" });
    if (allow("voice") && nonemptyString(m.voice)) result.push({ id, kind: "voice" });
    if (allow("file") && obj(m.file) && validId(m.file.id)) result.push({ id, kind: "file" });
    if (allow("link")) {
      const links = extractSharedLinks(m.text);
      if (links.length) result.push({ id, kind: "link", links });
    }
  }
  return result;
}

/**
 * Distinguish a bookmarked loaded message from a bookmark outside loaded
 * history. "Unloaded" does not mean deleted. No retrieval is attempted.
 * Preserves the saved order of IDs (newest saved first).
 */
export function partitionBookmarkedMessages(messages, ids) {
  const available = new Set(Array.isArray(messages) ?
    messages.filter(m => obj(m) && validId(m.id)).map(m => m.id) : []);
  const seen = new Set(), loadedIds = [], unloadedIds = [];
  if (Array.isArray(ids)) for (const id of ids) {
    if (!validId(id) || seen.has(id)) continue;
    seen.add(id);
    (available.has(id) ? loadedIds : unloadedIds).push(id);
  }
  return { loadedIds, unloadedIds };
}

function storageKey(uid) {
  if (!validId(uid)) return null;
  try { return "vela.bookmarks.v1." + encodeURIComponent(uid); }
  catch { return null; }
}

/**
 * Local per-account bookmarks.
 * Storage JSON is a bounded array of two-element string pairs [chatID, messageID].
 * No text, link URL, attachment data, sender, timestamp or profile is stored.
 * On write failure the operation reports ok:false and the known previous state.
 */
export function createBookmarkStore(storage) {
  function read(uid) {
    const key = storageKey(uid);
    if (!key || !storage || typeof storage.getItem !== "function") {
      return { ok: false, items: [], reason: "storage" };
    }
    try {
      const raw = storage.getItem(key);
      if (raw == null) return { ok: true, key, items: [] };
      if (typeof raw !== "string" || raw.length > MAX_BOOKMARK_JSON_CHARS) {
        return { ok: false, items: [], reason: "corrupt" };
      }
      let parsed;
      try { parsed = JSON.parse(raw); }
      catch { return { ok: false, items: [], reason: "corrupt" }; }
      if (!Array.isArray(parsed)) return { ok: false, items: [], reason: "corrupt" };
      const seen = new Map(), items = [];
      for (const pair of parsed) {
        if (!Array.isArray(pair) || pair.length !== 2 || !validId(pair[0]) || !validId(pair[1])) continue;
        const [chatId, messageId] = pair;
        let chat = seen.get(chatId);
        if (!chat) { chat = new Set(); seen.set(chatId, chat); }
        if (chat.has(messageId)) continue;
        chat.add(messageId);
        items.push({ chatId, messageId });
        // Don't quietly discard existing bookmarks if an external editing tool
        // exceeded our cap. A full explicit clear can recover corrupted storage.
        if (items.length > MAX_BOOKMARKS) return { ok: false, items: [], reason: "corrupt" };
      }
      return { ok: true, key, items };
    } catch {
      return { ok: false, items: [], reason: "storage" };
    }
  }
  function write(key, items) {
    if (!key || !storage || typeof storage.setItem !== "function") return false;
    try {
      const encoded = JSON.stringify(items.map(({ chatId, messageId }) => [chatId, messageId]));
      if (encoded.length > MAX_BOOKMARK_JSON_CHARS) return false;
      storage.setItem(key, encoded);
      return typeof storage.getItem === "function" && storage.getItem(key) === encoded;
    } catch { return false; }
  }
  function list(uid, chatId) {
    if (chatId !== undefined && !validId(chatId)) return [];
    const result = read(uid);
    if (!result.ok) return [];
    return result.items.filter(item => chatId === undefined || item.chatId === chatId);
  }
  function get(uid, chatId) {
    if (!validId(chatId)) return [];
    return list(uid, chatId).map(item => item.messageId);
  }
  function has(uid, chatId, messageId) {
    return validId(chatId) && validId(messageId) && get(uid, chatId).includes(messageId);
  }
  function change(uid, chatId, messageId, requested) {
    if (!storageKey(uid) || !validId(chatId) || !validId(messageId)) {
      return { ok: false, saved: false, reason: "invalid" };
    }
    const result = read(uid);
    if (!result.ok) return { ok: false, saved: false, reason: result.reason };
    const { key, items } = result;
    const index = items.findIndex(item => item.chatId === chatId && item.messageId === messageId);
    const previous = index !== -1;
    const saved = requested === undefined ? !previous : requested;
    if (typeof saved !== "boolean") return { ok: false, saved: previous, reason: "invalid" };
    if (saved === previous) return { ok: true, saved };
    if (saved && items.length >= MAX_BOOKMARKS) return { ok: false, saved: previous, reason: "limit" };
    if (saved) items.unshift({ chatId, messageId });
    else items.splice(index, 1);
    if (!write(key, items)) return { ok: false, saved: previous, reason: "storage" };
    return { ok: true, saved };
  }
  function toggle(uid, chatId, messageId) { return change(uid, chatId, messageId, undefined); }
  function set(uid, chatId, messageId, saved = true) { return change(uid, chatId, messageId, saved); }
  function clear(uid, chatId) {
    const key = storageKey(uid);
    if (!key || !storage || (chatId !== undefined && !validId(chatId))) return false;
    if (chatId === undefined) {
      // An explicit per-account clear can also recover malformed old data.
      try {
        if (typeof storage.removeItem === "function") {
          storage.removeItem(key);
          return typeof storage.getItem === "function" && storage.getItem(key) == null;
        }
        return write(key, []);
      } catch { return false; }
    }
    const result = read(uid);
    if (!result.ok) return false;
    return write(key, result.items.filter(item => item.chatId !== chatId));
  }

  return { list, get, has, set, toggle, clear };
}

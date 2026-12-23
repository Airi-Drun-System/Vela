// Pure, local-only helpers for the Vela upgrade.
export const CHAT_FILTERS = ["all", "unread", "direct", "groups"];
export function matchesChatFilter(filter, group, unread) {
  return filter === "unread" ? !!unread : filter === "direct" ? !group : filter === "groups" ? !!group : true;
}
export function matchingMessages(messages, value) {
  const q = String(value || "").trim().toLocaleLowerCase("ru-RU");
  if (!q) return [];
  return messages.filter(m => [m.text, m.file?.name].some(t => typeof t === "string" && t.toLocaleLowerCase("ru-RU").includes(q))).map(m => m.id);
}
export function draftStore(storage) {
  const key = uid => "vela.drafts." + encodeURIComponent(uid);
  function read(uid) {
    if (!uid) return Object.create(null);
    try {
      const raw = JSON.parse(storage.getItem(key(uid)) || "{}");
      return Object.assign(Object.create(null), raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {});
    } catch { return Object.create(null); }
  }
  return {
    get(uid, chat) { const value = read(uid)[chat]; return typeof value === "string" ? value.slice(0, 4000) : ""; },
    set(uid, chat, value) {
      if (!uid || !chat) return;
      const all = read(uid); delete all[chat];
      const text = String(value || "").slice(0, 4000);
      if (text.trim()) all[chat] = text;
      const entries = Object.entries(all).slice(-64).filter(([,v]) => typeof v === "string");
      try { storage.setItem(key(uid), JSON.stringify(Object.fromEntries(entries))); } catch {}
    },
    clear(uid) { if (uid) try { storage.removeItem(key(uid)); } catch {} }
  };
}

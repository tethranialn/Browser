const fs = require("node:fs");

const MAX_HISTORY_ENTRIES = 500;
const MAX_BOOKMARK_ENTRIES = 20000;
const MAX_LIBRARY_URL_LENGTH = 8192;
const MAX_LIBRARY_TITLE_LENGTH = 500;

const isWeb = url => /^https?:\/\//i.test(url || "");
const samePage = (item, url, context) => item.url === url && item.profile === context?.profile;

function addVisit(history, url, title, context, limit = MAX_HISTORY_ENTRIES) {
  if (!isWeb(url)) return history;
  return [{ url, title: title || url, ...context }, ...history.filter(item => !samePage(item, url, context))].slice(0, limit);
}
function toggleBookmark(bookmarks, url, title, context) {
  if (!isWeb(url)) return bookmarks;
  if (bookmarks.some(item => samePage(item, url, context))) return bookmarks.filter(item => !samePage(item, url, context));
  return [{ url, title: title || url, ...context }, ...bookmarks];
}
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
function parseBookmarkFile(html) {
  return [...String(html).matchAll(/<a\s[^>]*?href="([^"]+)"[^>]*>([^<]*)<\/a>/gi)]
    .map(match => match.slice(1).map(text => text.replace(/&(amp|lt|gt|quot|#39);/g, entity => ENTITIES[entity]).trim()))
    .filter(([url]) => isWeb(url))
    .map(([url, title]) => ({ url, title: title || url }));
}
function normalizeLibraryEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("Запись библиотеки имеет неверный формат.");
  const rawUrl = String(entry.url || "").trim();
  if (!rawUrl || rawUrl.length > MAX_LIBRARY_URL_LENGTH) throw new Error("Адрес в закладках или истории пустой либо слишком длинный.");
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error("В закладках или истории обнаружен некорректный адрес."); }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
    throw new Error("В закладках и истории разрешены только обычные адреса HTTP и HTTPS без логина и пароля.");
  }
  const url = parsed.href;
  const title = String(entry.title || url);
  if (title.length > MAX_LIBRARY_TITLE_LENGTH) throw new Error("Название записи библиотеки слишком длинное.");
  const normalized = { url, title: title || url };
  for (const field of ["groupId", "tabId", "accountId", "profile"]) {
    if (entry[field] == null || entry[field] === "") continue;
    if (typeof entry[field] !== "string" || entry[field].length > 512) throw new Error("Контекст записи библиотеки имеет неверный формат.");
    normalized[field] = entry[field];
  }
  return normalized;
}
function normalizeLibraryData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.history) || !Array.isArray(value.bookmarks)) {
    throw new Error("Архив не содержит корректные закладки и историю.");
  }
  if (value.history.length > MAX_HISTORY_ENTRIES || value.bookmarks.length > MAX_BOOKMARK_ENTRIES) {
    throw new Error("В архиве превышено допустимое количество закладок или записей истории.");
  }
  return { history: value.history.map(normalizeLibraryEntry), bookmarks: value.bookmarks.map(normalizeLibraryEntry) };
}
function libraryEntryKey(entry) { return JSON.stringify([entry.url, entry.profile ?? null]); }
function mergeLibraryData(localValue, importedValue, replace = false) {
  const local = normalizeLibraryData(localValue);
  const incoming = normalizeLibraryData(importedValue);
  if (replace) return incoming;
  const mergeList = (current, added, limit) => {
    const output = [], seen = new Set();
    for (const entry of [...current, ...added]) {
      const key = libraryEntryKey(entry);
      if (seen.has(key)) continue;
      seen.add(key);
      output.push(entry);
      if (output.length >= limit) break;
    }
    return output;
  };
  return {
    history: mergeList(local.history, incoming.history, MAX_HISTORY_ENTRIES),
    bookmarks: mergeList(local.bookmarks, incoming.bookmarks, MAX_BOOKMARK_ENTRIES)
  };
}
function moveItem(list, from, to) {
  if (![from, to].every(index => Number.isInteger(index) && index >= 0 && index < list.length)) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
function escapeBookmarkHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}
function createBookmarkHtml(bookmarks) {
  const normalized = normalizeLibraryData({ history: [], bookmarks });
  const rows = normalized.bookmarks
    .map(({ url, title }) => `    <DT><A HREF="${escapeBookmarkHtml(url)}">${escapeBookmarkHtml(title)}</A>`)
    .join("\n");
  return [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>",
    rows,
    "</DL><p>",
    ""
  ].join("\n");
}
function createLibrary(file) {
  let data = { history: [], bookmarks: [] };
  let writable = true, timer = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(parsed.history) || !Array.isArray(parsed.bookmarks)) throw new Error("bad library");
    data = parsed;
  } catch (error) {
    if (error.code !== "ENOENT") writable = false;
  }
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    if (!writable) return;
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
      fs.renameSync(`${file}.tmp`, file);
    } catch (error) { console.error("library save failed", error); }
  };
  const save = () => { if (!timer) timer = setTimeout(flush, 1000); };
  return {
    get history() { return data.history; },
    get bookmarks() { return data.bookmarks; },
    snapshot() { return normalizeLibraryData(data); },
    replaceData(value, options = {}) {
      data = normalizeLibraryData(value);
      writable = true;
      clearTimeout(timer);
      timer = null;
      if (options.persist !== false) save();
      return normalizeLibraryData(data);
    },
    visit(url, title, context) { data.history = addVisit(data.history, url, title, context); save(); },
    toggle(url, title, context) { data.bookmarks = toggleBookmark(data.bookmarks, url, title, context); save(); },
    remove(url, profile) { data.bookmarks = data.bookmarks.filter(item => !samePage(item, url, { profile })); save(); },
    move(from, to) { data.bookmarks = moveItem(data.bookmarks, from, to); save(); },
    addBookmarks(entries, context) {
      const known = new Set(data.bookmarks.map(item => item.url));
      const added = entries.filter(entry => !known.has(entry.url) && known.add(entry.url)).map(entry => ({ ...entry, ...context }));
      data.bookmarks = [...data.bookmarks, ...added];
      save();
      return added.length;
    },
    clearHistory() { data.history = []; save(); },
    flush
  };
}
module.exports = {
  MAX_HISTORY_ENTRIES, MAX_BOOKMARK_ENTRIES, parseBookmarkFile,
  normalizeLibraryData, mergeLibraryData, moveItem, addVisit, toggleBookmark, createBookmarkHtml, createLibrary
};

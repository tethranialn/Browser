const fs = require("node:fs");

const isWeb = url => /^https?:\/\//i.test(url || "");

// The same address saved from another profile (group or account) is a separate entry.
const samePage = (item, url, context) => item.url === url && item.profile === context?.profile;

function addVisit(history, url, title, context, limit = 500) {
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

function moveItem(list, from, to) {
  if (![from, to].every(index => Number.isInteger(index) && index >= 0 && index < list.length)) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

function createLibrary(file) {
  let data = { history: [], bookmarks: [] };
  let writable = true;
  let timer = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(parsed.history) || !Array.isArray(parsed.bookmarks)) throw new Error("bad library");
    data = parsed;
  } catch (error) {
    // Keep an unreadable file instead of replacing it with an empty one.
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

module.exports = { parseBookmarkFile, moveItem, addVisit, toggleBookmark, createLibrary };

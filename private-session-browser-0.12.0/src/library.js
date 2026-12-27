const fs = require("node:fs");

const isWeb = url => /^https?:\/\//i.test(url || "");

function addVisit(history, url, title, limit = 500) {
  if (!isWeb(url)) return history;
  return [{ url, title: title || url }, ...history.filter(item => item.url !== url)].slice(0, limit);
}

function toggleBookmark(bookmarks, url, title) {
  if (!isWeb(url)) return bookmarks;
  if (bookmarks.some(item => item.url === url)) return bookmarks.filter(item => item.url !== url);
  return [{ url, title: title || url }, ...bookmarks];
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
    visit(url, title) { data.history = addVisit(data.history, url, title); save(); },
    toggle(url, title) { data.bookmarks = toggleBookmark(data.bookmarks, url, title); save(); },
    clearHistory() { data.history = []; save(); },
    flush
  };
}

module.exports = { addVisit, toggleBookmark, createLibrary };

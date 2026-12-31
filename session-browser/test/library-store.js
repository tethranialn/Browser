const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  MAX_HISTORY_ENTRIES, MAX_BOOKMARK_ENTRIES,
  normalizeLibraryData, mergeLibraryData, createBookmarkHtml, parseBookmarkFile, createLibrary
} = require("../src/main/data/library-store");

const local = normalizeLibraryData({
  history: [{ url: "https://same.example/", title: "Local visit", profile: "psb_tab_a" }],
  bookmarks: [{ url: "https://saved.example/", title: "Local bookmark", profile: "psb_tab_a" }]
});
const imported = normalizeLibraryData({
  history: [
    { url: "https://same.example/", title: "Archive visit", profile: "psb_tab_a" },
    { url: "https://new.example/path", title: "New visit", profile: "psb_tab_b" }
  ],
  bookmarks: [
    { url: "https://saved.example/", title: "Archive duplicate", profile: "psb_tab_a" },
    { url: "https://saved.example/", title: "Same URL, other profile", profile: "psb_tab_b" },
    { url: "https://another.example/", title: "Another bookmark" }
  ]
});

const bookmarkSamples = [
  { url: "https://example.com/search?q=one&next=two", title: 'A & B <C> "saved" — закладка' },
  { url: "https://example.org/path", title: "Second bookmark" }
];
const exportedBookmarks = createBookmarkHtml(bookmarkSamples);
assert.match(exportedBookmarks, /NETSCAPE-Bookmark-file-1/);
assert.deepEqual(parseBookmarkFile(exportedBookmarks), bookmarkSamples,
  "HTML bookmark export must round-trip URLs and escaped titles");

const merged = mergeLibraryData(local, imported);
assert.equal(merged.history.length, 2, "merge should retain local history and add new archive visits");
assert.equal(merged.history[0].title, "Local visit", "the local version of an existing visit must be kept");
assert.equal(merged.bookmarks.length, 3, "bookmark identity must include the browser profile");
assert.equal(merged.bookmarks[0].title, "Local bookmark", "local bookmark details must win on duplicate");
assert.equal(merged.bookmarks[1].profile, "psb_tab_b", "same URL in another profile is a separate bookmark");

const replaced = mergeLibraryData(local, imported, true);
assert.deepEqual(replaced, imported, "replace mode must use the archive library exactly");
assert.throws(() => normalizeLibraryData({ history: [], bookmarks: [{ url: "javascript:alert(1)" }] }), /HTTP и HTTPS/);
assert.throws(() => normalizeLibraryData({ history: [], bookmarks: [{ url: "https://user:secret@example.com/" }] }), /без логина и пароля/);
assert.throws(() => normalizeLibraryData({
  history: Array.from({ length: MAX_HISTORY_ENTRIES + 1 }, (_value, index) => ({ url: `https://history-${index}.example/` })),
  bookmarks: []
}), /допустимое количество/);
assert.throws(() => normalizeLibraryData({
  history: [],
  bookmarks: Array.from({ length: MAX_BOOKMARK_ENTRIES + 1 }, (_value, index) => ({ url: `https://bookmark-${index}.example/` }))
}), /допустимое количество/);

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "library-store-"));
try {
  const file = path.join(folder, "library.json");
  const store = createLibrary(file);
  store.replaceData(imported);
  store.flush();
  const reopened = createLibrary(file);
  assert.deepEqual(reopened.snapshot(), imported, "imported library must survive a restart");
  reopened.flush();
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}

console.log("library store: ok");

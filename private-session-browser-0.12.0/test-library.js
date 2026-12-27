const test = require("node:test");
const assert = require("node:assert");
const { addVisit, toggleBookmark } = require("./src/library");

test("history moves repeats to the top and bookmarks toggle", () => {
  let history = addVisit([], "https://a.example/", "A");
  history = addVisit(addVisit(history, "https://b.example/", "B"), "https://a.example/", "A");
  assert.deepEqual(history.map(item => item.title), ["A", "B"]);
  assert.equal(addVisit(history, "file:///x", "x"), history);
  const saved = toggleBookmark([], "https://a.example/", "A");
  assert.deepEqual(toggleBookmark(saved, "https://a.example/", "A"), []);
});

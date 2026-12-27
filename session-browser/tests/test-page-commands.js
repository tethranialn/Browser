const test = require("node:test");
const assert = require("node:assert");
const { resolveBrowserShortcut: r } = require("../src/shortcuts");

test("page commands work in any layout and in text fields", () => {
  assert.equal(r({ control: true, code: "KeyF", key: "а" }, true), "find");
  assert.equal(r({ key: "F5" }), "reload");
  assert.equal(r({ control: true, shift: true, code: "Equal", key: "+" }), "zoom-in");
  assert.equal(r({ control: true, alt: true, code: "KeyW" }), null);
  assert.equal(r({ control: true, code: "ArrowRight", key: "ArrowRight" }, true), null);
});

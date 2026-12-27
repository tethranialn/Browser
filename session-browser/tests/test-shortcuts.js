const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveBrowserShortcut } = require("../src/shortcuts");

test("Ctrl+1..9 switches tabs and Ctrl+Shift+1..9 selects groups", () => {
  for (let index = 1; index <= 9; index++) {
    assert.equal(resolveBrowserShortcut({ key: String(index), control: true }), `tab-${index}`);
    assert.equal(resolveBrowserShortcut({ key: String(index), control: true, shift: true }), `group-${index}`);
  }
});

test("left and right arrows cycle tabs or groups", () => {
  assert.equal(resolveBrowserShortcut({ key: "ArrowRight", control: true }), "next-tab");
  assert.equal(resolveBrowserShortcut({ key: "ArrowLeft", control: true }), "previous-tab");
  assert.equal(resolveBrowserShortcut({ key: "ArrowRight", control: true, shift: true }), "next-group");
  assert.equal(resolveBrowserShortcut({ key: "ArrowLeft", control: true, shift: true }), "previous-group");
});

test("shortcuts do not intercept typing or modified combinations", () => {
  assert.equal(resolveBrowserShortcut({ key: "1", control: true }, true), null);
  assert.equal(resolveBrowserShortcut({ key: "1", control: true, repeat: true }), null);
  assert.equal(resolveBrowserShortcut({ key: "1", control: true, isAutoRepeat: true }), null);
  assert.equal(resolveBrowserShortcut({ key: "1", control: true, alt: true }), null);
  assert.equal(resolveBrowserShortcut({ key: "1", control: true, meta: true }), null);
  assert.equal(resolveBrowserShortcut({ key: "a", control: true }), null);
  assert.equal(resolveBrowserShortcut({ key: "!", code: "Digit1", control: true, shift: true }), "group-1");
});

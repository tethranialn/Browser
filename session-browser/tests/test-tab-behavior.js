const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fallbackTabTitle,
  updateAutomaticTabTitle,
  resolveTabColor,
  requiresTabDeletionConfirmation
} = require("../src/tab-behavior");

test("regular-browser tab titles fall back to the current site host", () => {
  assert.equal(fallbackTabTitle("https://www.example.com/path"), "example.com");
  assert.equal(fallbackTabTitle("not a url"), "");
  const tab = { name: "Новая вкладка", nameManuallySet: false };
  assert.equal(updateAutomaticTabTitle(tab, "normal-browser", fallbackTabTitle("https://www.example.com")), true);
  assert.equal(tab.name, "example.com");
});

test("page titles update regular-browser names but never overwrite manual names", () => {
  const tab = { name: "example.com", nameManuallySet: false };
  assert.equal(updateAutomaticTabTitle(tab, "normal-browser", "  Example   – Home  "), true);
  assert.equal(tab.name, "Example – Home");
  tab.nameManuallySet = true;
  assert.equal(updateAutomaticTabTitle(tab, "normal-browser", "Different Site"), false);
  assert.equal(tab.name, "Example – Home");
  assert.equal(updateAutomaticTabTitle(tab, "isolated", "Site Title"), false);
});

test("account colors override tab and group colors; unlinked tabs keep their own color", () => {
  const group = { color: "#112233" };
  assert.equal(resolveTabColor({ color: "#abcdef" }, { color: "#ff0000" }, group), "#ff0000");
  assert.equal(resolveTabColor({ color: "#abcdef" }, null, group), "#abcdef");
  assert.equal(resolveTabColor({ color: "#64748b" }, null, group), "#112233");
  assert.equal(resolveTabColor({ color: "#64748b" }, null, null), "#64748b");
});

test("tab deletion confirmation defaults to enabled per group", () => {
  assert.equal(requiresTabDeletionConfirmation({}), true);
  assert.equal(requiresTabDeletionConfirmation({ confirmTabDeletion: true }), true);
  assert.equal(requiresTabDeletionConfirmation({ confirmTabDeletion: false }), false);
});

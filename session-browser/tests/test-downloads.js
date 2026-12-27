const test = require("node:test");
const assert = require("node:assert");
const { describeDownload } = require("../src/downloads");
const { resolveBrowserShortcut } = require("../src/shortcuts");

test("download labels and new keys", () => {
  assert.equal(describeDownload({ name: "a.zip", received: 1, total: 4, state: "progressing" }), "a.zip — загружается 25%");
  assert.equal(resolveBrowserShortcut({ key: "F11" }), "fullscreen");
  assert.equal(resolveBrowserShortcut({ control: true, code: "KeyP" }), "print");
});

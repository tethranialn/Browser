const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createExtensionStore } = require("../src/extensions");

test("only folders with a manifest are remembered", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-"));
  const store = createExtensionStore(path.join(dir, "list.json"));
  assert.throws(() => store.add(dir));
  fs.writeFileSync(path.join(dir, "manifest.json"), "{}");
  store.add(dir);
  assert.deepEqual(createExtensionStore(path.join(dir, "list.json")).list(), [dir]);
});

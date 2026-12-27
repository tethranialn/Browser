const test = require("node:test");
const assert = require("node:assert");
const { isNewer } = require("../src/updates");

test("versions are compared by number", () => {
  assert.equal(isNewer("v0.21.0", "0.9.0"), true);
  assert.equal(isNewer("v0.21.0", "0.21.0"), false);
  assert.equal(isNewer("v0.20.1", "0.21.0"), false);
});

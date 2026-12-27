const test = require("node:test");
const assert = require("node:assert");
const { listRules, removeRule } = require("./src/site-rules");

test("saved site rules can be listed and reset", () => {
  const permissions = { a: { "https://x.example": { camera: "allow" } } };
  const [rule] = listRules(permissions);
  assert.equal(rule.name, "camera");
  removeRule(permissions, rule);
  assert.deepEqual(permissions, {});
});

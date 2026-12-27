const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("../src/security");

test("only HTTP(S) URLs without embedded credentials are accepted", () => {
  assert.equal(parseWebUrl("https://example.com/path").href, "https://example.com/path");
  assert.throws(() => parseWebUrl("file:///etc/passwd"));
  assert.throws(() => parseWebUrl("javascript:alert(1)"));
  assert.throws(() => parseWebUrl("https://user:secret@example.com"), /логин или пароль/);
});

test("permission import accepts only known persistent sessions, exact web origins and supported rules", () => {
  const rules = normalizePermissionRules({
    psb_tab_tab_1: {
      "https://example.com": { "media-audio": "allow", notifications: "deny", surprise: "allow" },
      "file://local": { "media-video": "allow" },
      "https://example.com/path": { geolocation: "allow" },
      "https://example.net": { notifications: "ask" }
    },
    psb_tab_removed: { "https://example.com": { notifications: "allow" } }
  }, new Set(["psb_tab_tab_1"]));
  assert.deepEqual(rules, {
    psb_tab_tab_1: { "https://example.com": { "media-audio": "allow", notifications: "deny" } }
  });
});

test("archive passwords are discarded unless the explicit password option is enabled", () => {
  const source = { id: "account_1", email: "user@example.com", encryptedPassword: "encrypted", hasPassword: true };
  assert.deepEqual(importedAccountCredentials(source, false), {
    ...source, encryptedPassword: null, hasPassword: false
  });
  assert.deepEqual(importedAccountCredentials(source, true), source);
});

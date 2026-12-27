const test = require("node:test");
const assert = require("node:assert");
const { toPersistentCookie } = require("../src/session-cookies");
const { toggleBookmark } = require("../src/library");

test("session cookies get an expiry and keep their scope", () => {
  const host = toPersistentCookie({ name: "__Host-a", value: "1", domain: "x.example", hostOnly: true, path: "/", secure: true }, 0);
  assert.equal(host.domain, undefined);
  assert.equal(host.url, "https://x.example/");
  assert.ok(host.expirationDate > 0);
});

test("one address is bookmarked separately per profile", () => {
  const first = toggleBookmark([], "https://x.example/", "X", { profile: "a" });
  assert.equal(toggleBookmark(first, "https://x.example/", "X", { profile: "b" }).length, 2);
});

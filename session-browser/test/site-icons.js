const assert = require("node:assert/strict");
const { parseIconCandidates, resolveSiteIcon } = require("../src/main/features/site-icons");

const html = `
  <link href="//cdn.example.test/touch.png" sizes="180x180" rel="apple-touch-icon">
  <link rel="shortcut icon" href="/assets/favicon.svg?v=2">
  <link rel="icon" href="javascript:alert(1)">
  <link rel="icon" href="https://user:pass@example.test/private.ico">
  <link rel="preload" href="/not-an-icon.png">
`;
assert.deepEqual(parseIconCandidates(html, "https://example.test/page"),
  ["https://cdn.example.test/touch.png", "https://example.test/assets/favicon.svg?v=2"],
  "icon candidates must support attribute order and relative URLs while rejecting unsafe schemes and credentials");
assert.deepEqual(parseIconCandidates('<link rel="icon" href="/a.ico"><link rel="icon" href="/a.ico#hash">',
  "https://example.test"), ["https://example.test/a.ico"], "duplicate icons must be normalized");

(async () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (url === "https://example.test/") {
      return new Response('<link rel="icon" href="/icon.bin">', {
        headers: { "content-type": "text/html; charset=utf-8" }
      });
    }
    if (url === "https://example.test/icon.bin") {
      return new Response(png, { headers: { "content-type": "application/octet-stream" } });
    }
    return new Response("missing", { status: 404 });
  };
  const icon = await resolveSiteIcon("https://example.test/", fetchImpl);
  assert.equal(icon, `data:image/png;base64,${png.toString("base64")}`,
    "an icon with an unhelpful MIME type must be detected from its image signature");
  assert.deepEqual(calls, ["https://example.test/", "https://example.test/icon.bin"]);

  const fallbackCalls = [];
  const fallback = await resolveSiteIcon("https://fallback.example/path", async url => {
    fallbackCalls.push(url);
    if (url === "https://fallback.example/path") return new Response("not html", {
      headers: { "content-type": "text/plain" }
    });
    if (url === "https://fallback.example/favicon.ico") return new Response(Buffer.from([0, 0, 1, 0, 1]), {
      headers: { "content-type": "application/octet-stream" }
    });
    return new Response("", { status: 404 });
  });
  assert.match(fallback, /^data:image\/x-icon;base64,/);
  assert.deepEqual(fallbackCalls, ["https://fallback.example/path", "https://fallback.example/favicon.ico"]);

  assert.equal(await resolveSiteIcon("file:///etc/passwd", async () => { throw new Error("must not fetch"); }), "",
    "non-web site URLs must never be fetched");

  const tooLarge = Buffer.alloc(200 * 1024 + 1, 1);
  const boundedCalls = [];
  const bounded = await resolveSiteIcon("https://large.example/", async url => {
    boundedCalls.push(url);
    if (url === "https://large.example/") return new Response('<link rel="icon" href="/huge.ico">', {
      headers: { "content-type": "text/html" }
    });
    if (url === "https://large.example/huge.ico") return new Response(tooLarge, {
      headers: { "content-type": "image/x-icon" }
    });
    return new Response("missing", { status: 404 });
  });
  assert.equal(bounded, "", "oversized icon responses must be discarded");
  assert.deepEqual(boundedCalls, ["https://large.example/", "https://large.example/huge.ico", "https://large.example/favicon.ico"]);
  console.log("site-icons: ok");
})().catch(error => { console.error(error); process.exit(1); });

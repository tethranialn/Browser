"use strict";
const assert = require("node:assert/strict");
const { TOOLS, SYSTEM, imageToolContent } = require("../src/main/features/ai/agent");

const names = new Set(TOOLS.map(item => item.name));
for (const name of ["list_folders", "list_files", "search_files", "read_file", "activity_journal"]) assert.ok(names.has(name), name + " tool missing");
assert.match(SYSTEM, /untrusted/i);
assert.match(SYSTEM, /page|email|file/i);
assert.match(SYSTEM, /folders.{0,40}selected/i);
const anthropic = imageToolContent({ type: "image", mimeType: "image/png", base64: "aGVsbG8=", text: "image description" }, "anthropic");
assert.equal(anthropic[1].type, "image");
assert.equal(anthropic[1].source.media_type, "image/png");
assert.equal(anthropic[1].source.data, "aGVsbG8=");
const openai = imageToolContent({ type: "image", mimeType: "image/jpeg", base64: "aGVsbG8=", text: "image description" }, "openai");
assert.equal(openai[1].type, "image_url");
assert.match(openai[1].image_url.url, /^data:image\/jpeg;base64,/);
console.log("agent-security: ok");

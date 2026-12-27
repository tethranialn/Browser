const test = require("node:test");
const assert = require("node:assert");
const { runAgent } = require("../src/ai-agent");

for (const provider of ["anthropic", "openai"]) test(`agent runs a tool and answers (${provider})`, async () => {
  const replies = provider === "openai"
    ? [{ choices: [{ message: { role: "assistant", tool_calls: [{ id: "1", function: { name: "read_page", arguments: "{}" } }] } }] }, { choices: [{ message: { role: "assistant", content: "done" } }] }]
    : [{ content: [{ type: "tool_use", id: "1", name: "read_page", input: {} }] }, { content: [{ type: "text", text: "done" }] }];
  const used = [];
  const result = await runAgent({ config: { provider, key: "k", model: "m" }, history: [], prompt: "hi",
    runTool: async name => { used.push(name); return "page"; },
    fetchImpl: async () => ({ ok: true, json: async () => replies.shift() }) });
  assert.strictEqual(result.text, "done");
  assert.deepStrictEqual(used, ["read_page"]);
});

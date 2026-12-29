// Checks that the parts of the split code are still connected. Run: npm run smoke
const assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const src = path.join(__dirname, "..", "src");
const read = file => fs.readFileSync(path.join(src, file), "utf8");
const main = fs.readdirSync(path.join(src, "main"), { recursive: true }).filter(file => file.endsWith(".js"));
const code = main.map(file => read(path.join("main", file))).join("\n");
const handled = new Set([...code.matchAll(/(?:ipcMain\.handle|own)\("([\w:-]+)"/g)].map(match => match[1]));
const missing = [...read("preload/preload.js").matchAll(/invoke\("([\w:-]+)"/g)].map(match => match[1]).filter(name => !handled.has(name));
assert.deepStrictEqual(missing, [], "commands without a handler");
for (const [, file] of read("index.html").matchAll(/(?:src|href)="((?:ui|shared)\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(src, file)), `missing ${file}`);

console.log("structure: ok");
for (const [, file] of read("index.html").matchAll(/(?:src|href)="([^"#:]+\.(?:js|css))"/g)) assert.ok(fs.existsSync(path.join(src, file)), `missing ${file}`);

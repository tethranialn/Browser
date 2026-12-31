const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = path.join(__dirname, "..", "src");
const payload = fs.readFileSync(path.join(src, "main", "data", "backup", "payload.js"), "utf8");
const exporter = fs.readFileSync(path.join(src, "main", "data", "backup", "export.js"), "utf8");
const importer = fs.readFileSync(path.join(src, "main", "data", "backup", "import.js"), "utf8");
const settings = fs.readFileSync(path.join(src, "ui", "settings.js"), "utf8");
const startup = fs.readFileSync(path.join(src, "main", "startup.js"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

assert.equal(pkg.version, "0.54.0", "package version must match this patch");
assert.match(payload, /includeLibrary = selection\.includeLibrary === true/);
assert.match(payload, /const library = includeLibrary \? ctx\.getLibrary\(\)\.snapshot\(\) : null/);
assert.match(payload, /if \(decoded\.library != null\)[\s\S]*?normalizeLibraryData\(decoded\.library\)/);
assert.match(payload, /library,\s*partitions/);
assert.match(exporter, /includeLibrary: selection\.includeLibrary === true/);
assert.match(importer, /mergeLibraryData\(currentLibrary, decoded\.library, conflictMode === "replace"\)/);
assert.match(importer, /selection\.includeLibrary = selection\.includeLibrary === true && Boolean\(decoded\.library\)/);
assert.match(importer, /atomicWriteFileSync\(ctx\.LIBRARY_FILE, JSON\.stringify\(nextLibrary\)/);
assert.match(settings, /name: "includeLibrary"/);
assert.match(settings, /selection\.includeLibrary = selection\.includeLibrary === true/);
assert.match(startup, /ctx\.LIBRARY_FILE = path\.join\(app\.getPath\("userData"\), "library\.json"\)/);
assert.match(startup, /createLibrary\(ctx\.LIBRARY_FILE\)/);

console.log("backup library integration: ok");

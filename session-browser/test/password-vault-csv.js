const assert = require("node:assert");
const {
  parsePasswordCsvDetailed, previewPasswordCsvImport, applyPasswordCsvImport,
  serializeChromePasswordCsv, splitPasswordExport, EXPORT_BATCH_SIZE
} = require("../src/main/data/password-vault-csv");

const chrome = parsePasswordCsvDetailed([
  "name,url,username,password",
  '"Site, Work",https://example.org/login,alice,"p,ass"',
  'Another,https://example.net,bob,"line one',
  'line two"'
].join("\r\n"));
assert.equal(chrome.format, "Chrome-compatible");
assert.equal(chrome.entries.length, 2);
assert.equal(chrome.entries[0].title, "Site, Work");
assert.equal(chrome.entries[0].password, "p,ass");
assert.equal(chrome.entries[1].password, "line one\r\nline two");

// Chromium-derived exports share the same URL / username / password columns;
// Yandex also accepts the common website / login / password header aliases.
for (const provider of ["Chrome", "Edge", "Brave", "Opera"]) {
  const compatible = parsePasswordCsvDetailed(`name,url,username,password\n${provider},https://${provider.toLowerCase()}.example,user,secret`);
  assert.equal(compatible.entries.length, 1, `${provider} CSV must be accepted`);
}
const yandex = parsePasswordCsvDetailed("Website;Login;Password\nhttps://yandex.example;ya-user;ya-secret");
assert.equal(yandex.entries[0].origin, "https://yandex.example");
assert.equal(yandex.entries[0].username, "ya-user");

const firefox = parsePasswordCsvDetailed([
  "url,username,password,httpRealm,formActionOrigin,guid,timeCreated",
  "https://mozilla.example/login,firefox-user,fx-secret,,https://mozilla.example,abc,1"
].join("\n"));
assert.equal(firefox.format, "Firefox");
assert.equal(firefox.entries[0].origin, "https://mozilla.example");

const safari = parsePasswordCsvDetailed([
  "Title;URL;Username;Password",
  'Safari Site;https://safari.example;sam;"safari;secret"'
].join("\n"));
assert.equal(safari.format, "Safari");
assert.equal(safari.entries[0].password, "safari;secret");

const bitwarden = parsePasswordCsvDetailed([
  "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp",
  'Personal,false,login,Bitwarden item,,,0,"https://bw.example\nhttps://bw-alt.example",bit-user,bw-secret,',
  "Personal,false,card,Payment card,,,,https://bw.example,,,"
].join("\n"));
assert.equal(bitwarden.format, "Bitwarden");
assert.equal(bitwarden.entries.length, 2, "Bitwarden multi-URI logins must be expanded for each site");
assert.deepEqual(bitwarden.entries.map(item => item.origin), ["https://bw.example", "https://bw-alt.example"]);
assert.equal(bitwarden.skippedRows.length, 1);
assert.equal(bitwarden.skippedRows[0].row, 4);

const invalid = parsePasswordCsvDetailed([
  "name,url,username,password",
  "Bad URL,not a url,user,secret",
  "No password,https://empty.example,user,"
].join("\n"));
assert.equal(invalid.entries.length, 0);
assert.equal(invalid.skippedRows.length, 2);
assert.throws(() => parsePasswordCsvDetailed("title,password\nexample,secret"), /URL и Password/);
assert.throws(() => parsePasswordCsvDetailed('name,url,username,password\n"unclosed,https://example.test,u,p'), /незакрытую кавычку/);

const base = [{
  id: `vault_${"a".repeat(24)}`,
  origin: "https://existing.example",
  title: "Existing",
  username: "user",
  password: "old-secret",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString()
}];
const incoming = parsePasswordCsvDetailed([
  "name,url,username,password",
  "New,https://new.example,new-user,new-secret",
  "Duplicate one,https://new.example,new-user,new-secret",
  "Conflict,https://existing.example,user,new-secret"
].join("\n"));
const preview = previewPasswordCsvImport(incoming, base);
assert.equal(preview.validRows, 3);
assert.equal(preview.duplicateGroups, 1);
assert.equal(preview.duplicateRows, 1);
assert.equal(preview.conflicts, 1);
assert.equal(Object.hasOwn(preview, "entries"), false, "preview metadata must not contain credentials");
assert.equal(JSON.stringify(preview).includes("new-secret"), false, "preview must not leak passwords to renderer");

const skippedConflict = applyPasswordCsvImport(base, incoming, { conflictStrategy: "skip", duplicateStrategy: "first" });
assert.equal(skippedConflict.imported, 1);
assert.equal(skippedConflict.updated, 0);
assert.equal(skippedConflict.entries.length, 2);
assert.equal(skippedConflict.skippedRows.length, 2);

const replaceConflict = applyPasswordCsvImport(base, incoming, { conflictStrategy: "replace", duplicateStrategy: "last" });
assert.equal(replaceConflict.imported, 1);
assert.equal(replaceConflict.updated, 1);
assert.equal(replaceConflict.entries.length, 2);
assert.equal(replaceConflict.entries[0].password, "new-secret");

const skipWholeDuplicateGroup = applyPasswordCsvImport([], incoming, { duplicateStrategy: "skip" });
assert.equal(skipWholeDuplicateGroup.imported, 1);
assert.equal(skipWholeDuplicateGroup.entries.length, 1);
assert.equal(skipWholeDuplicateGroup.skippedRows.length, 2);

const exportEntries = Array.from({ length: EXPORT_BATCH_SIZE + 1 }, (_value, index) => ({
  id: `vault_${index.toString(16).padStart(24, "0")}`,
  origin: `https://site-${index}.example`,
  title: `Title, "${index}"`,
  username: `user${index}`,
  password: `secret,${index}\nline`,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString()
}));
const csv = serializeChromePasswordCsv(exportEntries.slice(0, 1));
assert.ok(csv.startsWith("name,url,username,password\r\n"));
assert.ok(csv.includes('"Title, ""0"""'));
assert.ok(csv.includes('"secret,0\nline"'));
const chunks = splitPasswordExport(exportEntries);
assert.deepEqual(chunks.map(chunk => chunk.length), [3000, 1]);
assert.throws(() => splitPasswordExport(exportEntries, 3001), /от 1 до 3000/);
assert.equal(splitPasswordExport([]).length, 0);

console.log("password vault CSV: ok");

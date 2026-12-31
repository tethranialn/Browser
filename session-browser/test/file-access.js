"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFileAccess } = require("../src/main/features/ai/file-access");

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zipStored(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, value] of Object.entries(entries)) {
    const file = Buffer.from(name), data = Buffer.from(value), crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(file.length, 26);
    local.push(header, file, data);
    const item = Buffer.alloc(46);
    item.writeUInt32LE(0x02014b50, 0); item.writeUInt16LE(20, 4); item.writeUInt16LE(20, 6);
    item.writeUInt32LE(crc, 16); item.writeUInt32LE(data.length, 20); item.writeUInt32LE(data.length, 24);
    item.writeUInt16LE(file.length, 28); item.writeUInt32LE(offset, 42);
    central.push(item, file);
    offset += header.length + file.length + data.length;
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  const count = Object.keys(entries).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "assistant-files-"));
const root = path.join(temp, "shared");
const outside = path.join(temp, "outside");
const storage = path.join(temp, "profile", "ai-folders.json");
fs.mkdirSync(root); fs.mkdirSync(outside);
fs.writeFileSync(path.join(root, "notes.txt"), "A useful meeting note with the unique phrase Sapphire.");
fs.writeFileSync(path.join(root, "passwords.txt"), "must never be opened");
fs.writeFileSync(path.join(root, ".env"), "TOKEN=do-not-read");
fs.writeFileSync(path.join(outside, "outside.txt"), "outside the approved folder");
fs.writeFileSync(path.join(root, "memo.pdf"), "%PDF-1.4\n1 0 obj\n<<>>\nstream\nBT (PDF note text) Tj ET\nendstream\nendobj\n%%EOF");
fs.writeFileSync(path.join(root, "memo.docx"), zipStored({ "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>DOCX words</w:t></w:r></w:p></w:body></w:document>" }));
fs.writeFileSync(path.join(root, "table.xlsx"), zipStored({
  "xl/sharedStrings.xml": "<sst><si><t>Product</t></si><si><t>Amount</t></si><si><t>Apples</t></si><si><t>4</t></si></sst>",
  "xl/worksheets/sheet1.xml": "<worksheet><sheetData><row><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c></row><row><c r=\"A2\" t=\"s\"><v>2</v></c><c r=\"B2\" t=\"s\"><v>3</v></c></row></sheetData></worksheet>"
}));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=", "base64");
fs.writeFileSync(path.join(root, "pixel.png"), png);
let symlinkCreated = false;
try { fs.symlinkSync(path.join(outside, "outside.txt"), path.join(root, "escape.txt")); symlinkCreated = true; } catch {}

try {
  const access = createFileAccess({ storageFile: storage });
  const first = access.addFolders([root]);
  assert.equal(first.enabled, true);
  assert.equal(first.roots.length, 1);
  const id = first.roots[0].id;
  const listing = access.listFiles(id);
  assert.ok(listing.items.some(item => item.path === "notes.txt"));
  assert.ok(!listing.items.some(item => /passwords|\.env|escape/.test(item.name)), "secret and symlink entries must not be listed");

  const note = access.readFile(id, "notes.txt");
  assert.match(note.text, /UNTRUSTED_FILE_DATA/);
  assert.match(note.text, /Sapphire/);
  const pdf = access.readFile(id, "memo.pdf");
  assert.match(pdf.text, /PDF note text/);
  const docx = access.readFile(id, "memo.docx");
  assert.match(docx.text, /DOCX words/);
  const sheet = access.readFile(id, "table.xlsx");
  assert.match(sheet.text, /Apples/);
  const image = access.readFile(id, "pixel.png");
  assert.equal(image.type, "image");
  assert.equal(image.mimeType, "image/png");
  assert.ok(image.base64.length > 10);

  const found = access.searchFiles(id, "Sapphire");
  assert.ok(found.results.some(item => item.path === "notes.txt"));
  const named = access.searchFiles(id, "memo.pdf");
  assert.ok(named.results.some(item => item.path === "memo.pdf"));

  assert.throws(() => access.readFile(id, "../outside/outside.txt"), /относительный путь|выходит за пределы/i);
  assert.throws(() => access.readFile(id, "passwords.txt"), /паролями|ключами|секретами/i);
  assert.throws(() => access.readFile(id, ".env"), /паролями|ключами|секретами/i);
  assert.throws(() => access.readFile(id, "missing.txt"), /не найдены/i);
  if (symlinkCreated) assert.throws(() => access.readFile(id, "escape.txt"), /символическим ссылкам/i);

  const journal = access.journal();
  assert.ok(journal.some(item => item.action === "read" && item.path === "notes.txt"));
  assert.ok(journal.some(item => item.action === "search"));
  access.setEnabled(false);
  assert.throws(() => access.listFiles(id), /выключен/i);
  access.setEnabled(true);
  assert.equal(access.removeFolder(id).roots.length, 0);
  console.log("file-access: ok");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

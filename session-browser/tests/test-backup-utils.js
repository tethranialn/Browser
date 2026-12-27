const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { collectProfileFiles, shouldImportPartitionProfile, isSafeProfileRelativePath, profilePathCollisionKey } = require("../src/backup-utils");

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "psb-backup-files-"));
}

test("profile collector preserves Cookies, LevelDB logs, SQLite journals and paths with spaces", () => {
  const root = temporaryDirectory();
  try {
    const expected = [
      ["Network/Cookies", "cookie-db"],
      ["Local Storage/leveldb/000007.log", "leveldb-log"],
      ["IndexedDB/example.indexeddb.leveldb/000003.ldb", "indexeddb"],
      ["Network/Cookies-wal", "sqlite-wal"],
      ["Service Worker/CacheStorage/https_example/entry", "cache-storage"]
    ];
    for (const [relative, contents] of expected) {
      const target = path.join(root, ...relative.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
    fs.mkdirSync(path.join(root, "Cache"), { recursive: true });
    fs.writeFileSync(path.join(root, "Cache", "data_0"), "throw-away-cache");
    fs.writeFileSync(path.join(root, "LOCK"), "lock");

    const result = collectProfileFiles(root);
    const files = new Map(result.files.map(file => [file.path, file]));
    for (const [relative, contents] of expected) {
      assert.equal(Buffer.from(files.get(relative).data, "base64").toString(), contents);
      assert.equal(files.get(relative).size, Buffer.byteLength(contents));
      assert.equal(files.get(relative).sha256, crypto.createHash("sha256").update(contents).digest("hex"));
    }
    assert.equal(files.has("Cache/data_0"), false);
    assert.equal(files.has("LOCK"), false);
    assert.equal(result.totalBytes, expected.reduce((sum, [, contents]) => sum + Buffer.byteLength(contents), 0));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("profile collector refuses to create a partial backup when size limits are exceeded", () => {
  const root = temporaryDirectory();
  try {
    fs.writeFileSync(path.join(root, "Cookies"), "1234567890");
    assert.throws(() => collectProfileFiles(root, { maxFileBytes: 5, maxTotalBytes: 100 }), /превышает допустимый размер/);
    assert.throws(() => collectProfileFiles(root, { maxFileBytes: 100, maxTotalBytes: 5 }), /Объём выбранных данных Chromium превышает/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("merge keeps existing Chromium profile data while replace imports it", () => {
  assert.equal(shouldImportPartitionProfile("merge", true), false);
  assert.equal(shouldImportPartitionProfile("merge", false), true);
  assert.equal(shouldImportPartitionProfile("replace", true), true);
  assert.equal(shouldImportPartitionProfile("keep", true), false);
  assert.equal(shouldImportPartitionProfile("copy", true), true);
});

test("archive reader verifies file identity across the restart boundary", () => {
  const root = temporaryDirectory();
  try {
    const { readVerifiedArchive } = require("../src/backup-utils");
    const archivePath = path.join(root, "sample.psbbackup");
    fs.writeFileSync(archivePath, "verified archive bytes");
    const first = readVerifiedArchive(archivePath, { maxBytes: 1024 });
    assert.equal(first.data.toString(), "verified archive bytes");
    assert.equal(first.size, Buffer.byteLength("verified archive bytes"));
    assert.equal(readVerifiedArchive(archivePath, {
      maxBytes: 1024,
      expectedSize: first.size,
      expectedSha256: first.sha256
    }).sha256, first.sha256);

    fs.writeFileSync(archivePath, "changed archive bytes");
    assert.throws(() => readVerifiedArchive(archivePath, {
      maxBytes: 1024,
      expectedSize: first.size,
      expectedSha256: first.sha256
    }), /изменился|изменил/);
    assert.throws(() => readVerifiedArchive(archivePath, { maxBytes: 2 }), /превышает допустимый лимит/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("profile path validation blocks traversal, Windows device names and case collisions", () => {
  for (const unsafe of ["../outside", "C:/outside", "Local\\Storage", "NUL", "NUL.txt", "CON.log", "COM1", "LPT9.csv", "folder/name.", "folder/name "]) {
    assert.equal(isSafeProfileRelativePath(unsafe), false, unsafe);
  }
  assert.equal(isSafeProfileRelativePath("Local Storage/leveldb/000001.log"), true);
  assert.equal(profilePathCollisionKey("Local Storage/İNDEx"), profilePathCollisionKey("local storage/i̇ndex"));
});


test("profile collector reports an EBUSY file instead of silently omitting it", () => {
  const root = temporaryDirectory();
  const target = path.join(root, "Network", "Cookies");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, "cookie-db");
  const originalReadFileSync = fs.readFileSync;
  try {
    fs.readFileSync = function (filePath, ...args) {
      if (path.resolve(String(filePath)) === path.resolve(target)) {
        const error = new Error("resource busy or locked");
        error.code = "EBUSY";
        throw error;
      }
      return originalReadFileSync.call(this, filePath, ...args);
    };
    assert.throws(() => collectProfileFiles(root), /Network[\\/]Cookies.*EBUSY/);
  } finally {
    fs.readFileSync = originalReadFileSync;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

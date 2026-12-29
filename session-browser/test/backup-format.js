// Backup envelope: streamed write, both layouts, old single-buffer archives. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const backup = require("../src/main/data/backup/crypto");

(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "backup-"));
  const payload = { format: "PSB-BACKUP", note: "кириллица\nс переносом", partitions: [
    { name: "a", files: [{ path: "1", data: "aGVsbG8=" }, { path: "2", data: "" }] }, { name: "b", files: [{ path: "3", data: "d29ybGQ=" }] }] };
  try {
    for (const [name, limit] of [["inline", undefined], ["lines", 0]]) {
      const file = path.join(folder, name);
      await backup.writeBackupFile(file, backup.serializeBackup(payload, limit), "secret");
      const bytes = await backup.decryptBackupEnvelope(fs.readFileSync(file), "secret");
      assert.deepStrictEqual(backup.parseBackup(bytes), payload, `${name} layout changed the data`);
      await assert.rejects(backup.decryptBackupEnvelope(fs.readFileSync(file), "wrong"));
    }
    const old = await backup.encryptBackupEnvelope(Buffer.from(JSON.stringify(payload)), "secret");
    assert.deepStrictEqual(backup.parseBackup(await backup.decryptBackupEnvelope(old, "secret")), payload);
    console.log("backup format: ok");
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exit(1); });

const test = require("node:test");
const assert = require("node:assert/strict");
const { encryptBackupEnvelope, decryptBackupEnvelope, BACKUP_MAGIC } = require("../src/backup-crypto");

test("backup envelope round-trips encrypted payloads", async () => {
  const plain = Buffer.from(JSON.stringify({ groups: [{ id: "group_a" }], cookieFile: "Network/Cookies" }));
  const archive = await encryptBackupEnvelope(plain, "correct horse battery staple");
  assert.equal(archive.subarray(0, 5).toString(), BACKUP_MAGIC.toString());
  assert.deepEqual(await decryptBackupEnvelope(archive, "correct horse battery staple"), plain);
});

test("backup envelope rejects a wrong password and tampered ciphertext", async () => {
  const archive = await encryptBackupEnvelope(Buffer.from("sensitive profile bytes"), "correct password");
  await assert.rejects(() => decryptBackupEnvelope(archive, "wrong password"), /Не удалось расшифровать/);
  const changed = Buffer.from(archive);
  changed[changed.length - 1] ^= 0x01;
  await assert.rejects(() => decryptBackupEnvelope(changed, "correct password"), /Не удалось расшифровать/);
});

test("backup envelope rejects an invalid header", async () => {
  await assert.rejects(() => decryptBackupEnvelope(Buffer.from("not a backup"), "password"), /Неверный формат/);
});

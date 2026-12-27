const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { promisify } = require("node:util");

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const BACKUP_MAGIC = Buffer.from("PSB03");
const ENVELOPE_HEADER_BYTES = 5 + 16 + 12 + 16;

function deriveBackupKey(password, salt) {
  return crypto.scryptSync(String(password), salt, 32, {
    N: 1 << 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024
  });
}

async function encryptBackupEnvelope(payloadBytes, password) {
  const compressed = await gzip(Buffer.from(payloadBytes));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveBackupKey(password, salt), iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return Buffer.concat([BACKUP_MAGIC, salt, iv, cipher.getAuthTag(), encrypted]);
}

async function decryptBackupEnvelope(buffer, password, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < ENVELOPE_HEADER_BYTES || !buffer.subarray(0, 5).equals(BACKUP_MAGIC)) {
    throw new Error("Неверный формат резервной копии.");
  }
  try {
    const salt = buffer.subarray(5, 21);
    const iv = buffer.subarray(21, 33);
    const tag = buffer.subarray(33, 49);
    const encrypted = buffer.subarray(49);
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveBackupKey(password, salt), iv);
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const gunzipOptions = Number.isFinite(options.maxOutputLength)
      ? { maxOutputLength: options.maxOutputLength }
      : {};
    return await gunzip(compressed, gunzipOptions);
  } catch {
    throw new Error("Не удалось расшифровать архив. Проверь пароль или целостность файла.");
  }
}

module.exports = {
  encryptBackupEnvelope,
  decryptBackupEnvelope,
  BACKUP_MAGIC,
  ENVELOPE_HEADER_BYTES
};

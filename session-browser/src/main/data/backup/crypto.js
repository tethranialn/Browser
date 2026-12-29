const crypto = require("node:crypto");
const zlib = require("node:zlib");
const fs = require("node:fs");
const { pipeline } = require("node:stream/promises");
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

// Session files of a large backup go on separate lines after the JSON header:
// one string with everything in it would exceed the limit of the JavaScript engine.
const INLINE_LIMIT = 300 * 1024 * 1024;

function serializeBackup(payload, inlineLimit = INLINE_LIMIT) {
  const files = payload.partitions.flatMap(partition => partition.files);
  if (files.reduce((sum, file) => sum + file.data.length, 0) <= inlineLimit) return [Buffer.from(JSON.stringify(payload), "utf8")];
  const header = { ...payload, dataLines: true, partitions: payload.partitions.map(partition => ({ ...partition, files: partition.files.map(({ data, ...file }) => file) })) };
  const newline = Buffer.from("\n");
  return [Buffer.from(JSON.stringify(header), "utf8"), ...files.flatMap(file => [newline, Buffer.from(file.data, "latin1")])];
}

function parseBackup(bytes) {
  let end = bytes.indexOf(10);
  if (end < 0) return JSON.parse(bytes.toString("utf8"));
  const payload = JSON.parse(bytes.toString("utf8", 0, end));
  if (!payload.dataLines) throw new Error("Unknown layout");
  for (const file of payload.partitions.flatMap(partition => partition.files)) {
    if (end >= bytes.length) throw new Error("Truncated backup");
    const next = bytes.indexOf(10, end + 1);
    const stop = next < 0 ? bytes.length : next;
    file.data = bytes.toString("latin1", end + 1, stop);
    end = stop;
  }
  if (end !== bytes.length) throw new Error("Unexpected data");
  delete payload.dataLines;
  return payload;
}

// Same envelope as encryptBackupEnvelope; the authentication tag is filled in at the end.
async function writeBackupFile(filePath, chunks, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveBackupKey(password, salt), iv);
  fs.writeFileSync(filePath, Buffer.concat([BACKUP_MAGIC, salt, iv, Buffer.alloc(16)]), { mode: 0o600, flag: "wx" });
  await pipeline(function* () { yield* chunks; }, zlib.createGzip(), cipher, fs.createWriteStream(filePath, { flags: "a" }));
  const descriptor = fs.openSync(filePath, "r+");
  try {
    fs.writeSync(descriptor, cipher.getAuthTag(), 0, 16, 33);
    fs.fsyncSync(descriptor);
  } finally { fs.closeSync(descriptor); }
}

module.exports = {
  serializeBackup,
  parseBackup,
  writeBackupFile,
  encryptBackupEnvelope,
  decryptBackupEnvelope,
  BACKUP_MAGIC,
  ENVELOPE_HEADER_BYTES
};

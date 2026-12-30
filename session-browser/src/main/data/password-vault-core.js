const crypto = require("node:crypto");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const FORMAT = "PSB-PASSWORD-VAULT";
const VERSION = 1;
const KDF_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keyLength: 32 });

function normalizeOrigin(value) {
  let raw = String(value || "").trim();
  if (!raw) throw new Error("Укажи адрес сайта.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url;
  try { url = new URL(raw); }
  catch { throw new Error("Адрес сайта некорректен."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw new Error("Для хранилища паролей разрешены только обычные адреса HTTP и HTTPS.");
  }
  return url.origin;
}

function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 10000) throw new Error("Хранилище содержит недопустимое количество записей.");
  const ids = new Set();
  return entries.map(item => {
    if (!item || typeof item !== "object" || !/^vault_[a-f0-9]{24}$/i.test(item.id || "") || ids.has(item.id)) {
      throw new Error("Хранилище содержит некорректный идентификатор записи.");
    }
    ids.add(item.id);
    const origin = normalizeOrigin(item.origin);
    const username = String(item.username || "");
    const password = String(item.password || "");
    const title = String(item.title || "");
    if (username.length > 254 || !password || password.length > 4096 || title.length > 120) {
      throw new Error("Хранилище содержит некорректные данные входа.");
    }
    return {
      id: item.id,
      origin,
      title: title || new URL(origin).hostname,
      username,
      password,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : new Date().toISOString()
    };
  });
}

function validateNeverSaveOrigins(origins = []) {
  if (!Array.isArray(origins) || origins.length > 2000) throw new Error("Список исключений менеджера паролей содержит слишком много сайтов.");
  return [...new Set(origins.map(normalizeOrigin))];
}

function passwordStrength(password) {
  const value = String(password || "");
  const classes = [/[a-z]/.test(value), /[A-Z]/.test(value), /[0-9]/.test(value), /[^a-zA-Z0-9]/.test(value)].filter(Boolean).length;
  const common = /^(?:password|пароль|qwerty|123456|12345678|letmein|admin|welcome)/i.test(value);
  const repeated = /(.)\\1{3,}/u.test(value);
  const sequence = /(?:0123|1234|2345|abcd|qwer|asdf)/i.test(value);
  if (value.length < 12 || common || repeated || sequence || classes < 2) return "weak";
  if (value.length >= 16 && classes >= 3) return "strong";
  return "medium";
}

function auditPasswords(entries) {
  const normalized = validateEntries(entries);
  const counts = new Map();
  for (const entry of normalized) counts.set(entry.password, (counts.get(entry.password) || 0) + 1);
  return normalized.map(entry => {
    const reuseCount = counts.get(entry.password) || 1;
    return { id: entry.id, strength: passwordStrength(entry.password), reused: reuseCount > 1, reuseCount };
  });
}

function generatePassword(options = {}) {
  const length = Number(options.length ?? 20);
  if (!Number.isInteger(length) || length < 12 || length > 64) throw new Error("Длина пароля должна быть от 12 до 64 символов.");
  const sets = [
    options.lowercase === false ? "" : "abcdefghijkmnopqrstuvwxyz",
    options.uppercase === false ? "" : "ABCDEFGHJKLMNPQRSTUVWXYZ",
    options.numbers === false ? "" : "23456789",
    options.symbols === false ? "" : "!#$%&()*+,-./:;=?@[]^_{|}~"
  ].filter(Boolean);
  if (!sets.length) throw new Error("Выбери хотя бы один набор символов.");
  const pool = sets.join("");
  const chars = sets.map(set => set[crypto.randomInt(set.length)]);
  while (chars.length < length) chars.push(pool[crypto.randomInt(pool.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

async function deriveKey(password, salt, params = KDF_PARAMS) {
  const value = String(password || "");
  if (!value || value.length > 1024) throw new Error("Мастер-пароль пустой или слишком длинный.");
  if (params.N !== KDF_PARAMS.N || params.r !== KDF_PARAMS.r || params.p !== KDF_PARAMS.p || params.keyLength !== KDF_PARAMS.keyLength) {
    throw new Error("Параметры шифрования хранилища не поддерживаются.");
  }
  return scrypt(value, salt, params.keyLength, {
    N: params.N, r: params.r, p: params.p, maxmem: 64 * 1024 * 1024
  });
}

function encryptWithKey(key, salt, entries, neverSaveOrigins = []) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${FORMAT}:${VERSION}`));
  const plaintext = Buffer.from(JSON.stringify({
    entries: validateEntries(entries),
    neverSaveOrigins: validateNeverSaveOrigins(neverSaveOrigins)
  }), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: FORMAT,
    version: VERSION,
    kdf: "scrypt",
    kdfParams: KDF_PARAMS,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}

async function createVault(password, entries = [], neverSaveOrigins = []) {
  if (String(password || "").length < 10) throw new Error("Мастер-пароль должен содержать не менее 10 символов.");
  const salt = crypto.randomBytes(16);
  const key = await deriveKey(password, salt);
  return { key, salt, envelope: encryptWithKey(key, salt, entries, neverSaveOrigins) };
}

async function unlockVault(password, envelope) {
  if (!envelope || envelope.format !== FORMAT || envelope.version !== VERSION || envelope.kdf !== "scrypt") {
    throw new Error("Файл хранилища имеет неподдерживаемый формат.");
  }
  const salt = Buffer.from(String(envelope.salt || ""), "base64");
  const iv = Buffer.from(String(envelope.iv || ""), "base64");
  const tag = Buffer.from(String(envelope.tag || ""), "base64");
  const ciphertext = Buffer.from(String(envelope.ciphertext || ""), "base64");
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || !ciphertext.length || ciphertext.length > 20 * 1024 * 1024) {
    throw new Error("Файл хранилища повреждён.");
  }
  const params = envelope.kdfParams || {};
  const key = await deriveKey(password, salt, params);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(`${FORMAT}:${VERSION}`));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const decoded = JSON.parse(plaintext.toString("utf8"));
    return {
      key,
      salt,
      entries: validateEntries(decoded.entries),
      neverSaveOrigins: validateNeverSaveOrigins(decoded.neverSaveOrigins || [])
    };
  } catch {
    key.fill(0);
    throw new Error("Неверный мастер-пароль или повреждён файл хранилища.");
  }
}

function parseCsvRows(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some(value => value.length)) rows.push(row);
      row = [];
      if (rows.length > 10001) throw new Error("В CSV-файле слишком много строк.");
    } else cell += char;
  }
  if (quoted) throw new Error("CSV-файл содержит незакрытую кавычку.");
  row.push(cell);
  if (row.some(value => value.length)) rows.push(row);
  return rows;
}

function parsePasswordCsv(text) {
  if (Buffer.byteLength(String(text || ""), "utf8") > 20 * 1024 * 1024) throw new Error("CSV-файл превышает лимит 20 МБ.");
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error("В CSV-файле нет строк с паролями.");
  const headers = rows[0].map(value => value.trim().toLocaleLowerCase().replace(/[\s_-]+/g, ""));
  const find = names => headers.findIndex(value => names.includes(value));
  const urlColumn = find(["url", "website", "websiteurl", "site", "адрес", "сайт"]);
  const userColumn = find(["username", "user", "login", "логин", "имяпользователя"]);
  const passColumn = find(["password", "пароль"]);
  const titleColumn = find(["name", "title", "sitename", "название"]);
  if (urlColumn < 0 || passColumn < 0) throw new Error("Не найдены обязательные столбцы URL и Password в CSV-файле.");
  const imported = [];
  for (const row of rows.slice(1)) {
    const password = String(row[passColumn] || "");
    if (!password) continue;
    const rawUrl = row[urlColumn] || "";
    let origin;
    try { origin = normalizeOrigin(rawUrl); }
    catch { continue; }
    imported.push({
      origin,
      title: String(titleColumn >= 0 ? row[titleColumn] || "" : "").slice(0, 120),
      username: String(userColumn >= 0 ? row[userColumn] || "" : "").slice(0, 254),
      password: password.slice(0, 4096)
    });
    if (imported.length > 10000) throw new Error("В CSV-файле больше 10 000 паролей.");
  }
  if (!imported.length) throw new Error("В CSV-файле не найдено пригодных паролей.");
  return imported;
}

module.exports = {
  FORMAT, VERSION, KDF_PARAMS, normalizeOrigin, validateEntries, validateNeverSaveOrigins,
  passwordStrength, auditPasswords, generatePassword,
  createVault, unlockVault, encryptWithKey, parsePasswordCsv
};

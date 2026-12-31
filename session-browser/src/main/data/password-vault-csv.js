const crypto = require("node:crypto");
const { normalizeOrigin, validateEntries } = require("./password-vault-core");

const MAX_CSV_BYTES = 20 * 1024 * 1024;
const MAX_CSV_ROWS = 10000;
const EXPORT_BATCH_SIZE = 3000;

function detectDelimiter(source) {
  let quote = false;
  const counts = new Map([[",", 0], [";", 0], ["\t", 0]]);
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '"') {
      if (quote && source[i + 1] === '"') i += 1;
      else quote = !quote;
    } else if (!quote && (char === "\r" || char === "\n")) break;
    else if (!quote && counts.has(char)) counts.set(char, counts.get(char) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

function parseCsvRows(source, delimiter) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  let line = 1, rowLine = 1;
  const pushRow = () => {
    row.push(cell);
    if (row.some(value => value.length)) rows.push({ cells: row, rowNumber: rowLine });
    row = [];
    cell = "";
  };

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
        if (char === "\r") {
          if (source[i + 1] === "\n") { cell += "\n"; i += 1; }
          line += 1;
        } else if (char === "\n") line += 1;
      }
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\r" || char === "\n") {
      pushRow();
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      line += 1;
      rowLine = line;
      if (rows.length > MAX_CSV_ROWS + 1) throw new Error("В CSV-файле слишком много строк.");
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("CSV-файл содержит незакрытую кавычку.");
  pushRow();
  if (rows.length > MAX_CSV_ROWS + 1) throw new Error("В CSV-файле слишком много строк.");
  return rows;
}

function normalizeHeader(value) {
  return String(value || "").replace(/^\uFEFF/, "").normalize("NFKC").trim().toLocaleLowerCase().replace(/[\s_-]+/g, "");
}

function parsePasswordCsvDetailed(text) {
  const source = String(text || "").replace(/^\uFEFF/, "");
  if (Buffer.byteLength(source, "utf8") > MAX_CSV_BYTES) throw new Error("CSV-файл превышает лимит 20 МБ.");
  const rows = parseCsvRows(source, detectDelimiter(source));
  if (rows.length < 2) throw new Error("В CSV-файле нет строк с паролями.");

  const headers = rows[0].cells.map(normalizeHeader);
  const find = names => headers.findIndex(value => names.includes(value));
  const urlColumn = find(["url", "website", "websiteurl", "site", "адрес", "сайт", "loginuri", "loginurl", "uri", "hostname"]);
  const userColumn = find(["username", "user", "login", "логин", "имяпользователя", "loginusername"]);
  const passColumn = find(["password", "пароль", "loginpassword"]);
  const titleColumn = find(["name", "title", "sitename", "название"]);
  const typeColumn = find(["type"]);
  if (urlColumn < 0 || passColumn < 0) throw new Error("Не найдены обязательные столбцы URL и Password в CSV-файле.");

  const bitwarden = headers.includes("loginuri") || headers.includes("loginusername") || headers.includes("loginpassword");
  const firefox = headers.includes("httprealm") || headers.includes("timecreated") || headers.includes("formactionorigin");
  const safari = !bitwarden && !firefox && headers.includes("title") && headers.includes("url") && headers.includes("username");
  const format = bitwarden ? "Bitwarden" : firefox ? "Firefox" : safari ? "Safari" : "Chrome-compatible";
  const entries = [];
  const skippedRows = [];

  for (const record of rows.slice(1)) {
    const row = record.cells;
    const value = index => index >= 0 ? String(row[index] ?? "") : "";
    if (bitwarden && typeColumn >= 0 && value(typeColumn).trim().toLocaleLowerCase() !== "login") {
      skippedRows.push({ row: record.rowNumber, reason: "Это не запись типа Login." });
      continue;
    }

    const password = value(passColumn);
    if (!password) {
      skippedRows.push({ row: record.rowNumber, reason: "Пустой пароль." });
      continue;
    }
    const rawUrls = value(urlColumn).split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    const origins = [];
    try {
      for (const rawUrl of rawUrls) {
        const origin = normalizeOrigin(rawUrl);
        if (!origins.includes(origin)) origins.push(origin);
      }
    } catch {
      skippedRows.push({ row: record.rowNumber, reason: "Пустой или некорректный адрес сайта." });
      continue;
    }
    if (!origins.length) {
      skippedRows.push({ row: record.rowNumber, reason: "Пустой или некорректный адрес сайта." });
      continue;
    }
    const username = value(userColumn).trim();
    const title = value(titleColumn).trim();
    if (username.length > 254 || password.length > 4096) {
      skippedRows.push({ row: record.rowNumber, reason: "Логин или пароль превышает допустимую длину." });
      continue;
    }
    for (const origin of origins) {
      entries.push({
        row: record.rowNumber,
        origin,
        title: title.slice(0, 120) || new URL(origin).hostname,
        username,
        password
      });
      if (entries.length > MAX_CSV_ROWS) throw new Error("В CSV-файле больше 10 000 пригодных паролей.");
    }
  }

  return { format, rowCount: rows.length - 1, entries, skippedRows };
}

function importKey(entry) {
  return `${entry.origin}\n${String(entry.username || "").toLocaleLowerCase()}`;
}

function previewPasswordCsvImport(parsed, existingEntries) {
  const groups = new Map();
  for (const entry of parsed.entries) {
    const key = importKey(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const existing = new Map(validateEntries(existingEntries).map(entry => [importKey(entry), entry]));
  let conflicts = 0, alreadySaved = 0, duplicateRows = 0;
  for (const [key, items] of groups) {
    duplicateRows += Math.max(0, items.length - 1);
    const current = existing.get(key);
    if (!current) continue;
    if (items.some(item => item.password !== current.password)) conflicts += 1;
    else alreadySaved += 1;
  }
  return {
    format: parsed.format,
    totalRows: parsed.rowCount,
    validRows: parsed.entries.length,
    invalidRows: parsed.skippedRows.length,
    duplicateGroups: [...groups.values()].filter(items => items.length > 1).length,
    duplicateRows,
    conflicts,
    alreadySaved
  };
}

function applyPasswordCsvImport(existingEntries, parsed, options = {}) {
  const conflictStrategy = options.conflictStrategy === "replace" ? "replace" : "skip";
  const duplicateStrategy = ["first", "last", "skip"].includes(options.duplicateStrategy) ? options.duplicateStrategy : "first";
  const previous = validateEntries(existingEntries);
  const entries = previous.map(item => ({ ...item }));
  const skippedRows = parsed.skippedRows.map(item => ({ ...item }));
  const groups = new Map();
  for (const item of parsed.entries) {
    const key = importKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  let imported = 0, updated = 0;
  const index = new Map(entries.map((entry, position) => [importKey(entry), position]));
  for (const [key, items] of groups) {
    let selected;
    if (items.length === 1) selected = items[0];
    else if (duplicateStrategy === "skip") {
      for (const item of items) skippedRows.push({ row: item.row, reason: "Повторная запись внутри CSV: группа пропущена целиком." });
      continue;
    } else {
      selected = duplicateStrategy === "last" ? items[items.length - 1] : items[0];
      for (const item of items) if (item !== selected) {
        skippedRows.push({ row: item.row, reason: `Дубликат внутри CSV: оставлена строка ${selected.row}.` });
      }
    }

    const position = index.get(key);
    if (position !== undefined) {
      const current = entries[position];
      if (current.password === selected.password) {
        skippedRows.push({ row: selected.row, reason: "Такая запись уже есть в менеджере паролей." });
        continue;
      }
      if (conflictStrategy !== "replace") {
        skippedRows.push({ row: selected.row, reason: "Конфликт: для этого сайта и логина уже сохранён другой пароль." });
        continue;
      }
      current.title = selected.title || current.title;
      current.password = selected.password;
      current.updatedAt = new Date().toISOString();
      updated += 1;
      continue;
    }

    if (entries.length >= 10000) throw new Error("После импорта в менеджере будет больше 10 000 записей.");
    const now = new Date().toISOString();
    const next = {
      id: `vault_${crypto.randomBytes(12).toString("hex")}`,
      origin: selected.origin,
      title: selected.title || new URL(selected.origin).hostname,
      username: selected.username,
      password: selected.password,
      createdAt: now,
      updatedAt: now
    };
    index.set(key, entries.length);
    entries.push(next);
    imported += 1;
  }

  return { entries, imported, updated, skipped: skippedRows.length, skippedRows };
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function serializeChromePasswordCsv(entries) {
  const normalized = validateEntries(entries);
  try {
    const rows = ["name,url,username,password"];
    for (const entry of normalized) {
      rows.push([entry.title, entry.origin, entry.username, entry.password].map(csvCell).join(","));
    }
    return `${rows.join("\r\n")}\r\n`;
  } finally {
    for (const entry of normalized) entry.password = "";
  }
}

function splitPasswordExport(entries, limit = EXPORT_BATCH_SIZE) {
  if (!Number.isInteger(limit) || limit < 1 || limit > EXPORT_BATCH_SIZE) {
    throw new Error(`Размер части экспорта должен быть от 1 до ${EXPORT_BATCH_SIZE} записей.`);
  }
  const normalized = validateEntries(entries);
  const chunks = [];
  for (let offset = 0; offset < normalized.length; offset += limit) {
    chunks.push(normalized.slice(offset, offset + limit));
  }
  return chunks;
}

module.exports = {
  MAX_CSV_BYTES, MAX_CSV_ROWS, EXPORT_BATCH_SIZE,
  parsePasswordCsvDetailed, previewPasswordCsvImport, applyPasswordCsvImport,
  serializeChromePasswordCsv, splitPasswordExport
};

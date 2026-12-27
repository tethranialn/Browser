const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function randomSuffix() {
  return `${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
}

function syncDirectory(directory) {
  let descriptor;
  try {
    descriptor = fs.openSync(directory, fs.constants.O_RDONLY);
    fs.fsyncSync(descriptor);
  } catch {
    // Directory fsync is not available on every supported Windows filesystem.
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch {}
    }
  }
}

function writeDurableFileSync(filePath, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${randomSuffix()}`;
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, "wx", mode);
    fs.writeFileSync(descriptor, data);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    return temporary;
  } catch (error) {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch {}
    }
    try { fs.rmSync(temporary, { force: true }); } catch {}
    throw error;
  }
}

function replaceFileSync(source, destination) {
  // All transaction files live beside their destination, keeping rename atomic.
  fs.renameSync(source, destination);
  syncDirectory(path.dirname(destination));
}

function atomicWriteFileSync(filePath, data, options = {}) {
  const mode = options.mode ?? 0o600;
  const keepBackup = options.backup !== false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = writeDurableFileSync(filePath, data, mode);
  const backupPath = `${filePath}.bak`;
  let backupTemporary = null;

  try {
    if (keepBackup && fs.existsSync(filePath)) {
      backupTemporary = writeDurableFileSync(backupPath, fs.readFileSync(filePath), mode);
      try { fs.rmSync(backupPath, { force: true }); } catch {}
      replaceFileSync(backupTemporary, backupPath);
      backupTemporary = null;
    }
    replaceFileSync(temporary, filePath);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch {}
    if (backupTemporary) {
      try { fs.rmSync(backupTemporary, { force: true }); } catch {}
    }
    throw error;
  }
}

function readJsonWithBackup(filePath, validate, onRecovered = () => {}) {
  const backupPath = `${filePath}.bak`;
  let primaryError = null;

  if (fs.existsSync(filePath)) {
    try {
      const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!validate(value)) throw new Error("JSON-файл имеет неподдерживаемую структуру.");
      return value;
    } catch (error) {
      primaryError = error;
    }
  }

  if (fs.existsSync(backupPath)) {
    try {
      const value = JSON.parse(fs.readFileSync(backupPath, "utf8"));
      if (!validate(value)) throw new Error("Резервная копия имеет неподдерживаемую структуру.");
      atomicWriteFileSync(filePath, JSON.stringify(value, null, 2), { backup: false });
      onRecovered({ filePath, primaryError });
      return value;
    } catch (backupError) {
      const error = new Error(`Не удалось прочитать основной файл или резервную копию: ${backupError.message}`);
      error.cause = primaryError || backupError;
      throw error;
    }
  }

  if (primaryError) {
    const error = new Error(`Файл повреждён, а пригодной резервной копии нет: ${primaryError.message}`);
    error.cause = primaryError;
    throw error;
  }

  return null;
}

function validateTransactionEntry(entry, markerDirectory) {
  if (!entry || typeof entry !== "object") return false;
  for (const field of ["target", "stage", "backup"]) {
    if (typeof entry[field] !== "string" || !entry[field] || path.basename(entry[field]) !== entry[field]) return false;
  }
  if (typeof entry.hadOriginal !== "boolean") return false;
  const target = path.resolve(markerDirectory, entry.target);
  const stage = path.resolve(markerDirectory, entry.stage);
  const backup = path.resolve(markerDirectory, entry.backup);
  return [target, stage, backup].every(candidate => path.dirname(candidate) === markerDirectory);
}

function rollbackTransaction(markerPath, transaction) {
  const markerDirectory = path.resolve(path.dirname(markerPath));
  for (const entry of transaction.entries) {
    if (!validateTransactionEntry(entry, markerDirectory)) {
      throw new Error("Транзакция профиля содержит небезопасные пути.");
    }
  }

  for (const entry of transaction.entries) {
    const target = path.join(markerDirectory, entry.target);
    const stage = path.join(markerDirectory, entry.stage);
    const backup = path.join(markerDirectory, entry.backup);
    if (entry.hadOriginal) {
      if (fs.existsSync(backup)) {
        const restoreFile = writeDurableFileSync(target, fs.readFileSync(backup));
        replaceFileSync(restoreFile, target);
      } else if (!fs.existsSync(target)) {
        throw new Error(`Не найдена резервная копия файла ${entry.target}.`);
      }
    } else {
      fs.rmSync(target, { force: true });
    }
    fs.rmSync(stage, { force: true });
    fs.rmSync(backup, { force: true });
  }
  fs.rmSync(markerPath, { force: true });
  syncDirectory(markerDirectory);
}

function recoverJsonPairTransaction(markerPath, onRecovered = () => {}) {
  if (!fs.existsSync(markerPath)) return false;
  let transaction;
  try {
    transaction = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    if (transaction?.version !== 1 || !Array.isArray(transaction.entries) || transaction.entries.length < 1 || transaction.entries.length > 10) {
      throw new Error("Неизвестный формат транзакции.");
    }
    rollbackTransaction(markerPath, transaction);
    onRecovered(transaction);
    return true;
  } catch (error) {
    throw new Error(`Не удалось восстановить прерванную операцию записи профиля: ${error.message}`);
  }
}

function commitJsonPairTransaction(markerPath, records) {
  const markerDirectory = path.resolve(path.dirname(markerPath));
  fs.mkdirSync(markerDirectory, { recursive: true });
  if (fs.existsSync(markerPath)) throw new Error("Обнаружена незавершённая транзакция профиля.");

  const transactionId = randomSuffix();
  const entries = [];
  try {
    for (const record of records) {
      const target = path.resolve(record.path);
      if (path.dirname(target) !== markerDirectory) throw new Error("Файлы профиля должны находиться в одном каталоге.");
      const basename = path.basename(target);
      const stageName = `${basename}.stage-${transactionId}`;
      const backupName = `${basename}.rollback-${transactionId}`;
      const stage = path.join(markerDirectory, stageName);
      const backup = path.join(markerDirectory, backupName);
      const hadOriginal = fs.existsSync(target);
      const serialized = typeof record.data === "string" ? record.data : JSON.stringify(record.data, null, 2);
      const stagedFile = writeDurableFileSync(stage, serialized);
      replaceFileSync(stagedFile, stage);
      if (hadOriginal) {
        fs.copyFileSync(target, backup);
        const backupFd = fs.openSync(backup, "r+");
        try { fs.fsyncSync(backupFd); } finally { fs.closeSync(backupFd); }
      }
      entries.push({ target: basename, stage: stageName, backup: backupName, hadOriginal });
    }

    const marker = { version: 1, createdAt: new Date().toISOString(), entries };
    const markerTemporary = writeDurableFileSync(markerPath, JSON.stringify(marker, null, 2));
    replaceFileSync(markerTemporary, markerPath);

    try {
      for (const entry of entries) {
        replaceFileSync(path.join(markerDirectory, entry.stage), path.join(markerDirectory, entry.target));
      }
      for (const entry of entries) {
        const target = path.join(markerDirectory, entry.target);
        const backup = path.join(markerDirectory, entry.backup);
        const lastKnownGood = `${target}.bak`;
        if (entry.hadOriginal && fs.existsSync(backup)) {
          const backupTemporary = writeDurableFileSync(lastKnownGood, fs.readFileSync(backup));
          try { fs.rmSync(lastKnownGood, { force: true }); } catch {}
          replaceFileSync(backupTemporary, lastKnownGood);
        } else {
          fs.rmSync(lastKnownGood, { force: true });
        }
      }
      fs.rmSync(markerPath, { force: true });
      for (const entry of entries) {
        fs.rmSync(path.join(markerDirectory, entry.stage), { force: true });
        fs.rmSync(path.join(markerDirectory, entry.backup), { force: true });
      }
      syncDirectory(markerDirectory);
    } catch (error) {
      try { rollbackTransaction(markerPath, marker); }
      catch (rollbackError) {
        throw new Error(`${error.message}; откат тоже не удался: ${rollbackError.message}`);
      }
      throw error;
    }
  } catch (error) {
    for (const entry of entries) {
      try { fs.rmSync(path.join(markerDirectory, entry.stage), { force: true }); } catch {}
      // Do not remove rollback files while a journal still exists; startup needs them.
    }
    throw error;
  }
}

module.exports = {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
};

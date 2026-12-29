const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWriteFileSync } = require("../core/persistence");
const { isSafeProfileRelativePath } = require("../data/backup/utils");

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function validPartitionName(name) {
  return typeof name === "string" && /^psb_(?:tab|group)_[a-z0-9_-]+$/i.test(name);
}

function validJournal(journal) {
  if (!journal || journal.version !== 1 || typeof journal.stagingDir !== "string" || typeof journal.previousDir !== "string") return false;
  if (!/^psb-import-staging-[a-z0-9_-]+$/i.test(journal.stagingDir)) return false;
  if (!/^psb-import-previous-[a-z0-9_-]+$/i.test(journal.previousDir)) return false;
  if (journal.transactionId !== undefined && !/^[a-f0-9]{32}$/i.test(journal.transactionId)) return false;
  if (!Array.isArray(journal.entries) || journal.entries.length < 1 || journal.entries.length > 500) return false;
  if (!/^[a-f0-9]{64}$/i.test(journal.expectedStateHash || "") || !/^[a-f0-9]{64}$/i.test(journal.expectedAccountsHash || "")) return false;
  const names = new Set();
  for (const entry of journal.entries) {
    if (!entry || !validPartitionName(entry.name) || typeof entry.hadOriginal !== "boolean" || names.has(entry.name)) return false;
    names.add(entry.name);
  }
  return true;
}

function removeTree(directory) {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

function writeDurableFile(filePath, data) {
  const descriptor = fs.openSync(filePath, "wx", 0o600);
  try {
    fs.writeFileSync(descriptor, data);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

function resolveJournalDirectories(journal, sessionDataRoot) {
  const root = path.resolve(sessionDataRoot);
  const staging = path.resolve(root, journal.stagingDir);
  const previous = path.resolve(root, journal.previousDir);
  if (path.dirname(staging) !== root || path.dirname(previous) !== root) {
    throw new Error("Журнал импорта содержит небезопасные каталоги.");
  }
  return { root, staging, previous, partitions: path.join(root, "Partitions") };
}

function rollbackJournal(markerPath, journal, sessionDataRoot) {
  const paths = resolveJournalDirectories(journal, sessionDataRoot);
  fs.mkdirSync(paths.partitions, { recursive: true });
  for (const entry of journal.entries) {
    const current = path.join(paths.partitions, entry.name);
    const old = path.join(paths.previous, entry.name);
    if (entry.hadOriginal) {
      if (fs.existsSync(old)) {
        removeTree(current);
        fs.renameSync(old, current);
      } else if (!fs.existsSync(current)) {
        throw new Error(`Не найдена исходная Chromium-сессия ${entry.name}.`);
      }
    } else {
      removeTree(current);
    }
  }
  removeTree(paths.staging);
  removeTree(paths.previous);
  fs.rmSync(markerPath, { force: true });
}

function finalizeJournal(markerPath, journal, sessionDataRoot) {
  const paths = resolveJournalDirectories(journal, sessionDataRoot);
  // The committed profile is already active. Old copies can be safely removed;
  // retaining the journal makes cleanup retryable after a crash or file lock.
  removeTree(paths.previous);
  removeTree(paths.staging);
  fs.rmSync(markerPath, { force: true });
}

function recoverPartitionImport({ markerPath, sessionDataRoot, stateFile, accountsFile }) {
  if (!fs.existsSync(markerPath)) return "none";
  let journal;
  try {
    journal = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    if (!validJournal(journal)) throw new Error("Формат журнала импорта не поддерживается.");
    let stateMatches = false;
    if (fs.existsSync(stateFile)) {
      if (journal.transactionId) {
        try {
          const persistedState = JSON.parse(fs.readFileSync(stateFile, "utf8"));
          stateMatches = persistedState?.__psbSessionImportTransactionId === journal.transactionId
            && sha256File(stateFile) === journal.expectedStateHash;
        } catch { stateMatches = false; }
      } else {
        // Backward compatibility for journals created before transaction IDs
        // were embedded in the committed state snapshot.
        const accountsMatch = fs.existsSync(accountsFile) && sha256File(accountsFile) === journal.expectedAccountsHash;
        stateMatches = sha256File(stateFile) === journal.expectedStateHash && accountsMatch;
      }
    }
    if (stateMatches) {
      finalizeJournal(markerPath, journal, sessionDataRoot);
      return "committed";
    }
    rollbackJournal(markerPath, journal, sessionDataRoot);
    return "rolled-back";
  } catch (error) {
    throw new Error(`Не удалось восстановить импорт Chromium-сессий: ${error.message}`);
  }
}

function preparePartitionImport({ markerPath, sessionDataRoot, partitions, partitionMap, stateData, accountsData, transactionId = crypto.randomBytes(16).toString("hex") }) {
  if (!/^[a-f0-9]{32}$/i.test(transactionId)) throw new Error("Недопустимый идентификатор транзакции импорта.");
  const selected = partitions.filter(partition => partitionMap.has(partition.name));
  if (!selected.length) return { rollback() {}, finalize() {} };
  if (fs.existsSync(markerPath)) throw new Error("Обнаружена незавершённая операция импорта Chromium-сессий.");

  const root = path.resolve(sessionDataRoot);
  const partitionRoot = path.join(root, "Partitions");
  const runId = `${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
  const stagingDir = `psb-import-staging-${runId}`;
  const previousDir = `psb-import-previous-${runId}`;
  const stagingRoot = path.join(root, stagingDir);
  const previousRoot = path.join(root, previousDir);
  fs.mkdirSync(partitionRoot, { recursive: true });
  fs.mkdirSync(stagingRoot, { recursive: true });
  fs.mkdirSync(previousRoot, { recursive: true });

  const entries = [];
  const destinations = new Set();
  let journal = null;
  try {
    // Build the complete replacement tree before touching any existing profile.
    for (const partition of selected) {
      const destinationName = partitionMap.get(partition.name);
      if (!validPartitionName(destinationName) || destinations.has(destinationName)) {
        throw new Error("Недопустимое или повторяющееся имя Chromium-профиля при импорте.");
      }
      destinations.add(destinationName);
      const stagingPartition = path.join(stagingRoot, destinationName);
      fs.mkdirSync(stagingPartition, { recursive: true });
      for (const file of partition.files) {
        const relativePath = String(file.path || "");
        const parts = relativePath.split("/");
        if (!isSafeProfileRelativePath(relativePath)) {
          throw new Error("Недопустимый путь внутри Chromium-профиля.");
        }
        const destination = path.resolve(stagingPartition, ...parts);
        if (!destination.startsWith(stagingPartition + path.sep)) throw new Error("Путь файла выходит за пределы профиля.");
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        writeDurableFile(destination, Buffer.from(file.data, "base64"));
      }
      entries.push({ name: destinationName, hadOriginal: fs.existsSync(path.join(partitionRoot, destinationName)) });
    }

    journal = {
      version: 1,
      transactionId,
      createdAt: new Date().toISOString(),
      stagingDir,
      previousDir,
      expectedStateHash: crypto.createHash("sha256").update(stateData).digest("hex"),
      expectedAccountsHash: crypto.createHash("sha256").update(accountsData).digest("hex"),
      entries
    };
    // Journal must reach disk before the first existing profile is moved.
    atomicWriteFileSync(markerPath, JSON.stringify(journal, null, 2), { backup: false });
    for (const entry of entries) {
      if (!entry.hadOriginal) continue;
      fs.renameSync(path.join(partitionRoot, entry.name), path.join(previousRoot, entry.name));
    }
    for (const entry of entries) {
      fs.renameSync(path.join(stagingRoot, entry.name), path.join(partitionRoot, entry.name));
    }
  } catch (error) {
    try {
      if (journal && fs.existsSync(markerPath)) rollbackJournal(markerPath, journal, root);
      else {
        removeTree(stagingRoot);
        removeTree(previousRoot);
      }
    } catch (rollbackError) {
      throw new Error(`${error.message}; откат Chromium-сессий не удался: ${rollbackError.message}`);
    }
    throw error;
  }

  let finalized = false;
  return {
    rollback() {
      if (finalized) return;
      rollbackJournal(markerPath, journal, root);
      finalized = true;
    },
    finalize() {
      if (finalized) return;
      try {
        finalizeJournal(markerPath, journal, root);
        finalized = true;
      } catch (error) {
        // Leave the journal on disk. Startup will retry cleanup using the
        // transaction nonce embedded in the committed state snapshot.
        console.warn(`[PSB import] old profile cleanup deferred: ${error.message}`);
      }
    }
  };
}

module.exports = { preparePartitionImport, recoverPartitionImport };

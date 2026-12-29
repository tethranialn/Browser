const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_MAX_FILE_BYTES = 600 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 600 * 1024 * 1024;

const TRANSIENT_DIRECTORIES = new Set([
  "service worker", "dawngraphitecache", "dawnwebgpucache", "cache", "code cache", "gpucache", "dawncache", "grshadercache", "shadercache", "crashpad"
]);
const TRANSIENT_FILES = new Set([
  "lock", "lockfile", "singletonlock", "singletoncookie", "singletonsock", "devtoolsactiveport"
]);

function isSafeProfileRelativePath(relativePath) {
  if (typeof relativePath !== "string" || !relativePath || relativePath.includes("\\") || relativePath.includes(":")) return false;
  if (/[\x00-\x1f<>"|?*]/.test(relativePath) || relativePath.startsWith("/") || path.posix.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) return false;
  const parts = relativePath.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[. ]$/.test(part))) return false;
  // Windows reserves these device names even when followed by an extension.
  if (parts.some(part => /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) return false;
  return true;
}

function profilePathCollisionKey(relativePath) {
  // Windows profile filesystems are normally case-insensitive. NFC also
  // catches visually identical names represented by different code points.
  return relativePath.normalize("NFC").toLocaleLowerCase("en-US");
}

/**
 * Read a Chromium profile after its owning Electron process has exited.
 * SQLite WAL/journal files and LevelDB .log files are deliberately retained:
 * they may contain committed or not-yet-compacted user data.
 */
function collectProfileFiles(root, options = {}) {
  const maxFileBytes = Number.isFinite(options.maxFileBytes) ? options.maxFileBytes : DEFAULT_MAX_FILE_BYTES;
  const maxTotalBytes = Number.isFinite(options.maxTotalBytes) ? options.maxTotalBytes : DEFAULT_MAX_TOTAL_BYTES;
  const output = [];
  const budget = { bytes: 0 };
  if (!fs.existsSync(root)) return { files: output, totalBytes: 0 };

  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const lowerName = entry.name.toLowerCase();
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (TRANSIENT_DIRECTORIES.has(lowerName)) continue;
        visit(fullPath);
        continue;
      }
      if (!entry.isFile() || TRANSIENT_FILES.has(lowerName)) continue;

      const before = fs.statSync(fullPath);
      if (before.size > maxFileBytes) {
        throw new Error(`Файл профиля «${path.relative(root, fullPath)}» превышает допустимый размер ${Math.round(maxFileBytes / 1024 / 1024)} МБ.`);
      }
      budget.bytes += before.size;
      if (budget.bytes > maxTotalBytes) {
        throw new Error(`Объём выбранных данных Chromium превышает ${Math.round(maxTotalBytes / 1024 / 1024)} МБ. Архив не создан; сними отметки с ненужных сессий или уменьши размер профиля.`);
      }

      let data;
      try {
        data = fs.readFileSync(fullPath);
      } catch (error) {
        throw new Error(`Не удалось прочитать файл профиля «${path.relative(root, fullPath)}»: ${error.code ? `${error.code}: ` : ""}${error.message}`);
      }
      const after = fs.statSync(fullPath);
      if (data.length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
        throw new Error(`Файл профиля «${path.relative(root, fullPath)}» изменился во время резервного копирования. Архив не создан.`);
      }

      output.push({
        path: path.relative(root, fullPath).split(path.sep).join("/"),
        size: data.length,
        sha256: crypto.createHash("sha256").update(data).digest("hex"),
        data: data.toString("base64")
      });
    }
  }

  visit(root);
  return { files: output, totalBytes: budget.bytes };
}

/** Merge mode must never replace a live destination Chromium profile. */
function shouldImportPartitionProfile(conflictMode, destinationExists) {
  if (conflictMode === "keep") return false;
  if (conflictMode === "copy") return true;
  if (conflictMode === "replace") return true;
  return !destinationExists;
}

function readVerifiedArchive(filePath, options = {}) {
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : 850 * 1024 * 1024;
  const resolvedPath = path.resolve(filePath);
  const before = fs.lstatSync(resolvedPath);
  if (!before.isFile() || before.isSymbolicLink()) throw new Error("Выбранный файл резервной копии недоступен или не является обычным файлом.");
  if (before.size > maxBytes) throw new Error(`Размер резервной копии превышает допустимый лимит ${Math.round(maxBytes / 1024 / 1024)} МБ.`);
  if (Number.isInteger(options.expectedSize) && before.size !== options.expectedSize) {
    throw new Error("Файл резервной копии изменился после выбора. Повтори импорт, выбрав исходный файл заново.");
  }
  const data = fs.readFileSync(resolvedPath);
  const after = fs.statSync(resolvedPath);
  if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || data.length !== before.size) {
    throw new Error("Файл резервной копии изменился во время чтения. Импорт остановлен.");
  }
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  if (typeof options.expectedSha256 === "string" && sha256 !== options.expectedSha256.toLowerCase()) {
    throw new Error("Контрольная сумма резервной копии изменилась после выбора файла. Импорт остановлен.");
  }
  return { data, size: data.length, sha256 };
}

module.exports = {
  collectProfileFiles,
  shouldImportPartitionProfile,
  isSafeProfileRelativePath,
  profilePathCollisionKey,
  readVerifiedArchive,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES
};

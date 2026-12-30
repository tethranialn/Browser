const { app, clipboard, dialog, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWriteFileSync } = require("../core/persistence");
const {
  FORMAT, VERSION, KDF_PARAMS, normalizeOrigin, validateEntries,
  createVault, unlockVault, encryptWithKey, parsePasswordCsv
} = require("./password-vault-core");

const IDLE_LOCK_MS = 10 * 60 * 1000;
const MAX_VAULT_BYTES = 20 * 1024 * 1024;

module.exports = ctx => {
  const vault = { key: null, salt: null, entries: [], lastActivity: 0, lockTimer: null };
  let clipboardCopyTimer = null;
  let copiedPassword = null;
  const vaultFile = () => path.join(ctx.STATE_DIR, "password-vault.json");

  function configured() {
    return fs.existsSync(vaultFile());
  }

  function cancelLockTimer() {
    if (vault.lockTimer) clearTimeout(vault.lockTimer);
    vault.lockTimer = null;
  }

  function clearCopiedPassword() {
    if (clipboardCopyTimer) clearTimeout(clipboardCopyTimer);
    clipboardCopyTimer = null;
    if (copiedPassword) {
      // Do not erase clipboard contents copied by the user after this password.
      try { if (clipboard.readText() === copiedPassword) clipboard.clear(); } catch {}
    }
    copiedPassword = null;
  }

  function lockVault() {
    cancelLockTimer();
    clearCopiedPassword();
    vault.key?.fill(0);
    vault.key = null;
    vault.salt = null;
    vault.entries = [];
    vault.lastActivity = 0;
  }

  function touchVault() {
    if (!vault.key) throw new Error("Сначала разблокируй менеджер паролей.");
    if (Date.now() - vault.lastActivity >= IDLE_LOCK_MS) {
      lockVault();
      throw new Error("Хранилище автоматически заблокировано после бездействия. Разблокируй его снова.");
    }
    vault.lastActivity = Date.now();
    cancelLockTimer();
    vault.lockTimer = setTimeout(lockVault, IDLE_LOCK_MS);
    vault.lockTimer.unref?.();
  }

  function validateEnvelope(envelope) {
    if (!envelope || envelope.format !== FORMAT || envelope.version !== VERSION || envelope.kdf !== "scrypt") {
      throw new Error("Формат файла менеджера паролей не поддерживается.");
    }
    const saltText = String(envelope.salt || "");
    const ivText = String(envelope.iv || "");
    const tagText = String(envelope.tag || "");
    const ciphertextText = String(envelope.ciphertext || "");
    if (saltText.length > 32 || ivText.length > 24 || tagText.length > 24
      || ciphertextText.length > Math.ceil(MAX_VAULT_BYTES * 4 / 3) + 4) {
      throw new Error("Файл менеджера паролей превышает допустимый размер.");
    }
    const salt = Buffer.from(saltText, "base64");
    const iv = Buffer.from(ivText, "base64");
    const tag = Buffer.from(tagText, "base64");
    const ciphertext = Buffer.from(ciphertextText, "base64");
    const params = envelope.kdfParams || {};
    if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || !ciphertext.length || ciphertext.length > MAX_VAULT_BYTES
      || params.N !== KDF_PARAMS.N || params.r !== KDF_PARAMS.r || params.p !== KDF_PARAMS.p || params.keyLength !== KDF_PARAMS.keyLength) {
      throw new Error("Файл менеджера паролей повреждён или использует неподдерживаемые параметры.");
    }
    return envelope;
  }

  function readEnvelope() {
    const file = vaultFile();
    if (!fs.existsSync(file)) return null;
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_VAULT_BYTES) throw new Error("Файл менеджера паролей повреждён или слишком велик.");
    let envelope;
    try { envelope = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { throw new Error("Не удалось прочитать файл менеджера паролей."); }
    return validateEnvelope(envelope);
  }

  function writeEnvelope(envelope) {
    const bytes = Buffer.from(JSON.stringify(envelope), "utf8");
    if (bytes.length > MAX_VAULT_BYTES) throw new Error("Менеджер паролей превысил лимит 20 МБ.");
    fs.mkdirSync(ctx.STATE_DIR, { recursive: true });
    atomicWriteFileSync(vaultFile(), bytes, { mode: 0o600 });
  }

  function status() {
    return {
      configured: configured(),
      unlocked: Boolean(vault.key),
      count: vault.key ? vault.entries.length : null,
      autoLockMinutes: IDLE_LOCK_MS / 60000
    };
  }

  function safeEntries() {
    touchVault();
    return vault.entries.map(({ id, origin, title, username, createdAt, updatedAt }) => ({
      id, origin, title, username, createdAt, updatedAt
    }));
  }

  function validateCredential(payload, allowBlankPassword = false) {
    const origin = normalizeOrigin(payload.origin || payload.url);
    const username = String(payload.username || "").trim();
    const password = String(payload.password || "");
    const title = String(payload.title || new URL(origin).hostname).trim();
    if (username.length > 254 || (!allowBlankPassword && !password) || password.length > 4096 || title.length > 120) {
      throw new Error("Проверь логин, пароль и название сайта.");
    }
    return { origin, username, password, title };
  }

  function persistEntries() {
    touchVault();
    const envelope = encryptWithKey(vault.key, vault.salt, vault.entries);
    writeEnvelope(envelope);
  }

  function upsertEntry(payload) {
    touchVault();
    const input = validateCredential(payload, Boolean(payload.id));
    const previous = vault.entries;
    const entries = previous.map(item => ({ ...item }));
    const existing = payload.id
      ? entries.find(item => item.id === payload.id)
      : entries.find(item => item.origin === input.origin && item.username.toLocaleLowerCase() === input.username.toLocaleLowerCase());
    if (payload.id && !existing) throw new Error("Запись менеджера паролей больше не существует.");
    const now = new Date().toISOString();
    if (existing) {
      existing.origin = input.origin;
      existing.title = input.title;
      existing.username = input.username;
      if (input.password) existing.password = input.password;
      existing.updatedAt = now;
    } else {
      if (entries.length >= 10000) throw new Error("В менеджере паролей достигнут лимит 10 000 записей.");
      entries.push({
        id: `vault_${crypto.randomBytes(12).toString("hex")}`,
        ...input,
        createdAt: now,
        updatedAt: now
      });
    }
    vault.entries = entries;
    try { persistEntries(); }
    catch (error) { vault.entries = vault.key ? previous : []; throw error; }
    return status();
  }

  ctx.passwordVaultStatus = status;
  ctx.passwordVaultReadEnvelope = readEnvelope;
  ctx.passwordVaultPath = vaultFile;
  ctx.passwordVaultLock = lockVault;
  ctx.passwordVaultValidateEnvelope = validateEnvelope;
  ctx.passwordVaultInstallEnvelope = function installPasswordVaultEnvelope(envelope) {
    validateEnvelope(envelope);
    writeEnvelope(envelope);
    lockVault();
  };
  ctx.passwordVaultExportEnvelope = () => readEnvelope();
  ctx.passwordVaultClearEnvelope = () => { lockVault(); fs.rmSync(vaultFile(), { force: true }); };

  ipcMain.handle("vault:status", event => {
    ctx.assertTrustedSender(event);
    return status();
  });

  ipcMain.handle("vault:setup", async (event, password) => {
    ctx.assertTrustedSender(event);
    if (configured()) throw new Error("Менеджер паролей уже создан.");
    if (String(password || "").length < 10) throw new Error("Мастер-пароль должен содержать не менее 10 символов.");
    const created = await createVault(password, []);
    writeEnvelope(created.envelope);
    lockVault();
    vault.key = created.key;
    vault.salt = created.salt;
    vault.entries = [];
    vault.lastActivity = Date.now();
    touchVault();
    return status();
  });

  ipcMain.handle("vault:unlock", async (event, password) => {
    ctx.assertTrustedSender(event);
    const envelope = readEnvelope();
    if (!envelope) throw new Error("Менеджер паролей ещё не создан.");
    lockVault();
    const decoded = await unlockVault(password, envelope);
    vault.key = decoded.key;
    vault.salt = decoded.salt;
    vault.entries = decoded.entries;
    vault.lastActivity = Date.now();
    touchVault();
    return status();
  });

  ipcMain.handle("vault:lock", event => {
    ctx.assertTrustedSender(event);
    lockVault();
    return status();
  });

  ipcMain.handle("vault:list", event => {
    ctx.assertTrustedSender(event);
    return safeEntries();
  });

  ipcMain.handle("vault:save", (event, payload) => {
    ctx.assertTrustedSender(event);
    return upsertEntry(payload || {});
  });

  ipcMain.handle("vault:delete", (event, id) => {
    ctx.assertTrustedSender(event);
    touchVault();
    const previous = vault.entries;
    const entries = previous.filter(item => item.id !== id);
    if (entries.length === previous.length) return status();
    vault.entries = entries;
    try { persistEntries(); }
    catch (error) { vault.entries = vault.key ? previous : []; throw error; }
    return status();
  });

  ipcMain.handle("vault:copy", (event, id) => {
    ctx.assertTrustedSender(event);
    touchVault();
    const entry = vault.entries.find(item => item.id === id);
    if (!entry) throw new Error("Запись менеджера паролей не найдена.");
    clearCopiedPassword();
    copiedPassword = entry.password;
    clipboard.writeText(copiedPassword);
    clipboardCopyTimer = setTimeout(clearCopiedPassword, 30 * 1000);
    clipboardCopyTimer.unref?.();
    return true;
  });

  ipcMain.handle("vault:change-master-password", async (event, newPassword) => {
    ctx.assertTrustedSender(event);
    touchVault();
    if (String(newPassword || "").length < 10) throw new Error("Новый мастер-пароль должен содержать не менее 10 символов.");
    const created = await createVault(newPassword, vault.entries);
    writeEnvelope(created.envelope);
    vault.key?.fill(0);
    vault.key = created.key;
    vault.salt = created.salt;
    vault.lastActivity = Date.now();
    touchVault();
    return status();
  });

  ipcMain.handle("vault:import-csv", async event => {
    ctx.assertTrustedSender(event);
    touchVault();
    const picked = await dialog.showOpenDialog(ctx.mainWindow, {
      properties: ["openFile"],
      filters: [{ name: "CSV passwords", extensions: ["csv"] }]
    });
    if (picked.canceled || !picked.filePaths[0]) return { imported: 0, skipped: 0 };
    const filePath = picked.filePaths[0];
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error("CSV-файл превышает лимит 20 МБ.");
    const rows = parsePasswordCsv(fs.readFileSync(filePath, "utf8"));
    const previous = vault.entries;
    const entries = previous.map(item => ({ ...item }));
    let imported = 0;
    for (const row of rows) {
      const current = entries.find(item => item.origin === row.origin && item.username.toLocaleLowerCase() === row.username.toLocaleLowerCase());
      const now = new Date().toISOString();
      if (current) {
        current.title = row.title || current.title;
        current.password = row.password;
        current.updatedAt = now;
      } else {
        entries.push({
          id: `vault_${crypto.randomBytes(12).toString("hex")}`,
          ...row,
          title: row.title || new URL(row.origin).hostname,
          createdAt: now,
          updatedAt: now
        });
      }
      imported += 1;
    }
    if (entries.length > 10000) throw new Error("После импорта в менеджере будет больше 10 000 записей.");
    vault.entries = entries;
    try { persistEntries(); }
    catch (error) { vault.entries = vault.key ? previous : []; throw error; }
    return { imported, skipped: 0 };
  });

  // Credentials are captured only on explicit form submission, never on every keystroke.
  // The vault must already be unlocked; a site cannot silently create or unlock it.
  const candidatePrompts = new Map();
  ipcMain.on("vault:candidate", (event, candidate) => {
    if (ctx.state.settings?.passwordSavePromptEnabled === false) return;
    const owned = [...ctx.views.entries()].find(([, view]) => view.webContents === event.sender);
    if (!owned || !vault.key || !candidate || typeof candidate !== "object") return;
    const [tabId, view] = owned;
    const contents = ctx.getLiveWebContents(view);
    if (!contents || !ctx.findTab(tabId)) return;
    let origin;
    try { origin = normalizeOrigin(candidate.url); } catch { return; }
    let pageOrigin;
    try { pageOrigin = normalizeOrigin(contents.getURL()); } catch { return; }
    if (origin !== pageOrigin) return;
    const username = String(candidate.username || "").trim().slice(0, 254);
    const password = String(candidate.password || "");
    if (!password || password.length > 4096) return;
    const lastPrompt = candidatePrompts.get(contents.id) || 0;
    if (Date.now() - lastPrompt < 5000) return;
    candidatePrompts.set(contents.id, Date.now());
    contents.once("destroyed", () => candidatePrompts.delete(contents.id));
    const existing = vault.entries.find(item => item.origin === origin && item.username.toLocaleLowerCase() === username.toLocaleLowerCase());
    ctx.showInternalDialog({
      title: existing ? "Обновить сохранённый пароль?" : "Сохранить пароль?",
      message: `${origin}${username ? `\nЛогин: ${username}` : ""}\nПароль сохранится в зашифрованном хранилище. Страница сайта не получит доступ к другим записям.`,
      buttons: [
        { label: "Не сейчас", value: null },
        { label: existing ? "Обновить пароль" : "Сохранить пароль", value: "save", primary: true }
      ]
    }).then(answer => {
      if (answer !== "save" || !vault.key || contents.isDestroyed()) return;
      let currentOrigin;
      try { currentOrigin = normalizeOrigin(contents.getURL()); } catch { return; }
      if (currentOrigin !== origin) return;
      try {
        upsertEntry({ origin, username, password, title: new URL(origin).hostname });
        ctx.mainWindow?.webContents.send("app:toast", "Пароль сохранён в менеджере паролей.");
      } catch (error) {
        ctx.mainWindow?.webContents.send("app:toast", `Не удалось сохранить пароль: ${error.message}`);
      }
    }).catch(error => {
      ctx.mainWindow?.webContents.send("app:toast", `Не удалось сохранить пароль: ${error.message}`);
    });
  });

  app.on("will-quit", lockVault);
};

module.exports.register = () => {};

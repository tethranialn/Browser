const { app, clipboard, dialog, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWriteFileSync } = require("../core/persistence");
const {
  FORMAT, VERSION, KDF_PARAMS, normalizeOrigin, validateEntries,
  auditPasswords, generatePassword, createVault, unlockVault, encryptWithKey
} = require("./password-vault-core");
const {
  parsePasswordCsvDetailed, previewPasswordCsvImport, applyPasswordCsvImport,
  serializeChromePasswordCsv, splitPasswordExport
} = require("./password-vault-csv");

const IDLE_LOCK_MS = 10 * 60 * 1000;
const MAX_VAULT_BYTES = 20 * 1024 * 1024;

module.exports = ctx => {
  const vault = { key: null, salt: null, entries: [], neverSaveOrigins: [], lastActivity: 0, lockTimer: null };
  const pendingCsvImports = new Map();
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

  function copyPasswordToClipboard(value) {
    const password = String(value || "");
    if (!password || password.length > 4096) throw new Error("Пароль пустой или превышает допустимую длину.");
    clearCopiedPassword();
    clipboard.writeText(password);
    copiedPassword = password;
    clipboardCopyTimer = setTimeout(clearCopiedPassword, 30 * 1000);
    clipboardCopyTimer.unref?.();
  }

  function lockVault() {
    cancelLockTimer();
    clearCopiedPassword();
    vault.key?.fill(0);
    vault.key = null;
    vault.salt = null;
    vault.entries = [];
    vault.neverSaveOrigins = [];
    for (const pending of pendingCsvImports.values()) {
      for (const entry of pending.parsed.entries) entry.password = "";
    }
    pendingCsvImports.clear();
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
    const audit = new Map(auditPasswords(vault.entries).map(item => [item.id, item]));
    return vault.entries.map(({ id, origin, title, username, createdAt, updatedAt }) => ({
      id, origin, title, username, createdAt, updatedAt, ...audit.get(id)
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
    const envelope = encryptWithKey(vault.key, vault.salt, vault.entries, vault.neverSaveOrigins);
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
    vault.neverSaveOrigins = [];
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
    vault.neverSaveOrigins = decoded.neverSaveOrigins || [];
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
    copyPasswordToClipboard(entry.password);
    return true;
  });

  ipcMain.handle("vault:generate", (event, options) => {
    ctx.assertTrustedSender(event);
    touchVault();
    return generatePassword(options || {});
  });

  ipcMain.handle("vault:copy-generated", (event, password) => {
    ctx.assertTrustedSender(event);
    touchVault();
    copyPasswordToClipboard(password);
    return true;
  });

  ipcMain.handle("vault:never-sites-list", event => {
    ctx.assertTrustedSender(event);
    touchVault();
    return [...vault.neverSaveOrigins];
  });

  ipcMain.handle("vault:never-sites-remove", (event, origin) => {
    ctx.assertTrustedSender(event);
    touchVault();
    const normalized = normalizeOrigin(origin);
    const previous = vault.neverSaveOrigins;
    vault.neverSaveOrigins = previous.filter(item => item !== normalized);
    try { persistEntries(); }
    catch (error) { vault.neverSaveOrigins = vault.key ? previous : []; throw error; }
    return [...vault.neverSaveOrigins];
  });

  ipcMain.handle("vault:change-master-password", async (event, newPassword) => {
    ctx.assertTrustedSender(event);
    touchVault();
    if (String(newPassword || "").length < 10) throw new Error("Новый мастер-пароль должен содержать не менее 10 символов.");
    const created = await createVault(newPassword, vault.entries, vault.neverSaveOrigins);
    writeEnvelope(created.envelope);
    vault.key?.fill(0);
    vault.key = created.key;
    vault.salt = created.salt;
    vault.lastActivity = Date.now();
    touchVault();
    return status();
  });

  ipcMain.handle("vault:import-csv-preview", async event => {
    ctx.assertTrustedSender(event);
    touchVault();
    const picked = await dialog.showOpenDialog(ctx.mainWindow, {
      properties: ["openFile"],
      filters: [{ name: "CSV passwords", extensions: ["csv"] }]
    });
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
    const filePath = picked.filePaths[0];
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error("CSV-файл превышает лимит 20 МБ.");
    const parsed = parsePasswordCsvDetailed(fs.readFileSync(filePath, "utf8"));
    const token = crypto.randomBytes(24).toString("hex");
    const createdAt = Date.now();
    pendingCsvImports.set(token, { parsed, createdAt });
    const expiry = setTimeout(() => pendingCsvImports.delete(token), 5 * 60 * 1000);
    expiry.unref?.();
    return {
      token,
      fileName: path.basename(filePath),
      ...previewPasswordCsvImport(parsed, vault.entries)
    };
  });

  ipcMain.handle("vault:import-csv-commit", (event, payload = {}) => {
    ctx.assertTrustedSender(event);
    touchVault();
    const token = String(payload.token || "");
    const pending = pendingCsvImports.get(token);
    pendingCsvImports.delete(token);
    if (!pending || Date.now() - pending.createdAt > 5 * 60 * 1000) {
      throw new Error("Предпросмотр импорта истёк. Выбери CSV-файл ещё раз.");
    }
    const previous = vault.entries;
    try {
      const result = applyPasswordCsvImport(previous, pending.parsed, payload);
      if (result.imported || result.updated) {
        vault.entries = result.entries;
        try { persistEntries(); }
        catch (error) { vault.entries = vault.key ? previous : []; throw error; }
      }
      return {
        imported: result.imported,
        updated: result.updated,
        skipped: result.skipped,
        skippedRows: result.skippedRows,
        totalRows: pending.parsed.rowCount,
        validRows: pending.parsed.entries.length
      };
    } finally {
      for (const entry of pending.parsed.entries) entry.password = "";
    }
  });

  ipcMain.handle("vault:export-csv", async (event, masterPassword) => {
    ctx.assertTrustedSender(event);
    const verified = await unlockVault(masterPassword, readEnvelope());
    let chunks = [];
    try {
      chunks = splitPasswordExport(verified.entries);
      if (!chunks.length) throw new Error("В менеджере паролей пока нет записей для экспорта.");
      const picked = await dialog.showSaveDialog(ctx.mainWindow, {
        title: "Экспорт паролей в CSV",
        defaultPath: "passwords.csv",
        filters: [{ name: "Chrome passwords CSV", extensions: ["csv"] }]
      });
      if (picked.canceled || !picked.filePath) return { canceled: true, exported: 0, files: 0 };
      const selectedPath = path.extname(picked.filePath) ? picked.filePath : `${picked.filePath}.csv`;
      const parsedPath = path.parse(selectedPath);
      const extension = parsedPath.ext || ".csv";
      const outputPaths = chunks.map((_chunk, index) => index === 0
        ? selectedPath
        : path.join(parsedPath.dir, `${parsedPath.name}-${String(index + 1).padStart(3, "0")}${extension}`));
      if (outputPaths.slice(1).some(file => fs.existsSync(file))) {
        throw new Error("Один из файлов следующей части экспорта уже существует. Выбери другое имя.");
      }
      for (let index = 0; index < chunks.length; index += 1) {
        const bytes = Buffer.from(serializeChromePasswordCsv(chunks[index]), "utf8");
        try { atomicWriteFileSync(outputPaths[index], bytes, { mode: 0o600, backup: false }); }
        finally { bytes.fill(0); }
      }
      return { canceled: false, exported: verified.entries.length, files: outputPaths.length };
    } finally {
      for (const chunk of chunks) for (const entry of chunk) entry.password = "";
      for (const entry of verified.entries) entry.password = "";
      verified.entries.length = 0;
      verified.key.fill(0);
    }
  });

  ctx.passwordVaultContextMenuItem = async ({ tabId, targetFrame, targetKey, targetCaptured }) => {
    if (!vault.key || ctx.state.settings?.passwordVaultAutofillEnabled === false) return null;
    const found = ctx.findTab(tabId);
    if (!found || ctx.state.activeTabId !== tabId || !targetFrame || targetFrame.isDestroyed()) return null;
    const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
    if (!contents || contents.isDestroyed()) return null;
    let page;
    try { page = new URL(contents.getURL()); } catch { return null; }
    if (!["http:", "https:"].includes(page.protocol)) return null;
    const origin = normalizeOrigin(page.href);
    let frameOrigin;
    try { frameOrigin = await targetFrame.executeJavaScript("location.origin"); } catch { return null; }
    if (frameOrigin !== origin || !(await targetCaptured)) return null;

    touchVault();
    const matches = vault.entries.filter(item => item.origin === origin);
    if (!matches.length) return null;
    const preferredAccount = ctx.findAccount(found.tab.accountId || found.group.accountId);
    const preferredUsername = String(preferredAccount?.email || "").trim().toLocaleLowerCase();
    if (preferredUsername) {
      matches.sort((a, b) => Number(b.username.toLocaleLowerCase() === preferredUsername)
        - Number(a.username.toLocaleLowerCase() === preferredUsername));
    }
    const english = ctx.state.settings?.language === "en";
    return {
      label: english ? "Fill from Password Manager" : "Подставить из менеджера паролей",
      submenu: matches.map(item => ({
        label: item.username || (english ? "(no username)" : "(без логина)"),
        click: () => ctx.passwordVaultFillEntry({ tabId, targetFrame, targetKey, entryId: item.id, origin })
          .catch(error => ctx.mainWindow?.webContents.send("app:toast", error.message))
      }))
    };
  };

  ctx.passwordVaultFillEntry = async ({ tabId, targetFrame, targetKey, entryId, origin }) => {
    const found = ctx.findTab(tabId);
    if (!found || ctx.state.activeTabId !== tabId || !targetFrame || targetFrame.isDestroyed()
      || ctx.state.settings?.passwordVaultAutofillEnabled === false) {
      throw new Error("Вкладка или поле ввода больше не доступны.");
    }
    const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
    if (!contents || contents.isDestroyed()) throw new Error("Сначала открой вкладку.");
    const verifyTarget = async () => {
      let page, frameOrigin;
      try { page = new URL(contents.getURL()); } catch { throw new Error("Не удалось проверить адрес страницы."); }
      if (!["http:", "https:"].includes(page.protocol) || normalizeOrigin(page.href) !== origin) {
        throw new Error("Адрес страницы изменился. Открой меню ещё раз.");
      }
      try { frameOrigin = await targetFrame.executeJavaScript("location.origin"); }
      catch { throw new Error("Поле ввода больше недоступно."); }
      if (frameOrigin !== origin) throw new Error("Подстановка в чужие встроенные рамки запрещена.");
      return page;
    };
    let page = await verifyTarget();
    if (page.protocol === "http:") {
      const confirmed = await ctx.showInternalDialog({
        title: "Незащищённое соединение",
        message: "Этот сайт использует HTTP. Пароль будет передан по незашифрованному соединению. Продолжить только на доверенном сайте?",
        buttons: [
          { label: "Отмена", value: null },
          { label: "Подставить пароль", value: "continue", primary: true }
        ]
      });
      if (confirmed !== "continue") return false;
      page = await verifyTarget();
    }

    touchVault();
    const entry = vault.entries.find(item => item.id === entryId && item.origin === origin);
    if (!entry) throw new Error("Сохранённый вход для этого адреса не найден.");
    const script = `(() => {
      const expectedOrigin = ${JSON.stringify(origin)};
      try {
        if (location.origin !== expectedOrigin || top.location.origin !== expectedOrigin) return false;
      } catch { return false; }
      const key = ${JSON.stringify(targetKey)};
      const target = window[key];
      const passwordField = target?.passwordField;
      const usernameField = target?.usernameField;
      try {
        if (!(passwordField instanceof HTMLInputElement) || !passwordField.isConnected
          || passwordField.disabled || passwordField.readOnly || String(passwordField.type).toLowerCase() !== "password") return false;
        const formOf = field => field?.form || field?.closest("form") || null;
        const passwordForm = formOf(passwordField);
        if (usernameField) {
          if (!(usernameField instanceof HTMLInputElement) || !usernameField.isConnected
            || usernameField.disabled || usernameField.readOnly || usernameField === passwordField
            || formOf(usernameField) !== passwordForm
            || !["text", "email", "search", "tel", "url"].includes(String(usernameField.type).toLowerCase())) return false;
        }
        const setValue = (field, value) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          if (setter) setter.call(field, value); else field.value = value;
          try { field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: value })); }
          catch { field.dispatchEvent(new Event("input", { bubbles: true, composed: true })); }
          field.dispatchEvent(new Event("change", { bubbles: true }));
        };
        if (usernameField) setValue(usernameField, ${JSON.stringify(entry.username)});
        setValue(passwordField, ${JSON.stringify(entry.password)});
        return true;
      } finally {
        try { delete window[key]; } catch {}
      }
    })()`;
    const filled = await targetFrame.executeJavaScript(script, true);
    if (!filled) throw new Error("Поле входа изменилось или больше недоступно. Открой контекстное меню ещё раз.");
    ctx.mainWindow?.webContents.send("app:toast", "Данные входа подставлены.");
    return true;
  };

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
    if (origin !== pageOrigin || vault.neverSaveOrigins.includes(origin)) return;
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
        { label: "Никогда для сайта", value: "never" },
        { label: existing ? "Обновить пароль" : "Сохранить пароль", value: "save", primary: true }
      ]
    }).then(answer => {
      if (answer === "never") {
        if (!vault.key || contents.isDestroyed()) return;
        let currentOrigin;
        try { currentOrigin = normalizeOrigin(contents.getURL()); } catch { return; }
        if (currentOrigin !== origin) return;
        const previous = vault.neverSaveOrigins;
        if (!previous.includes(origin)) {
          vault.neverSaveOrigins = [...previous, origin];
          try {
            persistEntries();
            ctx.mainWindow?.webContents.send("app:toast", "Предложения сохранения отключены для этого сайта.");
          } catch (error) {
            vault.neverSaveOrigins = vault.key ? previous : [];
            ctx.mainWindow?.webContents.send("app:toast", `Не удалось добавить сайт в исключения: ${error.message}`);
          }
        }
        return;
      }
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

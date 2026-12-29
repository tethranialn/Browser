const { nativeImage, net, clipboard,
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  Menu,
  session,
  safeStorage,
  dialog,
  shell, desktopCapturer, nativeTheme
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
} = require("../core/persistence");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.saveAccounts = function saveAccounts() {
  ctx.ensureStorageWritable();
  fs.mkdirSync(ctx.STATE_DIR, { recursive: true });
  atomicWriteFileSync(ctx.ACCOUNTS_FILE, JSON.stringify({ version: 1, accounts: ctx.accounts }, null, 2));
};

ctx.loadAccounts = function loadAccounts() {
  let parsed;
  try {
    parsed = readJsonWithBackup(
      ctx.ACCOUNTS_FILE,
      value => value && Array.isArray(value.accounts) && value.accounts.length <= 10000 && value.accounts.every(item =>
        item && /^account_[a-z0-9_-]+$/i.test(item.id || "") &&
        typeof item.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email) &&
        (typeof item.encryptedPassword === "string" || item.encryptedPassword === null || item.hasPassword === false) &&
        (item.encryptedPassword == null || /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.encryptedPassword))
      ),
      ctx.noteStorageRecovery
    );
  } catch (error) {
    ctx.storageWritesBlocked = true;
    ctx.storageRecoveryWarnings.push(`Не удалось безопасно прочитать аккаунты: ${error.message}`);
    ctx.accounts = [];
    return;
  }

  if (!parsed) {
    ctx.accounts = [];
    return;
  }
  ctx.accounts = parsed.accounts.map(({ id, email, encryptedPassword, createdAt, color, hasPassword }) => ({
    id,
    email,
    encryptedPassword: encryptedPassword || null,
    hasPassword: hasPassword !== false && Boolean(encryptedPassword),
    createdAt: createdAt || new Date().toISOString(),
    color: ctx.normalizeColor(color, "#64748b")
  }));
};

ctx.findAccount = function findAccount(accountId) {
  return ctx.accounts.find(account => account.id === accountId);
};

ctx.showCredentialError = function showCredentialError(error) {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
  const english = ctx.state.settings?.language === "en";
  dialog.showMessageBox(ctx.mainWindow, {
    type: "warning",
    title: english ? "credential insertion" : "вставка учётных данных",
    message: String(error?.message || (english ? "could not insert the credential." : "не удалось вставить учётные данные.")).toLocaleLowerCase(),
    buttons: [english ? "ok" : "ок"],
    defaultId: 0,
    noLink: true
  }).catch(() => {});
};

ctx.ensureSafeStorageAvailable = async function ensureSafeStorageAvailable() {
  if (typeof safeStorage.isAsyncEncryptionAvailable !== "function" || !(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("Защищённое хранилище ОС временно недоступно. Операция с паролем не выполнена.");
  }
};

ctx.encryptProtectedString = async function encryptProtectedString(value) {
  await ctx.ensureSafeStorageAvailable();
  return (await safeStorage.encryptStringAsync(String(value))).toString("base64");
};

ctx.decryptProtectedString = async function decryptProtectedString(value) {
  await ctx.ensureSafeStorageAvailable();
  const encrypted = Buffer.from(String(value || ""), "base64");
  if (!encrypted.length) throw new Error("Защищённые данные повреждены или отсутствуют.");
  let decrypted = await safeStorage.decryptStringAsync(encrypted);
  if (decrypted.shouldReEncrypt) {
    // Electron may report that a rotated key is available. A second decrypt
    // lets the async backend complete its key transition before returning.
    decrypted = await safeStorage.decryptStringAsync(encrypted);
  }
  if (typeof decrypted?.result !== "string") throw new Error("Не удалось расшифровать защищённые данные.");
  return decrypted.result;
};

ctx.encryptPassword = async function encryptPassword(password) {
  return ctx.encryptProtectedString(password);
};

ctx.decryptPassword = async function decryptPassword(account) {
  if (!account.encryptedPassword || account.hasPassword === false) throw new Error("Пароль этого аккаунта не включён в резервную копию. Укажи пароль заново в менеджере аккаунтов.");
  return ctx.decryptProtectedString(account.encryptedPassword);
};

ctx.saveProfileStateAndAccounts = function saveProfileStateAndAccounts() {
  ctx.ensureStorageWritable();
  fs.mkdirSync(ctx.STATE_DIR, { recursive: true });
  commitJsonPairTransaction(ctx.PROFILE_TRANSACTION_FILE, [
    { path: ctx.STATE_FILE, data: JSON.stringify(ctx.createPersistedStateSnapshot(), null, 2) },
    { path: ctx.ACCOUNTS_FILE, data: JSON.stringify({ version: 1, accounts: ctx.accounts }, null, 2) }
  ]);
};

ctx.fillFocusedCredential = async function fillFocusedCredential(tabId, accountId, fieldType, targetFrame, targetKey, targetCaptured) {
  const found = ctx.findTab(tabId);
  if (!found) throw new Error("Вкладка больше не существует.");
  if (ctx.state.activeTabId !== tabId || found.tab.accountId !== accountId) {
    throw new Error("Активная вкладка или привязанный аккаунт изменились. Повтори команду.");
  }
  const account = ctx.findAccount(accountId);
  if (!account) throw new Error("Сохранённый аккаунт не найден.");
  const view = ctx.views.get(tabId);
  const contents = ctx.getLiveWebContents(view);
  if (!view || !contents) throw new Error("Сначала открой вкладку.");
  if (!targetFrame || targetFrame.isDestroyed()) throw new Error("Поле ввода больше недоступно.");

  let topUrl;
  try { topUrl = new URL(contents.getURL()); }
  catch { throw new Error("Не удалось проверить адрес страницы."); }
  if (!["http:", "https:"].includes(topUrl.protocol)) {
    throw new Error("Вставка разрешена только на обычных веб-страницах HTTP и HTTPS.");
  }

  // Validate that the focused frame is a real web origin. Cross-site OAuth
  // forms and identity-provider pages are intentionally supported.
  let frameOrigin;
  try { frameOrigin = await targetFrame.executeJavaScript("location.origin"); }
  catch { throw new Error("Не удалось проверить источник поля ввода."); }
  let parsedOrigin;
  try { parsedOrigin = new URL(frameOrigin); }
  catch { throw new Error("Вставка запрещена в поле с непрозрачным источником."); }
  if (!["http:", "https:"].includes(parsedOrigin.protocol)) {
    throw new Error("Вставка разрешена только в поля на веб-страницах HTTP и HTTPS.");
  }
  if (!(await targetCaptured)) {
    throw new Error("Не удалось определить поле. Щёлкни правой кнопкой непосредственно по полю ввода.");
  }
  const value = fieldType === "password" ? await ctx.decryptPassword(account) : account.email;
  const script = `(() => {
    const key = ${JSON.stringify(targetKey)};
    const field = window[key];
    try {
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || !field.isConnected || field.disabled || field.readOnly) return false;
      if (field instanceof HTMLInputElement) {
        const type = String(field.type || 'text').toLowerCase();
        if (!['text', 'email', 'password', 'search', 'tel', 'url'].includes(type)) return false;
        if (${JSON.stringify(fieldType)} === 'password' && type !== 'password') return false;
        if (${JSON.stringify(fieldType)} === 'email' && type === 'password') return false;
      } else if (${JSON.stringify(fieldType)} === 'password') {
        return false;
      }
      field.focus({ preventScroll: true });
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (setter) setter.call(field, ${JSON.stringify(value)}); else field.value = ${JSON.stringify(value)};
      try {
        field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ${JSON.stringify(value)} }));
      } catch {
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      }
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } finally {
      try { delete window[key]; } catch {}
    }
  })()`;
  const filled = await targetFrame.executeJavaScript(script, true);
  if (!filled) {
    throw new Error(fieldType === "password"
      ? "Поле пароля недоступно или не является полем пароля."
      : "Поле почты недоступно или имеет неподдерживаемый тип.");
  }
  return true;
};
};

module.exports.register = ctx => {
ipcMain.handle("accounts:list", event => {
  ctx.assertTrustedSender(event);
  return ctx.accounts.map(({ id, email, createdAt, color, hasPassword, encryptedPassword }) => ({ id, email, createdAt, color, hasPassword: hasPassword !== false && Boolean(encryptedPassword) }));
});

ipcMain.handle("account:create", async (event, payload) => {
  ctx.assertTrustedSender(event);
  const email = String(payload.email || "").trim().slice(0, 254);
  const password = String(payload.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Укажи корректный email.");
  if (!password) throw new Error("Пароль не может быть пустым.");
  if (ctx.accounts.some(item => item.email.toLowerCase() === email.toLowerCase())) {
    throw new Error("Аккаунт с такой почтой уже существует.");
  }
  const account = {
    id: ctx.makeId("account"),
    email,
    color: ctx.normalizeColor(payload.color, "#64748b"),
    encryptedPassword: await ctx.encryptPassword(password),
    hasPassword: true,
    createdAt: new Date().toISOString()
  };
  ctx.accounts.push(account);
  try { ctx.saveAccounts(); }
  catch (error) { ctx.accounts = ctx.accounts.filter(item => item.id !== account.id); throw error; }
  ctx.emitState();
  return { id: account.id, email: account.email, createdAt: account.createdAt, color: account.color };
});

ipcMain.handle("account:update", async (event, payload) => {
  ctx.assertTrustedSender(event);
  const account = ctx.findAccount(payload.accountId);
  if (!account) throw new Error("Аккаунт не найден.");
  const email = String(payload.email || "").trim().slice(0, 254);
  const password = String(payload.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Укажи корректный email.");
  if (ctx.accounts.some(item => item.id !== account.id && item.email.toLowerCase() === email.toLowerCase())) {
    throw new Error("Аккаунт с такой почтой уже существует.");
  }
  const encryptedPassword = password ? await ctx.encryptPassword(password) : null;
  const previousState = ctx.cloneJson(ctx.state);
  const previousAccounts = ctx.accounts.map(item => ({ ...item }));
  const previousEmail = account.email;
  account.email = email;
  if (password) { account.encryptedPassword = encryptedPassword; account.hasPassword = true; }
  if (payload.color !== undefined) account.color = ctx.normalizeColor(payload.color, account.color || "#64748b");
  for (const group of ctx.state.groups) for (const tab of group.tabs) {
    const linkedToAccount = tab.accountId === account.id || (group.type === "normal-browser" && group.accountId === account.id);
    if (linkedToAccount) {
      tab.accountId = account.id;
      tab.email = email;
      tab.color = account.color;
      // Preserve a user-defined/site-derived title; update only titles that followed the old email.
      if (!tab.name || tab.name === previousEmail) tab.name = email;
    }
  }
  try { ctx.saveProfileStateAndAccounts(); }
  catch (error) { ctx.state = previousState; ctx.accounts = previousAccounts; throw error; }
  ctx.emitState();
  return { id: account.id, email: account.email, createdAt: account.createdAt, color: account.color };
});

ipcMain.handle("account:delete", (event, { accountId }) => {
  ctx.assertTrustedSender(event);
  if (!ctx.findAccount(accountId)) return ctx.safeStateForRenderer();
  const previousState = ctx.cloneJson(ctx.state);
  const previousAccounts = ctx.accounts.map(item => ({ ...item }));
  ctx.accounts = ctx.accounts.filter(item => item.id !== accountId);
  for (const group of ctx.state.groups) {
    if (group.accountId === accountId) group.accountId = null;
    for (const tab of group.tabs) {
      if (tab.accountId === accountId) { tab.accountId = null; tab.email = ""; tab.color = "#64748b"; }
    }
  }
  try { ctx.saveProfileStateAndAccounts(); }
  catch (error) { ctx.state = previousState; ctx.accounts = previousAccounts; throw error; }
  ctx.emitState();
  return ctx.safeStateForRenderer();
});
};

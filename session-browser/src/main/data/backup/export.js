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
const { collectCookies, applyCookies } = require("../../sessions/cookie-transfer");
const fs = require("node:fs");
const path = require("node:path");
const {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
} = require("../../core/persistence");
const { encryptBackupEnvelope, decryptBackupEnvelope } = require("./crypto");
const { readVerifiedArchive } = require("./utils");

// Adds this module's functions to the shared context.
module.exports = ctx => {

};

module.exports.register = ctx => {
ipcMain.handle("backup:export", async (event, selection = {}) => {
  ctx.assertTrustedSender(event);
  if (ctx.backupActionInProgress || ctx.backupRestartMode) throw new Error("Операция резервного копирования уже выполняется.");
  ctx.backupActionInProgress = true;
  let scheduled = false;
  try {
    const includeGroups = selection.includeGroups === true;
    const includeTabs = includeGroups && selection.includeTabs !== false;
    const includeAccounts = selection.includeAccounts === true;
    const includeSettings = selection.includeSettings === true;
    const groupIds = Array.isArray(selection.groupIds) ? selection.groupIds.filter(id => typeof id === "string") : ctx.state.groups.map(group => group.id);
    const tabIds = Array.isArray(selection.tabIds) ? selection.tabIds.filter(id => typeof id === "string") : ctx.state.groups.flatMap(group => group.tabs.filter(tab => !tab.anonymous).map(tab => tab.id));
    const accountIds = Array.isArray(selection.accountIds) ? selection.accountIds.filter(id => typeof id === "string") : ctx.accounts.map(account => account.id);
    const normalizedSelection = {
      includeGroups,
      includeTabs,
      includeAccounts,
      includePasswords: includeAccounts && selection.includePasswords === true,
      includeSettings,
      includeLibrary: selection.includeLibrary === true,
      includeSessionData: includeGroups && includeTabs && selection.includeSessionData === true,
      groupIds,
      tabIds,
      accountIds
    };
    if (!includeGroups && !includeAccounts && !includeSettings && !normalizedSelection.includeLibrary) throw new Error("Выбери хотя бы одну категорию данных.");
    if (includeGroups && groupIds.length === 0) throw new Error("Выбери хотя бы одну группу.");
    if (includeAccounts && accountIds.length === 0) throw new Error("Выбери хотя бы один аккаунт.");
    await ctx.ensureSafeStorageAvailable();
    if (fs.existsSync(ctx.PENDING_BACKUP_EXPORT_FILE) || fs.existsSync(ctx.PENDING_BACKUP_IMPORT_FILE)) {
      throw new Error("Найдена незавершённая операция резервного копирования. Перезапусти приложение и проверь её результат.");
    }

    const english = ctx.state.settings?.language === "en";
    const choice = await dialog.showSaveDialog(ctx.mainWindow, {
      title: english ? "Export data" : "Экспорт данных",
      defaultPath: "private-session-browser.psbbackup",
      filters: [{ name: "PSB backup", extensions: ["psbbackup"] }]
    });
    if (choice.canceled || !choice.filePath) return false;
    let destinationPath = choice.filePath;
    if (!/\.psbbackup$/i.test(destinationPath)) destinationPath += ".psbbackup";

    const credentials = await ctx.showInternalDialog({
      title: english ? "Encrypt backup" : "Шифрование резервной копии",
      message: english ? "Set a password of at least 8 characters. It will be required to restore the archive." : "Задай пароль не короче 8 символов. Без него восстановить данные будет невозможно.",
      fields: [
        { name: "password", label: english ? "Archive password" : "Пароль архива", type: "password", required: true },
        { name: "confirmPassword", label: english ? "Confirm archive password" : "Повтори пароль архива", type: "password", required: true }
      ],
      buttons: [{ label: english ? "Cancel" : "Отмена", value: null }, { label: english ? "Continue" : "Продолжить", value: "submit", primary: true }]
    });
    if (!credentials?.password) return false;
    if (credentials.password.length < 8) throw new Error("Пароль должен содержать минимум 8 символов.");
    if (credentials.password !== credentials.confirmPassword) throw new Error("Пароли не совпадают.");

    const selectedGroupCount = ctx.state.groups.filter(group => groupIds.includes(group.id)).length;
    const selectedTabCount = ctx.state.groups.reduce((sum, group) => sum + (group.tabs || []).filter(tab => !tab.anonymous && tabIds.includes(tab.id)).length, 0);
    const selectedAccountCount = ctx.accounts.filter(account => accountIds.includes(account.id)).length;
    // Only Chromium profile files need the browser to be closed before they are copied.
    if (!normalizedSelection.includeSessionData) {
      try {
        await ctx.createBackupArchive(path.resolve(destinationPath), credentials.password, normalizedSelection);
      } catch (error) {
        ctx.logError("backup-export", error);
        await ctx.notify(english ? "Backup was not created" : "Копия не создана", error.message);
        throw error;
      }
      await ctx.notify(english ? "Backup created" : "Резервная копия создана", destinationPath);
      return true;
    }

    const confirmation = await ctx.showInternalDialog({
      title: english ? "Restart to create a complete backup" : "Перезапуск для создания полной копии",
      message: english
        ? `The application must restart before profile files can be copied safely. After restart, the encrypted archive will be created at:\n${destinationPath}\n\nSelected: ${selectedGroupCount} groups, ${selectedTabCount} tabs, ${selectedAccountCount} accounts. Cookies, Chromium databases and other selected profile data will be copied only after the previous process has fully exited. The browser will then open automatically.`
        : `Для безопасного копирования файлов профилей приложение необходимо перезапустить. После перезапуска зашифрованный архив будет автоматически создан здесь:\n${destinationPath}\n\nВыбрано: ${selectedGroupCount} групп, ${selectedTabCount} вкладок, ${selectedAccountCount} аккаунтов. Cookies, базы Chromium и остальные выбранные данные будут скопированы только после полного завершения предыдущего процесса. Затем браузер автоматически откроется.`,
      buttons: [
        { label: english ? "Cancel" : "Отмена", value: null },
        { label: english ? "Restart and create backup" : "Перезапустить и создать копию", value: "submit", primary: true }
      ]
    });
    if (!confirmation) return false;

    const pending = {
      version: 1,
      createdAt: new Date().toISOString(),
      destinationPath,
      encryptedPassword: await ctx.encryptProtectedString(credentials.password),
      selection: normalizedSelection
    };
    fs.mkdirSync(ctx.STATE_DIR, { recursive: true });
    atomicWriteFileSync(ctx.PENDING_BACKUP_EXPORT_FILE, JSON.stringify(pending), { backup: false, mode: 0o600 });
    ctx.backupRestartMode = "export";
    scheduled = true;
    app.quit();
    return true;
  } finally {
    if (!scheduled) ctx.backupActionInProgress = false;
  }
});

ipcMain.handle("signins:export", async event => {
  ctx.assertTrustedSender(event);
  const password = await ctx.askPassword("Перенос входа на сайты", "Файл даёт доступ к вашим аккаунтам. Храните его и пароль отдельно и удалите после переноса.");
  if (!password) return;
  const target = await dialog.showSaveDialog(ctx.mainWindow, {
    defaultPath: "sign-ins.psbc",
    filters: [{ name: "Sign-in transfer", extensions: ["psbc"] }]
  });
  if (target.canceled || !target.filePath) return;

  const profiles = {};
  for (const tab of ctx.persistentTabs()) {
    const name = ctx.getPartition(tab.id);
    profiles[name] ||= await collectCookies(session.fromPartition(name));
  }
  const payload = Buffer.from(JSON.stringify({ type: "signins", profiles }));
  const maxPayloadBytes = 50 * 1024 * 1024;
  if (payload.length > maxPayloadBytes) {
    throw new Error("Файл переноса входа превышает 50 МБ в распакованном виде. Уменьши число профилей или перенеси полную копию браузера.");
  }

  const encrypted = await encryptBackupEnvelope(payload, password);
  const maxArchiveBytes = Number.isFinite(ctx.MAX_BACKUP_ARCHIVE_BYTES)
    ? ctx.MAX_BACKUP_ARCHIVE_BYTES : 850 * 1024 * 1024;
  if (encrypted.length > maxArchiveBytes) throw new Error("Зашифрованный файл переноса превышает допустимый размер 850 МБ.");

  const verifiedPayload = await decryptBackupEnvelope(encrypted, password, { maxOutputLength: maxPayloadBytes });
  if (!verifiedPayload.equals(payload)) throw new Error("Проверка зашифрованного файла переноса не пройдена.");

  let destinationPath = target.filePath;
  if (!/\.psbc$/i.test(destinationPath)) destinationPath += ".psbc";
  atomicWriteFileSync(destinationPath, encrypted, { backup: false, mode: 0o600 });
  const written = readVerifiedArchive(destinationPath, { maxBytes: maxArchiveBytes, expectedSize: encrypted.length });
  if (!written.data.equals(encrypted)) throw new Error("Файл переноса изменился после записи. Повтори экспорт.");

  await ctx.notify("Готово", `Файл переноса проверен и сохранён: ${destinationPath}. На другом компьютере сначала восстанови вкладки, затем импортируй этот файл.`);
});
};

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
const crypto = require("node:crypto");
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("../../core/security");
const { collectProfileFiles, shouldImportPartitionProfile, isSafeProfileRelativePath, profilePathCollisionKey, readVerifiedArchive, DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_TOTAL_BYTES } = require("./utils");
const { decryptBackupEnvelope, serializeBackup, parseBackup, writeBackupFile } = require("./crypto");
const { normalizeLibraryData } = require("../library-store");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.selectedIds = function selectedIds(selection, fieldName, fallback) {
  return new Set(Array.isArray(selection?.[fieldName])
    ? selection[fieldName].filter(id => typeof id === "string")
    : fallback);
};

ctx.buildBackupPayload = async function buildBackupPayload(selection = {}) {
  ctx.ensureStorageWritable();
  const includeGroups = selection.includeGroups === true;
  const includeTabs = includeGroups && selection.includeTabs !== false;
  const includeAccounts = selection.includeAccounts === true;
  const includePasswords = includeAccounts && selection.includePasswords === true;
  const includeSettings = selection.includeSettings === true;
  const includeSessionData = selection.includeSessionData === true && includeGroups && includeTabs;
  const includePasswordVault = selection.includePasswordVault === true;
  const includeLibrary = selection.includeLibrary === true;
  const passwordVault = includePasswordVault ? ctx.passwordVaultExportEnvelope() : null;
  if (includePasswordVault && !passwordVault) throw new Error("Менеджер паролей ещё не создан; нечего добавлять в резервную копию.");
  const library = includeLibrary ? ctx.getLibrary().snapshot() : null;
  const selectedGroupIds = ctx.selectedIds(selection, "groupIds", ctx.state.groups.map(group => group.id));
  const selectedTabIds = ctx.selectedIds(selection, "tabIds", ctx.state.groups.flatMap(group => group.tabs.filter(tab => !tab.anonymous).map(tab => tab.id)));
  const selectedAccountIds = ctx.selectedIds(selection, "accountIds", ctx.accounts.map(account => account.id));

  const exportedGroups = includeGroups
    ? JSON.parse(JSON.stringify(ctx.state.groups.filter(group => selectedGroupIds.has(group.id)).map(group => ({
        ...group,
        tabs: includeTabs ? (group.tabs || []).filter(tab => !tab.anonymous && selectedTabIds.has(tab.id)) : []
      }))))
    : [];
  if (includeGroups && !exportedGroups.length) throw new Error("В резервную копию не выбрана ни одна группа.");
  if (includeTabs && exportedGroups.every(group => !group.tabs.length) && includeSessionData) {
    throw new Error("Для экспорта данных сессий выбери хотя бы одну вкладку.");
  }

  const includedAccounts = includeAccounts ? ctx.accounts.filter(account => selectedAccountIds.has(account.id)) : [];
  if (includeAccounts && !includedAccounts.length) throw new Error("В резервную копию не выбран ни один аккаунт.");
  const includedAccountIds = new Set(includedAccounts.map(account => account.id));
  for (const group of exportedGroups) {
    if (group.accountId && !includedAccountIds.has(group.accountId)) group.accountId = null;
    for (const tab of group.tabs || []) {
      if (tab.accountId && !includedAccountIds.has(tab.accountId)) { tab.accountId = null; tab.email = ""; }
    }
  }

  const settingsForExport = includeSettings ? ctx.normalizeSettings(ctx.state.settings) : { ...ctx.DEFAULT_SETTINGS, startTiles: [], startTileOrder: [] };
  const allowedPermissionKeys = new Set();
  if (!includeGroups) {
    for (const key of Object.keys(ctx.state.permissions || {})) allowedPermissionKeys.add(key);
  } else {
    for (const group of exportedGroups) {
      if (group.type === "normal-browser") allowedPermissionKeys.add(ctx.getGroupPartitionName(group));
      else for (const tab of group.tabs || []) allowedPermissionKeys.add(`psb_${tab.id}`);
    }
  }
  const selectedPermissions = {};
  if (includeSettings) {
    for (const key of allowedPermissionKeys) {
      if (ctx.state.permissions?.[key]) selectedPermissions[key] = ctx.state.permissions[key];
    }
  }
  const exportedState = {
    ...JSON.parse(JSON.stringify(ctx.state)),
    groups: exportedGroups,
    activeGroupId: exportedGroups.some(group => group.id === ctx.state.activeGroupId) ? ctx.state.activeGroupId : (exportedGroups[0]?.id || null),
    activeTabId: includeTabs && exportedGroups.some(group => group.tabs?.some(tab => tab.id === ctx.state.activeTabId)) ? ctx.state.activeTabId : null,
    settings: settingsForExport,
    permissions: selectedPermissions
  };

  const portableAccounts = await Promise.all(includedAccounts.map(async account => ({
    id: account.id,
    email: account.email,
    createdAt: account.createdAt,
    color: ctx.normalizeColor(account.color, "#64748b"),
    password: includePasswords && account.encryptedPassword && account.hasPassword !== false ? await ctx.decryptPassword(account) : null
  })));

  const partitions = [];
  let totalSessionBytes = 0;
  if (includeSessionData) {
    const profiles = new Map();
    for (const group of exportedGroups) {
      for (const tab of group.tabs || []) {
        const name = group.type === "normal-browser" ? ctx.getGroupPartitionName(group) : `psb_${tab.id}`;
        if (!profiles.has(name)) profiles.set(name, ctx.getPartition(tab.id));
      }
    }
    const partitionRoot = path.join(app.getPath("sessionData"), "Partitions");
    for (const name of profiles.keys()) {
      const root = path.join(partitionRoot, name);
      // Preserve an explicit empty profile too: in replace mode it means that
      // the selected destination profile should become empty, not stay stale.
      const collected = collectProfileFiles(root, {
        maxFileBytes: ctx.MAX_BACKUP_FILE_BYTES,
        maxTotalBytes: Math.max(0, ctx.MAX_BACKUP_SESSION_BYTES - totalSessionBytes)
      });
      totalSessionBytes += collected.totalBytes;
      partitions.push({ name, totalBytes: collected.totalBytes, files: collected.files });
    }
  }

  const totalFileCount = partitions.reduce((sum, partition) => sum + partition.files.length, 0);
  return {
    format: "PSB-BACKUP",
    version: 3,
    exportedAt: new Date().toISOString(),
    selection: {
      includeGroups, includeTabs, includeAccounts, includePasswords, includeSettings, includeSessionData, includePasswordVault, includeLibrary,
      groupIds: exportedGroups.map(group => group.id),
      tabIds: exportedGroups.flatMap(group => (group.tabs || []).map(tab => tab.id)),
      accountIds: portableAccounts.map(account => account.id)
    },
    manifest: {
      partitionCount: partitions.length,
      fileCount: totalFileCount,
      totalSessionBytes,
      partitions: partitions.map(partition => ({ name: partition.name, fileCount: partition.files.length, totalBytes: partition.totalBytes }))
    },
    state: exportedState,
    accounts: portableAccounts,
    passwordVault,
    library,
    partitions
  };
};

ctx.createBackupArchive = async function createBackupArchive(destinationPath, password, selection) {
  const payload = await ctx.buildBackupPayload(selection);

  const directory = path.dirname(destinationPath);
  fs.mkdirSync(directory, { recursive: true });
  const suffix = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const temporaryBackup = `${destinationPath}.tmp-${suffix}`;
  const previousBackup = `${destinationPath}.previous`;
  try {
    // Recover an interrupted previous run before creating a new archive.
    if (!fs.existsSync(destinationPath) && fs.existsSync(previousBackup)) {
      fs.renameSync(previousBackup, destinationPath);
    } else if (fs.existsSync(destinationPath) && fs.existsSync(previousBackup)) {
      fs.rmSync(previousBackup, { force: true });
    }
    const destinationName = path.basename(destinationPath);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.startsWith(`${destinationName}.tmp-`)) {
        fs.rmSync(path.join(directory, entry.name), { force: true });
      }
    }
    await writeBackupFile(temporaryBackup, serializeBackup(payload), password);
    if (fs.statSync(temporaryBackup).size > ctx.MAX_BACKUP_ARCHIVE_BYTES) {
      throw new Error("Размер подготовленного архива превышает 850 МБ. Архив не сохранён; уменьши состав выбранных данных.");
    }

    // Verify the exact bytes that reached disk before replacing an older backup.
    const writtenArchive = fs.readFileSync(temporaryBackup);
    const verified = await ctx.decodeAndValidateBackup(writtenArchive, password);
    if (verified.restoredState.groups.length !== payload.state.groups.length || verified.partitions.length !== payload.partitions.length) {
      throw new Error("Проверка резервной копии не подтвердила состав архива.");
    }

    fs.rmSync(previousBackup, { force: true });
    if (fs.existsSync(destinationPath)) fs.renameSync(destinationPath, previousBackup);
    fs.renameSync(temporaryBackup, destinationPath);
    fs.rmSync(previousBackup, { force: true });
    return { filePath: destinationPath, groupCount: payload.state.groups.length, partitionCount: payload.partitions.length };
  } catch (error) {
    try { fs.rmSync(temporaryBackup, { force: true }); } catch {}
    if (!fs.existsSync(destinationPath) && fs.existsSync(previousBackup)) {
      try { fs.renameSync(previousBackup, destinationPath); } catch {}
    }
    throw error;
  }
};

ctx.decodeAndValidateBackup = async function decodeAndValidateBackup(buffer, password) {
  const decodedBytes = await decryptBackupEnvelope(buffer, password, { maxOutputLength: 1100 * 1024 * 1024 });
  let decoded;
  try { decoded = parseBackup(decodedBytes); }
  catch { throw new Error("Архив повреждён или содержит некорректные данные."); }
  if (decoded.format !== "PSB-BACKUP" || ![1, 2, 3].includes(decoded.version) || !Array.isArray(decoded.state?.groups) || !Array.isArray(decoded.accounts) || !Array.isArray(decoded.partitions)) throw new Error("Структура резервной копии не поддерживается.");
  if (decoded.passwordVault != null) ctx.passwordVaultValidateEnvelope(decoded.passwordVault);
  let library = null;
  if (decoded.library != null) {
    try { library = normalizeLibraryData(decoded.library); }
    catch (error) { throw new Error(`В архиве содержатся некорректные закладки или история: ${error.message}`); }
  }
  if (decoded.state.groups.length > 500 || decoded.partitions.length > 500 || decoded.accounts.length > 10000) throw new Error("В архиве превышено допустимое количество записей.");
  const tabIds = new Set(), groupIds = new Set();
  for (const group of decoded.state.groups) {
    if (!group || !/^group_[a-z0-9_-]+$/i.test(group.id || "") || groupIds.has(group.id) || !Array.isArray(group.tabs) || group.tabs.length > 1000) throw new Error("Некорректная структура группы.");
    groupIds.add(group.id);
    try {
      ctx.normalizeUrl(group.url);
      if (group.homeUrl) ctx.normalizeUrl(group.homeUrl);
      if (group.newTabUrl) ctx.normalizeUrl(group.newTabUrl);
    } catch { throw new Error("В архиве обнаружен некорректный адрес группы или её стартовой страницы."); }
    for (const tab of group.tabs) {
      if (!tab || !/^tab_[a-z0-9_-]+$/i.test(tab.id || "") || tabIds.has(tab.id)) throw new Error("Некорректный или повторяющийся идентификатор вкладки.");
      tabIds.add(tab.id);
      try {
        if (!(group.type === "normal-browser" && tab.url === "about:blank")) ctx.normalizeUrl(tab.url);
        if (tab.currentUrl && !(group.type === "normal-browser" && tab.currentUrl === "about:blank")) ctx.normalizeUrl(tab.currentUrl);
      } catch { throw new Error("В архиве обнаружен некорректный адрес вкладки."); }
    }
  }
  const accountIds = new Set();
  const restoredAccounts = [];
  const accountPasswords = new Map();
  for (const item of decoded.accounts) {
    if (!item || !/^account_[a-z0-9_-]+$/i.test(item.id || "") || accountIds.has(item.id) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email || "") || !(typeof item.password === "string" || item.password === null)) throw new Error("В архиве содержатся некорректные данные аккаунта.");
    accountIds.add(item.id);
    if (typeof item.password === "string") accountPasswords.set(item.id, item.password);
    restoredAccounts.push({
      id: item.id,
      email: item.email,
      createdAt: item.createdAt || new Date().toISOString(),
      color: ctx.normalizeColor(item.color)
    });
  }
  for (const group of decoded.state.groups) {
    if (group.accountId && !accountIds.has(group.accountId)) throw new Error("В архиве есть группа со ссылкой на отсутствующий аккаунт.");
    for (const tab of group.tabs) {
      if (tab.accountId && !accountIds.has(tab.accountId)) throw new Error("В архиве есть вкладка со ссылкой на отсутствующий аккаунт.");
    }
  }
  let totalEncodedBytes = 0;
  let totalSessionBytes = 0;
  let totalFileCount = 0;
  const partitionManifest = [];
  const partitionNames = new Set();
  for (const partition of decoded.partitions) {
    const resourceId = String(partition.name || "").slice(4);
    const validPartition = (String(partition.name || "").startsWith("psb_tab_") && tabIds.has(resourceId))
      || (String(partition.name || "").startsWith("psb_group_") && decoded.state.groups.some(group => group.id === resourceId && group.type === "normal-browser"));
    if (!validPartition || partitionNames.has(partition.name) || !Array.isArray(partition.files) || partition.files.length > 100000) throw new Error("Обнаружена недопустимая запись сессии.");
    partitionNames.add(partition.name);
    const seenPaths = new Set();
    let partitionBytes = 0;
    for (const file of partition.files) {
      const filePath = String(file?.path || "");
      const collisionKey = isSafeProfileRelativePath(filePath) ? profilePathCollisionKey(filePath) : null;
      if (!collisionKey || seenPaths.has(collisionKey)) {
        throw new Error("В архиве обнаружен небезопасный или повторяющийся путь.");
      }
      seenPaths.add(collisionKey);
      if (typeof file.data !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.data)) throw new Error("В архиве повреждён файл сессии.");
      const padding = file.data.endsWith("==") ? 2 : (file.data.endsWith("=") ? 1 : 0);
      const decodedSize = file.data.length / 4 * 3 - padding;
      if (decodedSize > ctx.MAX_BACKUP_FILE_BYTES) throw new Error("Один из файлов сессии превышает лимит 600 МБ.");
      const fileBytes = Buffer.from(file.data, "base64");
      if (decoded.version >= 3) {
        if (!Number.isInteger(file.size) || file.size !== decodedSize || !/^[a-f0-9]{64}$/i.test(file.sha256 || "")) {
          throw new Error("В архиве отсутствуют данные проверки целостности файла сессии.");
        }
        const actualHash = crypto.createHash("sha256").update(fileBytes).digest("hex");
        if (actualHash !== file.sha256.toLowerCase()) throw new Error(`Контрольная сумма файла «${filePath}» не совпадает.`);
      }
      partitionBytes += decodedSize;
      totalSessionBytes += decodedSize;
      totalFileCount += 1;
      totalEncodedBytes += file.data.length;
      if (totalSessionBytes > ctx.MAX_BACKUP_SESSION_BYTES || totalEncodedBytes > 850 * 1024 * 1024) {
        throw new Error("Общий размер данных сессий превышает допустимый лимит 600 МБ.");
      }
    }
    partitionManifest.push({ name: partition.name, fileCount: partition.files.length, totalBytes: partitionBytes });
  }
  if (decoded.version >= 3) {
    const manifest = decoded.manifest;
    if (!manifest || manifest.partitionCount !== decoded.partitions.length || manifest.fileCount !== totalFileCount || manifest.totalSessionBytes !== totalSessionBytes || !Array.isArray(manifest.partitions)) {
      throw new Error("Манифест резервной копии не совпадает с содержимым архива.");
    }
    const declared = new Map(manifest.partitions.map(item => [item?.name, item]));
    if (declared.size !== partitionManifest.length || partitionManifest.some(item => {
      const expected = declared.get(item.name);
      return !expected || expected.fileCount !== item.fileCount || expected.totalBytes !== item.totalBytes;
    })) throw new Error("Состав файлов в манифесте резервной копии не совпадает с архивом.");
  }
  const permissionKeys = decoded.state.groups.length
    ? ctx.persistentPermissionSessionKeys(decoded.state.groups)
    : new Set(Object.keys(decoded.state.permissions || {}).filter(key => /^psb_(?:group|tab)_[a-z0-9_-]+$/i.test(key)));
  const restoredState = {
    ...decoded.state,
    activeGroupId: groupIds.has(decoded.state.activeGroupId) ? decoded.state.activeGroupId : (decoded.state.groups[0]?.id || null),
    activeTabId: tabIds.has(decoded.state.activeTabId) ? decoded.state.activeTabId : null,
    settings: ctx.normalizeSettings(decoded.state.settings),
    permissions: normalizePermissionRules(decoded.state.permissions, permissionKeys)
  };
  return { restoredState, restoredAccounts, accountPasswords, partitions: decoded.partitions, passwordVault: decoded.passwordVault || null, library };
};

ctx.backupConflictMode = function backupConflictMode(selection = {}) {
  return ["merge", "replace", "keep", "copy"].includes(selection.conflictMode) ? selection.conflictMode : "merge";
};

ctx.cloneJson = function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
};

ctx.askPassword = async function askPassword(title, message) {
  const result = await ctx.showInternalDialog({ title, message,
    fields: [{ name: "password", label: "Пароль файла (минимум 8 символов)", type: "password", required: true }],
    buttons: [{ label: "Отмена", value: null }, { label: "Продолжить", value: "ok", primary: true }] });
  if (result?.password && result.password.length < 8) { await ctx.notify(title, "Пароль слишком короткий."); return null; }
  return result?.password || null;
};

ctx.cancelScheduledBackupRestart = function cancelScheduledBackupRestart(error) {
  const pendingPath = ctx.backupRestartMode === "export" ? ctx.PENDING_BACKUP_EXPORT_FILE : ctx.PENDING_BACKUP_IMPORT_FILE;
  try { fs.rmSync(pendingPath, { force: true }); } catch {}
  ctx.backupRestartMode = null;
  ctx.backupActionInProgress = false;
  ctx.finalizingQuit = false;
  ctx.isQuitting = false;
  const english = ctx.state.settings?.language === "en";
  const message = english
    ? `Backup operation was cancelled. The browser remains open and no restart was performed. Reason: ${error.message}`
    : `Операция резервного копирования отменена. Браузер остаётся открытым, перезапуск не выполнен. Причина: ${error.message}`;
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.show();
    ctx.mainWindow.webContents.send("app:toast", message);
  }
  console.error(`[PSB backup restart] ${message}`);
};
};

module.exports.register = ctx => {
ipcMain.handle("backup:inventory", event => {
  ctx.assertTrustedSender(event);
  return {
    groups: ctx.state.groups.map(group => ({
      id: group.id,
      name: group.name || group.domain || group.url,
      type: group.type || "isolated",
      tabs: (group.tabs || []).filter(tab => !tab.anonymous).map(tab => ({ id: tab.id, name: tab.name || tab.pageTitle || tab.currentUrl || tab.url }))
    })),
    accounts: ctx.accounts.map(account => ({ id: account.id, email: account.email })),
    passwordVaultConfigured: Boolean(ctx.passwordVaultStatus?.().configured),
    library: { historyCount: ctx.getLibrary().history.length, bookmarkCount: ctx.getLibrary().bookmarks.length }
  };
});
};

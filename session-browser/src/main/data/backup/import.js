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
const { createLibrary, parseBookmarkFile, createBookmarkHtml, mergeLibraryData } = require("../library-store");
const { collectCookies, applyCookies } = require("../../sessions/cookie-transfer");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
} = require("../../core/persistence");
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("../../core/security");
const { preparePartitionImport, recoverPartitionImport } = require("../../sessions/partition-transaction");
const { collectProfileFiles, shouldImportPartitionProfile, isSafeProfileRelativePath, profilePathCollisionKey, readVerifiedArchive, DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_TOTAL_BYTES } = require("./utils");
const { encryptBackupEnvelope, decryptBackupEnvelope } = require("./crypto");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.restoreActiveSurfaceFocus = function restoreActiveSurfaceFocus() {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || !ctx.mainWindow.isFocused()) return;
  const activeView = !ctx.appPageVisible && ctx.state.activeTabId ? ctx.views.get(ctx.state.activeTabId) : null;
  const contents = ctx.getLiveWebContents(activeView);
  if (contents && ctx.mainWindow.contentView.children.includes(activeView)) {
    contents.focus();
  } else {
    ctx.mainWindow.webContents.focus();
  }
};

ctx.applyPendingBackupExport = async function applyPendingBackupExport() {
  if (!fs.existsSync(ctx.PENDING_BACKUP_EXPORT_FILE)) return;
  try {
    if (fs.existsSync(ctx.PENDING_BACKUP_IMPORT_FILE)) throw new Error("Одновременно подготовлены экспорт и импорт. Автоматическая операция остановлена для защиты данных.");
    const pending = JSON.parse(fs.readFileSync(ctx.PENDING_BACKUP_EXPORT_FILE, "utf8"));
    if (pending?.version !== 1 || typeof pending.destinationPath !== "string" || typeof pending.encryptedPassword !== "string" || !pending.selection || typeof pending.selection !== "object") {
      throw new Error("Задание экспорта повреждено или имеет неподдерживаемый формат.");
    }
    const destinationPath = path.resolve(pending.destinationPath);
    const protectedPaths = [ctx.STATE_FILE, ctx.ACCOUNTS_FILE, ctx.PENDING_BACKUP_EXPORT_FILE, ctx.PENDING_BACKUP_IMPORT_FILE].map(value => path.resolve(value).toLowerCase());
    const protectedRoots = [ctx.STATE_DIR, path.join(app.getPath("sessionData"), "Partitions")].map(value => `${path.resolve(value).toLowerCase()}${path.sep.toLowerCase()}`);
    if (protectedPaths.includes(destinationPath.toLowerCase()) || protectedRoots.some(root => destinationPath.toLowerCase().startsWith(root))) {
      throw new Error("Нельзя сохранять резервную копию внутри служебных файлов или папок профиля браузера. Выбери другое место.");
    }
    const password = await ctx.decryptProtectedString(pending.encryptedPassword);
    const result = await ctx.createBackupArchive(destinationPath, password, pending.selection);
    fs.rmSync(ctx.PENDING_BACKUP_EXPORT_FILE, { force: true });
    ctx.pendingStartupNotices.push(`Резервная копия создана: ${path.basename(result.filePath)}.`);
    if (pending.shutdownWarnings?.length) {
      ctx.pendingStartupNotices.push(`Предупреждение при завершении предыдущего процесса: ${pending.shutdownWarnings.join("; ")}`);
    }
  } catch (error) {
    const failedPath = `${ctx.PENDING_BACKUP_EXPORT_FILE}.failed`;
    try { fs.rmSync(failedPath, { force: true }); fs.renameSync(ctx.PENDING_BACKUP_EXPORT_FILE, failedPath); } catch {}
    ctx.pendingStartupNotices.push(`Не удалось создать резервную копию. Исходные данные не удалены. Причина: ${error.message}`);
    ctx.logError("backup-export", error);
    console.error(`[PSB backup export] ${error.stack || error.message}`);
  }
};

ctx.importSelectedIds = function importSelectedIds(selection, fieldName, fallback) {
  return new Set(Array.isArray(selection[fieldName])
    ? selection[fieldName].filter(value => typeof value === "string")
    : fallback);
};

ctx.applyDecodedBackup = async function applyDecodedBackup(decoded, selection = {}) {
  ctx.ensureStorageWritable();
  const includeGroups = selection.includeGroups === true;
  const includeTabs = includeGroups && selection.includeTabs !== false;
  const includeAccounts = selection.includeAccounts === true;
  const includePasswords = includeAccounts && selection.includePasswords === true;
  const includeSettings = selection.includeSettings === true;
  const includeSessionData = selection.includeSessionData === true && includeGroups && includeTabs;
  const includeLibrary = selection.includeLibrary === true && Boolean(decoded.library);
  const conflictMode = ctx.backupConflictMode(selection);
  const libraryStore = includeLibrary ? ctx.getLibrary() : null;
  const currentLibrary = !includeLibrary ? null
    : (conflictMode === "replace" ? { history: [], bookmarks: [] } : libraryStore.snapshot());
  const nextLibrary = includeLibrary
    ? mergeLibraryData(currentLibrary, decoded.library, conflictMode === "replace")
    : null;
  const includePasswordVault = selection.includePasswordVault === true && Boolean(decoded.passwordVault);
  const existingPasswordVault = includePasswordVault ? ctx.passwordVaultReadEnvelope() : null;
  const replacePasswordVault = includePasswordVault && (!existingPasswordVault || conflictMode === "replace");
  const currentState = ctx.cloneJson(ctx.state);
  const currentAccounts = ctx.accounts.slice();
  const sourceGroups = includeGroups ? decoded.restoredState.groups : [];
  const sourceGroupIds = ctx.importSelectedIds(selection, "groupIds", sourceGroups.map(group => group.id));
  const sourceTabIds = ctx.importSelectedIds(selection, "tabIds", sourceGroups.flatMap(group => group.tabs.map(tab => tab.id)));
  const sourceAccountIds = ctx.importSelectedIds(selection, "accountIds", decoded.restoredAccounts.map(account => account.id));

  // Resolve account identity first so every imported group/tab can be remapped safely.
  const accountIdMap = new Map();
  let nextAccounts = currentAccounts.slice();
  const findAccountConflict = source => nextAccounts.find(item => item.id === source.id)
    || nextAccounts.find(item => item.email.toLocaleLowerCase() === source.email.toLocaleLowerCase());
  for (const source of decoded.restoredAccounts) {
    const existing = findAccountConflict(source);
    if (!sourceAccountIds.has(source.id) || !includeAccounts) {
      accountIdMap.set(source.id, existing?.id || null);
      continue;
    }
    const archivePassword = decoded.accountPasswords?.get(source.id);
    const importedSource = {
      ...source,
      encryptedPassword: includePasswords && typeof archivePassword === "string" ? await ctx.encryptPassword(archivePassword) : null,
      hasPassword: includePasswords && typeof archivePassword === "string"
    };
    if (!existing) {
      nextAccounts.push(importedAccountCredentials(importedSource, includePasswords));
      accountIdMap.set(source.id, source.id);
      continue;
    }
    if (conflictMode === "copy") {
      const copiedId = ctx.makeId("account");
      nextAccounts.push({ ...importedAccountCredentials(importedSource, includePasswords), id: copiedId });
      accountIdMap.set(source.id, copiedId);
      continue;
    }
    accountIdMap.set(source.id, existing.id);
    if (conflictMode === "keep") continue;
    const merged = {
      ...existing,
      email: source.email,
      color: source.color,
      createdAt: source.createdAt || existing.createdAt
    };
    if (includePasswords) {
      // In merge mode, a password-less archive must not erase a local password.
      // In replace mode, the explicit password checkbox means null is also a value:
      // it clears a password when the archive intentionally contains none.
      if (importedSource.encryptedPassword || conflictMode === "replace") {
        merged.encryptedPassword = importedSource.encryptedPassword || null;
        merged.hasPassword = Boolean(importedSource.encryptedPassword) && importedSource.hasPassword !== false;
      }
    }
    nextAccounts = nextAccounts.map(item => item.id === existing.id ? merged : item);
  }

  const groupIdMap = new Map();
  const tabIdMap = new Map();
  const skippedGroups = new Set();
  const partitionMap = new Map();
  let partitionTransaction = { rollback() {}, finalize() {} };
  const nextState = ctx.cloneJson(currentState);
  const groupPlans = [];

  for (const sourceGroup of sourceGroups) {
    if (!sourceGroupIds.has(sourceGroup.id)) continue;
    const existingGroup = nextState.groups.find(group => group.id === sourceGroup.id);
    let targetGroupId = sourceGroup.id;
    if (existingGroup && conflictMode === "copy") targetGroupId = ctx.makeId("group");
    if (existingGroup && conflictMode === "keep") {
      groupIdMap.set(sourceGroup.id, existingGroup.id);
      skippedGroups.add(sourceGroup.id);
      for (const sourceTab of sourceGroup.tabs || []) {
        if (sourceTabIds.has(sourceTab.id)) tabIdMap.set(sourceTab.id, null);
      }
      continue;
    }
    groupIdMap.set(sourceGroup.id, targetGroupId);
    const targetGroupExisting = nextState.groups.find(group => group.id === targetGroupId) || null;
    const tabPlans = [];
    if (includeTabs) {
      for (const sourceTab of sourceGroup.tabs || []) {
        if (!sourceTabIds.has(sourceTab.id)) continue;
        let targetTabId = sourceTab.id;
        const tabConflict = ctx.findTab(targetTabId);
        if (conflictMode === "copy" && tabConflict && !(existingGroup && conflictMode === "copy")) targetTabId = ctx.makeId("tab");
        if (existingGroup && conflictMode === "copy") targetTabId = ctx.makeId("tab");
        if (tabConflict && conflictMode === "keep") {
          tabIdMap.set(sourceTab.id, null);
          tabPlans.push({ source: sourceTab, targetId: null, skip: true });
          continue;
        }
        tabIdMap.set(sourceTab.id, targetTabId);
        tabPlans.push({ source: sourceTab, targetId: targetTabId, skip: false });
      }
    }
    groupPlans.push({ source: sourceGroup, targetId: targetGroupId, existing: targetGroupExisting, tabPlans, mode: existingGroup ? conflictMode : "new" });
  }

  // Apply groups and tabs. A merge keeps local items absent from the archive; replace only replaces selected group contents.
  for (const plan of groupPlans) {
    const source = plan.source;
    const targetExistingGroup = nextState.groups.find(group => group.id === plan.targetId) || null;
    const preserveGroupAccount = Boolean(targetExistingGroup) && (
      !includeAccounts || (source.accountId && !sourceAccountIds.has(source.accountId)) || (conflictMode === "merge" && !source.accountId)
    );
    const mappedGroupAccount = source.accountId ? (accountIdMap.get(source.accountId) || null) : null;
    const accountId = mappedGroupAccount || (preserveGroupAccount ? (targetExistingGroup.accountId || null) : null);
    const sourceTabs = [];
    for (const tabPlan of plan.tabPlans) {
      if (tabPlan.skip) continue;
      const sourceTab = tabPlan.source;
      const existingTab = targetExistingGroup?.tabs?.find(tab => tab.id === sourceTab.id)
        || ctx.findTab(sourceTab.id)?.tab
        || null;
      const preserveTabAccount = Boolean(existingTab) && (
        !includeAccounts || (sourceTab.accountId && !sourceAccountIds.has(sourceTab.accountId)) || (conflictMode === "merge" && !sourceTab.accountId)
      );
      const mappedTabAccount = sourceTab.accountId ? (accountIdMap.get(sourceTab.accountId) || null) : null;
      const remappedAccountId = mappedTabAccount || (preserveTabAccount ? (existingTab.accountId || null) : null);
      const resolvedAccount = remappedAccountId ? nextAccounts.find(item => item.id === remappedAccountId) : null;
      const incomingTab = {
        ...sourceTab,
        id: tabPlan.targetId,
        accountId: remappedAccountId,
        email: resolvedAccount?.email || (preserveTabAccount ? (existingTab.email || "") : (sourceTab.email || "")),
        anonymous: false,
        isOpen: false
      };
      sourceTabs.push(incomingTab);
    }
    const incomingGroup = {
      ...source,
      id: plan.targetId,
      accountId,
      tabs: sourceTabs
    };
    for (const incomingTab of sourceTabs) {
      for (const otherGroup of nextState.groups) {
        if (otherGroup.id !== plan.targetId) otherGroup.tabs = (otherGroup.tabs || []).filter(tab => tab.id !== incomingTab.id);
      }
    }
    const index = nextState.groups.findIndex(group => group.id === plan.targetId);
    if (index < 0) {
      if (!includeTabs) incomingGroup.tabs = [];
      nextState.groups.push(incomingGroup);
      continue;
    }
    const localGroup = nextState.groups[index];
    if (plan.mode === "replace") {
      if (includeTabs) {
        const replacedTabs = (localGroup.tabs || []).slice();
        for (const incomingTab of sourceTabs) {
          const existingIndex = replacedTabs.findIndex(tab => tab.id === incomingTab.id);
          if (existingIndex >= 0) replacedTabs[existingIndex] = incomingTab;
          else replacedTabs.push(incomingTab);
        }
        incomingGroup.tabs = replacedTabs;
      } else incomingGroup.tabs = localGroup.tabs || [];
      nextState.groups[index] = incomingGroup;
    } else {
      const mergedGroup = { ...localGroup, ...incomingGroup };
      if (!includeTabs) mergedGroup.tabs = localGroup.tabs || [];
      else {
        const mergedTabs = (localGroup.tabs || []).slice();
        for (const incomingTab of sourceTabs) {
          const existingIndex = mergedTabs.findIndex(tab => tab.id === incomingTab.id);
          if (existingIndex >= 0) mergedTabs[existingIndex] = { ...mergedTabs[existingIndex], ...incomingTab };
          else {
            // Tab IDs are global. When a tab was moved between groups in the source snapshot,
            // remove its old reference before attaching it to this group.
            for (const otherGroup of nextState.groups) {
              if (otherGroup.id !== plan.targetId) otherGroup.tabs = (otherGroup.tabs || []).filter(tab => tab.id !== incomingTab.id);
            }
            mergedTabs.push(incomingTab);
          }
        }
        mergedGroup.tabs = mergedTabs;
      }
      nextState.groups[index] = mergedGroup;
    }
  }

  // Imports with a subset of accounts must not leave dangling references.
  const availableAccounts = new Set(nextAccounts.map(account => account.id));
  for (const group of nextState.groups) {
    if (group.accountId && !availableAccounts.has(group.accountId)) group.accountId = null;
    for (const tab of group.tabs || []) {
      if (tab.accountId && !availableAccounts.has(tab.accountId)) { tab.accountId = null; tab.email = ""; }
    }
  }

  if (includeSettings) {
    const importedSettings = ctx.normalizeSettings(decoded.restoredState.settings);
    importedSettings.startTiles = (importedSettings.startTiles || []).map(tile => ({
      ...tile,
      id: tile.type === "group"
        ? (groupIdMap.get(tile.id) || tile.id)
        : (tabIdMap.get(tile.id) || tile.id)
    }));
    importedSettings.startTileOrder = (importedSettings.startTileOrder || []).map(key => {
      const separator = key.indexOf(":");
      if (separator < 0) return key;
      const type = key.slice(0, separator);
      const sourceId = key.slice(separator + 1);
      if (type === "group") return `group:${groupIdMap.get(sourceId) || sourceId}`;
      if (type === "tab") return `tab:${tabIdMap.get(sourceId) || sourceId}`;
      return key;
    });

    if (conflictMode === "merge") {
      const tileMap = new Map((currentState.settings?.startTiles || []).map(tile => [`${tile.type}:${tile.id}`, tile]));
      for (const tile of importedSettings.startTiles) tileMap.set(`${tile.type}:${tile.id}`, tile);
      const order = [...(currentState.settings?.startTileOrder || []), ...importedSettings.startTileOrder];
      nextState.settings = ctx.normalizeSettings({
        ...currentState.settings,
        ...importedSettings,
        startTiles: [...tileMap.values()],
        startTileOrder: [...new Set(order)]
      });
    } else {
      nextState.settings = importedSettings;
    }

    const permissionKeysToReplace = new Set();
    if (includeGroups) {
      for (const sourceGroup of sourceGroups) {
        if (!sourceGroupIds.has(sourceGroup.id) || skippedGroups.has(sourceGroup.id) || !groupIdMap.has(sourceGroup.id)) continue;
        if (sourceGroup.type === "normal-browser") {
          permissionKeysToReplace.add(`psb_${groupIdMap.get(sourceGroup.id)}`);
        } else {
          for (const sourceTab of sourceGroup.tabs || []) {
            if (!sourceTabIds.has(sourceTab.id)) continue;
            const mappedTabId = tabIdMap.get(sourceTab.id);
            if (mappedTabId) permissionKeysToReplace.add(`psb_${mappedTabId}`);
          }
        }
      }
    }

    const importedPermissions = {};
    for (const [sourceKey, origins] of Object.entries(decoded.restoredState.permissions || {})) {
      let destinationKey = null;
      if (sourceKey.startsWith("psb_group_")) {
        const sourceId = sourceKey.slice("psb_".length);
        if (groupIdMap.has(sourceId)) {
          if (!skippedGroups.has(sourceId)) destinationKey = `psb_${groupIdMap.get(sourceId)}`;
        } else if (!includeGroups && currentState.groups.some(group => group.id === sourceId)) {
          destinationKey = `psb_${sourceId}`;
          permissionKeysToReplace.add(destinationKey);
        }
      } else if (sourceKey.startsWith("psb_tab_")) {
        const sourceId = sourceKey.slice("psb_".length);
        if (tabIdMap.has(sourceId)) {
          if (tabIdMap.get(sourceId)) destinationKey = `psb_${tabIdMap.get(sourceId)}`;
        } else if (!includeGroups && currentState.groups.some(group => group.tabs?.some(tab => tab.id === sourceId))) {
          destinationKey = `psb_${sourceId}`;
          permissionKeysToReplace.add(destinationKey);
        }
      }
      if (!destinationKey) continue;
      if (conflictMode === "replace") {
        importedPermissions[destinationKey] = origins;
      } else {
        const mergedOrigins = { ...(currentState.permissions?.[destinationKey] || {}) };
        for (const [origin, rules] of Object.entries(origins || {})) {
          mergedOrigins[origin] = { ...(mergedOrigins[origin] || {}), ...(rules || {}) };
        }
        importedPermissions[destinationKey] = mergedOrigins;
      }
    }

    if (conflictMode === "replace") {
      for (const key of permissionKeysToReplace) delete nextState.permissions[key];
    }
    nextState.permissions = { ...(nextState.permissions || {}), ...importedPermissions };

    const validGroups = new Set(nextState.groups.map(group => group.id));
    const validTabs = new Set(nextState.groups.flatMap(group => (group.tabs || []).map(tab => tab.id)));
    nextState.settings.startTiles = (nextState.settings.startTiles || []).filter(tile =>
      tile.type === "group" ? validGroups.has(tile.id) : validTabs.has(tile.id)
    );
  }

  if (includeSessionData) {
    const availableArchiveProfiles = new Set(decoded.partitions.map(partition => partition.name));
    const partitionRoot = path.join(app.getPath("sessionData"), "Partitions");
    for (const sourceGroup of sourceGroups) {
      if (!sourceGroupIds.has(sourceGroup.id) || skippedGroups.has(sourceGroup.id) || !groupIdMap.has(sourceGroup.id)) continue;
      const selectedTabs = (sourceGroup.tabs || []).filter(tab => sourceTabIds.has(tab.id) && tabIdMap.get(tab.id));
      if (!selectedTabs.length) continue;
      if (sourceGroup.type === "normal-browser") {
        const sourceName = `psb_${sourceGroup.id}`;
        const destinationName = `psb_${groupIdMap.get(sourceGroup.id)}`;
        const destinationRecordExists = currentState.groups.some(group => group.id === groupIdMap.get(sourceGroup.id) && group.type === "normal-browser");
        const destinationProfileExists = destinationRecordExists && fs.existsSync(path.join(partitionRoot, destinationName));
        if (availableArchiveProfiles.has(sourceName) && shouldImportPartitionProfile(conflictMode, destinationProfileExists)) {
          partitionMap.set(sourceName, destinationName);
        }
      } else {
        for (const sourceTab of selectedTabs) {
          const sourceName = `psb_${sourceTab.id}`;
          const destinationName = `psb_${tabIdMap.get(sourceTab.id)}`;
          const destinationRecordExists = currentState.groups.some(group => group.tabs?.some(tab => tab.id === tabIdMap.get(sourceTab.id)));
          const destinationProfileExists = destinationRecordExists && fs.existsSync(path.join(partitionRoot, destinationName));
          if (availableArchiveProfiles.has(sourceName) && shouldImportPartitionProfile(conflictMode, destinationProfileExists)) {
            partitionMap.set(sourceName, destinationName);
          }
        }
      }
    }
  }

  const importedActiveGroupId = decoded.restoredState.activeGroupId;
  nextState.activeGroupId = groupIdMap.has(importedActiveGroupId) && !skippedGroups.has(importedActiveGroupId)
    ? groupIdMap.get(importedActiveGroupId)
    : (nextState.groups.some(group => group.id === currentState.activeGroupId) ? currentState.activeGroupId : (nextState.groups[0]?.id || null));
  const mappedActiveTab = tabIdMap.get(decoded.restoredState.activeTabId) || decoded.restoredState.activeTabId;
  nextState.activeTabId = nextState.groups.some(group => group.tabs?.some(tab => tab.id === mappedActiveTab))
    ? mappedActiveTab
    : (nextState.groups.some(group => group.tabs?.some(tab => tab.id === currentState.activeTabId)) ? currentState.activeTabId : null);

  const persistedNextState = ctx.createPersistedStateSnapshot(nextState);
  const sessionImportTransactionId = includeSessionData && partitionMap.size > 0
    ? crypto.randomBytes(16).toString("hex")
    : null;
  if (sessionImportTransactionId) {
    // This nonce makes the profile transaction's commit observable even when
    // imported JSON happens to be byte-for-byte identical to the local JSON.
    persistedNextState.__psbSessionImportTransactionId = sessionImportTransactionId;
  }
  const stateJson = JSON.stringify(persistedNextState, null, 2);
  const accountsJson = JSON.stringify({ version: 1, accounts: nextAccounts }, null, 2);

  // Stage Chromium profile replacements under a durable journal. The unique
  // nonce in the state snapshot lets startup distinguish a completed JSON
  // commit from a crash even if the imported records otherwise equal local data.
  if (includeSessionData && partitionMap.size > 0) {
    partitionTransaction = preparePartitionImport({
      markerPath: ctx.SESSION_IMPORT_TRANSACTION_FILE,
      sessionDataRoot: app.getPath("sessionData"),
      partitions: decoded.partitions,
      partitionMap,
      transactionId: sessionImportTransactionId,
      stateData: stateJson,
      accountsData: accountsJson
    });
  }

  const profileRecords = [
    { path: ctx.STATE_FILE, data: stateJson },
    { path: ctx.ACCOUNTS_FILE, data: accountsJson }
  ];
  if (replacePasswordVault) {
    profileRecords.push({
      path: ctx.passwordVaultPath(),
      data: JSON.stringify(decoded.passwordVault, null, 2)
    });
  }
  let previousLibraryBytes = null;
  let hadLibraryFile = false;
  let libraryWritten = false;
  try {
    if (includeLibrary) {
      hadLibraryFile = fs.existsSync(ctx.LIBRARY_FILE);
      if (hadLibraryFile) previousLibraryBytes = fs.readFileSync(ctx.LIBRARY_FILE);
      atomicWriteFileSync(ctx.LIBRARY_FILE, JSON.stringify(nextLibrary), { mode: 0o600 });
      libraryWritten = true;
    }
    // The pending import marker stays in place until the entire operation succeeds.
    // If the process exits between the library write and profile commit, startup retries
    // the import; both merge and replace are idempotent for the same archive.
    commitJsonPairTransaction(ctx.PROFILE_TRANSACTION_FILE, profileRecords);
  } catch (error) {
    let rollbackError = null;
    if (libraryWritten) {
      try {
        if (hadLibraryFile) atomicWriteFileSync(ctx.LIBRARY_FILE, previousLibraryBytes, { mode: 0o600, backup: false });
        else fs.rmSync(ctx.LIBRARY_FILE, { force: true });
      } catch (failure) { rollbackError = failure; }
    }
    try { partitionTransaction.rollback(); }
    catch (failure) { rollbackError ||= failure; }
    if (rollbackError) throw new Error(`${error.message}; откат библиотеки или профилей тоже не удался: ${rollbackError.message}`);
    throw error;
  }
  if (includeLibrary) libraryStore.replaceData(nextLibrary, { persist: false });
  if (replacePasswordVault) ctx.passwordVaultLock();
  ctx.state = nextState;
  ctx.accounts = nextAccounts;
  partitionTransaction.finalize();
};

ctx.applyPendingBackupImport = async function applyPendingBackupImport() {
  const pendingPath = ctx.PENDING_BACKUP_IMPORT_FILE;
  if (!fs.existsSync(pendingPath)) return;
  try {
    if (fs.existsSync(ctx.PENDING_BACKUP_EXPORT_FILE)) throw new Error("Одновременно подготовлены экспорт и импорт. Автоматическая операция остановлена для защиты данных.");
    const pending = JSON.parse(fs.readFileSync(pendingPath, "utf8"));
    if (pending?.version !== 1 || typeof pending.encryptedPassword !== "string" || !pending.selection
      || !(typeof pending.archivePath === "string" || typeof pending.archiveBase64 === "string")) {
      throw new Error("Задание импорта повреждено или имеет неподдерживаемый формат.");
    }
    ctx.loadState();
    ctx.loadAccounts();
    const password = await ctx.decryptProtectedString(pending.encryptedPassword);
    const archive = typeof pending.archivePath === "string"
      ? readVerifiedArchive(pending.archivePath, {
          maxBytes: ctx.MAX_BACKUP_ARCHIVE_BYTES,
          expectedSize: pending.archiveSize,
          expectedSha256: pending.archiveSha256
        }).data
      : Buffer.from(pending.archiveBase64, "base64");
    if (archive.length > ctx.MAX_BACKUP_ARCHIVE_BYTES) throw new Error("Размер резервной копии превышает допустимый лимит 850 МБ.");
    const decoded = await ctx.decodeAndValidateBackup(archive, password);
    await ctx.applyDecodedBackup(decoded, pending.selection || {});
    fs.rmSync(pendingPath, { force: true });
    ctx.pendingStartupNotices.push("Импорт завершён. Выбранные данные восстановлены.");
  } catch (error) {
    console.error(`[PSB backup restore] Restore could not be completed: ${error.stack || error.message}`);
    const failedPath = `${pendingPath}.failed`;
    try { fs.rmSync(failedPath, { force: true }); fs.renameSync(pendingPath, failedPath); } catch {}
    ctx.pendingStartupNotices.push(`Не удалось завершить импорт. Предыдущие данные сохранены или восстановлены. Причина: ${error.message}`);
  }
};
};

module.exports.register = ctx => {
ipcMain.handle("backup:import", async event => {
  ctx.assertTrustedSender(event);
  if (ctx.backupActionInProgress || ctx.backupRestartMode) throw new Error("Операция резервного копирования уже выполняется.");
  ctx.backupActionInProgress = true;
  let scheduled = false;
  try {
    const english = ctx.state.settings?.language === "en";
    if (fs.existsSync(ctx.PENDING_BACKUP_EXPORT_FILE) || fs.existsSync(ctx.PENDING_BACKUP_IMPORT_FILE)) {
      throw new Error("Найдена незавершённая операция резервного копирования. Перезапусти приложение и проверь её результат.");
    }
    const choice = await dialog.showOpenDialog(ctx.mainWindow, {
      title: english ? "Import data from backup" : "Импорт данных из резервной копии",
      properties: ["openFile"],
      filters: [{ name: "PSB backup", extensions: ["psbbackup"] }]
    });
    if (choice.canceled || !choice.filePaths[0]) return false;
    const credentials = await ctx.showInternalDialog({
      title: english ? "Decrypt backup" : "Расшифровка резервной копии",
      fields: [{ name: "password", label: english ? "Archive password" : "Пароль архива", type: "password", required: true }],
      buttons: [{ label: english ? "Cancel" : "Отмена", value: null }, { label: english ? "Decrypt" : "Расшифровать", value: "submit", primary: true }]
    });
    if (!credentials?.password) return false;
    const archivePath = path.resolve(choice.filePaths[0]);
    const archiveSnapshot = readVerifiedArchive(archivePath, { maxBytes: ctx.MAX_BACKUP_ARCHIVE_BYTES });
    const archive = archiveSnapshot.data;
    const decoded = await ctx.decodeAndValidateBackup(archive, credentials.password);
    const groups = decoded.restoredState.groups;
    const accountsInArchive = decoded.restoredAccounts;
    const tabCount = groups.reduce((sum, group) => sum + group.tabs.length, 0);
    const hasSharedSessionGroups = groups.some(group => group.type === "normal-browser");
    const fields = [
      { name: "includeGroups", label: english ? "Groups" : "Группы", type: "checkbox", value: groups.length > 0 },
      { name: "includeTabs", label: english ? "Tabs inside selected groups" : "Вкладки внутри выбранных групп", type: "checkbox", value: true },
      { name: "includeAccounts", label: english ? "Accounts" : "Аккаунты", type: "checkbox", value: accountsInArchive.length > 0 },
      { name: "includePasswords", label: english ? "Import saved account passwords" : "Импортировать сохранённые пароли аккаунтов", type: "checkbox", value: false },
      { name: "includeSettings", label: english ? "Browser settings and website permissions" : "Настройки браузера и разрешения сайтов", type: "checkbox", value: true },
      { name: "includeSessionData", label: english ? "Site sign-ins (cookies and profile data)" : "Вход на сайты (cookies и все данные профилей)", type: "checkbox", value: false },
      { name: "includePasswordVault", label: english ? "Password vault (Merge keeps the local vault; Replace replaces it entirely)" : "Менеджер паролей (Объединить сохраняет локальное хранилище; Перезаписать заменяет его целиком)", type: "checkbox", value: Boolean(decoded.passwordVault) },
      { name: "includeLibrary", label: english
        ? `Bookmarks and history (${decoded.library?.bookmarks.length || 0} bookmarks, ${decoded.library?.history.length || 0} history entries)`
        : `Закладки и история (${decoded.library?.bookmarks.length || 0} закладок, ${decoded.library?.history.length || 0} записей)`,
        type: "checkbox", value: Boolean(decoded.library) },
      { name: "conflictMode", label: english ? "How to handle existing data" : "Как поступить с уже существующими данными", type: "select", value: "merge", options: [
        { value: "merge", label: english ? "Merge: keep local data and add/update selected archive records" : "Объединить: сохранить локальные данные и добавить/обновить выбранные записи" },
        { value: "replace", label: english ? "Replace: overwrite matching records with archive data" : "Перезаписать: заменить совпадающие записи данными из архива" }
      ] },
      { type: "heading", label: english ? "Select groups and tabs to import" : "Выбери группы и вкладки для импорта" }
    ];
    for (const group of groups) {
      const groupLabel = group.name || group.domain || group.url || group.id;
      fields.push({ name: `group_${group.id}`, label: `${english ? "Group" : "Группа"}: ${groupLabel} · ${group.tabs.length} ${english ? "tabs" : "вкладок"}${group.type === "normal-browser" ? (english ? " · regular browser" : " · обычный браузер") : ""}`, type: "checkbox", value: true });
      for (const tab of group.tabs) {
        fields.push({ name: `tab_${tab.id}`, label: `${english ? "Tab" : "Вкладка"}: ${tab.name || tab.pageTitle || tab.currentUrl || tab.url}`, type: "checkbox", value: true });
      }
    }
    fields.push({ type: "heading", label: english ? "Select accounts to import" : "Выбери аккаунты для импорта" });
    for (const account of accountsInArchive) {
      fields.push({ name: `account_${account.id}`, label: `${english ? "Account" : "Аккаунт"}: ${account.email}`, type: "checkbox", value: true });
    }
    const selection = await ctx.showInternalDialog({
      title: english ? "Backup contents and import options" : "Состав архива и параметры импорта",
      message: english
        ? `Archive: ${groups.length} groups, ${tabCount} tabs, ${accountsInArchive.length} accounts, ${decoded.partitions.length} Chromium profiles.\n\nMerge keeps local records that are not selected and preserves existing Chromium sessions (including their cookies and site storage); profile data from the archive is applied to new profiles. Replace overwrites matching selected records and replaces selected Chromium profiles when session data is checked. Unselected groups, tabs and accounts remain untouched. Passwords and session data are imported only when explicitly selected. The password vault is preserved in Merge mode and replaced as a whole in Replace mode.${hasSharedSessionGroups ? "\n\nRegular-browser tabs share one Chromium profile. Selecting session data for any selected tab imports/replaces the complete shared profile of that group." : ""}`
        : `В архиве: ${groups.length} групп, ${tabCount} вкладок, ${accountsInArchive.length} аккаунтов, ${decoded.partitions.length} профилей Chromium.\n\n«Объединить» сохраняет локальные записи, которые не выбраны для импорта, и сохраняет существующие браузерные сессии вместе с их Cookies и хранилищами; данные профиля из архива применяются к новым профилям. «Перезаписать» заменяет совпадающие выбранные записи и, если отмечены данные сессий, полностью заменяет выбранные профили Chromium. Неотмеченные группы, вкладки и аккаунты не затрагиваются. Пароли и данные сессий импортируются только при явном выборе. Менеджер паролей сохраняется в режиме «Объединить» и заменяется целиком в режиме «Перезаписать».${hasSharedSessionGroups ? "\n\nВкладки группы «Обычный браузер» используют один профиль Chromium. Импорт данных сессии хотя бы для одной выбранной вкладки затрагивает весь общий профиль этой группы." : ""}`,
      fields,
      buttons: [{ label: english ? "Cancel" : "Отмена", value: null }, { label: english ? "Continue" : "Продолжить", value: "submit", primary: true, danger: true }]
    });
    if (!selection) return false;

    selection.groupIds = groups.filter(group => selection[`group_${group.id}`] === true).map(group => group.id);
    selection.tabIds = groups.flatMap(group => group.tabs.filter(tab => selection[`tab_${tab.id}`] === true).map(tab => tab.id));
    selection.accountIds = accountsInArchive.filter(account => selection[`account_${account.id}`] === true).map(account => account.id);
    selection.includeGroups = selection.includeGroups === true && selection.groupIds.length > 0;
    selection.includeTabs = selection.includeGroups && selection.includeTabs === true;
    selection.includeAccounts = selection.includeAccounts === true && selection.accountIds.length > 0;
    selection.includePasswords = selection.includeAccounts && selection.includePasswords === true;
    selection.includeSettings = selection.includeSettings === true;
    selection.includeSessionData = selection.includeGroups && selection.includeTabs && selection.includeSessionData === true && decoded.partitions.length > 0;
    selection.includePasswordVault = selection.includePasswordVault === true && Boolean(decoded.passwordVault);
    selection.includeLibrary = selection.includeLibrary === true && Boolean(decoded.library);
    selection.conflictMode = selection.conflictMode === "replace" ? "replace" : "merge";
    if (!selection.includeGroups && !selection.includeAccounts && !selection.includeSettings && !selection.includePasswordVault && !selection.includeLibrary) {
      throw new Error("Выбери хотя бы одну категорию данных для импорта.");
    }
    if (selection.includeGroups && selection.groupIds.length === 0) throw new Error("Выбери хотя бы одну группу для импорта.");
    if (selection.includeAccounts && selection.accountIds.length === 0) throw new Error("Выбери хотя бы один аккаунт для импорта.");
    await ctx.ensureSafeStorageAvailable();

    const modeDescription = selection.conflictMode === "replace"
      ? (english ? "Matching selected records and selected Chromium profiles will be replaced by archive data." : "Совпадающие выбранные записи и выбранные профили Chromium будут заменены данными из архива.")
      : (english ? "Local records are preserved where possible; existing Chromium sessions are kept, while new records and profiles are added from the archive." : "Локальные данные по возможности сохраняются; существующие сессии Chromium остаются на месте, новые записи и профили добавляются из архива.");
    const restartConfirmation = await ctx.showInternalDialog({
      title: english ? "Restart to complete import" : "Перезапуск для завершения импорта",
      message: english
        ? `${modeDescription}\n\nThe application will close and start again. Keep the selected archive file in the same location until the import-complete notice appears. The archive is checked again after restart and installed before browser tabs open. A rollback copy of replaced profiles is kept until the state and account files are committed.`
        : `${modeDescription}\n\nПриложение закроется и запустится снова. Не перемещай и не удаляй выбранный файл архива, пока не появится сообщение о завершении импорта. После перезапуска файл будет проверен повторно, а данные установлены до открытия вкладок браузера. При замене профилей Chromium прежние папки сохраняются до успешной фиксации состояния и аккаунтов; при ошибке выполняется откат.`,
      buttons: [
        { label: english ? "Cancel" : "Отмена", value: null },
        { label: english ? "Restart and import" : "Перезапустить и импортировать", value: "submit", primary: true, danger: true }
      ]
    });
    if (!restartConfirmation) return false;

    const pending = {
      version: 1,
      archivePath,
      archiveSize: archiveSnapshot.size,
      archiveSha256: archiveSnapshot.sha256,
      encryptedPassword: await ctx.encryptProtectedString(credentials.password),
      selection
    };
    fs.mkdirSync(ctx.STATE_DIR, { recursive: true });
    atomicWriteFileSync(ctx.PENDING_BACKUP_IMPORT_FILE, JSON.stringify(pending), { backup: false, mode: 0o600 });
    ctx.backupRestartMode = "import";
    scheduled = true;
    app.quit();
    return true;
  } finally {
    if (!scheduled) ctx.backupActionInProgress = false;
  }
});

ipcMain.handle("bookmarks:export", async event => {
  ctx.assertTrustedSender(event);
  const picked = await dialog.showSaveDialog(ctx.mainWindow, {
    title: "Экспорт закладок",
    defaultPath: path.join(app.getPath("downloads"), "bookmarks.html"),
    filters: [{ name: "HTML", extensions: ["html"] }]
  });
  if (picked.canceled || !picked.filePath) return;
  const bookmarks = ctx.getLibrary().bookmarks;
  try {
    atomicWriteFileSync(path.resolve(picked.filePath), createBookmarkHtml(bookmarks), { backup: false, mode: 0o600 });
    await ctx.showInternalDialog({
      title: "Экспорт закладок",
      message: `Экспортировано закладок: ${bookmarks.length}.`,
      buttons: [{ label: "OK", value: null, primary: true }]
    });
  } catch (error) {
    await ctx.showInternalDialog({
      title: "Ошибка экспорта закладок",
      message: error.message,
      buttons: [{ label: "OK", value: null, primary: true }]
    });
  }
});

ipcMain.handle("bookmarks:import", async event => {
  ctx.assertTrustedSender(event);
  const picked = await dialog.showOpenDialog(ctx.mainWindow, { properties: ["openFile"], filters: [{ name: "HTML", extensions: ["html", "htm"] }] });
  if (picked.canceled || !picked.filePaths[0]) return;
  let message;
  try {
    if (fs.statSync(picked.filePaths[0]).size > 10 * 1024 * 1024) throw new Error("Файл больше 10 МБ.");
    const main = ctx.state.groups.find(group => group.type === "normal-browser");
    const count = ctx.getLibrary().addBookmarks(parseBookmarkFile(fs.readFileSync(picked.filePaths[0], "utf8")),
      { groupId: main?.id || null, tabId: null, accountId: null, profile: "imported" });
    message = `Добавлено закладок: ${count}.`;
    ctx.emitState();
  } catch (error) { message = `Не удалось прочитать файл: ${error.message}`; }
  await ctx.showInternalDialog({ title: "Импорт закладок", message, buttons: [{ label: "OK", value: null, primary: true }] });
});

ipcMain.handle("signins:import", async event => {
  ctx.assertTrustedSender(event);
  const source = await dialog.showOpenDialog(ctx.mainWindow, { properties: ["openFile"], filters: [{ name: "Sign-ins", extensions: ["psbc"] }] });
  if (source.canceled || !source.filePaths[0]) return;
  const password = await ctx.askPassword("Импорт входа на сайты", "Введите пароль файла.");
  if (!password) return;
  try {
    const archive = readVerifiedArchive(source.filePaths[0], { maxBytes: ctx.MAX_BACKUP_ARCHIVE_BYTES }).data;
    const data = JSON.parse((await decryptBackupEnvelope(archive, password, { maxOutputLength: 50 * 1024 * 1024 })).toString("utf8"));
    if (data.type !== "signins" || !data.profiles || typeof data.profiles !== "object" || Array.isArray(data.profiles)) {
      throw new Error("Это не файл переноса входа или структура архива повреждена.");
    }
    const entries = Object.entries(data.profiles);
    if (entries.length > 500) throw new Error("В файле слишком много профилей для переноса.");
    const known = new Set(ctx.persistentTabs().map(tab => ctx.getPartition(tab.id)));
    let restored = 0, failed = 0, skipped = 0, flushFailures = 0;
    for (const [name, cookies] of entries) {
      if (!known.has(name)) { skipped += 1; continue; }
      if (!Array.isArray(cookies) || cookies.length > 100000) {
        failed += Array.isArray(cookies) ? cookies.length : 1;
        continue;
      }
      const result = await applyCookies(session.fromPartition(name), cookies);
      restored += result.imported;
      failed += result.failed;
      if (result.flushError) flushFailures += 1;
    }
    const message = `Восстановлено cookies: ${restored}. Не удалось восстановить: ${failed}. Пропущено профилей без вкладки: ${skipped}.${flushFailures ? ` Ошибок сохранения профиля: ${flushFailures}.` : ""}`;
    await ctx.notify(failed || flushFailures ? "Перенос выполнен с ошибками" : "Готово", message);
  } catch (error) {
    await ctx.notify("Не удалось импортировать", error.message);
  }
});
};

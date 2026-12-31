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
const { createLibrary, parseBookmarkFile } = require("./data/library-store");
const { createSidebar, HOOK: MEDIA_HOOK } = require("./features/sidebar");
const { createExtensionStore } = require("./features/extension-store");
const { keepSessionCookies } = require("./sessions/session-cookies");
const path = require("node:path");
const fs = require("node:fs");
const {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
} = require("./core/persistence");
const { preparePartitionImport, recoverPartitionImport } = require("./sessions/partition-transaction");
const { collectProfileFiles, shouldImportPartitionProfile, isSafeProfileRelativePath, profilePathCollisionKey, readVerifiedArchive, DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_TOTAL_BYTES } = require("./data/backup/utils");

// Shared values and application events, in their original order.
module.exports = ctx => {
ctx.APP_ID = "local.private-session-browser";
ctx.STATE_DIR = path.join(app.getPath("userData"), "config");
ctx.STATE_FILE = path.join(ctx.STATE_DIR, "browser-state.json");
ctx.ACCOUNTS_FILE = path.join(ctx.STATE_DIR, "accounts.json");
ctx.PROFILE_TRANSACTION_FILE = path.join(ctx.STATE_DIR, "profile-transaction.json");
ctx.SESSION_IMPORT_TRANSACTION_FILE = path.join(ctx.STATE_DIR, "session-import-transaction.json");
ctx.PENDING_BACKUP_EXPORT_FILE = path.join(ctx.STATE_DIR, "pending-export.json");
ctx.PENDING_BACKUP_IMPORT_FILE = path.join(ctx.STATE_DIR, "pending-import.json");
ctx.LIBRARY_FILE = path.join(app.getPath("userData"), "library.json");
ctx.mainWindow = null;
ctx.isQuitting = false;
ctx.DEFAULT_SETTINGS = {
  theme: "dark", zoom: 1, language: "ru", uiColor: "#8999f7",
  autoSuspendEnabled: false, autoSuspendMinutes: 30,
  panelPosition: "top", hidePanelOnStartup: false,
  design: "new", sidebarEnabled: true, playerEnabled: true, showWidgets: true, note: "", showBookmarksBar: true,
  showClock: true, showClockSeconds: false, showBattery: false, checkUpdatesOnStart: true,
  passwordSavePromptEnabled: true, passwordVaultAutofillEnabled: true,
  customColors: false, bgColor: "#111318", topBarColor: "#0f1116", panelColor: "#171a20", buttonColor: "#282e39", textColor: "#edf0f5", mutedColor: "#929baa", lineColor: "#303641", gradientFrom: "#1b1f3a", gradientTo: "#6b4fa0",
  uiFont: "", uiFontSize: 13, tabOutline: true, animations: true, glass: false, hiddenButtons: [], keepSignedIn: true,
  saveStartTilesPosition: true, startTiles: [], startTileOrder: [],
  openStartPageOnStartup: true, weatherCity: "", hiddenWidgets: ["calendar", "weather", "downloads", "note", "recent", "groups", "quote", "clock", "decor"], widgetsVersion: 2, sidePanelWidth: 380, splitRatio: 0.5, panelWidth: 210, groupNameMaxLength: 24, tabNameMaxLength: 26
};
ctx.state = { groups: [], activeGroupId: null, activeTabId: null, settings: { ...ctx.DEFAULT_SETTINGS }, permissions: {} };
ctx.accounts = [];
ctx.views = new Map();
ctx.editableTabs = new Set();
ctx.permissionOwners = new WeakMap();
ctx.pendingModalDialogs = new Map();
ctx.appPageVisible = false;
ctx.chromeEditableFocus = false;
ctx.chromeCollapsed = false;
ctx.configuredNetworkSessions = new WeakMap();
ctx.tabActivity = new Map();
ctx.activeSessionDownloads = new WeakMap();
ctx.downloadTrackingSessions = new WeakSet();
ctx.storageRecoveryWarnings = [];
ctx.pendingStartupNotices = [];
ctx.backupActionInProgress = false;
ctx.backupRestartMode = null;
ctx.storageWritesBlocked = false;
ctx.suspendMonitorRunning = false;
ctx.permissionConfiguredSessions = new WeakSet();
ctx.ephemeralPermissionRules = new Map();
ctx.autoSuspendTimer = null;
ctx.ENGINES = ["google", "duckduckgo", "bing", "yandex"];
ctx.isMainGroup = group => Boolean(group) && group === ctx.state.groups.find(item => item.type === "normal-browser");
// Order: bg, top bar, panel, buttons, text, muted, lines.
ctx.PALETTES = {
  forest: ["#0f1a14", "#0c150f", "#132119", "#1f3327", "#e8f3ec", "#8fa89a", "#2b4435"],
  sand: ["#f7f2e8", "#efe7d8", "#f3ecdf", "#e6dcc8", "#33291c", "#7a6d58", "#d6c9ae"],
  graphite: ["#111318", "#0f1116", "#171a20", "#282e39", "#edf0f5", "#929baa", "#303641"],
  ocean: ["#0c1b26", "#07121a", "#12283a", "#1d3d55", "#e6f4ff", "#8fb0c4", "#27485f"],
  plum: ["#1c1224", "#120b18", "#29193a", "#3d2755", "#f5ecff", "#b39cc8", "#4a3362"]
};
ctx.stateEmitTimer = null;
ctx.tabIcons = new Map();
ctx.pruneTabIcons = () => { for (const id of ctx.tabIcons.keys()) if (!ctx.findTab(id)) ctx.tabIcons.delete(id); };
ctx.SUPPORTED_SITE_PERMISSIONS = [
  "media-audio", "media-video", "display-capture", "geolocation", "geolocation-approximate", "notifications",
  "clipboard-read", "clipboard-sanitized-write", "midi", "midiSysex", "pointerLock",
  "fullscreen", "openExternal", "serial", "usb", "hid", "local-fonts", "idle-detection",
  "local-network", "loopback-network"
];
ctx.ELECTRON_PERMISSION_TYPES = new Set([
  "media", "display-capture", "geolocation", "geolocation-approximate", "notifications",
  "clipboard-read", "clipboard-sanitized-write", "midi", "midiSysex", "pointerLock",
  "fullscreen", "openExternal", "serial", "usb", "hid", "local-fonts", "idle-detection",
  "local-network", "loopback-network"
]);
ctx.PERMISSION_LABELS_RU = {
  "media-audio": "Микрофон", "media-video": "Камера", "display-capture": "Запись экрана и окон",
  geolocation: "Геолокация", "geolocation-approximate": "Приблизительная геолокация", notifications: "Уведомления",
  "clipboard-read": "Чтение буфера обмена", "clipboard-sanitized-write": "Запись в буфер обмена",
  midi: "MIDI-устройства", midiSysex: "MIDI System Exclusive", pointerLock: "Блокировка указателя", fullscreen: "Полноэкранный режим",
  openExternal: "Открытие внешних приложений", serial: "Последовательные устройства", usb: "USB-устройства",
  hid: "Устройства HID", "local-fonts": "Локальные шрифты", "idle-detection": "Состояние активности",
  "local-network": "Локальная сеть", "loopback-network": "Доступ к localhost"
};
ctx.PERMISSION_LABELS_EN = {
  "media-audio": "Microphone", "media-video": "Camera", "display-capture": "Screen and window capture",
  geolocation: "Location", "geolocation-approximate": "Approximate location", notifications: "Notifications",
  "clipboard-read": "Read clipboard", "clipboard-sanitized-write": "Write to clipboard",
  midi: "MIDI devices", midiSysex: "MIDI System Exclusive", pointerLock: "Pointer lock", fullscreen: "Fullscreen",
  openExternal: "Open external applications", serial: "Serial devices", usb: "USB devices",
  hid: "HID devices", "local-fonts": "Local fonts", "idle-detection": "Activity status",
  "local-network": "Local network", "loopback-network": "Localhost access"
};
ctx.splitTabId = null;
ctx.assistant = null;
ctx.sidebar = createSidebar({
  getWindow: () => ctx.mainWindow,
  pictureInPicture: contents => ctx.pictureInPicture(contents),
  isEnglish: () => ctx.state.settings?.language === "en"
});
ctx.playerShown = false;
ctx.STRIP = 48;
ctx.SIDE_PANEL = 380;
ctx.resizeHandles = [];
ctx.splitArea = null;
ctx.sendHandles = () => ctx.mainWindow.webContents.send("layout:handles", ctx.resizeHandles);
ctx.closedTabs = [];
ctx.findContents = null;
ctx.MAX_BACKUP_FILE_BYTES = DEFAULT_MAX_FILE_BYTES;
ctx.MAX_BACKUP_SESSION_BYTES = DEFAULT_MAX_TOTAL_BYTES;
ctx.MAX_BACKUP_ARCHIVE_BYTES = 850 * 1024 * 1024;
// Two copies sharing one profile can corrupt it.
if (!app.requestSingleInstanceLock()) app.exit(0);
process.on("uncaughtException", error => ctx.logError("uncaughtException", error));
process.on("unhandledRejection", error => ctx.logError("unhandledRejection", error));
// Links handed over by the system when this is the default browser.
ctx.linksFrom = argv => argv.slice(1).filter(value => /^https?:\/\//i.test(value)).slice(0, 10);
ctx.pendingLinks = ctx.linksFrom(process.argv);
ctx.linksReady = false;
ctx.weatherCache = null;
app.on("second-instance", (_event, argv) => {
  if (!ctx.mainWindow) return;
  ctx.pendingLinks.push(...ctx.linksFrom(argv));
  ctx.openLinks();
  if (ctx.mainWindow.isMinimized()) ctx.mainWindow.restore();
  ctx.mainWindow.focus();
});
ctx.downloads = [];
ctx.extensionStore = null;
ctx.getExtensions = () => ctx.extensionStore || (ctx.extensionStore = createExtensionStore(path.join(app.getPath("userData"), "extensions.json")));
app.on("session-created", created => {
  if (app.isReady() && created !== session.defaultSession) ctx.getExtensions().loadInto(created);
  created.on("will-download", (_event, item) => {
    const folder = ctx.state.settings?.downloadDir;
    if (folder && fs.existsSync(folder)) {
      const { name, ext } = path.parse(path.basename(item.getFilename()) || "download");
      let target = path.join(folder, name + ext);
      for (let n = 1; fs.existsSync(target); n++) target = path.join(folder, `${name} (${n})${ext}`);
      item.setSavePath(target);
    }
    const entry = { item, name: item.getFilename(), received: 0, total: item.getTotalBytes(), state: "progressing", paused: false };
    ctx.downloads.unshift(entry);
    ctx.downloads.splice(30);
    item.once("done", () => setImmediate(ctx.saveDownloads));
    const update = (_e, status) => {
      Object.assign(entry, { state: status, received: item.getReceivedBytes(), paused: item.isPaused(), path: item.getSavePath() });
      if (item.getSavePath()) entry.name = path.basename(item.getSavePath());
      ctx.updateDownloadProgress();
    };
    item.on("updated", update);
    item.once("done", update);
  });
});
ctx.downloadsFile = () => path.join(app.getPath("userData"), "downloads.json");
ctx.downloadRows = () => ctx.downloads.map(({ name, received, total, state: status, paused, path: file }) => ({ name, received, total, state: status, paused, path: file }));
app.whenReady().then(() => {
  try { ctx.downloads.push(...JSON.parse(fs.readFileSync(ctx.downloadsFile(), "utf8"))); } catch {}
});
app.on("login", async (event, _webContents, _details, authInfo, callback) => {
  event.preventDefault();
  const english = ctx.state.settings?.language === "en";
  const result = await ctx.showInternalDialog({
    title: english ? "Sign in" : "Требуется вход",
    message: `${authInfo.isProxy ? (english ? "Proxy" : "Прокси") : (english ? "Site" : "Сайт")}: ${authInfo.host}:${authInfo.port}`,
    fields: [
      { name: "username", label: english ? "Username" : "Имя пользователя", type: "text", required: true },
      { name: "password", label: english ? "Password" : "Пароль", type: "password" }
    ],
    buttons: [{ label: english ? "Cancel" : "Отмена", value: null }, { label: english ? "Sign in" : "Войти", value: "submit", primary: true }]
  });
  if (result?.username) callback(result.username, result.password || "");
  else callback();
});
ctx.library = null;
ctx.getLibrary = () => ctx.library || (ctx.library = createLibrary(ctx.LIBRARY_FILE));
app.on("will-quit", () => ctx.library?.flush());
ctx.bookmarkRows = () => ctx.getLibrary().bookmarks.map(entry => ({ url: entry.url, profile: entry.profile, label: ctx.savedPageLabel(entry).replace(/&&/g, "&") }));
ctx.findBookmark = key => ctx.getLibrary().bookmarks.find(item => item.url === key?.url && item.profile === key?.profile);
ctx.hostOf = url => { try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) ? parsed.hostname : ""; } catch { return ""; } };
ctx.GROUP_COLORS = [["Серый", "#64748b"], ["Синий", "#3b82f6"], ["Красный", "#ef4444"], ["Жёлтый", "#d97706"], ["Зелёный", "#16a34a"], ["Розовый", "#db2777"], ["Фиолетовый", "#8b5cf6"], ["Голубой", "#0891b2"]];
ctx.sendCommand = command => () => ctx.mainWindow?.webContents.send("browser:command", command);
ctx.sessionGroups = () => ctx.state.groups.filter(group => group !== ctx.state.groups.find(item => item.type === "normal-browser"));
ctx.newTabItems = () => [
  { label: "Новая вкладка", click: ctx.sendCommand("new-ordinary-tab") },
  { label: "Новая вкладка в группе", enabled: ctx.sessionGroups().length > 0,
    submenu: ctx.sessionGroups().map(group => ({ label: group.name.replace(/&/g, "&&"), click: ctx.sendCommand(`group:add:${group.id}`) })) },
  { label: "Новая анонимная вкладка", accelerator: "Ctrl+Shift+N", registerAccelerator: false, click: ctx.sendCommand("anonymous-tab") },
  { label: "Открыть закрытую вкладку", accelerator: "Ctrl+Shift+T", registerAccelerator: false, enabled: ctx.closedTabs.length > 0, click: () => ctx.reopenClosedTab().catch(error => console.error(error)) },
  { label: "Новая группа сессий", click: ctx.sendCommand("new-session-group") }
];
ctx.assistant = require("./features/ai/assistant").setupAi({
  theme: () => (ctx.state.settings.theme === "light" || (ctx.state.settings.theme === "system" && !nativeTheme.shouldUseDarkColors)) ? "light" : "dark",
  pageTop: () => (ctx.splitTabId ? 0 : ctx.views.get(ctx.state.activeTabId)?.getBounds().y) || 0,
  browser: {
    list: () => ctx.state.groups.map(group => ({ group_id: group.id, name: group.name, tabs: group.tabs.filter(tab => !tab.anonymous)
      .map(tab => ({ tab_id: tab.id, name: tab.name, url: tab.currentUrl || tab.url, active: tab.id === ctx.state.activeTabId })) })),
    activate: async tabId => {
      if (!ctx.findTab(tabId) || ctx.findTab(tabId).tab.anonymous) throw new Error("Unknown tab.");
      await ctx.mainWindow.webContents.executeJavaScript(`closeStartPage(); browserAPI.activateTab(${JSON.stringify({ tabId })}).then(() => 1)`);
    },
    open: (groupId, url) => ctx.mainWindow.webContents.executeJavaScript(`closeStartPage(); browserAPI.createTab(${JSON.stringify({ groupId, url })}).then(() => 1)`)
  },
  app, getWindow: () => ctx.mainWindow, encrypt: ctx.encryptProtectedString, decrypt: ctx.decryptProtectedString,
  getContents: () => ctx.getLiveWebContents(ctx.views.get(ctx.state.activeTabId)),
  checkUrl: value => {
    const found = ctx.findTab(ctx.state.activeTabId);
    const url = ctx.normalizeNavigationUrl(found.group, value, found.tab.anonymous);
    const { protocol, hostname } = new URL(url);
    if (!["http:", "https:"].includes(protocol)) throw new Error("Only http(s).");
    if (found.group.type !== "normal-browser" && hostname !== found.group.domain && !hostname.endsWith(`.${found.group.domain}`)) throw new Error(`Only ${found.group.domain} in this group.`);
    return url;
  }
});
app.whenReady().then(() => setTimeout(() => {
  if (app.isPackaged && ctx.state.settings?.checkUpdatesOnStart !== false) ctx.checkUpdates(true).catch(() => {});
}, 10000));
ctx.notify = (title, message) => ctx.showInternalDialog({ title, message, buttons: [{ label: "OK", value: null, primary: true }] });
ctx.persistentTabs = () => ctx.state.groups.flatMap(group => group.tabs).filter(tab => !tab.anonymous);
// Only the NSIS installer and the AppImage can replace themselves.
ctx.canSelfUpdate = () => app.isPackaged && ((process.platform === "win32" && !process.env.PORTABLE_EXECUTABLE_DIR) || Boolean(process.env.APPIMAGE));
ctx.WALLPAPERS = {
  sunset: "linear-gradient(160deg, #2b1055, #d53369 55%, #daae51)",
  ocean: "linear-gradient(160deg, #0f2027, #2c5364 60%, #56ccf2)",
  forest: "linear-gradient(160deg, #0b1f17, #2f6b4f 60%, #a8c686)"
};
ctx.wallpaperFile = () => path.join(app.getPath("userData"), "wallpaper.jpg");
ctx.siteIcons = new Map();
ctx.playerDismissed = false;
app.whenReady().then(async () => {
  app.setAppUserModelId(ctx.APP_ID);
  try {
    recoverJsonPairTransaction(ctx.PROFILE_TRANSACTION_FILE, () => {
      ctx.storageRecoveryWarnings.push("Обнаруженная незавершённая операция записи была отменена. Предыдущие данные профиля восстановлены.");
    });
  } catch (error) {
    ctx.storageWritesBlocked = true;
    ctx.storageRecoveryWarnings.push(error.message);
  }
  try {
    const recovered = recoverPartitionImport({
      markerPath: ctx.SESSION_IMPORT_TRANSACTION_FILE,
      sessionDataRoot: app.getPath("sessionData"),
      stateFile: ctx.STATE_FILE,
      accountsFile: ctx.ACCOUNTS_FILE
    });
    if (recovered === "rolled-back") ctx.storageRecoveryWarnings.push("Незавершённый импорт Chromium-сессий был отменён; предыдущие сессии восстановлены.");
    else if (recovered === "committed") ctx.storageRecoveryWarnings.push("Завершён импорт Chromium-сессий; временные резервные каталоги очищены.");
  } catch (error) {
    ctx.storageWritesBlocked = true;
    ctx.storageRecoveryWarnings.push(error.message);
  }
  ctx.cleanupOrphanedPartitionTransactionDirs();
  await ctx.applyPendingBackupImport();
  ctx.loadState();
  ctx.loadAccounts();
  await ctx.applyPendingBackupExport();
  ctx.cleanupOrphanedPartitionDirectories();
  ctx.startAutoSuspendMonitor();
  ctx.installMenu();
  ctx.createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) ctx.createWindow();
    else ctx.mainWindow?.show();
  });
});
ctx.finalizingQuit = false;
app.on("before-quit", event => {
  if (ctx.finalizingQuit) return;
  event.preventDefault();
  ctx.finalizingQuit = true;
  ctx.isQuitting = true;
  const restartMode = ctx.backupRestartMode;
  let saveError = null;
  try {
    ctx.saveState();
    ctx.saveAccounts();
  } catch (error) {
    saveError = error;
    console.error("Не удалось сохранить состояние перед завершением:", error);
  }
  if (restartMode && saveError) {
    ctx.cancelScheduledBackupRestart(saveError);
    return;
  }

  const shutdownSessions = new Map();
  for (const group of ctx.state.groups) for (const tab of group.tabs) {
    const partitionName = ctx.getPartition(tab.id);
    if (!shutdownSessions.has(partitionName)) {
      shutdownSessions.set(partitionName, {
        session: session.fromPartition(partitionName),
        anonymous: tab.anonymous === true
      });
    }
  }
  for (const view of ctx.views.values()) {
    try { ctx.getLiveWebContents(view)?.stop(); } catch {}
  }

  Promise.allSettled([...shutdownSessions.values()].map(async ({ session: tabSession, anonymous }) => {
    if (anonymous) {
      await tabSession.clearStorageData();
      await tabSession.clearCache();
    } else {
      if (ctx.state.settings?.keepSignedIn !== false) await keepSessionCookies(tabSession);
      await tabSession.cookies.flushStore();
      await tabSession.flushStorageData();
    }
  })).then(results => {
    const persistentFailures = results.flatMap((result, index) => {
      if (result.status === "fulfilled") return [];
      const item = [...shutdownSessions.values()][index];
      return item?.anonymous ? [] : [result.reason];
    });
    if (restartMode && persistentFailures.length) {
      const details = persistentFailures.map(error => error?.message || String(error)).join("; ");
      ctx.cancelScheduledBackupRestart(new Error(`Не удалось сбросить данные профиля Chromium на диск: ${details}`));
      return;
    }
    if (persistentFailures.length) {
      for (const error of persistentFailures) console.error("Не удалось сбросить данные сессии перед выходом:", error);
    }

    if (restartMode) {
      // The portable and AppImage builds run from a temporary folder that disappears on exit.
      const launcher = process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE;
      try { app.relaunch(launcher ? { execPath: launcher, args: process.argv.slice(1) } : undefined); }
      catch (error) {
        ctx.cancelScheduledBackupRestart(error);
        return;
      }
    }

    // Close all WebContents only after the explicit stores have been flushed.
    // The following process will not start until this process has exited, so
    // Chromium releases its SQLite/LevelDB handles before any profile is read.
    ctx.forceDestroyAllViews();
    for (const resolve of ctx.pendingModalDialogs.values()) resolve(null);
    ctx.pendingModalDialogs.clear();
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.destroy();
    }
    app.quit();
  }).catch(error => {
    if (restartMode) ctx.cancelScheduledBackupRestart(error);
    else {
      console.error("Ошибка при завершении браузера:", error);
      ctx.forceDestroyAllViews();
      app.quit();
    }
  });
});
app.on("window-all-closed", () => {
  app.quit();
});
};

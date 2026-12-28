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
const { describeDownload } = require("./downloads");
const { createLibrary, parseBookmarkFile } = require("./library");
const { createSidebar, HOOK: MEDIA_HOOK } = require("./sidebar");
const { createExtensionStore } = require("./extensions");
const { collectCookies, applyCookies } = require("./cookie-transfer");
const { isNewer } = require("./updates");
const { keepSessionCookies } = require("./session-cookies");

const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
} = require("./persistence");
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("./security");
const { preparePartitionImport, recoverPartitionImport } = require("./partition-transaction");
const { collectProfileFiles, shouldImportPartitionProfile, isSafeProfileRelativePath, profilePathCollisionKey, readVerifiedArchive, DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_TOTAL_BYTES } = require("./backup-utils");
const { encryptBackupEnvelope, decryptBackupEnvelope } = require("./backup-crypto");
const { resolveBrowserShortcut } = require("./shortcuts");
const { fallbackTabTitle, updateAutomaticTabTitle } = require("./tab-behavior");

const APP_ID = "local.private-session-browser";
const STATE_DIR = path.join(app.getPath("userData"), "config");
const STATE_FILE = path.join(STATE_DIR, "browser-state.json");
const ACCOUNTS_FILE = path.join(STATE_DIR, "accounts.json");
const PROFILE_TRANSACTION_FILE = path.join(STATE_DIR, "profile-transaction.json");
const SESSION_IMPORT_TRANSACTION_FILE = path.join(STATE_DIR, "session-import-transaction.json");
const PENDING_BACKUP_EXPORT_FILE = path.join(STATE_DIR, "pending-export.json");
const PENDING_BACKUP_IMPORT_FILE = path.join(STATE_DIR, "pending-import.json");

let mainWindow = null;
let isQuitting = false;
const DEFAULT_SETTINGS = {
  theme: "dark", zoom: 1, language: "ru", uiColor: "#8999f7",
  autoSuspendEnabled: false, autoSuspendMinutes: 30,
  panelPosition: "top", hidePanelOnStartup: false,
  design: "new", sidebarEnabled: true, playerEnabled: true, showWidgets: true, note: "", showBookmarksBar: true,
  showClock: true, showClockSeconds: false, showBattery: false, checkUpdatesOnStart: true,
  customColors: false, bgColor: "#111318", topBarColor: "#0f1116", panelColor: "#171a20", buttonColor: "#282e39", textColor: "#edf0f5", mutedColor: "#929baa", lineColor: "#303641", gradientFrom: "#1b1f3a", gradientTo: "#6b4fa0", hiddenWidgets: [],
  uiFont: "", uiFontSize: 13, tabOutline: true, animations: true, hiddenButtons: [], keepSignedIn: true,
  saveStartTilesPosition: true, startTiles: [], startTileOrder: [],
  openStartPageOnStartup: true, weatherCity: "", sidePanelWidth: 380, splitRatio: 0.5, panelWidth: 210, groupNameMaxLength: 24, tabNameMaxLength: 26
};
let state = { groups: [], activeGroupId: null, activeTabId: null, settings: { ...DEFAULT_SETTINGS }, permissions: {} };
let accounts = [];
const views = new Map();
const editableTabs = new Set();
const permissionOwners = new WeakMap();
const pendingModalDialogs = new Map();
let appPageVisible = false;
let chromeEditableFocus = false;
let chromeCollapsed = false;
const configuredNetworkSessions = new WeakMap();
const tabActivity = new Map();
const activeSessionDownloads = new WeakMap();
const downloadTrackingSessions = new WeakSet();
const storageRecoveryWarnings = [];
const pendingStartupNotices = [];
let backupActionInProgress = false;
let backupRestartMode = null;
let storageWritesBlocked = false;
let suspendMonitorRunning = false;
const permissionConfiguredSessions = new WeakSet();
const ephemeralPermissionRules = new Map();
let autoSuspendTimer = null;

function clearEphemeralPermissionRules(tabId) {
  const prefix = `psb_anon_${tabId}|`;
  for (const key of ephemeralPermissionRules.keys()) if (key.startsWith(prefix)) ephemeralPermissionRules.delete(key);
}

const ENGINES = ["google", "duckduckgo", "bing", "yandex"];
function webAddress(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try { return parseWebUrl(/^[a-z]+:/i.test(raw) ? raw : `https://${raw}`).href; } catch { return ""; }
}
const isMainGroup = group => Boolean(group) && group === state.groups.find(item => item.type === "normal-browser");
function engineFor(group, anonymous) {
  if (anonymous) return state.settings.anonymousSearchEngine;
  return (isMainGroup(group) && state.settings.searchEngine) || group?.searchEngine || "google";
}
// Start and home page of ordinary tabs, taken from the browser settings.
function startUrl(group, anonymous) {
  if (!isMainGroup(group)) return group.newTabUrl || searchEngineHome(group.searchEngine);
  if (state.settings.newTabPage === "blank") return "about:blank";
  if (state.settings.newTabPage === "url" && state.settings.newTabUrl && !anonymous) return state.settings.newTabUrl;
  return searchEngineHome(engineFor(group, anonymous));
}

function normalizeSettings(input = {}) {
  input = withPalette(input && typeof input === "object" && !Array.isArray(input) ? input : {});
  const position = ["left", "right", "top", "bottom"].includes(input.panelPosition) ? input.panelPosition : "top";
  const minutes = Math.max(1, Math.min(1440, Number(input.autoSuspendMinutes) || 30));
  const uiColor = /^#[0-9a-f]{6}$/i.test(input.uiColor || "") ? input.uiColor : DEFAULT_SETTINGS.uiColor;
  return {
    ...DEFAULT_SETTINGS, ...input,
    theme: ["light", "system"].includes(input.theme) ? input.theme : "dark",
    zoom: Math.min(1.5, Math.max(0.75, Number(input.zoom) || 1)),
    language: input.language === "en" ? "en" : "ru",
    searchEngine: ENGINES.includes(input.searchEngine) ? input.searchEngine : "",
    anonymousSearchEngine: ENGINES.includes(input.anonymousSearchEngine) ? input.anonymousSearchEngine : "duckduckgo",
    newTabPage: ["blank", "url"].includes(input.newTabPage) ? input.newTabPage : "search",
    newTabUrl: webAddress(input.newTabUrl),
    ...Object.fromEntries(["bgColor", "topBarColor", "panelColor", "buttonColor", "textColor", "mutedColor", "lineColor", "gradientFrom", "gradientTo"].map(key => [key, normalizeColor(input[key], DEFAULT_SETTINGS[key])])),
    uiFont: ["", "Arial", "Verdana", "Tahoma", "Georgia", "Consolas"].includes(input.uiFont) ? input.uiFont : "",
    uiFontSize: Math.min(18, Math.max(11, Number(input.uiFontSize) || 13)),
    hiddenButtons: ["home", "startPage", "zoomButton", "bookmarksButton", "historyButton", "downloadsButton", "accountsButton", "allTabsButton"].filter(id => input[`hide_${id}`] ?? input.hiddenButtons?.includes(id)),
    design: ["legacy", "classic"].includes(input.design) ? "legacy" : "new",
    hiddenWidgets: ["calendar", "downloads", "note", "recent", "groups", "quote"].filter(id => input[`nowidget_${id}`] ?? input.hiddenWidgets?.includes(id)),
    uiColor, panelPosition: position, autoSuspendMinutes: minutes,
    autoSuspendEnabled: input.autoSuspendEnabled === true,
    hidePanelOnStartup: input.hidePanelOnStartup === true,
    saveStartTilesPosition: input.saveStartTilesPosition !== false,
    startTiles: Array.isArray(input.startTiles) ? input.startTiles.filter(tile => tile && ["group", "tab"].includes(tile.type) && typeof tile.id === "string").map(tile => ({ type: tile.type, id: tile.id, x: Number.isFinite(tile.x) ? tile.x : null, y: Number.isFinite(tile.y) ? tile.y : null })) : [],
    startTileOrder: Array.isArray(input.startTileOrder) ? input.startTileOrder.filter(id => typeof id === "string") : [],
    openStartPageOnStartup: input.openStartPageOnStartup !== false,
    weatherCity: String(input.weatherCity || "").trim().slice(0, 80),
    sidePanelWidth: Math.min(1200, Math.max(260, Number(input.sidePanelWidth) || 380)),
    splitRatio: Math.min(0.8, Math.max(0.2, Number(input.splitRatio) || 0.5)),
    panelWidth: Math.max(170, Math.min(360, Number(input.panelWidth) || 210)),
    groupNameMaxLength: Math.max(8, Math.min(60, Number(input.groupNameMaxLength) || 24)),
    tabNameMaxLength: Math.max(8, Math.min(60, Number(input.tabNameMaxLength) || 26))
  };
}

// Order: bg, top bar, panel, buttons, text, muted, lines.
const PALETTES = {
  forest: ["#0f1a14", "#0c150f", "#132119", "#1f3327", "#e8f3ec", "#8fa89a", "#2b4435"],
  sand: ["#f7f2e8", "#efe7d8", "#f3ecdf", "#e6dcc8", "#33291c", "#7a6d58", "#d6c9ae"],
  graphite: ["#111318", "#0f1116", "#171a20", "#282e39", "#edf0f5", "#929baa", "#303641"],
  ocean: ["#0c1b26", "#07121a", "#12283a", "#1d3d55", "#e6f4ff", "#8fb0c4", "#27485f"],
  plum: ["#1c1224", "#120b18", "#29193a", "#3d2755", "#f5ecff", "#b39cc8", "#4a3362"]
};
function withPalette(settings) {
  if (settings.colorPreset === "reset") return { ...settings, customColors: false, colorPreset: "" };
  const palette = PALETTES[settings.colorPreset];
  if (!palette) return settings;
  const keys = ["bgColor", "topBarColor", "panelColor", "buttonColor", "textColor", "mutedColor", "lineColor"];
  return { ...settings, ...Object.fromEntries(keys.map((key, i) => [key, palette[i]])), customColors: true, colorPreset: "" };
}

function describeLoadError(code, description) {
  const reason = code === -106 ? "Нет подключения к интернету."
    : code === -105 || code === -137 ? "Адрес сайта не найден. Проверьте, нет ли в нём опечатки."
    : code === -102 ? "Сайт отклонил подключение."
    : code === -7 || code === -118 ? "Сайт слишком долго не отвечает."
    : code <= -200 && code > -220 ? "Проблема с сертификатом: соединение небезопасно. Не вводите на этом сайте пароли и платёжные данные."
    : "Не удалось загрузить страницу.";
  return `${reason} (${code}: ${description})`;
}

function normalizeColor(value, fallback = "#64748b") {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback;
}

async function configureSessionNetwork(ses, targetUrl) {
  let configured = configuredNetworkSessions.get(ses);
  if (!configured) {
    configured = (async () => {
      // Each persistent partition is its own Chromium NetworkContext.
      // Preserve the host operating system's proxy/PAC configuration.
      await ses.setProxy({ mode: "system" });
      await ses.forceReloadProxyConfig();
    })();
    configuredNetworkSessions.set(ses, configured);
    configured.catch(() => {
      if (configuredNetworkSessions.get(ses) === configured) configuredNetworkSessions.delete(ses);
    });
  }
  await configured;

  // Resolve the target against the already-configured session. This is diagnostic
  // only; a transient DNS lookup failure must not prevent Chromium from navigating.
  try { await ses.resolveProxy(targetUrl); } catch {}
}

function ensureStorageWritable() {
  if (storageWritesBlocked) {
    throw new Error("Запись заблокирована: файлы профиля повреждены. Сначала восстанови их из резервной копии, чтобы не потерять данные.");
  }
}

function defaultState() {
  return { groups: [], activeGroupId: null, activeTabId: null, settings: { ...DEFAULT_SETTINGS }, permissions: {} };
}

function noteStorageRecovery({ filePath }) {
  storageRecoveryWarnings.push(`Файл «${path.basename(filePath)}» был восстановлен из автоматической резервной копии.`);
}

function trackSessionDownloads(ses) {
  if (downloadTrackingSessions.has(ses)) return;
  downloadTrackingSessions.add(ses);
  ses.on("will-download", (_event, item) => {
    let downloads = activeSessionDownloads.get(ses);
    if (!downloads) {
      downloads = new Set();
      activeSessionDownloads.set(ses, downloads);
    }
    downloads.add(item);
    item.once("done", () => downloads.delete(item));
  });
}

function sessionHasActiveDownloads(ses) {
  return Boolean(activeSessionDownloads.get(ses)?.size);
}

function guardWebContentsNavigation(webContents) {
  const validate = (event, targetUrl) => {
    if (targetUrl === "about:blank") return;
    try {
      parseWebUrl(targetUrl);
      return;
    } catch {}
    event.preventDefault();
  };
  webContents.on("will-navigate", validate);
  webContents.on("will-redirect", validate);
}

function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("Введите адрес сайта.");
  const candidate = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(raw)
    ? raw
    : `https://${raw}`;
  return parseWebUrl(candidate).href;
}

function searchEngineHome(engine) {
  return ({
    google: "https://www.google.com/",
    duckduckgo: "https://duckduckgo.com/",
    bing: "https://www.bing.com/",
    yandex: "https://ya.ru/"
  })[engine] || "https://www.google.com/";
}

function safeStateForRenderer() {
  const copy = JSON.parse(JSON.stringify(state));
  for (const group of copy.groups || []) for (const tab of group.tabs) {
    const view = views.get(tab.id);
    tab.audible = Boolean(view && getLiveWebContents(view)?.isCurrentlyAudible());
  }
  return {
    ...copy,
    settings: normalizeSettings(state.settings),
    accounts: accounts.map(({ id, email, createdAt, color, hasPassword, encryptedPassword }) => ({ id, email, createdAt, color: normalizeColor(color, "#64748b"), hasPassword: hasPassword !== false && Boolean(encryptedPassword) }))
  };
}

function saveAccounts() {
  ensureStorageWritable();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  atomicWriteFileSync(ACCOUNTS_FILE, JSON.stringify({ version: 1, accounts }, null, 2));
}

function loadAccounts() {
  let parsed;
  try {
    parsed = readJsonWithBackup(
      ACCOUNTS_FILE,
      value => value && Array.isArray(value.accounts) && value.accounts.length <= 10000 && value.accounts.every(item =>
        item && /^account_[a-z0-9_-]+$/i.test(item.id || "") &&
        typeof item.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email) &&
        (typeof item.encryptedPassword === "string" || item.encryptedPassword === null || item.hasPassword === false) &&
        (item.encryptedPassword == null || /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.encryptedPassword))
      ),
      noteStorageRecovery
    );
  } catch (error) {
    storageWritesBlocked = true;
    storageRecoveryWarnings.push(`Не удалось безопасно прочитать аккаунты: ${error.message}`);
    accounts = [];
    return;
  }

  if (!parsed) {
    accounts = [];
    return;
  }
  accounts = parsed.accounts.map(({ id, email, encryptedPassword, createdAt, color, hasPassword }) => ({
    id,
    email,
    encryptedPassword: encryptedPassword || null,
    hasPassword: hasPassword !== false && Boolean(encryptedPassword),
    createdAt: createdAt || new Date().toISOString(),
    color: normalizeColor(color, "#64748b")
  }));
}

function findAccount(accountId) {
  return accounts.find(account => account.id === accountId);
}

function showCredentialError(error) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const english = state.settings?.language === "en";
  dialog.showMessageBox(mainWindow, {
    type: "warning",
    title: english ? "credential insertion" : "вставка учётных данных",
    message: String(error?.message || (english ? "could not insert the credential." : "не удалось вставить учётные данные.")).toLocaleLowerCase(),
    buttons: [english ? "ok" : "ок"],
    defaultId: 0,
    noLink: true
  }).catch(() => {});
}

async function ensureSafeStorageAvailable() {
  if (typeof safeStorage.isAsyncEncryptionAvailable !== "function" || !(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("Защищённое хранилище ОС временно недоступно. Операция с паролем не выполнена.");
  }
}

async function encryptProtectedString(value) {
  await ensureSafeStorageAvailable();
  return (await safeStorage.encryptStringAsync(String(value))).toString("base64");
}

async function decryptProtectedString(value) {
  await ensureSafeStorageAvailable();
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
}

async function encryptPassword(password) {
  return encryptProtectedString(password);
}

async function decryptPassword(account) {
  if (!account.encryptedPassword || account.hasPassword === false) throw new Error("Пароль этого аккаунта не включён в резервную копию. Укажи пароль заново в менеджере аккаунтов.");
  return decryptProtectedString(account.encryptedPassword);
}

function saveState() {
  ensureStorageWritable();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const persisted = JSON.parse(JSON.stringify(state));
  for (const group of persisted.groups || []) {
    // Anonymous tabs are session-only: never persist their URL, identity or history metadata.
    group.tabs = (group.tabs || []).filter(tab => !tab.anonymous);
  }
  // Permission rules for ephemeral partitions are never written to disk.
  persisted.permissions = persisted.permissions || {};
  atomicWriteFileSync(STATE_FILE, JSON.stringify(persisted, null, 2));
}

function createPersistedStateSnapshot(source = state) {
  const persisted = JSON.parse(JSON.stringify(source));
  for (const group of persisted.groups || []) {
    group.tabs = (group.tabs || []).filter(tab => !tab.anonymous);
  }
  persisted.permissions = persisted.permissions || {};
  return persisted;
}

function saveProfileStateAndAccounts() {
  ensureStorageWritable();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  commitJsonPairTransaction(PROFILE_TRANSACTION_FILE, [
    { path: STATE_FILE, data: JSON.stringify(createPersistedStateSnapshot(), null, 2) },
    { path: ACCOUNTS_FILE, data: JSON.stringify({ version: 1, accounts }, null, 2) }
  ]);
}

function persistentPermissionSessionKeys(groups) {
  const keys = new Set();
  for (const group of groups || []) {
    if (!group || typeof group.id !== "string") continue;
    if (group.type === "normal-browser") keys.add(`psb_${group.id}`);
    else for (const tab of group.tabs || []) {
      if (tab && tab.anonymous !== true && typeof tab.id === "string") keys.add(`psb_${tab.id}`);
    }
  }
  return keys;
}

function loadState() {
  let parsed;
  try {
    parsed = readJsonWithBackup(
      STATE_FILE,
      value => {
        if (!value || !Array.isArray(value.groups) || value.groups.length > 500) return false;
        const groupIds = new Set();
        const tabIds = new Set();
        for (const group of value.groups) {
          if (!group || !/^group_[a-z0-9_-]+$/i.test(group.id || "") || groupIds.has(group.id) || !Array.isArray(group.tabs) || group.tabs.length > 1000) return false;
          groupIds.add(group.id);
          let groupUrl;
          try { groupUrl = normalizeUrl(group.url || (group.domain ? `https://${group.domain}` : "")); } catch { return false; }
          if (group.homeUrl) { try { normalizeUrl(group.homeUrl); } catch { return false; } }
          for (const tab of group.tabs) {
            if (!tab || !/^tab_[a-z0-9_-]+$/i.test(tab.id || "") || tabIds.has(tab.id)) return false;
            tabIds.add(tab.id);
            try {
              if (!(group.type === "normal-browser" && tab.url === "about:blank")) normalizeUrl(tab.url || groupUrl);
              if (tab.currentUrl && !(group.type === "normal-browser" && tab.currentUrl === "about:blank")) normalizeUrl(tab.currentUrl);
            } catch { return false; }
          }
        }
        return true;
      },
      noteStorageRecovery
    );
  } catch (error) {
    storageWritesBlocked = true;
    storageRecoveryWarnings.push(`Не удалось безопасно прочитать состояние браузера: ${error.message}`);
    state = defaultState();
    return;
  }

  if (!parsed) {
    state = defaultState();
    return;
  }

  try {
    state = {
      groups: parsed.groups.map(group => {
        const type = group.type === "normal-browser" ? "normal-browser" : "isolated";
        const searchEngine = ["google", "duckduckgo", "bing"].includes(group.searchEngine) ? group.searchEngine : "google";
        const searchHome = searchEngineHome(searchEngine);
        const isExamplePlaceholder = value => ["https://example.com", "https://example.com/"].includes(String(value || "").trim());
        const rawUrl = type === "normal-browser" && (!group.url || isExamplePlaceholder(group.url))
          ? searchHome : (group.url || (group.domain ? `https://${group.domain}` : searchHome));
        const url = normalizeUrl(rawUrl);
        const rawHomeUrl = type === "normal-browser" && (!group.homeUrl || isExamplePlaceholder(group.homeUrl))
          ? searchHome : (group.homeUrl || url);
        const homeUrl = normalizeUrl(rawHomeUrl);
        const rawNewTabUrl = type === "normal-browser" && isExamplePlaceholder(group.newTabUrl)
          ? searchHome : (group.newTabUrl || (type === "normal-browser" ? searchHome : homeUrl));
        const newTabUrl = normalizeUrl(rawNewTabUrl);
        const firstTabUseBrowserStartPage = group.firstTabUseBrowserStartPage !== false;
        return {
          ...group,
          confirmTabDeletion: group.confirmTabDeletion !== false,
          type,
          color: normalizeColor(group.color),
          url,
          domain: new URL(url).hostname,
          homeUrl,
          newTabUrl,
          firstTabUseBrowserStartPage,
          searchEngine,
          accountId: group.accountId || null,
          tabs: group.tabs.filter(tab => tab?.anonymous !== true).map(tab => {
            let rawTabUrl = tab.url || url;
            let rawCurrentUrl = tab.currentUrl || tab.url || url;
            if (type === "normal-browser" && isExamplePlaceholder(rawTabUrl)) rawTabUrl = firstTabUseBrowserStartPage ? searchHome : "about:blank";
            if (type === "normal-browser" && isExamplePlaceholder(rawCurrentUrl)) rawCurrentUrl = rawTabUrl;
            return {
              ...tab,
              color: normalizeColor(tab.color, "#64748b"),
              url: type === "normal-browser" && rawTabUrl === "about:blank" ? "about:blank" : normalizeUrl(rawTabUrl),
              currentUrl: type === "normal-browser" && rawCurrentUrl === "about:blank" ? "about:blank" : normalizeUrl(rawCurrentUrl),
              isOpen: false,
              anonymous: false
            };
          })
        };
      }),
      activeGroupId: parsed.activeGroupId || null,
      activeTabId: parsed.activeTabId || null,
      settings: normalizeSettings(parsed.settings),
      permissions: normalizePermissionRules(parsed.permissions, persistentPermissionSessionKeys(parsed.groups))
    };
    if (!state.groups.some(group => group.id === state.activeGroupId)) state.activeGroupId = state.groups[0]?.id || null;
    // Restored tabs are deliberately dormant after startup. The user chooses
    // which tab to run; persisted authentication/session data remains intact.
    state.activeTabId = null;
  } catch (error) {
    storageWritesBlocked = true;
    storageRecoveryWarnings.push(`Структура файла состояния некорректна: ${error.message}. Запись профиля заблокирована.`);
    state = defaultState();
  }
}

function findGroup(groupId) {
  return state.groups.find(group => group.id === groupId);
}

function findTab(tabId) {
  for (const group of state.groups) {
    const tab = group.tabs.find(item => item.id === tabId);
    if (tab) return { group, tab };
  }
  return null;
}

function getPartitionInfo(tabId) {
  const found = findTab(tabId);
  if (found?.tab.anonymous) return { partition: `psb_anon_${tabId}`, directory: null, persistent: false };
  if (found?.group?.type === "normal-browser") {
    const directory = `psb_${found.group.id}`;
    return { partition: `persist:${directory}`, directory, persistent: true };
  }
  const directory = `psb_${tabId}`;
  return { partition: `persist:${directory}`, directory, persistent: true };
}

function getPartition(tabId) {
  return getPartitionInfo(tabId).partition;
}

function getGroupPartitionName(group) {
  return `psb_${group.id}`;
}

async function clearPartitionByName(partitionName, persistent = true) {
  try {
    const partition = session.fromPartition(persistent ? `persist:${partitionName}` : partitionName);
    await partition.flushStorageData();
    await partition.clearStorageData();
    await partition.clearCache();
  } catch (error) {
    console.error(`[PSB session cleanup] ${partitionName}: ${error.message}`);
  }
  if (persistent) {
    if (state.permissions && Object.prototype.hasOwnProperty.call(state.permissions, partitionName)) {
      delete state.permissions[partitionName];
    }
    // Chromium can retain open handles to a partition after its last WebContents
    // is closed. Physical deletion is deferred until the next startup, before
    // any tab sessions are created, to avoid Windows EPERM/EBUSY races.
  }
}

function cleanupOrphanedPartitionTransactionDirs() {
  // If the process crashed while preparing staging files but before writing
  // the durable import journal, no live profile has been moved. Those exact
  // transaction-named directories are safe to remove once no journal exists.
  if (fs.existsSync(SESSION_IMPORT_TRANSACTION_FILE)) return;
  const root = app.getPath("sessionData");
  if (!fs.existsSync(root)) return;
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (error) { console.warn(`[PSB cleanup] Could not inspect abandoned import staging folders: ${error.message}`); return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^psb-import-(?:staging|previous)-\d+-[a-f0-9]{16}$/i.test(entry.name)) continue;
    try { fs.rmSync(path.join(root, entry.name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    catch (error) { console.warn(`[PSB cleanup] Deferred removal of ${entry.name}: ${error.code || error.message}`); }
  }
}

function cleanupOrphanedPartitionDirectories() {
  // Without a trusted state file every profile looks orphaned, so delete nothing.
  if (storageWritesBlocked || !fs.existsSync(STATE_FILE)) return;
  const root = path.join(app.getPath("sessionData"), "Partitions");
  if (!fs.existsSync(root)) return;
  const retained = new Set();
  for (const group of state.groups) {
    if (group.type === "normal-browser") retained.add(`psb_${group.id}`);
    else for (const tab of group.tabs) if (!tab.anonymous) retained.add(`psb_${tab.id}`);
  }
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (error) { console.warn(`[PSB cleanup] Could not inspect old partition folders: ${error.message}`); return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("psb_") || retained.has(entry.name)) continue;
    try {
      fs.rmSync(path.join(root, entry.name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.warn(`[PSB cleanup] Deferred removal of ${entry.name}: ${error.code || error.message}`);
    }
  }
}

function destroyView(tabId) {
  const view = views.get(tabId);
  if (!view) return;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.contentView.removeChildView(view);
    }
    getLiveWebContents(view)?.close();
  } catch {}
  views.delete(tabId);
  editableTabs.delete(tabId);
  tabActivity.delete(tabId);
}

async function deletePersistentPartition(tabId) {
  const info = getPartitionInfo(tabId);
  if (!info.persistent) clearEphemeralPermissionRules(tabId);
  await clearPartitionByName(info.directory || info.partition, info.persistent);
}

function destroyAllViews() {
  for (const tabId of [...views.keys()]) destroyView(tabId);
}

function forceDestroyAllViews() {
  for (const [tabId, view] of [...views.entries()]) {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view);
    } catch {}
    try {
      const webContents = getLiveWebContents(view);
      if (webContents && !webContents.isDestroyed()) webContents.destroy();
    } catch {}
    views.delete(tabId);
    editableTabs.delete(tabId);
    tabActivity.delete(tabId);
  }
}

function emitState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("state:changed", safeStateForRenderer());
  }
}

let stateEmitTimer = null;

// A loading page reports many status changes in a row: redraw the interface once for them.
function emitStateSoon() {
  if (stateEmitTimer) return;
  stateEmitTimer = setTimeout(() => {
    stateEmitTimer = null;
    if (mainWindow && !mainWindow.isDestroyed()) emitState();
  }, 60);
}

const tabIcons = new Map();
const pruneTabIcons = () => { for (const id of tabIcons.keys()) if (!findTab(id)) tabIcons.delete(id); };
function emitTabStatus(tabId, patch) {
  const found = findTab(tabId);
  if (!found) return;
  Object.assign(found.tab, patch);
  // Loading indicators and transient errors are UI state; persist only the URL.
  if (Object.prototype.hasOwnProperty.call(patch, "currentUrl")) saveState();
  emitStateSoon();
}

async function pictureInPicture(contents) {
  if (!contents) return;
  // Sites with their own right-click menu hide ours, so this is also reachable from the tab menu and the player.
  for (const frame of contents.mainFrame.framesInSubtree) {
    const ok = await frame.executeJavaScript(`(async () => {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return true; }
      const area = v => v.clientWidth * v.clientHeight;
      const video = [...document.querySelectorAll("video")].filter(v => v.readyState).sort((a, b) => (a.paused - b.paused) || area(b) - area(a))[0];
      if (!video) return false;
      video.disablePictureInPicture = false;
      await video.requestPictureInPicture();
      return true;
    })()`, true).catch(() => false);
    if (ok) return;
  }
  await notify("Плавающее окно", "На странице не нашлось видео, которое можно открепить. Запустите его и попробуйте ещё раз.");
}

function installContextMenu(targetWebContents, tabId, ownerView) {
  targetWebContents.on("dom-ready", () => targetWebContents.executeJavaScript(MEDIA_HOOK).catch(() => {}));
  targetWebContents.on("will-navigate", async (event, url) => {
    if (!/^(mailto|tel):/i.test(url)) return;
    event.preventDefault();
    const ok = await showInternalDialog({ title: "Внешнее приложение", message: `Открыть ${url.slice(0, 200)}?`,
      buttons: [{ label: "Отмена", value: null }, { label: "Открыть", value: "open", primary: true }] });
    if (ok) await shell.openExternal(url);
  });
  targetWebContents.on("unresponsive", async () => {
    const answer = await showInternalDialog({ title: "Страница не отвечает", message: "Подождать или перезагрузить?",
      buttons: [{ label: "Подождать", value: null }, { label: "Перезагрузить", value: "reload", primary: true }] });
    if (answer && !targetWebContents.isDestroyed()) { targetWebContents.forcefullyCrashRenderer(); targetWebContents.reload(); }
  });
  targetWebContents.on("context-menu", (_event, params) => {
    const found = findTab(tabId);
    const account = found?.tab.accountId ? findAccount(found.tab.accountId) : null;
    const english = state.settings?.language === "en";
    const labels = english
      ? { undo: "undo", redo: "redo", cut: "cut", copy: "copy", paste: "paste", email: "insert email", password: "insert password", selectAll: "select all", reload: "reload" }
      : { undo: "отменить", redo: "повторить", cut: "вырезать", copy: "копировать", paste: "вставить", email: "вставить почту", password: "вставить пароль", selectAll: "выбрать всё", reload: "обновить" };
    const controlType = String(params.formControlType || "none");
    const editableField = Boolean(params.isEditable) && (
      ["input-text", "input-email", "input-password", "input-search", "input-telephone", "input-url", "text-area"].includes(controlType)
    );
    const credentialFrame = params.frame && !params.frame.isDestroyed()
      ? params.frame
      : (targetWebContents.focusedFrame || targetWebContents.mainFrame);
    const credentialTargetKey = `__psb_context_target_${crypto.randomBytes(12).toString("hex")}`;
    const captureCredentialTarget = account && editableField && credentialFrame && !credentialFrame.isDestroyed()
      ? credentialFrame.executeJavaScript(`(() => {
          let target = document.activeElement;
          while (target?.shadowRoot?.activeElement) target = target.shadowRoot.activeElement;
          if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || !target.isConnected) return false;
          Object.defineProperty(window, ${JSON.stringify(credentialTargetKey)}, {
            value: target, configurable: true, enumerable: false, writable: false
          });
          return true;
        })()`).catch(() => false)
      : Promise.resolve(false);
    const template = [
      { label: labels.undo, enabled: Boolean(params.editFlags?.canUndo), click: () => targetWebContents.undo() },
      { label: labels.redo, enabled: Boolean(params.editFlags?.canRedo), click: () => targetWebContents.redo() },
      { type: "separator" },
      { label: labels.cut, enabled: Boolean(params.isEditable && params.editFlags?.canCut), click: () => targetWebContents.cut() },
      { label: labels.copy, enabled: Boolean(params.editFlags?.canCopy || params.selectionText), click: () => targetWebContents.copy() },
      { label: labels.paste, enabled: Boolean(params.isEditable && params.editFlags?.canPaste), click: () => targetWebContents.paste() }
    ];
    if (account) {
      template.push({ type: "separator" });
      template.push(
        { label: labels.email, enabled: editableField && controlType !== "input-password", click: () => fillFocusedCredential(tabId, account.id, "email", credentialFrame, credentialTargetKey, captureCredentialTarget).catch(showCredentialError) },
        { label: labels.password, enabled: editableField && controlType === "input-password", click: () => fillFocusedCredential(tabId, account.id, "password", credentialFrame, credentialTargetKey, captureCredentialTarget).catch(showCredentialError) }
      );
    }
    if (/^https?:/i.test(params.linkURL || "")) {
      const links = [{ label: english ? "copy link" : "копировать ссылку", click: () => clipboard.writeText(params.linkURL) }];
      if (found?.group.type === "normal-browser") links.unshift({
        label: english ? "open link in new tab" : "открыть ссылку в новой вкладке",
        click: () => mainWindow?.webContents.send("browser:command", { openUrl: params.linkURL, groupId: found.group.id })
      });
      template.unshift(...links, { type: "separator" });
    }
    if (params.mediaType === "image" && /^(https?|data|blob):/i.test(params.srcURL || "")) {
      template.push({ type: "separator" },
        ...(found?.group.type === "normal-browser" && /^https?:/i.test(params.srcURL) ? [{ label: english ? "open image in new tab" : "открыть изображение в новой вкладке",
          click: () => mainWindow?.webContents.send("browser:command", { openUrl: params.srcURL, groupId: found.group.id }) }] : []),
        { label: english ? "save image" : "сохранить изображение", click: () => targetWebContents.downloadURL(params.srcURL) },
        { label: english ? "copy image" : "копировать изображение", click: () => targetWebContents.copyImageAt(params.x, params.y) });
    }
    if (params.misspelledWord) {
      template.unshift(...params.dictionarySuggestions.slice(0, 5).map(word => ({ label: word, click: () => targetWebContents.replaceMisspelling(word) })), { type: "separator" });
    }
    template.push({ type: "separator" }, { label: english ? "print" : "печать", click: () => targetWebContents.print() });
    template.push({ type: "separator" },
      { label: labels.selectAll, click: () => targetWebContents.selectAll() },
      { label: labels.reload, click: () => getLiveWebContents(ownerView)?.reload() });
    // Sites often cover the video with their own layers, so the item does not depend on params.mediaType.
    template.push({ label: english ? "video in floating window" : "видео в плавающем окне", click: async () => {
      const frame = params.frame && !params.frame.isDestroyed() ? params.frame : targetWebContents.mainFrame;
      const ok = await frame.executeJavaScript(`(async () => {
        if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return true; }
        const area = v => v.clientWidth * v.clientHeight;
        const video = [...document.querySelectorAll("video")].filter(v => v.readyState).sort((a, b) => (a.paused - b.paused) || area(b) - area(a))[0];
        if (!video) return false;
        video.disablePictureInPicture = false;
        await video.requestPictureInPicture();
        return true;
      })()`, true).catch(() => false);
      if (!ok) await notify("Плавающее окно", "На странице не нашлось видео, которое можно открепить. Запустите его и попробуйте ещё раз.");
    } });
    Menu.buildFromTemplate(template).popup({ window: mainWindow, frame: params.frame || undefined });
  });
}


// Group default, used when the site has no rule of its own.
function groupRule(sessionKey, permission) {
  const group = state.groups.find(item => sessionKey === `psb_${item.id}` || item.tabs.some(tab => sessionKey.endsWith(tab.id)));
  const name = permission === "geolocation-approximate" ? "geolocation" : permission;
  return group?.permissionDefaults?.[name] || state.settings?.permissionDefaults?.[name] || "ask";
}

const SUPPORTED_SITE_PERMISSIONS = [
  "media-audio", "media-video", "display-capture", "geolocation", "geolocation-approximate", "notifications",
  "clipboard-read", "clipboard-sanitized-write", "midi", "midiSysex", "pointerLock",
  "fullscreen", "openExternal", "serial", "usb", "hid", "local-fonts", "idle-detection",
  "local-network", "loopback-network"
];
const ELECTRON_PERMISSION_TYPES = new Set([
  "media", "display-capture", "geolocation", "geolocation-approximate", "notifications",
  "clipboard-read", "clipboard-sanitized-write", "midi", "midiSysex", "pointerLock",
  "fullscreen", "openExternal", "serial", "usb", "hid", "local-fonts", "idle-detection",
  "local-network", "loopback-network"
]);
const PERMISSION_LABELS_RU = {
  "media-audio": "Микрофон", "media-video": "Камера", "display-capture": "Запись экрана и окон",
  geolocation: "Геолокация", "geolocation-approximate": "Приблизительная геолокация", notifications: "Уведомления",
  "clipboard-read": "Чтение буфера обмена", "clipboard-sanitized-write": "Запись в буфер обмена",
  midi: "MIDI-устройства", midiSysex: "MIDI System Exclusive", pointerLock: "Блокировка указателя", fullscreen: "Полноэкранный режим",
  openExternal: "Открытие внешних приложений", serial: "Последовательные устройства", usb: "USB-устройства",
  hid: "Устройства HID", "local-fonts": "Локальные шрифты", "idle-detection": "Состояние активности",
  "local-network": "Локальная сеть", "loopback-network": "Доступ к localhost"
};
const PERMISSION_LABELS_EN = {
  "media-audio": "Microphone", "media-video": "Camera", "display-capture": "Screen and window capture",
  geolocation: "Location", "geolocation-approximate": "Approximate location", notifications: "Notifications",
  "clipboard-read": "Read clipboard", "clipboard-sanitized-write": "Write to clipboard",
  midi: "MIDI devices", midiSysex: "MIDI System Exclusive", pointerLock: "Pointer lock", fullscreen: "Fullscreen",
  openExternal: "Open external applications", serial: "Serial devices", usb: "USB devices",
  hid: "HID devices", "local-fonts": "Local fonts", "idle-detection": "Activity status",
  "local-network": "Local network", "loopback-network": "Localhost access"
};

function permissionKeysForRequest(permission, details = {}) {
  if (permission !== "media") return [permission];
  const types = Array.isArray(details.mediaTypes) ? details.mediaTypes : (details.mediaType ? [details.mediaType] : []);
  const keys = types.filter(type => ["audio", "video"].includes(type)).map(type => `media-${type}`);
  return keys.length ? [...new Set(keys)] : ["media-audio", "media-video"];
}

function permissionSessionKey(tabId) {
  const info = getPartitionInfo(tabId);
  return info.directory || info.partition;
}

function configurePermissionHandlers(ses, sessionKey, isEphemeral) {
  if (permissionConfiguredSessions.has(ses)) return;
  permissionConfiguredSessions.add(ses);
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details = {}) => {
    if (permission === "clipboard-sanitized-write") return true;
    if (!ELECTRON_PERMISSION_TYPES.has(permission)) return false;
    let origin = "";
    try { origin = new URL(requestingOrigin || details.securityOrigin || details.requestingUrl || webContents?.getURL() || "").origin; }
    catch { return false; }
    if (!/^https?:\/\//i.test(origin)) return false;
    const keys = permissionKeysForRequest(permission, details);
    const rules = keys.map(key => isEphemeral
      ? (ephemeralPermissionRules.get(`${sessionKey}|${origin}|${key}`) || groupRule(sessionKey, key))
      : (state.permissions?.[sessionKey]?.[origin]?.[key] || groupRule(sessionKey, key)));
    // An explicit deny wins. Ask remains false here so Chromium proceeds to the request handler.
    return rules.length > 0 && rules.every(rule => rule === "allow");
  });
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    let picked = null;
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } });
      picked = await new Promise(resolve => {
        let choice = null;
        Menu.buildFromTemplate([{ label: "Что показать сайту:", enabled: false },
          ...sources.slice(0, 25).map(source => ({ label: source.name.slice(0, 60).replace(/&/g, "&&"), click: () => { choice = source; } })),
          { type: "separator" }, { label: "Отмена" }]).popup({ window: mainWindow, callback: () => setImmediate(() => resolve(choice)) });
      });
    } catch (error) { logError("display-media", error); }
    try { callback(picked ? { video: picked } : {}); } catch { /* an empty answer refuses the request */ }
  });
  ses.setPermissionRequestHandler(async (webContents, permission, callback, details = {}) => {
    if (permission === "clipboard-sanitized-write") return callback(true);
    let completed = false;
    const finish = allowed => {
      if (completed) return;
      completed = true;
      try { callback(Boolean(allowed)); } catch {}
    };
    try {
      if (!ELECTRON_PERMISSION_TYPES.has(permission)) return finish(false);
      const ownerTabId = permissionOwners.get(webContents);
      const ownerTab = ownerTabId ? findTab(ownerTabId) : null;
      if (!ownerTab) return finish(false);
      let origin = "";
      try { origin = new URL(details.requestingUrl || webContents.getURL()).origin; } catch { return finish(false); }
      if (!/^https?:\/\//i.test(origin)) return finish(false);
      const key = sessionKey;
      const permissionKeys = permissionKeysForRequest(permission, details);
      const existingRules = permissionKeys.map(permissionKey => isEphemeral
        ? (ephemeralPermissionRules.get(`${key}|${origin}|${permissionKey}`) || groupRule(key, permissionKey))
        : (state.permissions?.[key]?.[origin]?.[permissionKey] || groupRule(key, permissionKey)));
      if (existingRules.some(rule => rule === "deny")) return finish(false);
      if (existingRules.length && existingRules.every(rule => rule === "allow")) return finish(true);
      if (!mainWindow || mainWindow.isDestroyed()) return finish(false);
      const english = state.settings?.language === "en";
      const labels = english ? PERMISSION_LABELS_EN : PERMISSION_LABELS_RU;
      const siteName = (() => { try { return new URL(origin).hostname; } catch { return origin; } })();
      const labelText = permissionKeys.map(permissionKey => labels[permissionKey] || permissionKey).join(english ? " and " : " и ");
      const response = await dialog.showMessageBox(mainWindow, {
        type: "question",
        title: english ? "Website permission" : "Разрешение сайта",
        message: english
          ? `${siteName} requests access: ${labelText}.`
          : `Сайт ${siteName} запрашивает доступ: ${labelText}.`,
        detail: english
          ? "Choose whether to allow this request once or save a rule for this browser session."
          : "Можно разрешить доступ один раз или сохранить правило для этой Chromium-сессии.",
        buttons: english
          ? ["Allow once", "Always allow", "Deny", "Always deny"]
          : ["Разрешить один раз", "Всегда разрешать", "Запретить", "Всегда запрещать"],
        defaultId: 2, cancelId: 2, noLink: true
      });
      if (response.response === 1 || response.response === 3) {
        const rule = response.response === 1 ? "allow" : "deny";
        if (isEphemeral) {
          for (const permissionKey of permissionKeys) ephemeralPermissionRules.set(`${key}|${origin}|${permissionKey}`, rule);
        } else {
          state.permissions ||= {};
          state.permissions[key] ||= {};
          state.permissions[key][origin] ||= {};
          for (const permissionKey of permissionKeys) state.permissions[key][origin][permissionKey] = rule;
          saveState();
        }
      }
      finish(response.response === 0 || response.response === 1);
    } catch (error) {
      console.warn(`[PSB permission] ${permission}: ${error.message}`);
      finish(false);
    }
  });
}

function createView(tab) {
  const existing = views.get(tab.id);
  if (existing && getLiveWebContents(existing)) return existing;
  if (existing) {
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(existing); } catch {}
    views.delete(tab.id);
    editableTabs.delete(tab.id);
  }

  const ses = session.fromPartition(getPartition(tab.id));
  trackSessionDownloads(ses);

  // Site permissions are denied until the user explicitly chooses a rule.
  // Rules are scoped to this Chromium session and the requesting origin.
  configurePermissionHandlers(ses, permissionSessionKey(tab.id), tab.anonymous === true);

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      preload: path.join(__dirname, "content-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false
    }
  });

  permissionOwners.set(view.webContents, tab.id);

  // Allow ordinary HTTP(S) authentication popups (for example OAuth sign-in).
  // Non-web protocols remain blocked.
  view.webContents.setWindowOpenHandler(({ url, disposition }) => {
    try {
      const owner = findTab(tab.id);
      if (owner?.group.type === "normal-browser" && !tab.anonymous && /^https?:/i.test(url) && disposition.endsWith("-tab")) {
        const next = { id: makeId("tab"), anonymous: false, name: "Новая вкладка", nameManuallySet: false, email: owner.tab.email || "", accountId: owner.tab.accountId || null,
          url, currentUrl: url, color: owner.tab.color, pageTitle: "", isOpen: false, loading: false, createdAt: new Date().toISOString() };
        owner.group.tabs.splice(owner.group.tabs.indexOf(owner.tab) + 1, 0, next);
        saveState();
        if (disposition === "foreground-tab") activateTab(next.id).catch(error => console.error(error));
        else emitState();
        return { action: "deny" };
      }
      if (url !== "about:blank") parseWebUrl(url);
      return { action: "allow" };
    } catch {}
    return { action: "deny" };
  });
  installContextMenu(view.webContents, tab.id, view);
  guardWebContentsNavigation(view.webContents);
  tabActivity.set(tab.id, Date.now());
  view.webContents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown" || input.type === "mouseDown") tabActivity.set(tab.id, Date.now());
  });
  view.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const shortcut = resolveBrowserShortcut(input, editableTabs.has(tab.id));
    if (!shortcut) return;
    event.preventDefault();
    handleShortcut(tab.id, shortcut);
  });
  view.webContents.on("will-prevent-unload", event => {
    const leave = dialog.showMessageBoxSync(mainWindow, { type: "question", buttons: ["Уйти", "Остаться"], defaultId: 1, cancelId: 1,
      message: "Уйти со страницы?", detail: "Несохранённые изменения могут пропасть." }) === 0;
    if (leave) event.preventDefault();
  });
  view.webContents.on("zoom-changed", (_event, direction) => setPageZoom(view.webContents, direction));
  view.webContents.setAudioMuted(tab.muted === true);
  view.webContents.on("audio-state-changed", () => emitStateSoon());
  view.webContents.on("found-in-page", (_event, result) => {
    if (tab.id !== state.activeTabId) return;
    mainWindow?.webContents.send("page:found", { active: result.activeMatchOrdinal, total: result.matches });
  });
  view.webContents.on("did-create-window", childWindow => {
    permissionOwners.set(childWindow.webContents, tab.id);
    childWindow.webContents.setWindowOpenHandler(({ url }) => {
      try { if (url !== "about:blank") parseWebUrl(url); return { action: "allow" }; } catch {}
      return { action: "deny" };
    });
    installContextMenu(childWindow.webContents, tab.id, view);
    guardWebContentsNavigation(childWindow.webContents);
  });
  view.webContents.on("did-navigate", (_event, url) => {
    const saved = !tab.anonymous && state.settings.siteZoom?.[hostOf(url)];
    view.webContents.setZoomFactor(saved || state.settings.zoom || 1);
    tabActivity.set(tab.id, Date.now());
    const current = findTab(tab.id);
    if (current && updateAutomaticTabTitle(current.tab, current.group.type, fallbackTabTitle(url))) saveState();
    emitTabStatus(tab.id, { currentUrl: url, loading: false });
  });
  view.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame) return;
    emitTabStatus(tab.id, { currentUrl: url });
  });
  view.webContents.on("did-finish-load", () => {
    if (!tab.anonymous) getLibrary().visit(view.webContents.getURL(), view.webContents.getTitle(), pageContext(tab.id));
  });
  view.webContents.on("did-start-loading", () => {
    emitTabStatus(tab.id, { loading: true });
  });
  view.webContents.on("did-stop-loading", () => {
    emitTabStatus(tab.id, { loading: false });
  });
  view.webContents.on("page-title-updated", (_event, title) => {
    const current = findTab(tab.id);
    if (current && updateAutomaticTabTitle(current.tab, current.group.type, title)) saveState();
    emitTabStatus(tab.id, { pageTitle: title });
  });
  view.webContents.on("page-favicon-updated", async (_event, icons) => {
    const url = icons.find(item => /^https?:/i.test(item));
    if (!url) return;
    try {
      const response = await view.webContents.session.fetch(url, { signal: AbortSignal.timeout(4000) });
      const type = response.headers.get("content-type") || "";
      const data = Buffer.from(await response.arrayBuffer());
      if (!response.ok || !type.startsWith("image/") || data.length > 200000) return;
      pruneTabIcons();
      tabIcons.set(tab.id, `data:${type};base64,${data.toString("base64")}`);
      emitStateSoon();
    } catch { /* the lock sign stays without an icon */ }
  });
  view.webContents.on("did-start-navigation", details => { if (details.isMainFrame && !details.isSameDocument) tabIcons.delete(tab.id); });
  view.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (views.get(tab.id) !== view || !getLiveWebContents(view) || !findTab(tab.id)) return;
    emitTabStatus(tab.id, {
      loading: false,
      lastError: describeLoadError(errorCode, errorDescription),
      currentUrl: validatedURL || tab.currentUrl
    });
  });
  view.webContents.on("render-process-gone", (_event, details) => {
    emitTabStatus(tab.id, {
      loading: false,
      lastError: `Процесс страницы завершился: ${details.reason || "неизвестная причина"}.`
    });
  });

  view.webContents.setZoomFactor(Math.min(1.5, Math.max(0.75, Number(state.settings?.zoom) || 1)));
  views.set(tab.id, view);
  return view;
}

function getLiveWebContents(view) {
  const contents = view && view.webContents;
  if (!contents || typeof contents.isDestroyed !== "function") return null;
  try { return contents.isDestroyed() ? null : contents; } catch { return null; }
}

let splitTabId = null;

// Puts the second tab into the right half and returns the area left for the active one.
function layoutSplit(bounds, activeView) {
  const other = views.get(splitTabId);
  if (!getLiveWebContents(other)) return bounds;
  const attached = mainWindow.contentView.children.includes(other);
  if (!bounds || other === activeView) {
    if (attached && other !== activeView) mainWindow.contentView.removeChildView(other);
    return bounds;
  }
  if (!attached) mainWindow.contentView.addChildView(other);
  const half = Math.floor(bounds.width * (state.settings?.splitRatio || 0.5));
  splitArea = bounds;
  resizeHandles.push({ kind: "split", x: bounds.x + half - 3, y: bounds.y, height: bounds.height });
  other.setBounds({ ...bounds, x: bounds.x + half + 3, width: Math.max(0, bounds.width - half - 3) });
  return { ...bounds, width: half - 3 };
}

async function toggleSplit(tabId) {
  const other = views.get(splitTabId);
  const current = state.activeTabId;
  if (splitTabId) {
    if (other && splitTabId !== current && mainWindow.contentView.children.includes(other)) mainWindow.contentView.removeChildView(other);
    splitTabId = null;
  } else if (tabId !== current) {
    await activateTab(tabId);
    splitTabId = tabId;
    await activateTab(current);
  }
  updateActiveViewBounds();
  emitState();
}

let assistant = null;

function updateActiveViewBounds(panelWidthOverride = null) {
  layoutPageViews(panelWidthOverride);
  assistant?.layout(!appPageVisible);
}

const sidebar = createSidebar({ getWindow: () => mainWindow });
let playerShown = false;
const STRIP = 48, SIDE_PANEL = 380;
let resizeHandles = [], splitArea = null;
const sendHandles = () => mainWindow.webContents.send("layout:handles", resizeHandles);
ipcMain.handle("layout:resize", (event, kind, x) => {
  assertTrustedSender(event);
  if (kind === "side") state.settings.sidePanelWidth = Math.round(Math.min(Math.max(260, x - STRIP), mainWindow.getContentSize()[0] * 0.6));
  if (kind === "split" && splitArea) state.settings.splitRatio = Math.min(0.8, Math.max(0.2, (x - splitArea.x) / splitArea.width));
  if (kind === "save") saveState();
  layoutPageViews();
});

function layoutPageViews(panelWidthOverride) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const view = state.activeTabId ? views.get(state.activeTabId) : null;
  const [width, height] = mainWindow.getContentSize();
  const modern = state.settings?.design !== "legacy";
  const position = state.settings?.panelPosition || "top";
  const extra = playerShown ? 30 : 0;
  // These sizes must match styles.css.
  const bars = state.settings?.showBookmarksBar === false ? 84 : 118;
  const top = (modern ? (position === "top" ? bars : 43) : position === "top" ? 130 : 43) + extra;
  const strip = state.settings?.sidebarEnabled !== false ? STRIP : 0;
  const panel = state.settings?.sidePanelWidth || SIDE_PANEL;
  const open = strip && sidebar.open && !appPageVisible ? panel : 0;
  resizeHandles = open ? [{ kind: "side", x: strip + panel - 6, y: top, height: height - top }] : [];
  sidebar.layout(open ? { x: strip, y: top, width: panel - 6, height: height - top } : null);
  if (appPageVisible || !getLiveWebContents(view)) { layoutSplit(null, view); sendHandles(); return; }
  const column = modern ? 230 : Math.min(Math.max(170, Number(panelWidthOverride) || Number(state.settings?.panelWidth) || 210), Math.round(width * 0.45));
  let bounds = { x: strip + open, y: top, width: width - strip - open, height: height - top };
  if (position === "left") { bounds.x += column; bounds.width -= column; }
  else if (position === "right") bounds.width -= column;
  else if (position === "bottom") bounds.height -= 76;
  bounds = layoutSplit(bounds, view);
  sendHandles();
  view.setBounds({ x: Math.max(0, bounds.x), y: Math.max(0, bounds.y), width: Math.max(0, bounds.width), height: Math.max(0, bounds.height) });
}

function restoreActiveSurfaceFocus() {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) return;
  const activeView = !appPageVisible && state.activeTabId ? views.get(state.activeTabId) : null;
  const contents = getLiveWebContents(activeView);
  if (contents && mainWindow.contentView.children.includes(activeView)) {
    contents.focus();
  } else {
    mainWindow.webContents.focus();
  }
}

async function activateTab(tabId) {
  const found = findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("Окно браузера уже закрыто.");

  for (const [id, otherView] of views) {
    const otherContents = getLiveWebContents(otherView);
    if (id !== tabId && id !== splitTabId && otherContents && mainWindow.contentView.children.includes(otherView)) {
      mainWindow.contentView.removeChildView(otherView);
    }
  }

  const view = createView(found.tab);
  const contents = getLiveWebContents(view);
  if (!contents) throw new Error("Представление вкладки уже закрыто.");
  if (!appPageVisible && !mainWindow.contentView.children.includes(view)) {
    mainWindow.contentView.addChildView(view);
  }
  state.activeGroupId = found.group.id;
  state.activeTabId = found.tab.id;
  updateActiveViewBounds();
  found.tab.isOpen = true;
  found.tab.lastOpenedAt = new Date().toISOString();
  tabActivity.set(tabId, Date.now());

  emitState();
  const target = found.tab.currentUrl || found.tab.url;
  if (contents.getURL() !== target) {
    try {
      await configureSessionNetwork(contents.session, target);
      // A tab may have been closed/deleted while network configuration awaited.
      if (views.get(tabId) !== view || contents.isDestroyed() || !findTab(tabId)) {
        return safeStateForRenderer();
      }
      await contents.loadURL(target);
    } catch (error) {
      const stillCurrent = views.get(tabId) === view && !contents.isDestroyed() && Boolean(findTab(tabId));
      const cancelled = error?.code === "ERR_ABORTED" || error?.errno === -3;
      if (stillCurrent && !cancelled) {
        emitTabStatus(tabId, { lastError: error.errno ? describeLoadError(error.errno, error.code) : error.message, loading: false });
      }
    }
  }

  if (views.get(tabId) !== view || contents.isDestroyed() || !findTab(tabId)) {
    return safeStateForRenderer();
  }
  saveState();
  emitState();
  if (!appPageVisible && mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
    contents.focus();
  }
  return safeStateForRenderer();
}

async function suspendInactiveTabs() {
  if (suspendMonitorRunning) return;
  suspendMonitorRunning = true;
  try {
    const settings = state.settings || DEFAULT_SETTINGS;
    if (!settings.autoSuspendEnabled) return;
    const maxIdle = Math.max(1, Number(settings.autoSuspendMinutes) || 30) * 60 * 1000;
    const now = Date.now();
    let changed = false;
    for (const group of state.groups) for (const tab of group.tabs) {
      if (!tab.isOpen || tab.id === state.activeTabId) continue;
      const lastActivity = tabActivity.get(tab.id) || Date.parse(tab.lastOpenedAt || tab.createdAt || 0) || now;
      if (now - lastActivity < maxIdle) continue;
      const view = views.get(tab.id);
      const contents = getLiveWebContents(view);
      if (view && contents) {
        if (contents.isLoading()) continue;
        if (typeof contents.isCurrentlyAudible === "function" && contents.isCurrentlyAudible()) continue;
        if (sessionHasActiveDownloads(contents.session)) continue;
        try {
          const protectedPage = await contents.executeJavaScript(`(() => {
            const controls = [...document.querySelectorAll('input, textarea, select')];
            const dirtyControl = controls.some(control => {
              if (control.disabled || control.readOnly) return false;
              if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)) {
                return control.checked !== control.defaultChecked;
              }
              if (control instanceof HTMLInputElement && control.type === 'password') return Boolean(control.value);
              return control.value !== control.defaultValue;
            });
            const dirtyEditable = [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]
              .some(element => element.innerText.trim().length > 0);
            const playingMedia = [...document.querySelectorAll('audio, video')]
              .some(media => !media.paused && !media.ended);
            return Boolean(dirtyControl || dirtyEditable || playingMedia);
          })()`, true);
          if (protectedPage) continue;
          if (views.get(tab.id) !== view || getLiveWebContents(view) !== contents || !findTab(tab.id)) continue;
        } catch {
          // If the page cannot be inspected safely, prefer keeping it alive.
          continue;
        }
      }
      try { await session.fromPartition(getPartition(tab.id)).flushStorageData(); }
      catch (error) {
        console.warn(`[PSB auto-suspend] flush failed for ${tab.id}: ${error.message}`);
        continue;
      }
      destroyView(tab.id);
      tab.isOpen = false;
      tab.suspendedAt = new Date().toISOString();
      changed = true;
    }
    if (changed) { saveState(); emitState(); }
  } finally {
    suspendMonitorRunning = false;
  }
}

function startAutoSuspendMonitor() {
  if (autoSuspendTimer) clearInterval(autoSuspendTimer);
  autoSuspendTimer = setInterval(() => suspendInactiveTabs().catch(error => console.error("[PSB auto-suspend]", error)), 30 * 1000);
  autoSuspendTimer.unref?.();
}

function handlePageCommand(tabId, command) {
  if (command === "reopen-tab") { reopenClosedTab().catch(error => console.error(error)); return true; }
  if (command === "anonymous-tab") {
    mainWindow?.webContents.focus();
    mainWindow?.webContents.send("browser:command", command);
    return true;
  }
  if (command === "bookmark") { toggleActiveBookmark(); return true; }
  if (command === "history") { showLibraryMenu("history"); return true; }
  if (command === "tab-search") {
    mainWindow?.webContents.focus();
    mainWindow?.webContents.send("browser:command", command);
    return true;
  }
  if (command === "fullscreen") {
    mainWindow?.setFullScreen(!mainWindow.isFullScreen());
    return true;
  }
  if (["find", "address", "new-tab", "close-tab"].includes(command)) {
    mainWindow?.webContents.focus();
    mainWindow?.webContents.send("browser:command", command);
    return true;
  }
  if (command !== "reload" && command !== "print" && !command.startsWith("zoom-")) return false;
  const contents = getLiveWebContents(views.get(tabId));
  if (!contents) return true;
  if (command === "print") contents.print();
  else if (command === "reload") contents.reload();
  else if (command.startsWith("zoom-")) setPageZoom(contents, command.slice(5));
  return true;
}

function handleShortcut(tabId, shortcut) {
  if (handlePageCommand(tabId, shortcut)) return;
  const allTabs = state.groups.flatMap(group => group.tabs);
  if (/^group-[1-9]$/.test(shortcut)) {
    const group = state.groups[Number(shortcut.slice(6)) - 1];
    if (!group) return;
    const currentTab = group.tabs.find(tab => tab.isOpen);
    if (currentTab) activateTab(currentTab.id).catch(error => console.error("[PSB shortcut]", error));
    else {
      state.activeGroupId = group.id;
      state.activeTabId = null;
      const currentView = [...views.values()].find(view => mainWindow?.contentView.children.includes(view));
      if (currentView) mainWindow.contentView.removeChildView(currentView);
      saveState(); emitState();
      restoreActiveSurfaceFocus();
    }
    return;
  }
  if (/^tab-[1-9]$/.test(shortcut)) {
    const index = Number(shortcut.slice(4)) - 1;
    if (allTabs[index]) activateTab(allTabs[index].id).catch(error => console.error("[PSB shortcut]", error));
    return;
  }
  if (shortcut === "next-tab" || shortcut === "previous-tab") {
    if (!allTabs.length) return;
    const currentIndex = allTabs.findIndex(tab => tab.id === (state.activeTabId || tabId));
    const direction = shortcut === "next-tab" ? 1 : -1;
    const nextIndex = (currentIndex + direction + allTabs.length) % allTabs.length;
    activateTab(allTabs[nextIndex].id).catch(error => console.error("[PSB shortcut]", error));
    return;
  }
  if (shortcut === "next-group" || shortcut === "previous-group") {
    if (state.groups.length < 2) return;
    const currentIndex = state.groups.findIndex(group => group.id === state.activeGroupId);
    const direction = shortcut === "next-group" ? 1 : -1;
    const nextGroup = state.groups[(currentIndex + direction + state.groups.length) % state.groups.length];
    const target = nextGroup.tabs.find(tab => tab.isOpen);
    if (target) activateTab(target.id).catch(error => console.error("[PSB shortcut]", error));
    else {
      state.activeGroupId = nextGroup.id;
      state.activeTabId = null;
      saveState(); emitState();
      const currentView = [...views.values()].find(view => mainWindow?.contentView.children.includes(view));
      if (currentView) mainWindow.contentView.removeChildView(currentView);
      restoreActiveSurfaceFocus();
    }
  }
}

ipcMain.on("browser:activity", event => {
  const owned = [...views.entries()].find(([, view]) => view.webContents === event.sender);
  if (owned) tabActivity.set(owned[0], Date.now());
});

ipcMain.on("browser:editable-focus", (event, editable) => {
  const owned = [...views.entries()].find(([, view]) => view.webContents === event.sender);
  if (!owned) return;
  if (editable === true) editableTabs.add(owned[0]);
  else editableTabs.delete(owned[0]);
});
ipcMain.on("browser:chrome-editable-focus", (event, editable) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  chromeEditableFocus = editable === true;
});

ipcMain.on("browser:shortcut", (event, shortcut) => {
  const owned = [...views.entries()].find(([, view]) => view.webContents === event.sender);
  if (!owned || !["next-tab", "previous-tab", "next-group", "previous-group", ...Array.from({ length: 9 }, (_, i) => `tab-${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `group-${i + 1}`)].includes(shortcut)) return;
  handleShortcut(owned[0], shortcut);
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: "#111318",
    title: "Браузер",
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  chromeCollapsed = state.settings?.hidePanelOnStartup === true;
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const shortcut = resolveBrowserShortcut(input, chromeEditableFocus);
    if (!shortcut) return;
    event.preventDefault();
    handleShortcut(state.activeTabId, shortcut);
  });
  mainWindow.loadFile(path.join(__dirname, "index.html"));
  mainWindow.webContents.once("did-finish-load", () => {
    for (const notice of pendingStartupNotices.splice(0)) {
      mainWindow.webContents.send("app:toast", notice);
    }
    if (storageRecoveryWarnings.length) {
      const english = state.settings?.language === "en";
      const details = storageRecoveryWarnings.join("\n\n");
      dialog.showMessageBox(mainWindow, {
        type: storageWritesBlocked ? "error" : "warning",
        title: english ? "Profile recovery" : "Восстановление профиля",
        message: storageWritesBlocked
          ? (english ? "Profile data could not be safely loaded. Saving is disabled to prevent data loss." : "Не удалось безопасно загрузить данные профиля. Запись отключена, чтобы предотвратить потерю данных.")
          : (english ? "Some profile files were restored from automatic backups." : "Некоторые файлы профиля восстановлены из автоматических резервных копий."),
        detail: details,
        buttons: [english ? "OK" : "ОК"],
        noLink: true
      }).catch(() => {});
    }
  });
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    setTimeout(restoreActiveSurfaceFocus, 0);
  });
  mainWindow.on("focus", () => setTimeout(restoreActiveSurfaceFocus, 0));

  const notifyWindowState = () => {
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send("window:maximize-state", mainWindow.isMaximized());
  };
  mainWindow.on("maximize", notifyWindowState);
  mainWindow.on("unmaximize", notifyWindowState);

  mainWindow.on("resize", () => {
    updateActiveViewBounds();
    emitState();
  });
  mainWindow.on("close", () => {
    // The title-bar close button exits the app instead of silently minimizing it.
    isQuitting = true;
    try { saveState(); } catch (error) { console.error("Не удалось сохранить состояние:", error); }
  });
  mainWindow.on("closed", () => {
    destroyAllViews();
    mainWindow = null;
  });
}

function installMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: "файл",
      submenu: [
        {
          label: "свернуть",
          accelerator: "Ctrl+M",
          click: () => mainWindow?.minimize()
        },
        { type: "separator" },
        {
          label: "полностью выйти",
          accelerator: "Ctrl+Shift+Q",
          click: () => {
            isQuitting = true;
            saveState();
            app.quit();
          }
        }
      ]
    }
  ]);
  Menu.setApplicationMenu(menu);
}

function assertTrustedSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Недоверенный источник запроса.");
  }
}

ipcMain.handle("app:get-state", event => {
  assertTrustedSender(event);
  return safeStateForRenderer();
});

ipcMain.handle("window:minimize", event => {
  assertTrustedSender(event);
  mainWindow?.minimize();
});
ipcMain.handle("window:toggle-maximize", event => {
  assertTrustedSender(event);
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle("window:is-maximized", event => {
  assertTrustedSender(event);
  return Boolean(mainWindow?.isMaximized());
});
ipcMain.handle("window:close", event => {
  assertTrustedSender(event);
  mainWindow?.close();
});

ipcMain.handle("accounts:list", event => {
  assertTrustedSender(event);
  return accounts.map(({ id, email, createdAt, color, hasPassword, encryptedPassword }) => ({ id, email, createdAt, color, hasPassword: hasPassword !== false && Boolean(encryptedPassword) }));
});

ipcMain.handle("account:create", async (event, payload) => {
  assertTrustedSender(event);
  const email = String(payload.email || "").trim().slice(0, 254);
  const password = String(payload.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Укажи корректный email.");
  if (!password) throw new Error("Пароль не может быть пустым.");
  if (accounts.some(item => item.email.toLowerCase() === email.toLowerCase())) {
    throw new Error("Аккаунт с такой почтой уже существует.");
  }
  const account = {
    id: makeId("account"),
    email,
    color: normalizeColor(payload.color, "#64748b"),
    encryptedPassword: await encryptPassword(password),
    hasPassword: true,
    createdAt: new Date().toISOString()
  };
  accounts.push(account);
  try { saveAccounts(); }
  catch (error) { accounts = accounts.filter(item => item.id !== account.id); throw error; }
  emitState();
  return { id: account.id, email: account.email, createdAt: account.createdAt, color: account.color };
});

ipcMain.handle("account:update", async (event, payload) => {
  assertTrustedSender(event);
  const account = findAccount(payload.accountId);
  if (!account) throw new Error("Аккаунт не найден.");
  const email = String(payload.email || "").trim().slice(0, 254);
  const password = String(payload.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Укажи корректный email.");
  if (accounts.some(item => item.id !== account.id && item.email.toLowerCase() === email.toLowerCase())) {
    throw new Error("Аккаунт с такой почтой уже существует.");
  }
  const encryptedPassword = password ? await encryptPassword(password) : null;
  const previousState = cloneJson(state);
  const previousAccounts = accounts.map(item => ({ ...item }));
  const previousEmail = account.email;
  account.email = email;
  if (password) { account.encryptedPassword = encryptedPassword; account.hasPassword = true; }
  if (payload.color !== undefined) account.color = normalizeColor(payload.color, account.color || "#64748b");
  for (const group of state.groups) for (const tab of group.tabs) {
    const linkedToAccount = tab.accountId === account.id || (group.type === "normal-browser" && group.accountId === account.id);
    if (linkedToAccount) {
      tab.accountId = account.id;
      tab.email = email;
      tab.color = account.color;
      // Preserve a user-defined/site-derived title; update only titles that followed the old email.
      if (!tab.name || tab.name === previousEmail) tab.name = email;
    }
  }
  try { saveProfileStateAndAccounts(); }
  catch (error) { state = previousState; accounts = previousAccounts; throw error; }
  emitState();
  return { id: account.id, email: account.email, createdAt: account.createdAt, color: account.color };
});

ipcMain.handle("account:delete", (event, { accountId }) => {
  assertTrustedSender(event);
  if (!findAccount(accountId)) return safeStateForRenderer();
  const previousState = cloneJson(state);
  const previousAccounts = accounts.map(item => ({ ...item }));
  accounts = accounts.filter(item => item.id !== accountId);
  for (const group of state.groups) {
    if (group.accountId === accountId) group.accountId = null;
    for (const tab of group.tabs) {
      if (tab.accountId === accountId) { tab.accountId = null; tab.email = ""; tab.color = "#64748b"; }
    }
  }
  try { saveProfileStateAndAccounts(); }
  catch (error) { state = previousState; accounts = previousAccounts; throw error; }
  emitState();
  return safeStateForRenderer();
});

async function fillFocusedCredential(tabId, accountId, fieldType, targetFrame, targetKey, targetCaptured) {
  const found = findTab(tabId);
  if (!found) throw new Error("Вкладка больше не существует.");
  if (state.activeTabId !== tabId || found.tab.accountId !== accountId) {
    throw new Error("Активная вкладка или привязанный аккаунт изменились. Повтори команду.");
  }
  const account = findAccount(accountId);
  if (!account) throw new Error("Сохранённый аккаунт не найден.");
  const view = views.get(tabId);
  const contents = getLiveWebContents(view);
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
  const value = fieldType === "password" ? await decryptPassword(account) : account.email;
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
}

function normalizeNavigationUrl(group, value, anonymous = false) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("Введите адрес сайта или поисковый запрос.");
  if (group?.type === "normal-browser" && raw.toLowerCase() === "about:blank") return "about:blank";
  const isExplicitUrl = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(raw) || /^(localhost|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#]|$)/i.test(raw) || raw.includes(".") || raw.startsWith("[");
  if (group?.type === "normal-browser" && !isExplicitUrl) {
    const engine = engineFor(group, anonymous);
    const query = encodeURIComponent(raw);
    const templates = {
      google: `https://www.google.com/search?q=${query}`,
      duckduckgo: `https://duckduckgo.com/?q=${query}`,
      bing: `https://www.bing.com/search?q=${query}`,
      yandex: `https://ya.ru/search/?text=${query}`
    };
    return templates[engine] || templates.google;
  }
  try { return normalizeUrl(raw); } catch (error) {
    if (group?.type !== "normal-browser") throw error;
    const engine = group.searchEngine || "google";
    const query = encodeURIComponent(raw);
    const templates = {
      google: `https://www.google.com/search?q=${query}`,
      duckduckgo: `https://duckduckgo.com/?q=${query}`,
      bing: `https://www.bing.com/search?q=${query}`
    };
    return templates[engine] || templates.google;
  }
}

ipcMain.handle("group:create", async (event, payload) => {
  assertTrustedSender(event);
  const normalBrowser = payload.normalBrowser === true;
  const searchEngine = ["google", "duckduckgo", "bing"].includes(payload.searchEngine) ? payload.searchEngine : "google";
  const searchHome = searchEngineHome(searchEngine);
  const customStartUrl = String(payload.homeUrl || payload.url || "").trim();
  const url = normalBrowser ? normalizeUrl(customStartUrl || searchHome) : normalizeUrl(payload.url);
  const parsed = new URL(url);
  if (payload.accountId && !findAccount(payload.accountId)) throw new Error("Выбранный аккаунт не найден.");
  const homeUrl = normalBrowser ? normalizeUrl(customStartUrl || searchHome) : normalizeUrl(payload.homeUrl || url);
  const homeHost = new URL(homeUrl).hostname;
  if (!normalBrowser && homeHost !== parsed.hostname && !homeHost.endsWith(`.${parsed.hostname}`)) {
    throw new Error("Домашняя страница изолированной группы должна относиться к её основному домену.");
  }
  const group = {
    id: makeId("group"),
    name: String(payload.name || "").trim().slice(0, 60) || (normalBrowser ? "Обычный браузер" : parsed.hostname),
    domain: parsed.hostname,
    url,
    color: normalizeColor(payload.color),
    type: normalBrowser ? "normal-browser" : "isolated",
    searchEngine,
    homeUrl,
    newTabUrl: normalBrowser ? searchHome : homeUrl,
    firstTabUseBrowserStartPage: normalBrowser ? payload.firstTabUseBrowserStartPage !== false : false,
    accountId: payload.accountId || null,
    confirmTabDeletion: payload.confirmTabDeletion !== false,
    tabs: []
  };
  state.groups.push(group);
  state.activeGroupId = group.id;
  if (normalBrowser) {
    const firstTabUrl = group.firstTabUseBrowserStartPage ? searchHome : (customStartUrl ? homeUrl : "about:blank");
    const account = group.accountId ? findAccount(group.accountId) : null;
    const firstTab = {
      id: makeId("tab"), anonymous: false,
      name: account?.email || "Новая вкладка", nameManuallySet: false, email: account?.email || "",
      accountId: account?.id || null, url: firstTabUrl, currentUrl: firstTabUrl,
      color: account?.color || "#64748b", pageTitle: "", isOpen: false, loading: false,
      createdAt: new Date().toISOString()
    };
    group.tabs.push(firstTab);
    saveState();
    await activateTab(firstTab.id);
  } else {
    saveState();
    emitState();
  }
  return safeStateForRenderer();
});

ipcMain.handle("group:activate", async (event, { groupId }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  group.stripHidden = false; // opening a group brings its label back
  const openTab = group.tabs.find(tab => tab.isOpen);
  if (openTab) return activateTab(openTab.id);
  if (state.activeTabId) {
    const oldView = views.get(state.activeTabId);
    if (oldView && mainWindow.contentView.children.includes(oldView)) {
      mainWindow.contentView.removeChildView(oldView);
    }
  }
  state.activeGroupId = groupId;
  state.activeTabId = null;
  saveState();
  emitState();
  restoreActiveSurfaceFocus();
  return safeStateForRenderer();
});

ipcMain.handle("group:rename", (event, { groupId, name }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  group.name = String(name || "").trim().slice(0, 60) || group.domain;
  saveState();
  emitState();
  return safeStateForRenderer();
});

ipcMain.handle("group:set-color", (event, { groupId, color }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  group.color = normalizeColor(color, group.color || "#64748b");
  saveState(); emitState();
  return safeStateForRenderer();
});

ipcMain.handle("group:update-settings", (event, payload) => {
  assertTrustedSender(event);
  const group = findGroup(payload.groupId);
  if (!group) throw new Error("Группа не найдена.");
  if (Object.prototype.hasOwnProperty.call(payload, "confirmTabDeletion")) {
    group.confirmTabDeletion = payload.confirmTabDeletion !== false;
  }
  for (const flag of ["stripHidden", "barHidden"]) {
    if (Object.prototype.hasOwnProperty.call(payload, flag)) group[flag] = payload[flag] === true;
  }
  if (payload.url !== undefined || payload.homeUrl !== undefined) {
    const url = group.type === "normal-browser" ? group.url : normalizeUrl(payload.url || group.url);
    const domain = new URL(url).hostname;
    if (domain !== group.domain && group.type !== "normal-browser" && group.tabs.length) throw new Error("Сайт можно сменить только у группы без вкладок.");
    const homeUrl = normalizeUrl(payload.homeUrl || url);
    const host = new URL(homeUrl).hostname;
    if (group.type !== "normal-browser" && host !== domain && !host.endsWith(`.${domain}`)) throw new Error("Домашняя страница должна относиться к сайту группы.");
    Object.assign(group, { url, domain, homeUrl }, group.type === "normal-browser" ? {} : { newTabUrl: homeUrl });
  }
  if (payload.permissionDefaults) {
    group.permissionDefaults = Object.fromEntries(Object.entries(payload.permissionDefaults)
      .filter(([name, value]) => SUPPORTED_SITE_PERMISSIONS.includes(name) && ["allow", "deny"].includes(value)));
  }
  saveState();
  emitState();
  return safeStateForRenderer();
});

ipcMain.handle("group:reorder", (event, { fromId, toId }) => {
  assertTrustedSender(event);
  const from = state.groups.findIndex(group => group.id === fromId);
  const to = state.groups.findIndex(group => group.id === toId);
  if (from < 0 || to < 0 || from === to) return safeStateForRenderer();
  const [moved] = state.groups.splice(from, 1);
  state.groups.splice(to, 0, moved);
  saveState();
  emitState();
  return safeStateForRenderer();
});

ipcMain.handle("group:delete", async (event, { groupId }) => {
  assertTrustedSender(event);
  const index = state.groups.findIndex(group => group.id === groupId);
  if (index < 0) throw new Error("Группа не найдена.");
  const group = state.groups[index];
  for (const tab of group.tabs) destroyView(tab.id);
  // Shared normal-browser profiles are cleared once; isolated tabs keep their own profiles.
  if (group.type === "normal-browser") {
    await clearPartitionByName(getGroupPartitionName(group), true);
    for (const tab of group.tabs.filter(item => item.anonymous)) await deletePersistentPartition(tab.id);
  } else {
    for (const tab of group.tabs) await deletePersistentPartition(tab.id);
  }
  const removedTabIds = new Set(group.tabs.map(tab => tab.id));
  state.groups.splice(index, 1);
  state.settings.startTiles = (state.settings.startTiles || []).filter(tile =>
    !(tile.type === "group" && tile.id === groupId) && !(tile.type === "tab" && removedTabIds.has(tile.id))
  );
  state.settings.startTileOrder = (state.settings.startTileOrder || []).filter(key =>
    key !== `group:${groupId}` && ![...removedTabIds].some(tabId => key === `tab:${tabId}`)
  );
  if (state.activeGroupId === groupId) state.activeGroupId = state.groups[0]?.id || null;
  if (!findTab(state.activeTabId)) state.activeTabId = null;
  saveState();
  emitState();
  return safeStateForRenderer();
});

ipcMain.handle("tab:create", async (event, payload) => {
  assertTrustedSender(event);
  const group = findGroup(payload.groupId);
  if (!group) throw new Error("Группа не найдена.");
  const url = normalizeNavigationUrl(group, payload.url || (group.type === "normal-browser" ? startUrl(group, payload.anonymous === true) : (group.homeUrl || group.url || `https://${group.domain}`)), payload.anonymous === true);
  const hostname = new URL(url).hostname;
  if (group.type !== "normal-browser" && hostname !== group.domain && !hostname.endsWith(`.${group.domain}`)) {
    throw new Error(`Эта вкладка должна открывать сайт ${group.domain}.`);
  }

  const anonymous = payload.anonymous === true;
  const requestedAccountId = group.type === "normal-browser" ? group.accountId : (Object.prototype.hasOwnProperty.call(payload, "accountId") ? payload.accountId : group.accountId);
  const accountId = anonymous ? null : (requestedAccountId || null);
  const account = accountId ? findAccount(accountId) : null;
  if (accountId && !account) throw new Error("Выбранный аккаунт не найден.");
  const tab = {
    id: makeId("tab"),
    anonymous,
    name: account ? account.email : (group.type === "normal-browser" ? "Новая вкладка" : "Без аккаунта"),
    nameManuallySet: false,
    email: account ? account.email : "",
    accountId: account ? account.id : null,
    url,
    currentUrl: url,
    color: account?.color || "#64748b",
    pageTitle: "",
    isOpen: true,
    loading: false,
    createdAt: new Date().toISOString()
  };
  group.tabs.push(tab);
  saveState();
  // The tab is shown at once; the page loads in the background.
  activateTab(tab.id).catch(error => console.error("[PSB new tab]", error));
  return safeStateForRenderer();
});

ipcMain.handle("tab:reorder", (event, { groupId, fromId, toId }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  const from = group.tabs.findIndex(tab => tab.id === fromId);
  const to = group.tabs.findIndex(tab => tab.id === toId);
  if (from < 0 || to < 0 || from === to) return safeStateForRenderer();
  const [moved] = group.tabs.splice(from, 1);
  group.tabs.splice(to, 0, moved);
  saveState();
  emitState();
  return safeStateForRenderer();
});

ipcMain.handle("tab:activate", async (event, { tabId }) => {
  assertTrustedSender(event);
  return activateTab(tabId);
});

ipcMain.handle("tab:close", async (event, { tabId }) => {
  assertTrustedSender(event);
  const found = findTab(tabId);
  if (!found) return safeStateForRenderer();
  try {
    const tabSession = session.fromPartition(getPartition(tabId));
    if (found.tab.anonymous) {
      await tabSession.clearStorageData();
      await tabSession.clearCache();
      clearEphemeralPermissionRules(tabId);
    } else await tabSession.flushStorageData();
  } catch {}
  destroyView(tabId);
  found.tab.isOpen = false;
  if (state.activeTabId === tabId) state.activeTabId = null;
  saveState();
  emitState();
  restoreActiveSurfaceFocus();
  return safeStateForRenderer();
});

const closedTabs = []; // kept in memory only, until the browser is closed
async function reopenClosedTab() {
  let entry = closedTabs.pop();
  while (entry && !findGroup(entry.groupId)) entry = closedTabs.pop();
  if (!entry) return;
  const group = findGroup(entry.groupId);
  const tab = { ...entry.tab, id: makeId("tab"), anonymous: false, currentUrl: entry.tab.url, pageTitle: "", isOpen: false, loading: false, createdAt: new Date().toISOString() };
  if (tab.accountId && !findAccount(tab.accountId)) Object.assign(tab, { accountId: null, email: "" });
  group.tabs.splice(entry.index, 0, tab);
  group.stripHidden = false;
  await activateTab(tab.id);
}

ipcMain.handle("tab:delete", async (event, { tabId }) => {
  assertTrustedSender(event);
  const found = findTab(tabId);
  if (!found) return safeStateForRenderer();
  destroyView(tabId);
  if (found.tab.anonymous) {
    clearEphemeralPermissionRules(tabId);
    await clearPartitionByName(`psb_anon_${tabId}`, false);
  } else if (found.group.type === "normal-browser") {
    // The session is shared by the whole group: closing a tab must not sign the user out.
  } else {
    await deletePersistentPartition(tabId);
  }
  const index = found.group.tabs.findIndex(tab => tab.id === tabId);
  if (!found.tab.anonymous) {
    const { name, nameManuallySet, accountId, email, color, pinned } = found.tab;
    closedTabs.push({ groupId: found.group.id, index, tab: { name, nameManuallySet, accountId, email, color, pinned, url: found.tab.currentUrl || found.tab.url } });
    if (closedTabs.length > 25) closedTabs.shift();
  }
  found.group.tabs = found.group.tabs.filter(tab => tab.id !== tabId);
  const wasActive = state.activeTabId === tabId;
  if (wasActive) state.activeTabId = null;
  saveState();
  emitState();
  const neighbour = found.group.tabs[Math.min(index, found.group.tabs.length - 1)];
  if (wasActive && neighbour && isMainGroup(found.group)) await activateTab(neighbour.id);
  return safeStateForRenderer();
});

ipcMain.handle("tab:rename", (event, { tabId, name }) => {
  assertTrustedSender(event);
  const found = findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  found.tab.name = String(name || "").trim().slice(0, 80) || found.tab.name;
  found.tab.nameManuallySet = true;
  saveState();
  emitState();
  return safeStateForRenderer();
});

ipcMain.handle("tab:update-settings", (event, { tabId, name, accountId, color }) => {
  assertTrustedSender(event);
  const found = findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  const resolvedAccountId = found.tab.anonymous ? null : (found.group.type === "normal-browser" ? found.group.accountId : accountId);
  const account = resolvedAccountId ? findAccount(resolvedAccountId) : null;
  if (accountId && !account && !found.tab.anonymous) throw new Error("Аккаунт не найден.");
  const previousName = found.tab.name || "";
  const previousEmail = found.tab.email || "";
  const previousNameWasDefault = !previousName || previousName === previousEmail || previousName === "Без аккаунта";
  found.tab.accountId = account ? account.id : null;
  found.tab.email = account ? account.email : "";
  const requestedName = String(name || "").trim().slice(0, 80);
  found.tab.name = requestedName || (previousNameWasDefault ? (account ? account.email : "Без аккаунта") : previousName);
  if (requestedName && requestedName !== previousName) found.tab.nameManuallySet = true;
  found.tab.color = account ? account.color : (color !== undefined ? normalizeColor(color, found.tab.color || "#64748b") : found.tab.color);
  saveState(); emitState();
  return safeStateForRenderer();
});

ipcMain.handle("tab:home", async (event, tabId) => {
  assertTrustedSender(event);
  const found = findTab(tabId);
  if (!found) return;
  const { group, tab } = found;
  const url = isMainGroup(group) ? startUrl(group, tab.anonymous) : (group.homeUrl || group.url);
  const contents = getLiveWebContents(views.get(tabId));
  tab.currentUrl = url;
  if (contents) await contents.loadURL(url).catch(error => console.error(error));
  saveState(); emitState();
});

ipcMain.handle("tab:navigate", async (event, { tabId, url }) => {
  assertTrustedSender(event);
  const found = findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  const normalized = normalizeNavigationUrl(found.group, url, found.tab.anonymous);
  const hostname = new URL(normalized).hostname;
  if (found.group.type !== "normal-browser" && hostname !== found.group.domain && !hostname.endsWith(`.${found.group.domain}`)) {
    throw new Error(`Адрес не относится к группе ${found.group.domain}.`);
  }
  found.tab.currentUrl = normalized;
  found.tab.lastError = null;
  if (state.activeTabId !== tabId) {
    // activateTab reads currentUrl and performs the single required navigation.
    return activateTab(tabId);
  }
  const view = views.get(tabId) || createView(found.tab);
  const contents = getLiveWebContents(view);
  if (!contents) throw new Error("Представление вкладки уже закрыто.");
  await configureSessionNetwork(contents.session, normalized);
  if (views.get(tabId) !== view || getLiveWebContents(view) !== contents || !findTab(tabId)) return safeStateForRenderer();
  await contents.loadURL(normalized);
  saveState();
  return safeStateForRenderer();
});

ipcMain.handle("tab:back", event => {
  assertTrustedSender(event);
  const view = state.activeTabId ? views.get(state.activeTabId) : null;
  const contents = getLiveWebContents(view);
  if (contents?.canGoBack()) contents.goBack();
});

ipcMain.handle("tab:forward", event => {
  assertTrustedSender(event);
  const view = state.activeTabId ? views.get(state.activeTabId) : null;
  const contents = getLiveWebContents(view);
  if (contents?.canGoForward()) contents.goForward();
});

let findContents = null;

ipcMain.handle("page:find", (event, { text, forward, followUp }) => {
  assertTrustedSender(event);
  const contents = getLiveWebContents(views.get(state.activeTabId));
  if (!contents || typeof text !== "string" || !text) return;
  findContents = contents;
  // In Electron, findNext: true starts a new search session.
  contents.findInPage(text.slice(0, 500), { forward: forward !== false, findNext: !followUp });
});

ipcMain.handle("page:find-stop", event => {
  assertTrustedSender(event);
  if (findContents && !findContents.isDestroyed()) findContents.stopFindInPage("keepSelection");
  findContents = null;
});

ipcMain.handle("tab:reload", event => {
  assertTrustedSender(event);
  const view = state.activeTabId ? views.get(state.activeTabId) : null;
  const contents = getLiveWebContents(view);
  if (contents?.isLoading()) contents.stop();
  else contents?.reload();
});

ipcMain.handle("view:set-bounds", (event, bounds = {}) => {
  assertTrustedSender(event);
  const width = Number(bounds?.panelWidth);
  updateActiveViewBounds(Number.isFinite(width) ? width : null);
});

ipcMain.handle("chrome:set-collapsed", (event, collapsed) => {
  assertTrustedSender(event);
  chromeCollapsed = Boolean(collapsed);
  updateActiveViewBounds();
  return chromeCollapsed;
});

ipcMain.handle("view:set-visible", (event, visible) => {
  assertTrustedSender(event);
  const webViewVisible = Boolean(visible);
  appPageVisible = !webViewVisible;
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const view = state.activeTabId ? views.get(state.activeTabId) : null;
  const contents = getLiveWebContents(view);
  if (webViewVisible) {
    if (view && contents && !mainWindow.contentView.children.includes(view)) {
      mainWindow.contentView.addChildView(view);
    }
  } else if (view && mainWindow.contentView.children.includes(view)) {
    // WebContentsView is a native child and paints above DOM regardless of
    // CSS z-index. Remove it before showing any in-app page or modal overlay.
    mainWindow.contentView.removeChildView(view);
  }
  updateActiveViewBounds();
  if (mainWindow.isFocused()) setTimeout(restoreActiveSurfaceFocus, 0);
  return true;
});

ipcMain.handle("group:close-all-tabs", async (event, { groupId }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) return safeStateForRenderer();
  for (const tab of group.tabs) {
    try {
      const tabSession = session.fromPartition(getPartition(tab.id));
      if (tab.anonymous) {
        await tabSession.clearStorageData();
        await tabSession.clearCache();
        clearEphemeralPermissionRules(tab.id);
      } else await tabSession.flushStorageData();
    } catch {}
    destroyView(tab.id);
    tab.isOpen = false;
  }
  if (group.tabs.some(tab => tab.id === state.activeTabId)) state.activeTabId = null;
  saveState();
  emitState();
  return safeStateForRenderer();
});


ipcMain.handle("group:delete-all-tabs", async (event, { groupId }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  for (const tab of group.tabs) destroyView(tab.id);
  if (group.type === "normal-browser") {
    await clearPartitionByName(getGroupPartitionName(group), true);
    for (const tab of group.tabs.filter(item => item.anonymous)) await deletePersistentPartition(tab.id);
  } else {
    for (const tab of group.tabs) await deletePersistentPartition(tab.id);
  }
  group.tabs = [];
  if (state.activeGroupId === groupId) state.activeTabId = null;
  saveState(); emitState();
  return safeStateForRenderer();
});

ipcMain.handle("permissions:list", event => {
  assertTrustedSender(event);
  const found = state.activeTabId ? findTab(state.activeTabId) : null;
  if (!found) throw new Error("Сначала откройте вкладку сайта.");
  let origin;
  try { origin = new URL(found.tab.currentUrl || found.tab.url).origin; }
  catch { throw new Error("Не удалось определить сайт текущей вкладки."); }
  const key = permissionSessionKey(found.tab.id);
  const rules = state.permissions?.[key]?.[origin] || {};
  return {
    origin,
    permissions: SUPPORTED_SITE_PERMISSIONS.map(name => ({
      name,
      label: (state.settings?.language === "en" ? PERMISSION_LABELS_EN : PERMISSION_LABELS_RU)[name] || name,
      value: found.tab.anonymous
        ? (ephemeralPermissionRules.get(`${key}|${origin}|${name}`) || "ask")
        : (["allow", "deny"].includes(rules[name]) ? rules[name] : "ask")
    }))
  };
});

ipcMain.handle("permissions:list-all", event => {
  assertTrustedSender(event);
  const sessionLabels = new Map();
  for (const group of state.groups) {
    if (group.type === "normal-browser") {
      sessionLabels.set(getGroupPartitionName(group), `${group.name || group.domain || group.id} · ${state.settings?.language === "en" ? "shared browser session" : "общая сессия браузера"}`);
    } else {
      for (const tab of group.tabs || []) {
        if (!tab.anonymous) sessionLabels.set(`psb_${tab.id}`, `${group.name || group.domain || group.id} / ${tab.name || tab.pageTitle || tab.id}`);
      }
    }
  }
  const labels = state.settings?.language === "en" ? PERMISSION_LABELS_EN : PERMISSION_LABELS_RU;
  const rules = [];
  for (const [sessionKey, origins] of Object.entries(state.permissions || {})) {
    for (const [origin, permissions] of Object.entries(origins || {})) {
      for (const [name, value] of Object.entries(permissions || {})) {
        if (!SUPPORTED_SITE_PERMISSIONS.includes(name) || !["allow", "deny"].includes(value)) continue;
        rules.push({ sessionKey, sessionLabel: sessionLabels.get(sessionKey) || sessionKey, origin, name, label: labels[name] || name, value, anonymous: false });
      }
    }
  }
  for (const [compoundKey, value] of ephemeralPermissionRules.entries()) {
    if (!["allow", "deny"].includes(value)) continue;
    const [sessionKey, origin, name] = compoundKey.split("|");
    if (!SUPPORTED_SITE_PERMISSIONS.includes(name)) continue;
    const tabId = sessionKey.startsWith("psb_anon_") ? sessionKey.slice("psb_anon_".length) : "";
    const found = tabId ? findTab(tabId) : null;
    rules.push({ sessionKey, sessionLabel: found ? `${found.group.name || found.group.domain || found.group.id} / ${found.tab.name || found.tab.id}` : sessionKey, origin, name, label: labels[name] || name, value, anonymous: true });
  }
  return rules.sort((a, b) => a.origin.localeCompare(b.origin) || a.sessionLabel.localeCompare(b.sessionLabel) || a.label.localeCompare(b.label));
});

ipcMain.handle("permissions:update-rules", (event, updates) => {
  assertTrustedSender(event);
  if (!Array.isArray(updates) || updates.length > 2000) throw new Error("Некорректный список разрешений.");
  const validPersistentKeys = new Set();
  const validAnonymousKeys = new Set();
  for (const group of state.groups) {
    if (group.type === "normal-browser") validPersistentKeys.add(getGroupPartitionName(group));
    else for (const tab of group.tabs || []) {
      if (tab.anonymous) validAnonymousKeys.add(`psb_anon_${tab.id}`);
      else validPersistentKeys.add(`psb_${tab.id}`);
    }
  }
  const previousPermissions = cloneJson(state.permissions || {});
  const previousEphemeralRules = new Map(ephemeralPermissionRules);
  try {
    for (const update of updates) {
      const sessionKey = String(update?.sessionKey || "");
      const name = String(update?.name || "");
      const value = String(update?.value || "ask");
      let origin;
      try {
        const parsed = new URL(String(update?.origin || ""));
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("protocol");
        origin = parsed.origin;
      } catch {
        throw new Error("Некорректный адрес сайта в разрешении.");
      }
      if (!SUPPORTED_SITE_PERMISSIONS.includes(name) || !["ask", "allow", "deny"].includes(value)) {
        throw new Error("Некорректное правило разрешения.");
      }
      if (validAnonymousKeys.has(sessionKey)) {
        const compound = `${sessionKey}|${origin}|${name}`;
        if (value === "ask") ephemeralPermissionRules.delete(compound);
        else ephemeralPermissionRules.set(compound, value);
      } else if (validPersistentKeys.has(sessionKey)) {
        state.permissions ||= {};
        state.permissions[sessionKey] ||= {};
        state.permissions[sessionKey][origin] ||= {};
        if (value === "ask") delete state.permissions[sessionKey][origin][name];
        else state.permissions[sessionKey][origin][name] = value;
        if (Object.keys(state.permissions[sessionKey][origin]).length === 0) delete state.permissions[sessionKey][origin];
        if (Object.keys(state.permissions[sessionKey]).length === 0) delete state.permissions[sessionKey];
      } else {
        throw new Error("Chromium-сессия для этого разрешения больше не существует.");
      }
    }
    saveState();
  } catch (error) {
    state.permissions = previousPermissions;
    ephemeralPermissionRules.clear();
    for (const [key, value] of previousEphemeralRules) ephemeralPermissionRules.set(key, value);
    throw error;
  }
  emitState();
  return true;
});

ipcMain.handle("permissions:update", (event, payload) => {
  assertTrustedSender(event);
  const found = state.activeTabId ? findTab(state.activeTabId) : null;
  if (!found) throw new Error("Сначала откройте вкладку сайта.");
  let origin;
  try { origin = new URL(found.tab.currentUrl || found.tab.url).origin; }
  catch { throw new Error("Не удалось определить сайт текущей вкладки."); }
  if (!(origin.startsWith("https://") || origin.startsWith("http://"))) throw new Error("Разрешения доступны только для сайтов HTTP и HTTPS.");
  const key = permissionSessionKey(found.tab.id);
  const previousPermissions = found.tab.anonymous ? null : cloneJson(state.permissions || {});
  const previousEphemeral = found.tab.anonymous
    ? new Map([...ephemeralPermissionRules.entries()].filter(([compound]) => compound.startsWith(`${key}|${origin}|`)))
    : null;
  try {
    if (!found.tab.anonymous) {
      state.permissions ||= {};
      state.permissions[key] ||= {};
      state.permissions[key][origin] ||= {};
    }
    for (const name of SUPPORTED_SITE_PERMISSIONS) {
      const value = payload?.[name];
      if (found.tab.anonymous) {
        const ephemeralKey = `${key}|${origin}|${name}`;
        if (["allow", "deny"].includes(value)) ephemeralPermissionRules.set(ephemeralKey, value);
        else ephemeralPermissionRules.delete(ephemeralKey);
      } else if (["allow", "deny"].includes(value)) state.permissions[key][origin][name] = value;
      else delete state.permissions[key][origin][name];
    }
    if (!found.tab.anonymous) {
      if (Object.keys(state.permissions[key][origin]).length === 0) delete state.permissions[key][origin];
      if (Object.keys(state.permissions[key]).length === 0) delete state.permissions[key];
      saveState();
    }
  } catch (error) {
    if (found.tab.anonymous) {
      for (const compound of [...ephemeralPermissionRules.keys()]) {
        if (compound.startsWith(`${key}|${origin}|`)) ephemeralPermissionRules.delete(compound);
      }
      for (const [compound, value] of previousEphemeral) ephemeralPermissionRules.set(compound, value);
    } else state.permissions = previousPermissions;
    throw error;
  }
  return true;
});

ipcMain.handle("settings:update", (event, patch) => {
  assertTrustedSender(event);
  state.settings = normalizeSettings({ ...state.settings, ...(patch || {}) });
  for (const view of views.values()) {
    getLiveWebContents(view)?.setZoomFactor(state.settings.zoom);
  }
  updateActiveViewBounds();
  saveState(); emitState();
  return safeStateForRenderer();
});

ipcMain.handle("settings:clear-cache", async event => {
  assertTrustedSender(event);
  for (const group of state.groups) for (const tab of group.tabs) {
    try {
      const ses = session.fromPartition(getPartition(tab.id));
      await ses.clearCache();
      // Deliberately do not clear cookies, local storage, passwords or settings.
    } catch (error) { console.error(`[PSB cache cleanup] ${tab.id}: ${error.message}`); }
  }
  return true;
});

ipcMain.handle("settings:clear-site-data", async event => {
  assertTrustedSender(event);
  for (const group of state.groups) for (const tab of group.tabs) {
    try {
      const ses = session.fromPartition(getPartition(tab.id));
      await ses.flushStorageData();
      await ses.clearStorageData();
      await ses.clearCache();
      const view = views.get(tab.id);
      getLiveWebContents(view)?.reload();
    } catch (error) {
      console.error(`[PSB site data cleanup] ${tab.id}: ${error.message}`);
    }
  }
  return true;
});

ipcMain.handle("app:open-author-link", async (event, target) => {
  assertTrustedSender(event);
  const allowed = { tetrania: "https://t.me/tetrania", shitrania: "https://t.me/shitrania" };
  if (!allowed[target]) throw new Error("Недопустимая ссылка.");
  await shell.openExternal(allowed[target]);
  return true;
});

async function showInternalDialog(spec) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const id = makeId("modal-dialog");
  return new Promise(resolve => {
    pendingModalDialogs.set(id, resolve);
    mainWindow.webContents.send("app-modal:dialog", { id, spec, theme: state.settings?.theme || "dark" });
  });
}

ipcMain.on("app-modal:dialog-result", (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !payload || typeof payload.id !== "string") return;
  const resolve = pendingModalDialogs.get(payload.id);
  if (!resolve) return;
  pendingModalDialogs.delete(payload.id);
  resolve(payload.value ?? null);
});

const MAX_BACKUP_FILE_BYTES = DEFAULT_MAX_FILE_BYTES;
const MAX_BACKUP_SESSION_BYTES = DEFAULT_MAX_TOTAL_BYTES;
const MAX_BACKUP_ARCHIVE_BYTES = 850 * 1024 * 1024;

function selectedIds(selection, fieldName, fallback) {
  return new Set(Array.isArray(selection?.[fieldName])
    ? selection[fieldName].filter(id => typeof id === "string")
    : fallback);
}

async function buildBackupPayload(selection = {}) {
  ensureStorageWritable();
  const includeGroups = selection.includeGroups === true;
  const includeTabs = includeGroups && selection.includeTabs !== false;
  const includeAccounts = selection.includeAccounts === true;
  const includePasswords = includeAccounts && selection.includePasswords === true;
  const includeSettings = selection.includeSettings === true;
  const includeSessionData = selection.includeSessionData === true && includeGroups && includeTabs;
  const selectedGroupIds = selectedIds(selection, "groupIds", state.groups.map(group => group.id));
  const selectedTabIds = selectedIds(selection, "tabIds", state.groups.flatMap(group => group.tabs.filter(tab => !tab.anonymous).map(tab => tab.id)));
  const selectedAccountIds = selectedIds(selection, "accountIds", accounts.map(account => account.id));

  const exportedGroups = includeGroups
    ? JSON.parse(JSON.stringify(state.groups.filter(group => selectedGroupIds.has(group.id)).map(group => ({
        ...group,
        tabs: includeTabs ? (group.tabs || []).filter(tab => !tab.anonymous && selectedTabIds.has(tab.id)) : []
      }))))
    : [];
  if (includeGroups && !exportedGroups.length) throw new Error("В резервную копию не выбрана ни одна группа.");
  if (includeTabs && exportedGroups.every(group => !group.tabs.length) && includeSessionData) {
    throw new Error("Для экспорта данных сессий выбери хотя бы одну вкладку.");
  }

  const includedAccounts = includeAccounts ? accounts.filter(account => selectedAccountIds.has(account.id)) : [];
  if (includeAccounts && !includedAccounts.length) throw new Error("В резервную копию не выбран ни один аккаунт.");
  const includedAccountIds = new Set(includedAccounts.map(account => account.id));
  for (const group of exportedGroups) {
    if (group.accountId && !includedAccountIds.has(group.accountId)) group.accountId = null;
    for (const tab of group.tabs || []) {
      if (tab.accountId && !includedAccountIds.has(tab.accountId)) { tab.accountId = null; tab.email = ""; }
    }
  }

  const settingsForExport = includeSettings ? normalizeSettings(state.settings) : { ...DEFAULT_SETTINGS, startTiles: [], startTileOrder: [] };
  const allowedPermissionKeys = new Set();
  if (!includeGroups) {
    for (const key of Object.keys(state.permissions || {})) allowedPermissionKeys.add(key);
  } else {
    for (const group of exportedGroups) {
      if (group.type === "normal-browser") allowedPermissionKeys.add(getGroupPartitionName(group));
      else for (const tab of group.tabs || []) allowedPermissionKeys.add(`psb_${tab.id}`);
    }
  }
  const selectedPermissions = {};
  if (includeSettings) {
    for (const key of allowedPermissionKeys) {
      if (state.permissions?.[key]) selectedPermissions[key] = state.permissions[key];
    }
  }
  const exportedState = {
    ...JSON.parse(JSON.stringify(state)),
    groups: exportedGroups,
    activeGroupId: exportedGroups.some(group => group.id === state.activeGroupId) ? state.activeGroupId : (exportedGroups[0]?.id || null),
    activeTabId: includeTabs && exportedGroups.some(group => group.tabs?.some(tab => tab.id === state.activeTabId)) ? state.activeTabId : null,
    settings: settingsForExport,
    permissions: selectedPermissions
  };

  const portableAccounts = await Promise.all(includedAccounts.map(async account => ({
    id: account.id,
    email: account.email,
    createdAt: account.createdAt,
    color: normalizeColor(account.color, "#64748b"),
    password: includePasswords && account.encryptedPassword && account.hasPassword !== false ? await decryptPassword(account) : null
  })));

  const partitions = [];
  let totalSessionBytes = 0;
  if (includeSessionData) {
    const profiles = new Map();
    for (const group of exportedGroups) {
      for (const tab of group.tabs || []) {
        const name = group.type === "normal-browser" ? getGroupPartitionName(group) : `psb_${tab.id}`;
        if (!profiles.has(name)) profiles.set(name, getPartition(tab.id));
      }
    }
    const partitionRoot = path.join(app.getPath("sessionData"), "Partitions");
    for (const name of profiles.keys()) {
      const root = path.join(partitionRoot, name);
      // Preserve an explicit empty profile too: in replace mode it means that
      // the selected destination profile should become empty, not stay stale.
      const collected = collectProfileFiles(root, {
        maxFileBytes: MAX_BACKUP_FILE_BYTES,
        maxTotalBytes: Math.max(0, MAX_BACKUP_SESSION_BYTES - totalSessionBytes)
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
      includeGroups, includeTabs, includeAccounts, includePasswords, includeSettings, includeSessionData,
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
    partitions
  };
}

async function createBackupArchive(destinationPath, password, selection) {
  const payload = await buildBackupPayload(selection);
  const serializedPayload = Buffer.from(JSON.stringify(payload), "utf8");
  const archive = await encryptBackupEnvelope(serializedPayload, password);
  if (archive.length > MAX_BACKUP_ARCHIVE_BYTES) {
    throw new Error("Размер подготовленного архива превышает 850 МБ. Архив не сохранён; уменьши состав выбранных данных.");
  }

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
    fs.writeFileSync(temporaryBackup, archive, { mode: 0o600, flag: "wx" });
    const descriptor = fs.openSync(temporaryBackup, "r");
    try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }

    // Verify the exact bytes that reached disk before replacing an older backup.
    const writtenArchive = fs.readFileSync(temporaryBackup);
    const verified = await decodeAndValidateBackup(writtenArchive, password);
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
}

ipcMain.handle("backup:inventory", event => {
  assertTrustedSender(event);
  return {
    groups: state.groups.map(group => ({
      id: group.id,
      name: group.name || group.domain || group.url,
      type: group.type || "isolated",
      tabs: (group.tabs || []).filter(tab => !tab.anonymous).map(tab => ({ id: tab.id, name: tab.name || tab.pageTitle || tab.currentUrl || tab.url }))
    })),
    accounts: accounts.map(account => ({ id: account.id, email: account.email }))
  };
});

ipcMain.handle("backup:export", async (event, selection = {}) => {
  assertTrustedSender(event);
  if (backupActionInProgress || backupRestartMode) throw new Error("Операция резервного копирования уже выполняется.");
  backupActionInProgress = true;
  let scheduled = false;
  try {
    const includeGroups = selection.includeGroups === true;
    const includeTabs = includeGroups && selection.includeTabs !== false;
    const includeAccounts = selection.includeAccounts === true;
    const includeSettings = selection.includeSettings === true;
    const groupIds = Array.isArray(selection.groupIds) ? selection.groupIds.filter(id => typeof id === "string") : state.groups.map(group => group.id);
    const tabIds = Array.isArray(selection.tabIds) ? selection.tabIds.filter(id => typeof id === "string") : state.groups.flatMap(group => group.tabs.filter(tab => !tab.anonymous).map(tab => tab.id));
    const accountIds = Array.isArray(selection.accountIds) ? selection.accountIds.filter(id => typeof id === "string") : accounts.map(account => account.id);
    const normalizedSelection = {
      includeGroups,
      includeTabs,
      includeAccounts,
      includePasswords: includeAccounts && selection.includePasswords === true,
      includeSettings,
      includeSessionData: includeGroups && includeTabs && selection.includeSessionData === true,
      groupIds,
      tabIds,
      accountIds
    };
    if (!includeGroups && !includeAccounts && !includeSettings) throw new Error("Выбери хотя бы одну категорию данных.");
    if (includeGroups && groupIds.length === 0) throw new Error("Выбери хотя бы одну группу.");
    if (includeAccounts && accountIds.length === 0) throw new Error("Выбери хотя бы один аккаунт.");
    await ensureSafeStorageAvailable();
    if (fs.existsSync(PENDING_BACKUP_EXPORT_FILE) || fs.existsSync(PENDING_BACKUP_IMPORT_FILE)) {
      throw new Error("Найдена незавершённая операция резервного копирования. Перезапусти приложение и проверь её результат.");
    }

    const english = state.settings?.language === "en";
    const choice = await dialog.showSaveDialog(mainWindow, {
      title: english ? "Export data" : "Экспорт данных",
      defaultPath: "private-session-browser.psbbackup",
      filters: [{ name: "PSB backup", extensions: ["psbbackup"] }]
    });
    if (choice.canceled || !choice.filePath) return false;
    let destinationPath = choice.filePath;
    if (!/\.psbbackup$/i.test(destinationPath)) destinationPath += ".psbbackup";

    const credentials = await showInternalDialog({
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

    const selectedGroupCount = state.groups.filter(group => groupIds.includes(group.id)).length;
    const selectedTabCount = state.groups.reduce((sum, group) => sum + (group.tabs || []).filter(tab => !tab.anonymous && tabIds.includes(tab.id)).length, 0);
    const selectedAccountCount = accounts.filter(account => accountIds.includes(account.id)).length;
    const confirmation = await showInternalDialog({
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
      encryptedPassword: await encryptProtectedString(credentials.password),
      selection: normalizedSelection
    };
    fs.mkdirSync(STATE_DIR, { recursive: true });
    atomicWriteFileSync(PENDING_BACKUP_EXPORT_FILE, JSON.stringify(pending), { backup: false, mode: 0o600 });
    backupRestartMode = "export";
    scheduled = true;
    app.quit();
    return true;
  } finally {
    if (!scheduled) backupActionInProgress = false;
  }
});

async function applyPendingBackupExport() {
  if (!fs.existsSync(PENDING_BACKUP_EXPORT_FILE)) return;
  try {
    if (fs.existsSync(PENDING_BACKUP_IMPORT_FILE)) throw new Error("Одновременно подготовлены экспорт и импорт. Автоматическая операция остановлена для защиты данных.");
    const pending = JSON.parse(fs.readFileSync(PENDING_BACKUP_EXPORT_FILE, "utf8"));
    if (pending?.version !== 1 || typeof pending.destinationPath !== "string" || typeof pending.encryptedPassword !== "string" || !pending.selection || typeof pending.selection !== "object") {
      throw new Error("Задание экспорта повреждено или имеет неподдерживаемый формат.");
    }
    const destinationPath = path.resolve(pending.destinationPath);
    const protectedPaths = [STATE_FILE, ACCOUNTS_FILE, PENDING_BACKUP_EXPORT_FILE, PENDING_BACKUP_IMPORT_FILE].map(value => path.resolve(value).toLowerCase());
    const protectedRoots = [STATE_DIR, path.join(app.getPath("sessionData"), "Partitions")].map(value => `${path.resolve(value).toLowerCase()}${path.sep.toLowerCase()}`);
    if (protectedPaths.includes(destinationPath.toLowerCase()) || protectedRoots.some(root => destinationPath.toLowerCase().startsWith(root))) {
      throw new Error("Нельзя сохранять резервную копию внутри служебных файлов или папок профиля браузера. Выбери другое место.");
    }
    const password = await decryptProtectedString(pending.encryptedPassword);
    const result = await createBackupArchive(destinationPath, password, pending.selection);
    fs.rmSync(PENDING_BACKUP_EXPORT_FILE, { force: true });
    pendingStartupNotices.push(`Резервная копия создана: ${path.basename(result.filePath)}.`);
    if (pending.shutdownWarnings?.length) {
      pendingStartupNotices.push(`Предупреждение при завершении предыдущего процесса: ${pending.shutdownWarnings.join("; ")}`);
    }
  } catch (error) {
    const failedPath = `${PENDING_BACKUP_EXPORT_FILE}.failed`;
    try { fs.rmSync(failedPath, { force: true }); fs.renameSync(PENDING_BACKUP_EXPORT_FILE, failedPath); } catch {}
    pendingStartupNotices.push(`Не удалось создать резервную копию. Исходные данные не удалены. Причина: ${error.message}`);
    console.error(`[PSB backup export] ${error.stack || error.message}`);
  }
}

async function decodeAndValidateBackup(buffer, password) {
  const decodedBytes = await decryptBackupEnvelope(buffer, password, { maxOutputLength: 1100 * 1024 * 1024 });
  let decoded;
  try { decoded = JSON.parse(decodedBytes.toString("utf8")); }
  catch { throw new Error("Архив повреждён или содержит некорректные данные."); }
  if (decoded.format !== "PSB-BACKUP" || ![1, 2, 3].includes(decoded.version) || !Array.isArray(decoded.state?.groups) || !Array.isArray(decoded.accounts) || !Array.isArray(decoded.partitions)) throw new Error("Структура резервной копии не поддерживается.");
  if (decoded.state.groups.length > 500 || decoded.partitions.length > 500 || decoded.accounts.length > 10000) throw new Error("В архиве превышено допустимое количество записей.");
  const tabIds = new Set(), groupIds = new Set();
  for (const group of decoded.state.groups) {
    if (!group || !/^group_[a-z0-9_-]+$/i.test(group.id || "") || groupIds.has(group.id) || !Array.isArray(group.tabs) || group.tabs.length > 1000) throw new Error("Некорректная структура группы.");
    groupIds.add(group.id);
    try {
      normalizeUrl(group.url);
      if (group.homeUrl) normalizeUrl(group.homeUrl);
      if (group.newTabUrl) normalizeUrl(group.newTabUrl);
    } catch { throw new Error("В архиве обнаружен некорректный адрес группы или её стартовой страницы."); }
    for (const tab of group.tabs) {
      if (!tab || !/^tab_[a-z0-9_-]+$/i.test(tab.id || "") || tabIds.has(tab.id)) throw new Error("Некорректный или повторяющийся идентификатор вкладки.");
      tabIds.add(tab.id);
      try {
        if (!(group.type === "normal-browser" && tab.url === "about:blank")) normalizeUrl(tab.url);
        if (tab.currentUrl && !(group.type === "normal-browser" && tab.currentUrl === "about:blank")) normalizeUrl(tab.currentUrl);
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
      color: normalizeColor(item.color)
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
      if (decodedSize > MAX_BACKUP_FILE_BYTES) throw new Error("Один из файлов сессии превышает лимит 600 МБ.");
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
      if (totalSessionBytes > MAX_BACKUP_SESSION_BYTES || totalEncodedBytes > 850 * 1024 * 1024) {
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
    ? persistentPermissionSessionKeys(decoded.state.groups)
    : new Set(Object.keys(decoded.state.permissions || {}).filter(key => /^psb_(?:group|tab)_[a-z0-9_-]+$/i.test(key)));
  const restoredState = {
    ...decoded.state,
    activeGroupId: groupIds.has(decoded.state.activeGroupId) ? decoded.state.activeGroupId : (decoded.state.groups[0]?.id || null),
    activeTabId: tabIds.has(decoded.state.activeTabId) ? decoded.state.activeTabId : null,
    settings: normalizeSettings(decoded.state.settings),
    permissions: normalizePermissionRules(decoded.state.permissions, permissionKeys)
  };
  return { restoredState, restoredAccounts, accountPasswords, partitions: decoded.partitions };
}

function backupConflictMode(selection = {}) {
  return ["merge", "replace", "keep", "copy"].includes(selection.conflictMode) ? selection.conflictMode : "merge";
}

function importSelectedIds(selection, fieldName, fallback) {
  return new Set(Array.isArray(selection[fieldName])
    ? selection[fieldName].filter(value => typeof value === "string")
    : fallback);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

async function applyDecodedBackup(decoded, selection = {}) {
  ensureStorageWritable();
  const includeGroups = selection.includeGroups === true;
  const includeTabs = includeGroups && selection.includeTabs !== false;
  const includeAccounts = selection.includeAccounts === true;
  const includePasswords = includeAccounts && selection.includePasswords === true;
  const includeSettings = selection.includeSettings === true;
  const includeSessionData = selection.includeSessionData === true && includeGroups && includeTabs;
  const conflictMode = backupConflictMode(selection);
  const currentState = cloneJson(state);
  const currentAccounts = accounts.slice();
  const sourceGroups = includeGroups ? decoded.restoredState.groups : [];
  const sourceGroupIds = importSelectedIds(selection, "groupIds", sourceGroups.map(group => group.id));
  const sourceTabIds = importSelectedIds(selection, "tabIds", sourceGroups.flatMap(group => group.tabs.map(tab => tab.id)));
  const sourceAccountIds = importSelectedIds(selection, "accountIds", decoded.restoredAccounts.map(account => account.id));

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
      encryptedPassword: includePasswords && typeof archivePassword === "string" ? await encryptPassword(archivePassword) : null,
      hasPassword: includePasswords && typeof archivePassword === "string"
    };
    if (!existing) {
      nextAccounts.push(importedAccountCredentials(importedSource, includePasswords));
      accountIdMap.set(source.id, source.id);
      continue;
    }
    if (conflictMode === "copy") {
      const copiedId = makeId("account");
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
  const nextState = cloneJson(currentState);
  const groupPlans = [];

  for (const sourceGroup of sourceGroups) {
    if (!sourceGroupIds.has(sourceGroup.id)) continue;
    const existingGroup = nextState.groups.find(group => group.id === sourceGroup.id);
    let targetGroupId = sourceGroup.id;
    if (existingGroup && conflictMode === "copy") targetGroupId = makeId("group");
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
        const tabConflict = findTab(targetTabId);
        if (conflictMode === "copy" && tabConflict && !(existingGroup && conflictMode === "copy")) targetTabId = makeId("tab");
        if (existingGroup && conflictMode === "copy") targetTabId = makeId("tab");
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
        || findTab(sourceTab.id)?.tab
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
    const importedSettings = normalizeSettings(decoded.restoredState.settings);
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
      nextState.settings = normalizeSettings({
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

  const persistedNextState = createPersistedStateSnapshot(nextState);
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
      markerPath: SESSION_IMPORT_TRANSACTION_FILE,
      sessionDataRoot: app.getPath("sessionData"),
      partitions: decoded.partitions,
      partitionMap,
      transactionId: sessionImportTransactionId,
      stateData: stateJson,
      accountsData: accountsJson
    });
  }

  try {
    commitJsonPairTransaction(PROFILE_TRANSACTION_FILE, [
      { path: STATE_FILE, data: stateJson },
      { path: ACCOUNTS_FILE, data: accountsJson }
    ]);
  } catch (error) {
    partitionTransaction.rollback();
    throw error;
  }
  state = nextState;
  accounts = nextAccounts;
  partitionTransaction.finalize();
}

async function applyPendingBackupImport() {
  const pendingPath = PENDING_BACKUP_IMPORT_FILE;
  if (!fs.existsSync(pendingPath)) return;
  try {
    if (fs.existsSync(PENDING_BACKUP_EXPORT_FILE)) throw new Error("Одновременно подготовлены экспорт и импорт. Автоматическая операция остановлена для защиты данных.");
    const pending = JSON.parse(fs.readFileSync(pendingPath, "utf8"));
    if (pending?.version !== 1 || typeof pending.encryptedPassword !== "string" || !pending.selection
      || !(typeof pending.archivePath === "string" || typeof pending.archiveBase64 === "string")) {
      throw new Error("Задание импорта повреждено или имеет неподдерживаемый формат.");
    }
    loadState();
    loadAccounts();
    const password = await decryptProtectedString(pending.encryptedPassword);
    const archive = typeof pending.archivePath === "string"
      ? readVerifiedArchive(pending.archivePath, {
          maxBytes: MAX_BACKUP_ARCHIVE_BYTES,
          expectedSize: pending.archiveSize,
          expectedSha256: pending.archiveSha256
        }).data
      : Buffer.from(pending.archiveBase64, "base64");
    if (archive.length > MAX_BACKUP_ARCHIVE_BYTES) throw new Error("Размер резервной копии превышает допустимый лимит 850 МБ.");
    const decoded = await decodeAndValidateBackup(archive, password);
    await applyDecodedBackup(decoded, pending.selection || {});
    fs.rmSync(pendingPath, { force: true });
    pendingStartupNotices.push("Импорт завершён. Выбранные данные восстановлены.");
  } catch (error) {
    console.error(`[PSB backup restore] Restore could not be completed: ${error.stack || error.message}`);
    const failedPath = `${pendingPath}.failed`;
    try { fs.rmSync(failedPath, { force: true }); fs.renameSync(pendingPath, failedPath); } catch {}
    pendingStartupNotices.push(`Не удалось завершить импорт. Предыдущие данные сохранены или восстановлены. Причина: ${error.message}`);
  }
}

ipcMain.handle("backup:import", async event => {
  assertTrustedSender(event);
  if (backupActionInProgress || backupRestartMode) throw new Error("Операция резервного копирования уже выполняется.");
  backupActionInProgress = true;
  let scheduled = false;
  try {
    const english = state.settings?.language === "en";
    if (fs.existsSync(PENDING_BACKUP_EXPORT_FILE) || fs.existsSync(PENDING_BACKUP_IMPORT_FILE)) {
      throw new Error("Найдена незавершённая операция резервного копирования. Перезапусти приложение и проверь её результат.");
    }
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: english ? "Import data from backup" : "Импорт данных из резервной копии",
      properties: ["openFile"],
      filters: [{ name: "PSB backup", extensions: ["psbbackup"] }]
    });
    if (choice.canceled || !choice.filePaths[0]) return false;
    const credentials = await showInternalDialog({
      title: english ? "Decrypt backup" : "Расшифровка резервной копии",
      fields: [{ name: "password", label: english ? "Archive password" : "Пароль архива", type: "password", required: true }],
      buttons: [{ label: english ? "Cancel" : "Отмена", value: null }, { label: english ? "Decrypt" : "Расшифровать", value: "submit", primary: true }]
    });
    if (!credentials?.password) return false;
    const archivePath = path.resolve(choice.filePaths[0]);
    const archiveSnapshot = readVerifiedArchive(archivePath, { maxBytes: MAX_BACKUP_ARCHIVE_BYTES });
    const archive = archiveSnapshot.data;
    const decoded = await decodeAndValidateBackup(archive, credentials.password);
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
    const selection = await showInternalDialog({
      title: english ? "Backup contents and import options" : "Состав архива и параметры импорта",
      message: english
        ? `Archive: ${groups.length} groups, ${tabCount} tabs, ${accountsInArchive.length} accounts, ${decoded.partitions.length} Chromium profiles.\n\nMerge keeps local records that are not selected and preserves existing Chromium sessions (including their cookies and site storage); profile data from the archive is applied to new profiles. Replace overwrites matching selected records and replaces selected Chromium profiles when session data is checked. Unselected groups, tabs and accounts remain untouched. Passwords and session data are imported only when explicitly selected.${hasSharedSessionGroups ? "\n\nRegular-browser tabs share one Chromium profile. Selecting session data for any selected tab imports/replaces the complete shared profile of that group." : ""}`
        : `В архиве: ${groups.length} групп, ${tabCount} вкладок, ${accountsInArchive.length} аккаунтов, ${decoded.partitions.length} профилей Chromium.\n\n«Объединить» сохраняет локальные записи, которые не выбраны для импорта, и сохраняет существующие браузерные сессии вместе с их Cookies и хранилищами; данные профиля из архива применяются к новым профилям. «Перезаписать» заменяет совпадающие выбранные записи и, если отмечены данные сессий, полностью заменяет выбранные профили Chromium. Неотмеченные группы, вкладки и аккаунты не затрагиваются. Пароли и данные сессий импортируются только при явном выборе.${hasSharedSessionGroups ? "\n\nВкладки группы «Обычный браузер» используют один профиль Chromium. Импорт данных сессии хотя бы для одной выбранной вкладки затрагивает весь общий профиль этой группы." : ""}`,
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
    selection.conflictMode = selection.conflictMode === "replace" ? "replace" : "merge";
    if (!selection.includeGroups && !selection.includeAccounts && !selection.includeSettings) {
      throw new Error("Выбери хотя бы одну категорию данных для импорта.");
    }
    if (selection.includeGroups && selection.groupIds.length === 0) throw new Error("Выбери хотя бы одну группу для импорта.");
    if (selection.includeAccounts && selection.accountIds.length === 0) throw new Error("Выбери хотя бы один аккаунт для импорта.");
    await ensureSafeStorageAvailable();

    const modeDescription = selection.conflictMode === "replace"
      ? (english ? "Matching selected records and selected Chromium profiles will be replaced by archive data." : "Совпадающие выбранные записи и выбранные профили Chromium будут заменены данными из архива.")
      : (english ? "Local records are preserved where possible; existing Chromium sessions are kept, while new records and profiles are added from the archive." : "Локальные данные по возможности сохраняются; существующие сессии Chromium остаются на месте, новые записи и профили добавляются из архива.");
    const restartConfirmation = await showInternalDialog({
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
      encryptedPassword: await encryptProtectedString(credentials.password),
      selection
    };
    fs.mkdirSync(STATE_DIR, { recursive: true });
    atomicWriteFileSync(PENDING_BACKUP_IMPORT_FILE, JSON.stringify(pending), { backup: false, mode: 0o600 });
    backupRestartMode = "import";
    scheduled = true;
    app.quit();
    return true;
  } finally {
    if (!scheduled) backupActionInProgress = false;
  }
});

// Two copies sharing one profile can corrupt it.
if (!app.requestSingleInstanceLock()) app.exit(0);

function logError(kind, error) {
  console.error(kind, error);
  try {
    const file = path.join(app.getPath("userData"), "errors.log");
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.rmSync(file);
    fs.appendFileSync(file, `${new Date().toISOString()} ${kind} ${error?.stack || error}\n`);
  } catch {}
}
process.on("uncaughtException", error => logError("uncaughtException", error));
process.on("unhandledRejection", error => logError("unhandledRejection", error));
// Links handed over by the system when this is the default browser.
const linksFrom = argv => argv.slice(1).filter(value => /^https?:\/\//i.test(value)).slice(0, 10);
let pendingLinks = linksFrom(process.argv), linksReady = false;
function openLinks() {
  if (!linksReady || !mainWindow) return;
  for (const url of pendingLinks.splice(0)) mainWindow.webContents.send("browser:command", { externalUrl: url });
}
let weatherCache = null;
ipcMain.handle("weather", async event => {
  assertTrustedSender(event);
  const city = String(state.settings?.weatherCity || "").trim();
  if (!city) return null;
  if (weatherCache?.city === city && Date.now() - weatherCache.at < 30 * 60000) return weatherCache.data;
  const get = async url => (await net.fetch(url, { signal: AbortSignal.timeout(6000) })).json();
  try {
    const language = state.settings.language === "en" ? "en" : "ru";
    const place = (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=${language}&name=${encodeURIComponent(city)}`)).results?.[0];
    if (!place) return { error: "Город не найден" };
    const now = (await get(`https://api.open-meteo.com/v1/forecast?latitude=${Number(place.latitude)}&longitude=${Number(place.longitude)}&current=temperature_2m,weather_code`)).current;
    const data = { place: String(place.name), temperature: Math.round(now.temperature_2m), code: Number(now.weather_code) };
    weatherCache = { city, at: Date.now(), data };
    return data;
  } catch { return { error: "Нет связи с сервисом погоды" }; }
});
ipcMain.handle("links:ready", event => { assertTrustedSender(event); linksReady = true; openLinks(); });
ipcMain.handle("default-browser", async event => {
  assertTrustedSender(event);
  if (process.platform === "win32") return shell.openExternal("ms-settings:defaultapps");
  app.setAsDefaultProtocolClient("http");
  app.setAsDefaultProtocolClient("https");
});
app.on("second-instance", (_event, argv) => {
  if (!mainWindow) return;
  pendingLinks.push(...linksFrom(argv));
  openLinks();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

const downloads = [];

function updateDownloadProgress() {
  const active = downloads.filter(entry => entry.state === "progressing");
  const total = active.reduce((sum, entry) => sum + entry.total, 0);
  const received = active.reduce((sum, entry) => sum + entry.received, 0);
  mainWindow?.setProgressBar(active.length ? (total ? received / total : 2) : -1);
}

let extensionStore = null;
const getExtensions = () => extensionStore || (extensionStore = createExtensionStore(path.join(app.getPath("userData"), "extensions.json")));

app.on("session-created", created => {
  if (app.isReady() && created !== session.defaultSession) getExtensions().loadInto(created);
  created.on("will-download", (_event, item) => {
    const folder = state.settings?.downloadDir;
    if (folder && fs.existsSync(folder)) {
      const { name, ext } = path.parse(path.basename(item.getFilename()) || "download");
      let target = path.join(folder, name + ext);
      for (let n = 1; fs.existsSync(target); n++) target = path.join(folder, `${name} (${n})${ext}`);
      item.setSavePath(target);
    }
    const entry = { item, name: item.getFilename(), received: 0, total: item.getTotalBytes(), state: "progressing", paused: false };
    downloads.unshift(entry);
    downloads.splice(30);
    item.once("done", () => setImmediate(saveDownloads));
    const update = (_e, status) => {
      Object.assign(entry, { state: status, received: item.getReceivedBytes(), paused: item.isPaused(), path: item.getSavePath() });
      if (item.getSavePath()) entry.name = path.basename(item.getSavePath());
      updateDownloadProgress();
    };
    item.on("updated", update);
    item.once("done", update);
  });
});

const downloadsFile = () => path.join(app.getPath("userData"), "downloads.json");
const downloadRows = () => downloads.map(({ name, received, total, state: status, paused, path: file }) => ({ name, received, total, state: status, paused, path: file }));
function saveDownloads() {
  try { fs.writeFileSync(downloadsFile(), JSON.stringify(downloadRows().filter(row => row.state !== "progressing"))); } catch (error) { console.error(error); }
}
app.whenReady().then(() => {
  try { downloads.push(...JSON.parse(fs.readFileSync(downloadsFile(), "utf8"))); } catch {}
});
ipcMain.handle("downloads", async (event, action, index) => {
  assertTrustedSender(event);
  const entry = downloads[index];
  if (action === "open" && entry?.state === "completed") {
    const error = await shell.openPath(entry.path);
    if (error) await notify("Загрузки", error);
  }
  if (action === "folder" && entry?.path) shell.showItemInFolder(entry.path);
  if (action === "pause" && entry?.item) entry.item.isPaused() || entry.state === "interrupted" ? entry.item.resume() : entry.item.pause();
  if (action === "cancel") entry?.item?.cancel();
  if (action === "clear") { downloads.splice(0, downloads.length, ...downloads.filter(row => row.state === "progressing")); saveDownloads(); }
  return downloadRows();
});

ipcMain.handle("downloads:menu", event => {
  assertTrustedSender(event);
  const template = downloads.map(entry => ({
    label: describeDownload(entry).replace(/&/g, "&&"),
    submenu: entry.state === "completed"
      ? [{ label: "Открыть папку", click: () => shell.showItemInFolder(entry.path) }]
      : [
        { label: entry.paused || entry.state === "interrupted" ? "Продолжить" : "Пауза",
          enabled: entry.state === "progressing" || entry.item.canResume(),
          click: () => (entry.item.isPaused() || entry.state === "interrupted" ? entry.item.resume() : entry.item.pause()) },
        { label: "Отменить", enabled: entry.state !== "cancelled", click: () => entry.item.cancel() }
      ]
  }));
  Menu.buildFromTemplate(template.length ? template : [{ label: "Загрузок пока нет", enabled: false }]).popup({ window: mainWindow });
});

app.on("login", async (event, _webContents, _details, authInfo, callback) => {
  event.preventDefault();
  const english = state.settings?.language === "en";
  const result = await showInternalDialog({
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

let library = null;
const getLibrary = () => library || (library = createLibrary(path.join(app.getPath("userData"), "library.json")));
app.on("will-quit", () => library?.flush());

function pageContext(tabId) {
  const found = findTab(tabId);
  if (!found || found.tab.anonymous) return null;
  return { groupId: found.group.id, tabId, accountId: found.tab.accountId || null, profile: getPartition(tabId) };
}

// Reopen a saved page in the group and account it was saved from.
function openSavedPage(entry, fallbackGroup) {
  const group = entry.groupId ? findGroup(entry.groupId) : fallbackGroup;
  if (!group) {
    showInternalDialog({ title: "Группа удалена", message: entry.url, buttons: [{ label: "OK", value: null, primary: true }] });
    return;
  }
  const isolated = group.type !== "normal-browser";
  const tab = isolated && (group.tabs.find(item => item.id === entry.tabId)
    || (entry.accountId && group.tabs.find(item => !item.anonymous && item.accountId === entry.accountId)));
  mainWindow?.webContents.send("browser:command", {
    openUrl: entry.url, groupId: group.id, tabId: tab ? tab.id : null, accountId: entry.accountId
  });
}

function savedPageLabel(entry) {
  const found = entry.tabId ? findTab(entry.tabId) : null;
  const group = found?.group || (entry.groupId ? findGroup(entry.groupId) : null);
  const place = [group?.name || group?.domain, group?.type === "normal-browser" ? "" : found?.tab.name].filter(Boolean).join(" / ");
  return `${entry.title.slice(0, 60)}${place ? `  —  ${place}` : ""}`.replace(/&/g, "&&");
}

function showLibraryMenu(kind) {
  const english = state.settings?.language === "en";
  const group = state.groups.find(item => item.type === "normal-browser") || findGroup(state.activeGroupId);
  const items = (kind === "history" ? getLibrary().history.slice(0, 30) : getLibrary().bookmarks.slice(0, 50)).map(entry => ({
    label: savedPageLabel(entry),
    click: () => openSavedPage(entry, group)
  }));
  if (!items.length) items.push({ label: english ? "Empty" : "Пока пусто", enabled: false });
  if (kind === "history") items.push({ type: "separator" }, { label: english ? "Clear history" : "Очистить историю", click: () => getLibrary().clearHistory() });
  else items.unshift({ label: english ? "Add or remove this page" : "Добавить или убрать эту страницу", accelerator: "Ctrl+D", registerAccelerator: false, click: toggleActiveBookmark }, { type: "separator" });
  Menu.buildFromTemplate(items).popup({ window: mainWindow });
}

function toggleActiveBookmark() {
  const contents = getLiveWebContents(views.get(state.activeTabId));
  if (contents) {
    const context = pageContext(state.activeTabId);
    if (context) { getLibrary().toggle(contents.getURL(), contents.getTitle(), context); emitState(); }
  }
}

const bookmarkRows = () => getLibrary().bookmarks.map(entry => ({ url: entry.url, profile: entry.profile, label: savedPageLabel(entry).replace(/&&/g, "&") }));
const findBookmark = key => getLibrary().bookmarks.find(item => item.url === key?.url && item.profile === key?.profile);

ipcMain.handle("bookmarks:list", event => { assertTrustedSender(event); return bookmarkRows(); });
ipcMain.handle("bookmarks:toggle", event => { assertTrustedSender(event); toggleActiveBookmark(); return bookmarkRows(); });
ipcMain.handle("bookmarks:import", async event => {
  assertTrustedSender(event);
  const picked = await dialog.showOpenDialog(mainWindow, { properties: ["openFile"], filters: [{ name: "HTML", extensions: ["html", "htm"] }] });
  if (picked.canceled || !picked.filePaths[0]) return;
  let message;
  try {
    if (fs.statSync(picked.filePaths[0]).size > 10 * 1024 * 1024) throw new Error("Файл больше 10 МБ.");
    const main = state.groups.find(group => group.type === "normal-browser");
    const count = getLibrary().addBookmarks(parseBookmarkFile(fs.readFileSync(picked.filePaths[0], "utf8")),
      { groupId: main?.id || null, tabId: null, accountId: null, profile: "imported" });
    message = `Добавлено закладок: ${count}.`;
    emitState();
  } catch (error) { message = `Не удалось прочитать файл: ${error.message}`; }
  await showInternalDialog({ title: "Импорт закладок", message, buttons: [{ label: "OK", value: null, primary: true }] });
});
ipcMain.handle("tab:icon", (event, tabId) => { assertTrustedSender(event); return tabIcons.get(tabId) || ""; });
ipcMain.handle("bookmarks:move", (event, { from, to }) => { assertTrustedSender(event); getLibrary().move(from, to); return bookmarkRows(); });
ipcMain.handle("bookmarks:open", (event, key) => {
  assertTrustedSender(event);
  const entry = findBookmark(key);
  if (entry) openSavedPage(entry, state.groups.find(item => item.type === "normal-browser") || findGroup(state.activeGroupId));
});
ipcMain.handle("bookmarks:context", (event, key) => {
  assertTrustedSender(event);
  return new Promise(resolve => {
    Menu.buildFromTemplate([{
      label: "Открыть в новой вкладке", click: () => {
        const main = state.groups.find(group => group.type === "normal-browser");
        if (main) mainWindow.webContents.send("browser:command", `open-url:${key.url}`);
      }
    }, { label: "Копировать адрес", click: () => clipboard.writeText(key.url) }, { type: "separator" }, {
      label: state.settings?.language === "en" ? "Delete bookmark" : "Удалить закладку",
      click: () => getLibrary().remove(key?.url, key?.profile)
    }]).popup({ window: mainWindow, callback: () => setImmediate(() => resolve(bookmarkRows())) });
  });
});

const hostOf = url => { try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) ? parsed.hostname : ""; } catch { return ""; } };

function setPageZoom(contents, direction) {
  const factor = direction === "reset" ? state.settings.zoom
    : Math.min(3, Math.max(0.5, Math.round((contents.getZoomFactor() + (direction === "in" ? 0.1 : -0.1)) * 10) / 10));
  contents.setZoomFactor(factor);
  const host = hostOf(contents.getURL());
  if (host && !findTab(state.activeTabId)?.tab.anonymous) {
    const { [host]: _old, ...rest } = state.settings.siteZoom || {};
    state.settings.siteZoom = factor === state.settings.zoom ? rest : { ...rest, [host]: factor };
    saveState();
  }
  mainWindow?.webContents.send("page:zoom", Math.round(factor * 100));
}

ipcMain.handle("page:zoom", (event, direction) => {
  assertTrustedSender(event);
  const contents = getLiveWebContents(views.get(state.activeTabId));
  if (!contents) return 100;
  if (direction === "menu") {
    Menu.buildFromTemplate([["Увеличить", "in"], ["Уменьшить", "out"], ["Сбросить", "reset"]]
      .map(([label, step]) => ({ label, click: () => setPageZoom(contents, step) }))).popup({ window: mainWindow });
  }
  return Math.round(contents.getZoomFactor() * 100);
});

function toggleTabFlag(tabId, flag) {
  const found = findTab(tabId);
  if (!found) return;
  const { group, tab } = found;
  tab[flag] = !tab[flag];
  if (flag === "muted") {
    const view = views.get(tabId);
    if (view) getLiveWebContents(view)?.setAudioMuted(tab.muted);
  } else {
    group.tabs.splice(group.tabs.indexOf(tab), 1);
    group.tabs.splice(group.tabs.filter(item => item.pinned).length, 0, tab);
  }
  saveState();
  emitState();
}

ipcMain.handle("tab:toggle-muted", (event, tabId) => { assertTrustedSender(event); toggleTabFlag(tabId, "muted"); });
const GROUP_COLORS = [["Серый", "#64748b"], ["Синий", "#3b82f6"], ["Красный", "#ef4444"], ["Жёлтый", "#d97706"], ["Зелёный", "#16a34a"], ["Розовый", "#db2777"], ["Фиолетовый", "#8b5cf6"], ["Голубой", "#0891b2"]];
const sendCommand = command => () => mainWindow?.webContents.send("browser:command", command);
const sessionGroups = () => state.groups.filter(group => group !== state.groups.find(item => item.type === "normal-browser"));
const newTabItems = () => [
  { label: "Новая вкладка", click: sendCommand("new-ordinary-tab") },
  { label: "Новая вкладка в группе", enabled: sessionGroups().length > 0,
    submenu: sessionGroups().map(group => ({ label: group.name.replace(/&/g, "&&"), click: sendCommand(`group:add:${group.id}`) })) },
  { label: "Новая анонимная вкладка", accelerator: "Ctrl+Shift+N", registerAccelerator: false, click: sendCommand("anonymous-tab") },
  { label: "Открыть закрытую вкладку", accelerator: "Ctrl+Shift+T", registerAccelerator: false, enabled: closedTabs.length > 0, click: () => reopenClosedTab().catch(error => console.error(error)) },
  { label: "Новая группа сессий", click: sendCommand("new-session-group") }
];

ipcMain.handle("tabs:strip-menu", event => {
  assertTrustedSender(event);
  Menu.buildFromTemplate(newTabItems()).popup({ window: mainWindow });
});

ipcMain.handle("group:menu", (event, { groupId, place }) => {
  assertTrustedSender(event);
  const group = findGroup(groupId);
  if (!group) return;
  const item = (label, action) => ({ label, click: sendCommand(`group:${action}:${groupId}`) });
  const settings = item("Настройки группы", "settings");
  const remove = item("Удалить группу", "delete");
  const template = place === "bar"
    ? [item("Закрыть", "close"), item("Открепить от панели", "unpin"),
      { label: "Вкладки", enabled: group.tabs.length > 0, submenu: group.tabs.map(tab => ({ label: String(tab.name || tab.url).replace(/&/g, "&&"),
        click: () => activateTab(tab.id).then(() => { group.stripHidden = false; saveState(); emitState(); }).catch(error => console.error(error)) })) },
      settings, { type: "separator" }, remove]
    : [item("Переименовать", "rename"),
      { label: "Цвет", submenu: [...GROUP_COLORS.map(([label, color]) => ({ label, type: "checkbox", checked: group.color === color, click: sendCommand(`group:color${color}:${groupId}`) })), item("Другой…", "color")] },
      item("Добавить вкладку", "add"), settings, item("Закрыть группу", "close"), { type: "separator" }, remove];
  Menu.buildFromTemplate(template).popup({ window: mainWindow });
});

assistant = require("./ai").setupAi({
  theme: () => (state.settings.theme === "light" || (state.settings.theme === "system" && !nativeTheme.shouldUseDarkColors)) ? "light" : "dark",
  pageTop: () => (splitTabId ? 0 : views.get(state.activeTabId)?.getBounds().y) || 0,
  browser: {
    list: () => state.groups.map(group => ({ group_id: group.id, name: group.name, tabs: group.tabs.filter(tab => !tab.anonymous)
      .map(tab => ({ tab_id: tab.id, name: tab.name, url: tab.currentUrl || tab.url, active: tab.id === state.activeTabId })) })),
    activate: async tabId => {
      if (!findTab(tabId) || findTab(tabId).tab.anonymous) throw new Error("Unknown tab.");
      await mainWindow.webContents.executeJavaScript(`closeStartPage(); browserAPI.activateTab(${JSON.stringify({ tabId })}).then(() => 1)`);
    },
    open: (groupId, url) => mainWindow.webContents.executeJavaScript(`closeStartPage(); browserAPI.createTab(${JSON.stringify({ groupId, url })}).then(() => 1)`)
  },
  app, getWindow: () => mainWindow, encrypt: encryptProtectedString, decrypt: decryptProtectedString,
  getContents: () => getLiveWebContents(views.get(state.activeTabId)),
  checkUrl: value => {
    const found = findTab(state.activeTabId);
    const url = normalizeNavigationUrl(found.group, value, found.tab.anonymous);
    const { protocol, hostname } = new URL(url);
    if (!["http:", "https:"].includes(protocol)) throw new Error("Only http(s).");
    if (found.group.type !== "normal-browser" && hostname !== found.group.domain && !hostname.endsWith(`.${found.group.domain}`)) throw new Error(`Only ${found.group.domain} in this group.`);
    return url;
  }
});
ipcMain.handle("ai:enabled", event => { assertTrustedSender(event); return assistant.enabled(); });
ipcMain.handle("ai:toggle", (event, force) => { assertTrustedSender(event); assistant.toggle(force); });

ipcMain.handle("downloads:folder", async event => {
  assertTrustedSender(event);
  const result = await dialog.showOpenDialog(mainWindow, { title: "Папка для загрузок (Отмена — спрашивать каждый раз)", properties: ["openDirectory", "createDirectory"] });
  state.settings.downloadDir = result.canceled ? "" : result.filePaths[0];
  saveState(); emitState();
  return state.settings.downloadDir;
});
ipcMain.handle("history:suggest", event => {
  assertTrustedSender(event);
  const seen = new Map();
  for (const item of [...getLibrary().bookmarks, ...getLibrary().history]) if (!seen.has(item.url)) seen.set(item.url, item.title);
  return [...seen].slice(0, 300).map(([url, title]) => ({ url, title }));
});

ipcMain.handle("tab:flags-menu", (event, tabId) => {
  assertTrustedSender(event);
  const tab = findTab(tabId)?.tab;
  if (!tab) return;
  Menu.buildFromTemplate([
    ...newTabItems(), { type: "separator" },
    { label: "Настройки вкладки", click: sendCommand(`tabui:settings:${tabId}`) },
    { label: "Очистить данные этого сайта", enabled: views.has(tabId), click: async () => {
      const contents = getLiveWebContents(views.get(tabId));
      if (!contents || !/^https?:/i.test(contents.getURL())) return;
      const origin = new URL(contents.getURL()).origin;
      const ok = await showInternalDialog({ title: "Очистить данные сайта", message: `Удалить cookies и сохранённые данные ${origin} в этой сессии? Возможно, придётся войти заново.`,
        buttons: [{ label: "Отмена", value: null }, { label: "Очистить", value: "clear", primary: true }] });
      if (!ok || contents.isDestroyed()) return;
      await contents.session.clearStorageData({ origin });
      contents.reload();
    } },
    { label: views.has(tabId) ? "Приостановить" : "Возобновить", click: sendCommand(`tabui:suspend:${tabId}`) },
    { label: "Удалить вкладку и сессию", click: sendCommand(`tabui:delete:${tabId}`) },
    { type: "separator" },
    { label: tab.pinned ? "Открепить вкладку" : "Закрепить вкладку", click: () => toggleTabFlag(tabId, "pinned") },
    { label: tab.muted ? "Включить звук" : "Выключить звук", click: () => toggleTabFlag(tabId, "muted") },
    { label: "Видео в плавающем окне", enabled: views.has(tabId), click: () => pictureInPicture(getLiveWebContents(views.get(tabId))) },
    { label: splitTabId ? "Убрать разделение экрана" : "Показать рядом с текущей", enabled: Boolean(splitTabId) || tabId !== state.activeTabId,
      click: () => toggleSplit(tabId).catch(error => console.error(error)) }
  ]).popup({ window: mainWindow });
});

async function checkUpdates(silent = false) {
  const show = (message, buttons = [{ label: "OK", value: null, primary: true }]) => showInternalDialog({ title: "Обновления", message, buttons });
  try {
    const response = await net.fetch("https://api.github.com/repos/tethranialn/Browser/releases/latest", { signal: AbortSignal.timeout(10000) });
    if (response.status === 404) return void (silent || await show("Опубликованных релизов пока нет."));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const release = await response.json();
    if (!isNewer(release.tag_name, app.getVersion())) return void (silent || await show(`Установлена последняя версия (${app.getVersion()}).`));
    const answer = await show(`Доступна версия ${release.tag_name}. Установлена ${app.getVersion()}.`,
      [{ label: "Позже", value: null }, { label: canSelfUpdate() ? "Обновить" : "Открыть страницу загрузки", value: "open", primary: true }]);
    if (answer && canSelfUpdate()) await installUpdate();
    else if (answer) await shell.openExternal("https://github.com/tethranialn/Browser/releases/latest");
  } catch (error) {
    if (!silent) await show(`Не удалось проверить обновления: ${error.message}`);
  }
}
ipcMain.handle("app:check-updates", event => { assertTrustedSender(event); return checkUpdates(); });
app.whenReady().then(() => setTimeout(() => {
  if (app.isPackaged && state.settings?.checkUpdatesOnStart !== false) checkUpdates(true).catch(() => {});
}, 10000));

const notify = (title, message) => showInternalDialog({ title, message, buttons: [{ label: "OK", value: null, primary: true }] });
const persistentTabs = () => state.groups.flatMap(group => group.tabs).filter(tab => !tab.anonymous);

async function askPassword(title, message) {
  const result = await showInternalDialog({ title, message,
    fields: [{ name: "password", label: "Пароль файла (минимум 8 символов)", type: "password", required: true }],
    buttons: [{ label: "Отмена", value: null }, { label: "Продолжить", value: "ok", primary: true }] });
  if (result?.password && result.password.length < 8) { await notify(title, "Пароль слишком короткий."); return null; }
  return result?.password || null;
}

ipcMain.handle("signins:export", async event => {
  assertTrustedSender(event);
  const password = await askPassword("Перенос входа на сайты", "Файл даёт доступ к вашим аккаунтам. Храните его и пароль отдельно и удалите после переноса.");
  if (!password) return;
  const target = await dialog.showSaveDialog(mainWindow, { defaultPath: "sign-ins.psbc" });
  if (target.canceled) return;
  const profiles = {};
  for (const tab of persistentTabs()) {
    const name = getPartition(tab.id);
    profiles[name] ||= await collectCookies(session.fromPartition(name));
  }
  fs.writeFileSync(target.filePath, await encryptBackupEnvelope(Buffer.from(JSON.stringify({ type: "signins", profiles })), password));
  await notify("Готово", "На другом компьютере сначала восстановите вкладки из резервной копии, затем импортируйте этот файл.");
});

ipcMain.handle("signins:import", async event => {
  assertTrustedSender(event);
  const source = await dialog.showOpenDialog(mainWindow, { properties: ["openFile"], filters: [{ name: "Sign-ins", extensions: ["psbc"] }] });
  if (source.canceled) return;
  const password = await askPassword("Импорт входа на сайты", "Введите пароль файла.");
  if (!password) return;
  try {
    const data = JSON.parse((await decryptBackupEnvelope(fs.readFileSync(source.filePaths[0]), password, { maxOutputLength: 50 * 1024 * 1024 })).toString("utf8"));
    if (data.type !== "signins") throw new Error("Это не файл переноса входа.");
    const known = new Set(persistentTabs().map(tab => getPartition(tab.id)));
    let restored = 0, skipped = 0;
    for (const [name, cookies] of Object.entries(data.profiles || {})) {
      if (known.has(name)) restored += await applyCookies(session.fromPartition(name), cookies);
      else skipped += 1;
    }
    await notify("Готово", `Восстановлено cookies: ${restored}. Пропущено профилей без вкладки: ${skipped}.`);
  } catch (error) {
    await notify("Не удалось импортировать", error.message);
  }
});

ipcMain.handle("extensions:add", async event => {
  assertTrustedSender(event);
  const choice = await dialog.showOpenDialog(mainWindow, { title: "Папка распакованного расширения", properties: ["openDirectory"] });
  if (choice.canceled) return;
  try {
    getExtensions().add(choice.filePaths[0]);
    await notify("Расширение добавлено", "Перезапустите браузер. Устанавливайте только расширения, которым доверяете: они видят страницы и вход на сайты.");
  } catch (error) {
    await notify("Не удалось добавить", `В папке нет подходящего manifest.json: ${error.message}`);
  }
});

ipcMain.handle("extensions:clear", async event => {
  assertTrustedSender(event);
  const count = getExtensions().list().length;
  getExtensions().clear();
  await notify("Расширения", `Отключено: ${count}. Изменение вступит в силу после перезапуска.`);
});

// Only the NSIS installer and the AppImage can replace themselves.
const canSelfUpdate = () => app.isPackaged && ((process.platform === "win32" && !process.env.PORTABLE_EXECUTABLE_DIR) || Boolean(process.env.APPIMAGE));

async function installUpdate() {
  const { autoUpdater } = require("electron-updater");
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  await autoUpdater.checkForUpdates();
  await autoUpdater.downloadUpdate();
  const restart = await showInternalDialog({ title: "Обновление загружено", message: "Оно установится при закрытии браузера.",
    buttons: [{ label: "Позже", value: null }, { label: "Закрыть и установить", value: "quit", primary: true }] });
  if (restart) app.quit();
}

const WALLPAPERS = {
  sunset: "linear-gradient(160deg, #2b1055, #d53369 55%, #daae51)",
  ocean: "linear-gradient(160deg, #0f2027, #2c5364 60%, #56ccf2)",
  forest: "linear-gradient(160deg, #0b1f17, #2f6b4f 60%, #a8c686)"
};
const wallpaperFile = () => path.join(app.getPath("userData"), "wallpaper.jpg");

ipcMain.handle("wallpaper", async (event, action) => {
  assertTrustedSender(event);
  if (action === "menu") {
    const picked = await new Promise(resolve => {
      let value = null;
      Menu.buildFromTemplate([["Своя картинка…", "custom"], ["Закат", "sunset"], ["Океан", "ocean"], ["Лес", "forest"], ["Мой градиент (цвета в настройках)", "gradient"], ["Без обоев", "none"]]
        .map(([label, id]) => ({ label, click: () => { value = id; } })))
        .popup({ window: mainWindow, callback: () => setImmediate(() => resolve(value)) });
    });
    if (picked === "custom") {
      const choice = await dialog.showOpenDialog(mainWindow, { properties: ["openFile"], filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png"] }] });
      if (!choice.canceled) {
        const image = nativeImage.createFromPath(choice.filePaths[0]);
        if (image.isEmpty()) throw new Error("Не удалось прочитать картинку.");
        const small = image.getSize().width > 2560 ? image.resize({ width: 2560 }) : image;
        fs.writeFileSync(wallpaperFile(), small.toJPEG(88));
        state.settings.wallpaper = "custom";
      }
    } else if (picked) state.settings.wallpaper = picked;
    saveState();
  }
  const name = state.settings?.wallpaper;
  if (name === "custom" && fs.existsSync(wallpaperFile())) return `url("data:image/jpeg;base64,${fs.readFileSync(wallpaperFile()).toString("base64")}") center / cover`;
  if (name === "gradient") return `linear-gradient(160deg, ${state.settings.gradientFrom}, ${state.settings.gradientTo})`;
  return WALLPAPERS[name] || "";
});

const siteIcons = new Map();
function siteIcon(address) {
  const get = url => net.fetch(url, { signal: AbortSignal.timeout(4000) });
  const image = async url => {
    const response = await get(url);
    const type = response.headers.get("content-type") || "";
    const data = Buffer.from(await response.arrayBuffer());
    return response.ok && type.startsWith("image/") && data.length < 200000 ? `data:${type};base64,${data.toString("base64")}` : "";
  };
  const declared = async () => {
    const html = await (await get(address)).text();
    const tag = html.match(/<link[^>]+rel=["'](?:shortcut )?icon["'][^>]*>/i)?.[0];
    const href = tag?.match(/href=["']([^"']+)["']/i)?.[1];
    const url = href && new URL(href, address);
    return url && /^https?:$/.test(url.protocol) ? image(url.toString()) : "";
  };
  if (!siteIcons.has(address)) siteIcons.set(address, image(new URL("/favicon.ico", address).toString())
    .catch(() => "").then(icon => icon || declared()).catch(() => ""));
  return siteIcons.get(address);
}

ipcMain.handle("sidebar", async (event, { action, url }) => {
  assertTrustedSender(event);
  const custom = state.settings.sidebarSites || [];
  if (action === "toggle" && [...sidebar.sites.map(site => site[1]), ...custom].includes(url)) sidebar.toggle(url);
  if (action === "toggle") playerDismissed = false;
  if (action === "menu") {
    const choice = await new Promise(done => {
      let picked = null;
      Menu.buildFromTemplate([["Пауза (музыка и видео)", "pause"], ["Видео в плавающем окне", "pip"], ["Выгрузить из памяти", "unload"], ["Удалить из боковой панели", "remove"], ["Скрыть боковую панель", "hide"]]
        .map(([label, id]) => ({ label, click: () => { picked = id; } })))
        .popup({ window: mainWindow, callback: () => setImmediate(() => done(picked)) });
    });
    if (choice === "pause") sidebar.pause(url);
    if (choice === "pip") await pictureInPicture(sidebar.contents(url));
    if (choice === "unload" || choice === "remove") sidebar.remove(url);
    if (choice === "remove") {
      state.settings.sidebarSites = custom.filter(site => site !== url);
      if (sidebar.sites.some(site => site[1] === url)) state.settings.hiddenSites = [...(state.settings.hiddenSites || []), url];
    }
    if (choice === "hide") { state.settings.sidebarEnabled = false; if (sidebar.open) sidebar.toggle(sidebar.open); }
    if (choice) { saveState(); emitState(); }
  }
  if (action === "add") {
    const result = await showInternalDialog({ title: "Свой сайт в боковой панели", fields: [{ name: "url", label: "Адрес", type: "text", required: true }],
      buttons: [{ label: "Отмена", value: null }, { label: "Добавить", value: "submit", primary: true }] });
    if (result?.url) {
      const added = parseWebUrl(result.url.includes("://") ? result.url : `https://${result.url}`).toString();
      if (sidebar.sites.some(site => site[1] === added)) state.settings.hiddenSites = (state.settings.hiddenSites || []).filter(site => site !== added);
      else state.settings.sidebarSites = [...custom, added];
      saveState();
    }
  }
  updateActiveViewBounds();
  const all = [...sidebar.sites.filter(site => !state.settings.hiddenSites?.includes(site[1])), ...(state.settings.sidebarSites || []).map(site => [new URL(site).hostname, site])];
  return Promise.all(all.map(async ([name, address]) => ({ name, url: address, open: sidebar.open === address, icon: await siteIcon(address) })));
});

let playerDismissed = false;
ipcMain.handle("player", async (event, action, value) => {
  assertTrustedSender(event);
  if (action === "close") playerDismissed = true;
  else if (action === "pip") await pictureInPicture(getLiveWebContents(views.get(state.activeTabId)));
  else if (action !== "state") sidebar.control(action, value);
  const found = playerDismissed || state.settings?.playerEnabled === false ? null : await sidebar.read(getLiveWebContents(views.get(state.activeTabId)),
    url => state.settings?.playerYoutube !== false || !/^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(url));
  if (Boolean(found) !== playerShown) { playerShown = Boolean(found); updateActiveViewBounds(); }
  return found;
});

ipcMain.handle("history:recent", event => { assertTrustedSender(event); return getLibrary().history.slice(0, 5).map(({ url, title }) => ({ url, title })); });

ipcMain.handle("library:menu", (event, kind) => {
  assertTrustedSender(event);
  showLibraryMenu(kind === "history" ? "history" : "bookmarks");
});

app.whenReady().then(async () => {
  app.setAppUserModelId(APP_ID);
  try {
    recoverJsonPairTransaction(PROFILE_TRANSACTION_FILE, () => {
      storageRecoveryWarnings.push("Обнаруженная незавершённая операция записи была отменена. Предыдущие данные профиля восстановлены.");
    });
  } catch (error) {
    storageWritesBlocked = true;
    storageRecoveryWarnings.push(error.message);
  }
  try {
    const recovered = recoverPartitionImport({
      markerPath: SESSION_IMPORT_TRANSACTION_FILE,
      sessionDataRoot: app.getPath("sessionData"),
      stateFile: STATE_FILE,
      accountsFile: ACCOUNTS_FILE
    });
    if (recovered === "rolled-back") storageRecoveryWarnings.push("Незавершённый импорт Chromium-сессий был отменён; предыдущие сессии восстановлены.");
    else if (recovered === "committed") storageRecoveryWarnings.push("Завершён импорт Chromium-сессий; временные резервные каталоги очищены.");
  } catch (error) {
    storageWritesBlocked = true;
    storageRecoveryWarnings.push(error.message);
  }
  cleanupOrphanedPartitionTransactionDirs();
  await applyPendingBackupImport();
  loadState();
  loadAccounts();
  await applyPendingBackupExport();
  cleanupOrphanedPartitionDirectories();
  startAutoSuspendMonitor();
  installMenu();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else mainWindow?.show();
  });
});

let finalizingQuit = false;

function cancelScheduledBackupRestart(error) {
  const pendingPath = backupRestartMode === "export" ? PENDING_BACKUP_EXPORT_FILE : PENDING_BACKUP_IMPORT_FILE;
  try { fs.rmSync(pendingPath, { force: true }); } catch {}
  backupRestartMode = null;
  backupActionInProgress = false;
  finalizingQuit = false;
  isQuitting = false;
  const english = state.settings?.language === "en";
  const message = english
    ? `Backup operation was cancelled. The browser remains open and no restart was performed. Reason: ${error.message}`
    : `Операция резервного копирования отменена. Браузер остаётся открытым, перезапуск не выполнен. Причина: ${error.message}`;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.webContents.send("app:toast", message);
  }
  console.error(`[PSB backup restart] ${message}`);
}

app.on("before-quit", event => {
  if (finalizingQuit) return;
  event.preventDefault();
  finalizingQuit = true;
  isQuitting = true;
  const restartMode = backupRestartMode;
  let saveError = null;
  try {
    saveState();
    saveAccounts();
  } catch (error) {
    saveError = error;
    console.error("Не удалось сохранить состояние перед завершением:", error);
  }
  if (restartMode && saveError) {
    cancelScheduledBackupRestart(saveError);
    return;
  }

  const shutdownSessions = new Map();
  for (const group of state.groups) for (const tab of group.tabs) {
    const partitionName = getPartition(tab.id);
    if (!shutdownSessions.has(partitionName)) {
      shutdownSessions.set(partitionName, {
        session: session.fromPartition(partitionName),
        anonymous: tab.anonymous === true
      });
    }
  }
  for (const view of views.values()) {
    try { getLiveWebContents(view)?.stop(); } catch {}
  }

  Promise.allSettled([...shutdownSessions.values()].map(async ({ session: tabSession, anonymous }) => {
    if (anonymous) {
      await tabSession.clearStorageData();
      await tabSession.clearCache();
    } else {
      if (state.settings?.keepSignedIn !== false) await keepSessionCookies(tabSession);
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
      cancelScheduledBackupRestart(new Error(`Не удалось сбросить данные профиля Chromium на диск: ${details}`));
      return;
    }
    if (persistentFailures.length) {
      for (const error of persistentFailures) console.error("Не удалось сбросить данные сессии перед выходом:", error);
    }

    if (restartMode) {
      try { app.relaunch(); }
      catch (error) {
        cancelScheduledBackupRestart(error);
        return;
      }
    }

    // Close all WebContents only after the explicit stores have been flushed.
    // The following process will not start until this process has exited, so
    // Chromium releases its SQLite/LevelDB handles before any profile is read.
    forceDestroyAllViews();
    for (const resolve of pendingModalDialogs.values()) resolve(null);
    pendingModalDialogs.clear();
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.destroy();
    }
    app.quit();
  }).catch(error => {
    if (restartMode) cancelScheduledBackupRestart(error);
    else {
      console.error("Ошибка при завершении браузера:", error);
      forceDestroyAllViews();
      app.quit();
    }
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

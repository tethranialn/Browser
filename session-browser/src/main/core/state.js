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
} = require("./persistence");
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("./security");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.normalizeSettings = function normalizeSettings(input = {}) {
  input = ctx.withPalette(input && typeof input === "object" && !Array.isArray(input) ? input : {});
  const position = ["left", "right", "top", "bottom"].includes(input.panelPosition) ? input.panelPosition : "top";
  const minutes = Math.max(1, Math.min(1440, Number(input.autoSuspendMinutes) || 30));
  const uiColor = /^#[0-9a-f]{6}$/i.test(input.uiColor || "") ? input.uiColor : ctx.DEFAULT_SETTINGS.uiColor;
  return {
    ...ctx.DEFAULT_SETTINGS, ...input,
    theme: ["light", "system"].includes(input.theme) ? input.theme : "dark",
    zoom: Math.min(1.5, Math.max(0.75, Number(input.zoom) || 1)),
    language: input.language === "en" ? "en" : "ru",
    passwordSavePromptEnabled: input.passwordSavePromptEnabled !== false,
    passwordVaultAutofillEnabled: input.passwordVaultAutofillEnabled !== false,
    searchEngine: ctx.ENGINES.includes(input.searchEngine) ? input.searchEngine : "",
    anonymousSearchEngine: ctx.ENGINES.includes(input.anonymousSearchEngine) ? input.anonymousSearchEngine : "duckduckgo",
    newTabPage: ["blank", "url"].includes(input.newTabPage) ? input.newTabPage : "search",
    newTabUrl: ctx.webAddress(input.newTabUrl),
    ...Object.fromEntries(["bgColor", "topBarColor", "panelColor", "buttonColor", "textColor", "mutedColor", "lineColor", "gradientFrom", "gradientTo"].map(key => [key, ctx.normalizeColor(input[key], ctx.DEFAULT_SETTINGS[key])])),
    uiFont: ["", "Arial", "Verdana", "Tahoma", "Georgia", "Consolas"].includes(input.uiFont) ? input.uiFont : "",
    uiFontSize: Math.min(18, Math.max(11, Number(input.uiFontSize) || 13)),
    hiddenButtons: ["home", "startPage", "zoomButton", "bookmarksButton", "historyButton", "downloadsButton", "accountsButton", "allTabsButton"].filter(id => input[`hide_${id}`] ?? input.hiddenButtons?.includes(id)),
    design: ["legacy", "classic"].includes(input.design) ? "legacy" : "new",
    widgetsVersion: 2,
    // Widgets introduced later stay off until the person adds them.
    hiddenWidgets: ["calendar", "weather", "downloads", "note", "recent", "groups", "quote", "clock", "decor"]
      .filter(id => input.hiddenWidgets?.includes(id) || (input.widgetsVersion !== 2 && (id === "clock" || id === "decor"))),
    uiColor, panelPosition: position, autoSuspendMinutes: Math.max(1, Math.min(1440, Number(input.autoSuspendMinutes) || 30)),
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
};

ctx.withPalette = function withPalette(settings) {
  if (settings.colorPreset === "reset") return { ...settings, customColors: false, colorPreset: "" };
  const palette = ctx.PALETTES[settings.colorPreset];
  if (!palette) return settings;
  const keys = ["bgColor", "topBarColor", "panelColor", "buttonColor", "textColor", "mutedColor", "lineColor"];
  return { ...settings, ...Object.fromEntries(keys.map((key, i) => [key, palette[i]])), customColors: true, colorPreset: "" };
};

ctx.normalizeColor = function normalizeColor(value, fallback = "#64748b") {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback;
};

ctx.defaultState = function defaultState() {
  return { groups: [], activeGroupId: null, activeTabId: null, settings: { ...ctx.DEFAULT_SETTINGS }, permissions: {} };
};

ctx.noteStorageRecovery = function noteStorageRecovery({ filePath }) {
  ctx.storageRecoveryWarnings.push(`Файл «${path.basename(filePath)}» был восстановлен из автоматической резервной копии.`);
};

ctx.makeId = function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
};

ctx.safeStateForRenderer = function safeStateForRenderer() {
  const copy = JSON.parse(JSON.stringify(ctx.state));
  for (const group of copy.groups || []) for (const tab of group.tabs) {
    const view = ctx.views.get(tab.id);
    tab.audible = Boolean(view && ctx.getLiveWebContents(view)?.isCurrentlyAudible());
  }
  return {
    ...copy,
    settings: ctx.normalizeSettings(ctx.state.settings),
    accounts: ctx.accounts.map(({ id, email, createdAt, color, hasPassword, encryptedPassword }) => ({ id, email, createdAt, color: ctx.normalizeColor(color, "#64748b"), hasPassword: hasPassword !== false && Boolean(encryptedPassword) }))
  };
};

let pendingSave = null;
ctx.saveStateSoon = function saveStateSoon() {
  pendingSave ||= setTimeout(() => {
    pendingSave = null;
    try { ctx.saveState(); } catch (error) { console.error("Не удалось сохранить состояние:", error); }
  }, 500);
};
app.on("before-quit", () => { if (pendingSave) ctx.saveState(); });

ctx.saveState = function saveState() {
  clearTimeout(pendingSave);
  pendingSave = null;
  ctx.ensureStorageWritable();
  fs.mkdirSync(ctx.STATE_DIR, { recursive: true });
  const persisted = JSON.parse(JSON.stringify(ctx.state));
  for (const group of persisted.groups || []) {
    // Anonymous tabs are session-only: never persist their URL, identity or history metadata.
    group.tabs = (group.tabs || []).filter(tab => !tab.anonymous);
  }
  // Permission rules for ephemeral partitions are never written to disk.
  persisted.permissions = persisted.permissions || {};
  atomicWriteFileSync(ctx.STATE_FILE, JSON.stringify(persisted, null, 2));
};

ctx.createPersistedStateSnapshot = function createPersistedStateSnapshot(source = ctx.state) {
  const persisted = JSON.parse(JSON.stringify(source));
  for (const group of persisted.groups || []) {
    group.tabs = (group.tabs || []).filter(tab => !tab.anonymous);
  }
  persisted.permissions = persisted.permissions || {};
  return persisted;
};

ctx.loadState = function loadState() {
  let parsed;
  try {
    parsed = readJsonWithBackup(
      ctx.STATE_FILE,
      value => {
        if (!value || !Array.isArray(value.groups) || value.groups.length > 500) return false;
        const groupIds = new Set();
        const tabIds = new Set();
        for (const group of value.groups) {
          if (!group || !/^group_[a-z0-9_-]+$/i.test(group.id || "") || groupIds.has(group.id) || !Array.isArray(group.tabs) || group.tabs.length > 1000) return false;
          groupIds.add(group.id);
          let groupUrl;
          try { groupUrl = ctx.normalizeUrl(group.url || (group.domain ? `https://${group.domain}` : "")); } catch { return false; }
          if (group.homeUrl) { try { ctx.normalizeUrl(group.homeUrl); } catch { return false; } }
          for (const tab of group.tabs) {
            if (!tab || !/^tab_[a-z0-9_-]+$/i.test(tab.id || "") || tabIds.has(tab.id)) return false;
            tabIds.add(tab.id);
            try {
              if (!(group.type === "normal-browser" && tab.url === "about:blank")) ctx.normalizeUrl(tab.url || groupUrl);
              if (tab.currentUrl && !(group.type === "normal-browser" && tab.currentUrl === "about:blank")) ctx.normalizeUrl(tab.currentUrl);
            } catch { return false; }
          }
        }
        return true;
      },
      ctx.noteStorageRecovery
    );
  } catch (error) {
    ctx.storageWritesBlocked = true;
    ctx.storageRecoveryWarnings.push(`Не удалось безопасно прочитать состояние браузера: ${error.message}`);
    ctx.state = ctx.defaultState();
    return;
  }

  if (!parsed) {
    ctx.state = ctx.defaultState();
    return;
  }

  try {
    ctx.state = {
      groups: parsed.groups.map(group => {
        const type = group.type === "normal-browser" ? "normal-browser" : "isolated";
        const searchEngine = ["google", "duckduckgo", "bing"].includes(group.searchEngine) ? group.searchEngine : "google";
        const searchHome = ctx.searchEngineHome(searchEngine);
        const isExamplePlaceholder = value => ["https://example.com", "https://example.com/"].includes(String(value || "").trim());
        const rawUrl = type === "normal-browser" && (!group.url || isExamplePlaceholder(group.url))
          ? searchHome : (group.url || (group.domain ? `https://${group.domain}` : searchHome));
        const url = ctx.normalizeUrl(rawUrl);
        const rawHomeUrl = type === "normal-browser" && (!group.homeUrl || isExamplePlaceholder(group.homeUrl))
          ? searchHome : (group.homeUrl || url);
        const homeUrl = ctx.normalizeUrl(rawHomeUrl);
        const rawNewTabUrl = type === "normal-browser" && isExamplePlaceholder(group.newTabUrl)
          ? searchHome : (group.newTabUrl || (type === "normal-browser" ? searchHome : homeUrl));
        const newTabUrl = ctx.normalizeUrl(rawNewTabUrl);
        const firstTabUseBrowserStartPage = group.firstTabUseBrowserStartPage !== false;
        return {
          ...group,
          confirmTabDeletion: group.confirmTabDeletion !== false,
          type,
          color: ctx.normalizeColor(group.color),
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
              color: ctx.normalizeColor(tab.color, "#64748b"),
              url: type === "normal-browser" && rawTabUrl === "about:blank" ? "about:blank" : ctx.normalizeUrl(rawTabUrl),
              currentUrl: type === "normal-browser" && rawCurrentUrl === "about:blank" ? "about:blank" : ctx.normalizeUrl(rawCurrentUrl),
              isOpen: false,
              anonymous: false
            };
          })
        };
      }),
      activeGroupId: parsed.activeGroupId || null,
      activeTabId: parsed.activeTabId || null,
      settings: ctx.normalizeSettings(parsed.settings),
      permissions: normalizePermissionRules(parsed.permissions, ctx.persistentPermissionSessionKeys(parsed.groups))
    };
    if (!ctx.state.groups.some(group => group.id === ctx.state.activeGroupId)) ctx.state.activeGroupId = ctx.state.groups[0]?.id || null;
    // Restored tabs are deliberately dormant after startup. The user chooses
    // which tab to run; persisted authentication/session data remains intact.
    ctx.state.activeTabId = null;
  } catch (error) {
    ctx.storageWritesBlocked = true;
    ctx.storageRecoveryWarnings.push(`Структура файла состояния некорректна: ${error.message}. Запись профиля заблокирована.`);
    ctx.state = ctx.defaultState();
  }
};

ctx.emitState = function emitState() {
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    ctx.mainWindow.webContents.send("state:changed", ctx.safeStateForRenderer());
  }
};

// A loading page reports many status changes in a row: redraw the interface once for them.
ctx.emitStateSoon = function emitStateSoon() {
  if (ctx.stateEmitTimer) return;
  ctx.stateEmitTimer = setTimeout(() => {
    ctx.stateEmitTimer = null;
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.emitState();
  }, 60);
};
};

module.exports.register = ctx => {
ipcMain.handle("app:get-state", event => {
  ctx.assertTrustedSender(event);
  return ctx.safeStateForRenderer();
});

ipcMain.handle("settings:clear-cache", async event => {
  ctx.assertTrustedSender(event);
  for (const group of ctx.state.groups) for (const tab of group.tabs) {
    try {
      const ses = session.fromPartition(ctx.getPartition(tab.id));
      await ses.clearCache();
      // Deliberately do not clear cookies, local storage, passwords or settings.
    } catch (error) { console.error(`[PSB cache cleanup] ${tab.id}: ${error.message}`); }
  }
  return true;
});

ipcMain.handle("settings:clear-site-data", async event => {
  ctx.assertTrustedSender(event);
  for (const group of ctx.state.groups) for (const tab of group.tabs) {
    try {
      const ses = session.fromPartition(ctx.getPartition(tab.id));
      await ses.flushStorageData();
      await ses.clearStorageData();
      await ses.clearCache();
      const view = ctx.views.get(tab.id);
      ctx.getLiveWebContents(view)?.reload();
    } catch (error) {
      console.error(`[PSB site data cleanup] ${tab.id}: ${error.message}`);
    }
  }
  return true;
});
};

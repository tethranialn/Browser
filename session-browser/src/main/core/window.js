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
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("./security");
const { resolveBrowserShortcut } = require("../tabs/shortcuts");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.webAddress = function webAddress(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try { return parseWebUrl(/^[a-z]+:/i.test(raw) ? raw : `https://${raw}`).href; } catch { return ""; }
};

ctx.engineFor = function engineFor(group, anonymous) {
  if (anonymous) return ctx.state.settings.anonymousSearchEngine;
  return (ctx.isMainGroup(group) && ctx.state.settings.searchEngine) || group?.searchEngine || "google";
};

// Start and home page of ordinary tabs, taken from the browser settings.
ctx.startUrl = function startUrl(group, anonymous) {
  if (!ctx.isMainGroup(group)) return group.newTabUrl || ctx.searchEngineHome(group.searchEngine);
  if (ctx.state.settings.newTabPage === "blank") return "about:blank";
  if (ctx.state.settings.newTabPage === "url" && ctx.state.settings.newTabUrl && !anonymous) return ctx.state.settings.newTabUrl;
  return ctx.searchEngineHome(ctx.engineFor(group, anonymous));
};

ctx.normalizeUrl = function normalizeUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("Введите адрес сайта.");
  const candidate = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(raw)
    ? raw
    : `https://${raw}`;
  return parseWebUrl(candidate).href;
};

ctx.searchEngineHome = function searchEngineHome(engine) {
  return ({
    google: "https://www.google.com/",
    duckduckgo: "https://duckduckgo.com/",
    bing: "https://www.bing.com/",
    yandex: "https://ya.ru/"
  })[engine] || "https://www.google.com/";
};

ctx.startAutoSuspendMonitor = function startAutoSuspendMonitor() {
  if (ctx.autoSuspendTimer) clearInterval(ctx.autoSuspendTimer);
  ctx.autoSuspendTimer = setInterval(() => ctx.suspendInactiveTabs().catch(error => console.error("[PSB auto-suspend]", error)), 30 * 1000);
  ctx.autoSuspendTimer.unref?.();
};

ctx.createWindow = function createWindow() {
  ctx.mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: "#111318",
    title: "Браузер",
    icon: path.join(ctx.srcDir, "..", "build", "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ctx.srcDir, "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  ctx.chromeCollapsed = ctx.state.settings?.hidePanelOnStartup === true;
  ctx.mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const shortcut = resolveBrowserShortcut(input, ctx.chromeEditableFocus);
    if (!shortcut) return;
    event.preventDefault();
    ctx.handleShortcut(ctx.state.activeTabId, shortcut);
  });
  ctx.mainWindow.loadFile(path.join(ctx.srcDir, "index.html"));
  ctx.mainWindow.webContents.once("did-finish-load", () => {
    // A dialog, not a toast: the web page covers the toast and the result goes unnoticed.
    const notices = ctx.pendingStartupNotices.splice(0);
    if (notices.length) dialog.showMessageBox(ctx.mainWindow, { type: "info", title: "{session::browser}", message: notices.join("\n\n"), noLink: true });
    if (ctx.storageRecoveryWarnings.length) {
      const english = ctx.state.settings?.language === "en";
      const details = ctx.storageRecoveryWarnings.join("\n\n");
      dialog.showMessageBox(ctx.mainWindow, {
        type: ctx.storageWritesBlocked ? "error" : "warning",
        title: english ? "Profile recovery" : "Восстановление профиля",
        message: ctx.storageWritesBlocked
          ? (english ? "Profile data could not be safely loaded. Saving is disabled to prevent data loss." : "Не удалось безопасно загрузить данные профиля. Запись отключена, чтобы предотвратить потерю данных.")
          : (english ? "Some profile files were restored from automatic backups." : "Некоторые файлы профиля восстановлены из автоматических резервных копий."),
        detail: details,
        buttons: [english ? "OK" : "ОК"],
        noLink: true
      }).catch(() => {});
    }
  });
  ctx.mainWindow.once("ready-to-show", () => {
    ctx.mainWindow.show();
    setTimeout(ctx.restoreActiveSurfaceFocus, 0);
  });
  ctx.mainWindow.on("focus", () => setTimeout(ctx.restoreActiveSurfaceFocus, 0));

  const notifyWindowState = () => {
    if (!ctx.mainWindow?.isDestroyed()) ctx.mainWindow.webContents.send("window:maximize-state", ctx.mainWindow.isMaximized());
  };
  ctx.mainWindow.on("maximize", notifyWindowState);
  ctx.mainWindow.on("unmaximize", notifyWindowState);

  ctx.mainWindow.on("resize", () => {
    ctx.updateActiveViewBounds();
    ctx.emitState();
  });
  ctx.mainWindow.on("close", () => {
    // The title-bar close button exits the app instead of silently minimizing it.
    ctx.isQuitting = true;
    try { ctx.saveState(); } catch (error) { console.error("Не удалось сохранить состояние:", error); }
  });
  ctx.mainWindow.on("closed", () => {
    ctx.destroyAllViews();
    ctx.mainWindow = null;
  });
};

ctx.assertTrustedSender = function assertTrustedSender(event) {
  if (!ctx.mainWindow || event.sender !== ctx.mainWindow.webContents) {
    throw new Error("Недоверенный источник запроса.");
  }
};

ctx.showInternalDialog = async function showInternalDialog(spec) {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return null;
  const id = ctx.makeId("modal-dialog");
  return new Promise(resolve => {
    ctx.pendingModalDialogs.set(id, resolve);
    ctx.mainWindow.webContents.send("app-modal:dialog", { id, spec, theme: ctx.state.settings?.theme || "dark" });
  });
};

ctx.logError = function logError(kind, error) {
  console.error(kind, error);
  try {
    const file = path.join(app.getPath("userData"), "errors.log");
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.rmSync(file);
    fs.appendFileSync(file, `${new Date().toISOString()} ${kind} ${error?.stack || error}\n`);
  } catch {}
};

ctx.openLinks = function openLinks() {
  if (!ctx.linksReady || !ctx.mainWindow) return;
  for (const url of ctx.pendingLinks.splice(0)) ctx.mainWindow.webContents.send("browser:command", { externalUrl: url });
};
};

module.exports.register = ctx => {
ipcMain.on("browser:activity", event => {
  const owned = [...ctx.views.entries()].find(([, view]) => view.webContents === event.sender);
  if (owned) ctx.tabActivity.set(owned[0], Date.now());
});

ipcMain.handle("window:minimize", event => {
  ctx.assertTrustedSender(event);
  ctx.mainWindow?.minimize();
});

ipcMain.handle("window:toggle-maximize", event => {
  ctx.assertTrustedSender(event);
  if (!ctx.mainWindow) return false;
  if (ctx.mainWindow.isMaximized()) ctx.mainWindow.unmaximize();
  else ctx.mainWindow.maximize();
  return ctx.mainWindow.isMaximized();
});

ipcMain.handle("window:is-maximized", event => {
  ctx.assertTrustedSender(event);
  return Boolean(ctx.mainWindow?.isMaximized());
});

ipcMain.handle("window:close", event => {
  ctx.assertTrustedSender(event);
  ctx.mainWindow?.close();
});

// The assistant lives in its own view, so the chosen colours and font are passed to it as CSS.
ipcMain.handle("ai:style", async event => {
  ctx.assertTrustedSender(event);
  const s = ctx.state.settings;
  const colors = s.customColors ? `--bg:${s.panelColor};--card:${s.buttonColor};--line:${s.lineColor};--text:${s.textColor};` : "";
  await ctx.assistant?.style(`:root:root{${colors}--accent:${s.uiColor};--ui-scale:${(s.uiFontSize || 13) / 13}}${s.uiFont ? `body{font-family:"${s.uiFont}",system-ui}` : ""}`);
});
ipcMain.handle("app:open-author-link", async (event, target) => {
  ctx.assertTrustedSender(event);
  const allowed = { tetrania: "https://t.me/tetrania", shitrania: "https://t.me/shitrania",
    repoElectron: "https://github.com/tethranialn/Browser", repoRust: "https://github.com/tethranialn/Session-Browser-Rust" };
  if (!allowed[target]) throw new Error("Недопустимая ссылка.");
  await shell.openExternal(allowed[target]);
  return true;
});

ipcMain.on("app-modal:dialog-result", (event, payload) => {
  if (!ctx.mainWindow || event.sender !== ctx.mainWindow.webContents || !payload || typeof payload.id !== "string") return;
  const resolve = ctx.pendingModalDialogs.get(payload.id);
  if (!resolve) return;
  ctx.pendingModalDialogs.delete(payload.id);
  resolve(payload.value ?? null);
});

ipcMain.handle("links:ready", event => { ctx.assertTrustedSender(event); ctx.linksReady = true; ctx.openLinks(); });

ipcMain.handle("default-browser", async event => {
  ctx.assertTrustedSender(event);
  if (process.platform === "win32") return shell.openExternal("ms-settings:defaultapps");
  app.setAsDefaultProtocolClient("http");
  app.setAsDefaultProtocolClient("https");
});
};

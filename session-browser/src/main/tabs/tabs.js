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
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("../core/security");
const { resolveBrowserShortcut } = require("./shortcuts");
const { fallbackTabTitle, updateAutomaticTabTitle } = require("../../shared/tab-behavior");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.describeLoadError = function describeLoadError(code, description) {
  const reason = code === -106 ? "Нет подключения к интернету."
    : code === -105 || code === -137 ? "Адрес сайта не найден. Проверьте, нет ли в нём опечатки."
    : code === -102 ? "Сайт отклонил подключение."
    : code === -7 || code === -118 ? "Сайт слишком долго не отвечает."
    : code <= -200 && code > -220 ? "Проблема с сертификатом: соединение небезопасно. Не вводите на этом сайте пароли и платёжные данные."
    : "Не удалось загрузить страницу.";
  return `${reason} (${code}: ${description})`;
};

ctx.ensureStorageWritable = function ensureStorageWritable() {
  if (ctx.storageWritesBlocked) {
    throw new Error("Запись заблокирована: файлы профиля повреждены. Сначала восстанови их из резервной копии, чтобы не потерять данные.");
  }
};

ctx.guardWebContentsNavigation = function guardWebContentsNavigation(webContents) {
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
};

ctx.findTab = function findTab(tabId) {
  for (const group of ctx.state.groups) {
    const tab = group.tabs.find(item => item.id === tabId);
    if (tab) return { group, tab };
  }
  return null;
};

ctx.destroyView = function destroyView(tabId) {
  const view = ctx.views.get(tabId);
  if (!view) return;
  try {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.contentView.removeChildView(view);
    }
    ctx.getLiveWebContents(view)?.close();
  } catch {}
  ctx.views.delete(tabId);
  ctx.editableTabs.delete(tabId);
  ctx.tabActivity.delete(tabId);
};

ctx.destroyAllViews = function destroyAllViews() {
  for (const tabId of [...ctx.views.keys()]) ctx.destroyView(tabId);
};

ctx.forceDestroyAllViews = function forceDestroyAllViews() {
  for (const [tabId, view] of [...ctx.views.entries()]) {
    try {
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.contentView.removeChildView(view);
    } catch {}
    try {
      const webContents = ctx.getLiveWebContents(view);
      if (webContents && !webContents.isDestroyed()) webContents.destroy();
    } catch {}
    ctx.views.delete(tabId);
    ctx.editableTabs.delete(tabId);
    ctx.tabActivity.delete(tabId);
  }
};

ctx.emitTabStatus = function emitTabStatus(tabId, patch) {
  const found = ctx.findTab(tabId);
  if (!found) return;
  Object.assign(found.tab, patch);
  // Loading indicators and transient errors are UI state; persist only the URL.
  if (Object.prototype.hasOwnProperty.call(patch, "currentUrl")) ctx.saveStateSoon();
  ctx.emitStateSoon();
};

ctx.createView = function createView(tab) {
  const existing = ctx.views.get(tab.id);
  if (existing && ctx.getLiveWebContents(existing)) return existing;
  if (existing) {
    try { if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.contentView.removeChildView(existing); } catch {}
    ctx.views.delete(tab.id);
    ctx.editableTabs.delete(tab.id);
  }

  const ses = session.fromPartition(ctx.getPartition(tab.id));
  ctx.trackSessionDownloads(ses);

  // Site permissions are denied until the user explicitly chooses a rule.
  // Rules are scoped to this Chromium session and the requesting origin.
  ctx.configurePermissionHandlers(ses, ctx.permissionSessionKey(tab.id), tab.anonymous === true);

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      preload: path.join(ctx.srcDir, "preload", "content-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false
    }
  });

  ctx.permissionOwners.set(view.webContents, tab.id);

  // Allow ordinary HTTP(S) authentication popups (for example OAuth sign-in).
  // Non-web protocols remain blocked.
  view.webContents.setWindowOpenHandler(({ url, disposition }) => {
    try {
      const owner = ctx.findTab(tab.id);
      if (owner?.group.type === "normal-browser" && !tab.anonymous && /^https?:/i.test(url) && disposition.endsWith("-tab")) {
        const next = { id: ctx.makeId("tab"), anonymous: false, name: "Новая вкладка", nameManuallySet: false, email: owner.tab.email || "", accountId: owner.tab.accountId || null,
          url, currentUrl: url, color: owner.tab.color, pageTitle: "", isOpen: false, loading: false, createdAt: new Date().toISOString() };
        owner.group.tabs.splice(owner.group.tabs.indexOf(owner.tab) + 1, 0, next);
        ctx.saveState();
        if (disposition === "foreground-tab") ctx.activateTab(next.id).catch(error => console.error(error));
        else ctx.emitState();
        return { action: "deny" };
      }
      if (url !== "about:blank") parseWebUrl(url);
      return { action: "allow" };
    } catch {}
    return { action: "deny" };
  });
  ctx.installContextMenu(view.webContents, tab.id, view);
  ctx.guardWebContentsNavigation(view.webContents);
  ctx.tabActivity.set(tab.id, Date.now());
  view.webContents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown" || input.type === "mouseDown") ctx.tabActivity.set(tab.id, Date.now());
  });
  view.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const shortcut = resolveBrowserShortcut(input, ctx.editableTabs.has(tab.id));
    if (!shortcut) return;
    event.preventDefault();
    ctx.handleShortcut(tab.id, shortcut);
  });
  view.webContents.on("will-prevent-unload", event => {
    const leave = dialog.showMessageBoxSync(ctx.mainWindow, { type: "question", buttons: ["Уйти", "Остаться"], defaultId: 1, cancelId: 1,
      message: "Уйти со страницы?", detail: "Несохранённые изменения могут пропасть." }) === 0;
    if (leave) event.preventDefault();
  });
  view.webContents.on("zoom-changed", (_event, direction) => ctx.setPageZoom(view.webContents, direction));
  view.webContents.setAudioMuted(tab.muted === true);
  view.webContents.on("audio-state-changed", () => ctx.emitStateSoon());
  view.webContents.on("found-in-page", (_event, result) => {
    if (tab.id !== ctx.state.activeTabId) return;
    ctx.mainWindow?.webContents.send("page:found", { active: result.activeMatchOrdinal, total: result.matches });
  });
  view.webContents.on("did-create-window", childWindow => {
    ctx.permissionOwners.set(childWindow.webContents, tab.id);
    childWindow.webContents.setWindowOpenHandler(({ url }) => {
      try { if (url !== "about:blank") parseWebUrl(url); return { action: "allow" }; } catch {}
      return { action: "deny" };
    });
    ctx.installContextMenu(childWindow.webContents, tab.id, view);
    ctx.guardWebContentsNavigation(childWindow.webContents);
  });
  view.webContents.on("did-navigate", (_event, url) => {
    const saved = !tab.anonymous && ctx.state.settings.siteZoom?.[ctx.hostOf(url)];
    view.webContents.setZoomFactor(saved || ctx.state.settings.zoom || 1);
    ctx.tabActivity.set(tab.id, Date.now());
    const current = ctx.findTab(tab.id);
    if (current && updateAutomaticTabTitle(current.tab, current.group.type, fallbackTabTitle(url))) ctx.saveStateSoon();
    ctx.emitTabStatus(tab.id, { currentUrl: url, loading: false });
  });
  view.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame) return;
    ctx.emitTabStatus(tab.id, { currentUrl: url });
  });
  view.webContents.on("did-finish-load", () => {
    if (!tab.anonymous) ctx.getLibrary().visit(view.webContents.getURL(), view.webContents.getTitle(), ctx.pageContext(tab.id));
  });
  view.webContents.on("did-start-loading", () => {
    ctx.emitTabStatus(tab.id, { loading: true });
  });
  view.webContents.on("did-stop-loading", () => {
    ctx.emitTabStatus(tab.id, { loading: false });
  });
  view.webContents.on("page-title-updated", (_event, title) => {
    const current = ctx.findTab(tab.id);
    if (current && updateAutomaticTabTitle(current.tab, current.group.type, title)) ctx.saveStateSoon();
    ctx.emitTabStatus(tab.id, { pageTitle: title });
  });
  view.webContents.on("page-favicon-updated", async (_event, icons) => {
    const url = icons.find(item => /^https?:/i.test(item));
    if (!url) return;
    try {
      const response = await view.webContents.session.fetch(url, { signal: AbortSignal.timeout(4000) });
      const type = response.headers.get("content-type") || "";
      const data = Buffer.from(await response.arrayBuffer());
      if (!response.ok || !type.startsWith("image/") || data.length > 200000) return;
      ctx.pruneTabIcons();
      ctx.tabIcons.set(tab.id, `data:${type};base64,${data.toString("base64")}`);
      ctx.emitStateSoon();
    } catch { /* the lock sign stays without an icon */ }
  });
  view.webContents.on("did-start-navigation", details => { if (details.isMainFrame && !details.isSameDocument) ctx.tabIcons.delete(tab.id); });
  view.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (ctx.views.get(tab.id) !== view || !ctx.getLiveWebContents(view) || !ctx.findTab(tab.id)) return;
    ctx.emitTabStatus(tab.id, {
      loading: false,
      lastError: ctx.describeLoadError(errorCode, errorDescription),
      currentUrl: validatedURL || tab.currentUrl
    });
  });
  view.webContents.on("render-process-gone", (_event, details) => {
    ctx.emitTabStatus(tab.id, {
      loading: false,
      lastError: `Процесс страницы завершился: ${details.reason || "неизвестная причина"}.`
    });
  });

  view.webContents.setZoomFactor(Math.min(1.5, Math.max(0.75, Number(ctx.state.settings?.zoom) || 1)));
  ctx.views.set(tab.id, view);
  return view;
};

ctx.getLiveWebContents = function getLiveWebContents(view) {
  const contents = view && view.webContents;
  if (!contents || typeof contents.isDestroyed !== "function") return null;
  try { return contents.isDestroyed() ? null : contents; } catch { return null; }
};

ctx.activateTab = async function activateTab(tabId) {
  const found = ctx.findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) throw new Error("Окно браузера уже закрыто.");

  for (const [id, otherView] of ctx.views) {
    const otherContents = ctx.getLiveWebContents(otherView);
    if (id !== tabId && id !== ctx.splitTabId && otherContents && ctx.mainWindow.contentView.children.includes(otherView)) {
      ctx.mainWindow.contentView.removeChildView(otherView);
    }
  }

  const view = ctx.createView(found.tab);
  const contents = ctx.getLiveWebContents(view);
  if (!contents) throw new Error("Представление вкладки уже закрыто.");
  if (!ctx.appPageVisible && !ctx.mainWindow.contentView.children.includes(view)) {
    ctx.mainWindow.contentView.addChildView(view);
  }
  ctx.state.activeGroupId = found.group.id;
  ctx.state.activeTabId = found.tab.id;
  ctx.updateActiveViewBounds();
  found.tab.isOpen = true;
  found.tab.lastOpenedAt = new Date().toISOString();
  ctx.tabActivity.set(tabId, Date.now());

  ctx.emitState();
  const target = found.tab.currentUrl || found.tab.url;
  if (contents.getURL() !== target) {
    try {
      await ctx.configureSessionNetwork(contents.session, target);
      // A tab may have been closed/deleted while network configuration awaited.
      if (ctx.views.get(tabId) !== view || contents.isDestroyed() || !ctx.findTab(tabId)) {
        return ctx.safeStateForRenderer();
      }
      await contents.loadURL(target);
    } catch (error) {
      const stillCurrent = ctx.views.get(tabId) === view && !contents.isDestroyed() && Boolean(ctx.findTab(tabId));
      const cancelled = error?.code === "ERR_ABORTED" || error?.errno === -3;
      if (stillCurrent && !cancelled) {
        ctx.emitTabStatus(tabId, { lastError: error.errno ? ctx.describeLoadError(error.errno, error.code) : error.message, loading: false });
      }
    }
  }

  if (ctx.views.get(tabId) !== view || contents.isDestroyed() || !ctx.findTab(tabId)) {
    return ctx.safeStateForRenderer();
  }
  ctx.saveState();
  ctx.emitState();
  if (!ctx.appPageVisible && ctx.mainWindow && !ctx.mainWindow.isDestroyed() && ctx.mainWindow.isFocused()) {
    contents.focus();
  }
  return ctx.safeStateForRenderer();
};

ctx.suspendInactiveTabs = async function suspendInactiveTabs() {
  if (ctx.suspendMonitorRunning) return;
  ctx.suspendMonitorRunning = true;
  try {
    const settings = ctx.state.settings || ctx.DEFAULT_SETTINGS;
    if (!settings.autoSuspendEnabled) return;
    const maxIdle = Math.max(1, Number(settings.autoSuspendMinutes) || 30) * 60 * 1000;
    const now = Date.now();
    let changed = false;
    for (const group of ctx.state.groups) for (const tab of group.tabs) {
      if (!tab.isOpen || tab.id === ctx.state.activeTabId) continue;
      const lastActivity = ctx.tabActivity.get(tab.id) || Date.parse(tab.lastOpenedAt || tab.createdAt || 0) || now;
      if (now - lastActivity < maxIdle) continue;
      const view = ctx.views.get(tab.id);
      const contents = ctx.getLiveWebContents(view);
      if (view && contents) {
        if (contents.isLoading()) continue;
        if (typeof contents.isCurrentlyAudible === "function" && contents.isCurrentlyAudible()) continue;
        if (ctx.sessionHasActiveDownloads(contents.session)) continue;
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
          if (ctx.views.get(tab.id) !== view || ctx.getLiveWebContents(view) !== contents || !ctx.findTab(tab.id)) continue;
        } catch {
          // If the page cannot be inspected safely, prefer keeping it alive.
          continue;
        }
      }
      try { await session.fromPartition(ctx.getPartition(tab.id)).flushStorageData(); }
      catch (error) {
        console.warn(`[PSB auto-suspend] flush failed for ${tab.id}: ${error.message}`);
        continue;
      }
      ctx.destroyView(tab.id);
      tab.isOpen = false;
      tab.suspendedAt = new Date().toISOString();
      changed = true;
    }
    if (changed) { ctx.saveState(); ctx.emitState(); }
  } finally {
    ctx.suspendMonitorRunning = false;
  }
};

ctx.normalizeNavigationUrl = function normalizeNavigationUrl(group, value, anonymous = false) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("Введите адрес сайта или поисковый запрос.");
  if (group?.type === "normal-browser" && raw.toLowerCase() === "about:blank") return "about:blank";
  const isExplicitUrl = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(raw) || /^(localhost|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#]|$)/i.test(raw) || raw.includes(".") || raw.startsWith("[");
  if (group?.type === "normal-browser" && !isExplicitUrl) {
    const engine = ctx.engineFor(group, anonymous);
    const query = encodeURIComponent(raw);
    const templates = {
      google: `https://www.google.com/search?q=${query}`,
      duckduckgo: `https://duckduckgo.com/?q=${query}`,
      bing: `https://www.bing.com/search?q=${query}`,
      yandex: `https://ya.ru/search/?text=${query}`
    };
    return templates[engine] || templates.google;
  }
  try { return ctx.normalizeUrl(raw); } catch (error) {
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
};

// kept in memory only, until the browser is closed
ctx.reopenClosedTab = async function reopenClosedTab() {
  let entry = ctx.closedTabs.pop();
  while (entry && !ctx.findGroup(entry.groupId)) entry = ctx.closedTabs.pop();
  if (!entry) return;
  const group = ctx.findGroup(entry.groupId);
  const tab = { ...entry.tab, id: ctx.makeId("tab"), anonymous: false, currentUrl: entry.tab.url, pageTitle: "", isOpen: false, loading: false, createdAt: new Date().toISOString() };
  if (tab.accountId && !ctx.findAccount(tab.accountId)) Object.assign(tab, { accountId: null, email: "" });
  group.tabs.splice(entry.index, 0, tab);
  group.stripHidden = false;
  await ctx.activateTab(tab.id);
};

ctx.toggleTabFlag = function toggleTabFlag(tabId, flag) {
  const found = ctx.findTab(tabId);
  if (!found) return;
  const { group, tab } = found;
  tab[flag] = !tab[flag];
  if (flag === "muted") {
    const view = ctx.views.get(tabId);
    if (view) ctx.getLiveWebContents(view)?.setAudioMuted(tab.muted);
  } else {
    group.tabs.splice(group.tabs.indexOf(tab), 1);
    group.tabs.splice(group.tabs.filter(item => item.pinned).length, 0, tab);
  }
  ctx.saveState();
  ctx.emitState();
};
};

module.exports.register = ctx => {
ipcMain.on("browser:editable-focus", (event, editable) => {
  const owned = [...ctx.views.entries()].find(([, view]) => view.webContents === event.sender);
  if (!owned) return;
  if (editable === true) ctx.editableTabs.add(owned[0]);
  else ctx.editableTabs.delete(owned[0]);
});

ipcMain.on("browser:chrome-editable-focus", (event, editable) => {
  if (!ctx.mainWindow || event.sender !== ctx.mainWindow.webContents) return;
  ctx.chromeEditableFocus = editable === true;
});

ipcMain.handle("tab:create", async (event, payload) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(payload.groupId);
  if (!group) throw new Error("Группа не найдена.");
  const url = ctx.normalizeNavigationUrl(group, payload.url || (group.type === "normal-browser" ? ctx.startUrl(group, payload.anonymous === true) : (group.homeUrl || group.url || `https://${group.domain}`)), payload.anonymous === true);
  const hostname = new URL(url).hostname;
  if (group.type !== "normal-browser" && hostname !== group.domain && !hostname.endsWith(`.${group.domain}`)) {
    throw new Error(`Эта вкладка должна открывать сайт ${group.domain}.`);
  }

  const anonymous = payload.anonymous === true;
  const requestedAccountId = group.type === "normal-browser" ? group.accountId : (Object.prototype.hasOwnProperty.call(payload, "accountId") ? payload.accountId : group.accountId);
  const accountId = anonymous ? null : (requestedAccountId || null);
  const account = accountId ? ctx.findAccount(accountId) : null;
  if (accountId && !account) throw new Error("Выбранный аккаунт не найден.");
  const tab = {
    id: ctx.makeId("tab"),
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
  ctx.saveState();
  // The tab is shown at once; the page loads in the background.
  ctx.activateTab(tab.id).catch(error => console.error("[PSB new tab]", error));
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:reorder", (event, { groupId, fromId, toId }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  const from = group.tabs.findIndex(tab => tab.id === fromId);
  const to = group.tabs.findIndex(tab => tab.id === toId);
  if (from < 0 || to < 0 || from === to) return ctx.safeStateForRenderer();
  const [moved] = group.tabs.splice(from, 1);
  group.tabs.splice(to, 0, moved);
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:activate", async (event, { tabId }) => {
  ctx.assertTrustedSender(event);
  return ctx.activateTab(tabId);
});

function memoryLabel(tabId) {
  const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
  if (!contents) return "Память: вкладка приостановлена";
  const metric = app.getAppMetrics().find(item => item.pid === contents.getOSProcessId());
  return metric ? `Память: около ${Math.round(metric.memory.workingSetSize / 1024)} МБ` : "Память: нет данных";
}

function memoryLabel(tabId) {
  const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
  if (!contents) return "Память: вкладка приостановлена";
  const metric = app.getAppMetrics().find(item => item.pid === contents.getOSProcessId());
  return metric ? `Память: около ${Math.round(metric.memory.workingSetSize / 1024)} МБ` : "Память: нет данных";
}

ipcMain.handle("tab:close", async (event, { tabId }) => {
  ctx.assertTrustedSender(event);
  const found = ctx.findTab(tabId);
  if (!found) return ctx.safeStateForRenderer();
  try {
    const tabSession = session.fromPartition(ctx.getPartition(tabId));
    if (found.tab.anonymous) {
      await tabSession.clearStorageData();
      await tabSession.clearCache();
      ctx.clearEphemeralPermissionRules(tabId);
    } else await tabSession.flushStorageData();
  } catch {}
  ctx.destroyView(tabId);
  found.tab.isOpen = false;
  if (ctx.state.activeTabId === tabId) ctx.state.activeTabId = null;
  ctx.saveState();
  ctx.emitState();
  ctx.restoreActiveSurfaceFocus();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:delete", async (event, { tabId }) => {
  ctx.assertTrustedSender(event);
  const found = ctx.findTab(tabId);
  if (!found) return ctx.safeStateForRenderer();
  ctx.destroyView(tabId);
  if (found.tab.anonymous) {
    ctx.clearEphemeralPermissionRules(tabId);
    await ctx.clearPartitionByName(`psb_anon_${tabId}`, false);
  } else if (found.group.type === "normal-browser") {
    // The session is shared by the whole group: closing a tab must not sign the user out.
  } else {
    await ctx.deletePersistentPartition(tabId);
  }
  const index = found.group.tabs.findIndex(tab => tab.id === tabId);
  if (!found.tab.anonymous) {
    const { name, nameManuallySet, accountId, email, color, pinned } = found.tab;
    ctx.closedTabs.push({ groupId: found.group.id, index, tab: { name, nameManuallySet, accountId, email, color, pinned, url: found.tab.currentUrl || found.tab.url } });
    if (ctx.closedTabs.length > 25) ctx.closedTabs.shift();
  }
  found.group.tabs = found.group.tabs.filter(tab => tab.id !== tabId);
  const wasActive = ctx.state.activeTabId === tabId;
  if (wasActive) ctx.state.activeTabId = null;
  ctx.saveState();
  ctx.emitState();
  const neighbour = found.group.tabs[Math.min(index, found.group.tabs.length - 1)];
  if (wasActive && neighbour && ctx.isMainGroup(found.group)) await ctx.activateTab(neighbour.id);
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:rename", (event, { tabId, name }) => {
  ctx.assertTrustedSender(event);
  const found = ctx.findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  found.tab.name = String(name || "").trim().slice(0, 80) || found.tab.name;
  found.tab.nameManuallySet = true;
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:update-settings", (event, { tabId, name, accountId, color }) => {
  ctx.assertTrustedSender(event);
  const found = ctx.findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  const resolvedAccountId = found.tab.anonymous ? null : (found.group.type === "normal-browser" ? found.group.accountId : accountId);
  const account = resolvedAccountId ? ctx.findAccount(resolvedAccountId) : null;
  if (accountId && !account && !found.tab.anonymous) throw new Error("Аккаунт не найден.");
  const previousName = found.tab.name || "";
  const previousEmail = found.tab.email || "";
  const previousNameWasDefault = !previousName || previousName === previousEmail || previousName === "Без аккаунта";
  found.tab.accountId = account ? account.id : null;
  found.tab.email = account ? account.email : "";
  const requestedName = String(name || "").trim().slice(0, 80);
  found.tab.name = requestedName || (previousNameWasDefault ? (account ? account.email : "Без аккаунта") : previousName);
  if (requestedName && requestedName !== previousName) found.tab.nameManuallySet = true;
  found.tab.color = account ? account.color : (color !== undefined ? ctx.normalizeColor(color, found.tab.color || "#64748b") : found.tab.color);
  ctx.saveState(); ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:home", async (event, tabId) => {
  ctx.assertTrustedSender(event);
  const found = ctx.findTab(tabId);
  if (!found) return;
  const { group, tab } = found;
  const url = ctx.isMainGroup(group) ? ctx.startUrl(group, tab.anonymous) : (group.homeUrl || group.url);
  const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
  tab.currentUrl = url;
  if (contents) await contents.loadURL(url).catch(error => console.error(error));
  ctx.saveState(); ctx.emitState();
});

ipcMain.handle("tab:navigate", async (event, { tabId, url }) => {
  ctx.assertTrustedSender(event);
  const found = ctx.findTab(tabId);
  if (!found) throw new Error("Вкладка не найдена.");
  const normalized = ctx.normalizeNavigationUrl(found.group, url, found.tab.anonymous);
  const hostname = new URL(normalized).hostname;
  if (found.group.type !== "normal-browser" && hostname !== found.group.domain && !hostname.endsWith(`.${found.group.domain}`)) {
    throw new Error(`Адрес не относится к группе ${found.group.domain}.`);
  }
  found.tab.currentUrl = normalized;
  found.tab.lastError = null;
  if (ctx.state.activeTabId !== tabId) {
    // activateTab reads currentUrl and performs the single required navigation.
    return ctx.activateTab(tabId);
  }
  const view = ctx.views.get(tabId) || ctx.createView(found.tab);
  const contents = ctx.getLiveWebContents(view);
  if (!contents) throw new Error("Представление вкладки уже закрыто.");
  await ctx.configureSessionNetwork(contents.session, normalized);
  if (ctx.views.get(tabId) !== view || ctx.getLiveWebContents(view) !== contents || !ctx.findTab(tabId)) return ctx.safeStateForRenderer();
  await contents.loadURL(normalized);
  ctx.saveState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("tab:back", event => {
  ctx.assertTrustedSender(event);
  const view = ctx.state.activeTabId ? ctx.views.get(ctx.state.activeTabId) : null;
  const contents = ctx.getLiveWebContents(view);
  if (contents?.canGoBack()) contents.goBack();
});

ipcMain.handle("tab:forward", event => {
  ctx.assertTrustedSender(event);
  const view = ctx.state.activeTabId ? ctx.views.get(ctx.state.activeTabId) : null;
  const contents = ctx.getLiveWebContents(view);
  if (contents?.canGoForward()) contents.goForward();
});

ipcMain.handle("tab:reload", event => {
  ctx.assertTrustedSender(event);
  const view = ctx.state.activeTabId ? ctx.views.get(ctx.state.activeTabId) : null;
  const contents = ctx.getLiveWebContents(view);
  if (contents?.isLoading()) contents.stop();
  else contents?.reload();
});

ipcMain.handle("tab:icon", (event, tabId) => { ctx.assertTrustedSender(event); return ctx.tabIcons.get(tabId) || ""; });

ipcMain.handle("tab:toggle-muted", (event, tabId) => { ctx.assertTrustedSender(event); ctx.toggleTabFlag(tabId, "muted"); });

ipcMain.handle("tabs:strip-menu", event => {
  ctx.assertTrustedSender(event);
  Menu.buildFromTemplate(ctx.newTabItems()).popup({ window: ctx.mainWindow });
});

ipcMain.handle("tab:flags-menu", (event, tabId) => {
  ctx.assertTrustedSender(event);
  const tab = ctx.findTab(tabId)?.tab;
  if (!tab) return;
  Menu.buildFromTemplate([
    ...ctx.newTabItems(), { type: "separator" },
    { label: "Настройки вкладки", click: ctx.sendCommand(`tabui:settings:${tabId}`) },
    { label: "Очистить данные этого сайта", enabled: ctx.views.has(tabId), click: async () => {
      const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
      if (!contents || !/^https?:/i.test(contents.getURL())) return;
      const origin = new URL(contents.getURL()).origin;
      const ok = await ctx.showInternalDialog({ title: "Очистить данные сайта", message: `Удалить cookies и сохранённые данные ${origin} в этой сессии? Возможно, придётся войти заново.`,
        buttons: [{ label: "Отмена", value: null }, { label: "Очистить", value: "clear", primary: true }] });
      if (!ok || contents.isDestroyed()) return;
      await contents.session.clearStorageData({ origin });
      contents.reload();
    } },
    { label: ctx.views.has(tabId) ? "Приостановить" : "Возобновить", click: ctx.sendCommand(`tabui:suspend:${tabId}`) },
    { label: "Удалить вкладку и сессию", click: ctx.sendCommand(`tabui:delete:${tabId}`) },
    { type: "separator" },
    { label: memoryLabel(tabId), enabled: false },
    { label: tab.pinned ? "Открепить вкладку" : "Закрепить вкладку", click: () => ctx.toggleTabFlag(tabId, "pinned") },
    { label: tab.muted ? "Включить звук" : "Выключить звук", click: () => ctx.toggleTabFlag(tabId, "muted") },
    { label: "Видео в плавающем окне", enabled: ctx.views.has(tabId), click: () => ctx.pictureInPicture(ctx.getLiveWebContents(ctx.views.get(tabId))) },
    { label: ctx.splitTabId ? "Убрать разделение экрана" : "Показать рядом с текущей", enabled: Boolean(ctx.splitTabId) || tabId !== ctx.state.activeTabId,
      click: () => ctx.toggleSplit(tabId).catch(error => console.error(error)) }
  ]).popup({ window: ctx.mainWindow });
});
};

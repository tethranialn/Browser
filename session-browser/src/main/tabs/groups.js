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

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.findGroup = function findGroup(groupId) {
  return ctx.state.groups.find(group => group.id === groupId);
};
};

module.exports.register = ctx => {
ipcMain.handle("group:create", async (event, payload) => {
  ctx.assertTrustedSender(event);
  const normalBrowser = payload.normalBrowser === true;
  const searchEngine = ["google", "duckduckgo", "bing"].includes(payload.searchEngine) ? payload.searchEngine : "google";
  const searchHome = ctx.searchEngineHome(searchEngine);
  const customStartUrl = String(payload.homeUrl || payload.url || "").trim();
  const url = normalBrowser ? ctx.normalizeUrl(customStartUrl || searchHome) : ctx.normalizeUrl(payload.url);
  const parsed = new URL(url);
  if (payload.accountId && !ctx.findAccount(payload.accountId)) throw new Error("Выбранный аккаунт не найден.");
  const homeUrl = normalBrowser ? ctx.normalizeUrl(customStartUrl || searchHome) : ctx.normalizeUrl(payload.homeUrl || url);
  const homeHost = new URL(homeUrl).hostname;
  if (!normalBrowser && homeHost !== parsed.hostname && !homeHost.endsWith(`.${parsed.hostname}`)) {
    throw new Error("Домашняя страница изолированной группы должна относиться к её основному домену.");
  }
  const group = {
    id: ctx.makeId("group"),
    name: String(payload.name || "").trim().slice(0, 60) || (normalBrowser ? "Обычный браузер" : parsed.hostname),
    domain: parsed.hostname,
    url,
    color: ctx.normalizeColor(payload.color),
    type: normalBrowser ? "normal-browser" : "isolated",
    searchEngine,
    homeUrl,
    newTabUrl: normalBrowser ? searchHome : homeUrl,
    firstTabUseBrowserStartPage: normalBrowser ? payload.firstTabUseBrowserStartPage !== false : false,
    accountId: payload.accountId || null,
    confirmTabDeletion: payload.confirmTabDeletion !== false,
    tabs: []
  };
  ctx.state.groups.push(group);
  ctx.state.activeGroupId = group.id;
  if (normalBrowser) {
    const firstTabUrl = group.firstTabUseBrowserStartPage ? searchHome : (customStartUrl ? homeUrl : "about:blank");
    const account = group.accountId ? ctx.findAccount(group.accountId) : null;
    const firstTab = {
      id: ctx.makeId("tab"), anonymous: false,
      name: account?.email || "Новая вкладка", nameManuallySet: false, email: account?.email || "",
      accountId: account?.id || null, url: firstTabUrl, currentUrl: firstTabUrl,
      color: account?.color || "#64748b", pageTitle: "", isOpen: false, loading: false,
      createdAt: new Date().toISOString()
    };
    group.tabs.push(firstTab);
    ctx.saveState();
    await ctx.activateTab(firstTab.id);
  } else {
    ctx.saveState();
    ctx.emitState();
  }
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:activate", async (event, { groupId }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  group.stripHidden = false; // opening a group brings its label back
  const openTab = group.tabs.find(tab => tab.isOpen);
  if (openTab) return ctx.activateTab(openTab.id);
  if (ctx.state.activeTabId) {
    const oldView = ctx.views.get(ctx.state.activeTabId);
    if (oldView && ctx.mainWindow.contentView.children.includes(oldView)) {
      ctx.mainWindow.contentView.removeChildView(oldView);
    }
  }
  ctx.state.activeGroupId = groupId;
  ctx.state.activeTabId = null;
  ctx.saveState();
  ctx.emitState();
  ctx.restoreActiveSurfaceFocus();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:rename", (event, { groupId, name }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  group.name = String(name || "").trim().slice(0, 60) || group.domain;
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:set-color", (event, { groupId, color }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  group.color = ctx.normalizeColor(color, group.color || "#64748b");
  ctx.saveState(); ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:update-settings", (event, payload) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(payload.groupId);
  if (!group) throw new Error("Группа не найдена.");
  if (Object.prototype.hasOwnProperty.call(payload, "confirmTabDeletion")) {
    group.confirmTabDeletion = payload.confirmTabDeletion !== false;
  }
  for (const flag of ["stripHidden", "barHidden"]) {
    if (Object.prototype.hasOwnProperty.call(payload, flag)) group[flag] = payload[flag] === true;
  }
  if (payload.url !== undefined || payload.homeUrl !== undefined) {
    const url = group.type === "normal-browser" ? group.url : ctx.normalizeUrl(payload.url || group.url);
    const domain = new URL(url).hostname;
    if (domain !== group.domain && group.type !== "normal-browser" && group.tabs.length) throw new Error("Сайт можно сменить только у группы без вкладок.");
    const homeUrl = ctx.normalizeUrl(payload.homeUrl || url);
    const host = new URL(homeUrl).hostname;
    if (group.type !== "normal-browser" && host !== domain && !host.endsWith(`.${domain}`)) throw new Error("Домашняя страница должна относиться к сайту группы.");
    Object.assign(group, { url, domain, homeUrl }, group.type === "normal-browser" ? {} : { newTabUrl: homeUrl });
  }
  if (payload.permissionDefaults) {
    group.permissionDefaults = Object.fromEntries(Object.entries(payload.permissionDefaults)
      .filter(([name, value]) => ctx.SUPPORTED_SITE_PERMISSIONS.includes(name) && ["allow", "deny"].includes(value)));
  }
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:reorder", (event, { fromId, toId }) => {
  ctx.assertTrustedSender(event);
  const from = ctx.state.groups.findIndex(group => group.id === fromId);
  const to = ctx.state.groups.findIndex(group => group.id === toId);
  if (from < 0 || to < 0 || from === to) return ctx.safeStateForRenderer();
  const [moved] = ctx.state.groups.splice(from, 1);
  ctx.state.groups.splice(to, 0, moved);
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:delete", async (event, { groupId }) => {
  ctx.assertTrustedSender(event);
  const index = ctx.state.groups.findIndex(group => group.id === groupId);
  if (index < 0) throw new Error("Группа не найдена.");
  const group = ctx.state.groups[index];
  for (const tab of group.tabs) ctx.destroyView(tab.id);
  // Shared normal-browser profiles are cleared once; isolated tabs keep their own profiles.
  if (group.type === "normal-browser") {
    await ctx.clearPartitionByName(ctx.getGroupPartitionName(group), true);
    for (const tab of group.tabs.filter(item => item.anonymous)) await ctx.deletePersistentPartition(tab.id);
  } else {
    for (const tab of group.tabs) await ctx.deletePersistentPartition(tab.id);
  }
  const removedTabIds = new Set(group.tabs.map(tab => tab.id));
  ctx.state.groups.splice(index, 1);
  ctx.state.settings.startTiles = (ctx.state.settings.startTiles || []).filter(tile =>
    !(tile.type === "group" && tile.id === groupId) && !(tile.type === "tab" && removedTabIds.has(tile.id))
  );
  ctx.state.settings.startTileOrder = (ctx.state.settings.startTileOrder || []).filter(key =>
    key !== `group:${groupId}` && ![...removedTabIds].some(tabId => key === `tab:${tabId}`)
  );
  if (ctx.state.activeGroupId === groupId) ctx.state.activeGroupId = ctx.state.groups[0]?.id || null;
  if (!ctx.findTab(ctx.state.activeTabId)) ctx.state.activeTabId = null;
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:close-all-tabs", async (event, { groupId }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) return ctx.safeStateForRenderer();
  for (const tab of group.tabs) {
    try {
      const tabSession = session.fromPartition(ctx.getPartition(tab.id));
      if (tab.anonymous) {
        await tabSession.clearStorageData();
        await tabSession.clearCache();
        ctx.clearEphemeralPermissionRules(tab.id);
      } else await tabSession.flushStorageData();
    } catch {}
    ctx.destroyView(tab.id);
    tab.isOpen = false;
  }
  if (group.tabs.some(tab => tab.id === ctx.state.activeTabId)) ctx.state.activeTabId = null;
  ctx.saveState();
  ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:delete-all-tabs", async (event, { groupId }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) throw new Error("Группа не найдена.");
  for (const tab of group.tabs) ctx.destroyView(tab.id);
  if (group.type === "normal-browser") {
    await ctx.clearPartitionByName(ctx.getGroupPartitionName(group), true);
    for (const tab of group.tabs.filter(item => item.anonymous)) await ctx.deletePersistentPartition(tab.id);
  } else {
    for (const tab of group.tabs) await ctx.deletePersistentPartition(tab.id);
  }
  group.tabs = [];
  if (ctx.state.activeGroupId === groupId) ctx.state.activeTabId = null;
  ctx.saveState(); ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("group:menu", (event, { groupId, place }) => {
  ctx.assertTrustedSender(event);
  const group = ctx.findGroup(groupId);
  if (!group) return;
  const item = (label, action) => ({ label, click: ctx.sendCommand(`group:${action}:${groupId}`) });
  const settings = item("Настройки группы", "settings");
  const remove = item("Удалить группу", "delete");
  const template = place === "bar"
    ? [item("Закрыть", "close"), item("Открепить от панели", "unpin"),
      { label: "Вкладки", enabled: group.tabs.length > 0, submenu: group.tabs.map(tab => ({ label: String(tab.name || tab.url).replace(/&/g, "&&"),
        click: () => ctx.activateTab(tab.id).then(() => { group.stripHidden = false; ctx.saveState(); ctx.emitState(); }).catch(error => console.error(error)) })) },
      settings, { type: "separator" }, remove]
    : [item("Переименовать", "rename"),
      { label: "Цвет", submenu: [...ctx.GROUP_COLORS.map(([label, color]) => ({ label, type: "checkbox", checked: group.color === color, click: ctx.sendCommand(`group:color${color}:${groupId}`) })), item("Другой…", "color")] },
      item("Добавить вкладку", "add"), settings, item("Закрыть группу", "close"), { type: "separator" }, remove];
  Menu.buildFromTemplate(template).popup({ window: ctx.mainWindow });
});
};

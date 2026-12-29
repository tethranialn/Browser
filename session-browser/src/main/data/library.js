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
ctx.pageContext = function pageContext(tabId) {
  const found = ctx.findTab(tabId);
  if (!found || found.tab.anonymous) return null;
  return { groupId: found.group.id, tabId, accountId: found.tab.accountId || null, profile: ctx.getPartition(tabId) };
};

// Reopen a saved page in the group and account it was saved from.
ctx.openSavedPage = function openSavedPage(entry, fallbackGroup) {
  const group = entry.groupId ? ctx.findGroup(entry.groupId) : fallbackGroup;
  if (!group) {
    ctx.showInternalDialog({ title: "Группа удалена", message: entry.url, buttons: [{ label: "OK", value: null, primary: true }] });
    return;
  }
  const isolated = group.type !== "normal-browser";
  const tab = isolated && (group.tabs.find(item => item.id === entry.tabId)
    || (entry.accountId && group.tabs.find(item => !item.anonymous && item.accountId === entry.accountId)));
  ctx.mainWindow?.webContents.send("browser:command", {
    openUrl: entry.url, groupId: group.id, tabId: tab ? tab.id : null, accountId: entry.accountId
  });
};

ctx.savedPageLabel = function savedPageLabel(entry) {
  const found = entry.tabId ? ctx.findTab(entry.tabId) : null;
  const group = found?.group || (entry.groupId ? ctx.findGroup(entry.groupId) : null);
  const place = [group?.name || group?.domain, group?.type === "normal-browser" ? "" : found?.tab.name].filter(Boolean).join(" / ");
  return `${entry.title.slice(0, 60)}${place ? `  —  ${place}` : ""}`.replace(/&/g, "&&");
};

ctx.showLibraryMenu = function showLibraryMenu(kind) {
  const english = ctx.state.settings?.language === "en";
  const group = ctx.state.groups.find(item => item.type === "normal-browser") || ctx.findGroup(ctx.state.activeGroupId);
  const items = (kind === "history" ? ctx.getLibrary().history.slice(0, 30) : ctx.getLibrary().bookmarks.slice(0, 50)).map(entry => ({
    label: ctx.savedPageLabel(entry),
    click: () => ctx.openSavedPage(entry, group)
  }));
  if (!items.length) items.push({ label: english ? "Empty" : "Пока пусто", enabled: false });
  if (kind === "history") items.push({ type: "separator" }, { label: english ? "Clear history" : "Очистить историю", click: () => ctx.getLibrary().clearHistory() });
  else items.unshift({ label: english ? "Add or remove this page" : "Добавить или убрать эту страницу", accelerator: "Ctrl+D", registerAccelerator: false, click: ctx.toggleActiveBookmark }, { type: "separator" });
  Menu.buildFromTemplate(items).popup({ window: ctx.mainWindow });
};

ctx.toggleActiveBookmark = function toggleActiveBookmark() {
  const contents = ctx.getLiveWebContents(ctx.views.get(ctx.state.activeTabId));
  if (contents) {
    const context = ctx.pageContext(ctx.state.activeTabId);
    if (context) { ctx.getLibrary().toggle(contents.getURL(), contents.getTitle(), context); ctx.emitState(); }
  }
};
};

module.exports.register = ctx => {
ipcMain.handle("bookmarks:list", event => { ctx.assertTrustedSender(event); return ctx.bookmarkRows(); });

ipcMain.handle("bookmarks:toggle", event => { ctx.assertTrustedSender(event); ctx.toggleActiveBookmark(); return ctx.bookmarkRows(); });

ipcMain.handle("bookmarks:move", (event, { from, to }) => { ctx.assertTrustedSender(event); ctx.getLibrary().move(from, to); return ctx.bookmarkRows(); });

ipcMain.handle("bookmarks:open", (event, key) => {
  ctx.assertTrustedSender(event);
  const entry = ctx.findBookmark(key);
  if (entry) ctx.openSavedPage(entry, ctx.state.groups.find(item => item.type === "normal-browser") || ctx.findGroup(ctx.state.activeGroupId));
});

ipcMain.handle("bookmarks:context", (event, key) => {
  ctx.assertTrustedSender(event);
  return new Promise(resolve => {
    Menu.buildFromTemplate([{
      label: "Открыть в новой вкладке", click: () => {
        const main = ctx.state.groups.find(group => group.type === "normal-browser");
        if (main) ctx.mainWindow.webContents.send("browser:command", `open-url:${key.url}`);
      }
    }, { label: "Копировать адрес", click: () => clipboard.writeText(key.url) }, { type: "separator" }, {
      label: ctx.state.settings?.language === "en" ? "Delete bookmark" : "Удалить закладку",
      click: () => ctx.getLibrary().remove(key?.url, key?.profile)
    }]).popup({ window: ctx.mainWindow, callback: () => setImmediate(() => resolve(ctx.bookmarkRows())) });
  });
});

ipcMain.handle("history:suggest", event => {
  ctx.assertTrustedSender(event);
  const seen = new Map();
  for (const item of [...ctx.getLibrary().bookmarks, ...ctx.getLibrary().history]) if (!seen.has(item.url)) seen.set(item.url, item.title);
  return [...seen].slice(0, 300).map(([url, title]) => ({ url, title }));
});

ipcMain.handle("history:recent", event => { ctx.assertTrustedSender(event); return ctx.getLibrary().history.slice(0, 5).map(({ url, title }) => ({ url, title })); });

ipcMain.handle("library:menu", (event, kind) => {
  ctx.assertTrustedSender(event);
  ctx.showLibraryMenu(kind === "history" ? "history" : "bookmarks");
});
};

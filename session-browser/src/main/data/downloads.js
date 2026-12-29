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
const { describeDownload } = require("./download-label");
const fs = require("node:fs");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.updateDownloadProgress = function updateDownloadProgress() {
  const active = ctx.downloads.filter(entry => entry.state === "progressing");
  const total = active.reduce((sum, entry) => sum + entry.total, 0);
  const received = active.reduce((sum, entry) => sum + entry.received, 0);
  ctx.mainWindow?.setProgressBar(active.length ? (total ? received / total : 2) : -1);
};

ctx.saveDownloads = function saveDownloads() {
  try { fs.writeFileSync(ctx.downloadsFile(), JSON.stringify(ctx.downloadRows().filter(row => row.state !== "progressing"))); } catch (error) { console.error(error); }
};
};

module.exports.register = ctx => {
ipcMain.handle("downloads", async (event, action, index) => {
  ctx.assertTrustedSender(event);
  const entry = ctx.downloads[index];
  if (action === "open" && entry?.state === "completed") {
    const error = await shell.openPath(entry.path);
    if (error) await ctx.notify("Загрузки", error);
  }
  if (action === "folder" && entry?.path) shell.showItemInFolder(entry.path);
  if (action === "pause" && entry?.item) entry.item.isPaused() || entry.state === "interrupted" ? entry.item.resume() : entry.item.pause();
  if (action === "cancel") entry?.item?.cancel();
  if (action === "clear") { ctx.downloads.splice(0, ctx.downloads.length, ...ctx.downloads.filter(row => row.state === "progressing")); ctx.saveDownloads(); }
  return ctx.downloadRows();
});

ipcMain.handle("downloads:menu", event => {
  ctx.assertTrustedSender(event);
  const template = ctx.downloads.map(entry => ({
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
  Menu.buildFromTemplate(template.length ? template : [{ label: "Загрузок пока нет", enabled: false }]).popup({ window: ctx.mainWindow });
});

ipcMain.handle("downloads:folder", async event => {
  ctx.assertTrustedSender(event);
  const result = await dialog.showOpenDialog(ctx.mainWindow, { title: "Папка для загрузок (Отмена — спрашивать каждый раз)", properties: ["openDirectory", "createDirectory"] });
  ctx.state.settings.downloadDir = result.canceled ? "" : result.filePaths[0];
  ctx.saveState(); ctx.emitState();
  return ctx.state.settings.downloadDir;
});
};

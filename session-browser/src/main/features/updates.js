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
const { isNewer } = require("./update-version");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.checkUpdates = async function checkUpdates(silent = false) {
  const show = (message, buttons = [{ label: "OK", value: null, primary: true }]) => ctx.showInternalDialog({ title: "Обновления", message, buttons });
  try {
    const response = await net.fetch("https://api.github.com/repos/tethranialn/Browser/releases/latest", { signal: AbortSignal.timeout(10000) });
    if (response.status === 404) return void (silent || await show("Опубликованных релизов пока нет."));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const release = await response.json();
    if (!isNewer(release.tag_name, app.getVersion())) return void (silent || await show(`Установлена последняя версия (${app.getVersion()}).`));
    const answer = await show(`Доступна версия ${release.tag_name}. Установлена ${app.getVersion()}.`,
      [{ label: "Позже", value: null }, { label: ctx.canSelfUpdate() ? "Обновить" : "Открыть страницу загрузки", value: "open", primary: true }]);
    if (answer && ctx.canSelfUpdate()) await ctx.installUpdate();
    else if (answer) await shell.openExternal("https://github.com/tethranialn/Browser/releases/latest");
  } catch (error) {
    if (!silent) await show(`Не удалось проверить обновления: ${error.message}`);
  }
};

ctx.installUpdate = async function installUpdate() {
  const { autoUpdater } = require("electron-updater");
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  await autoUpdater.checkForUpdates();
  await autoUpdater.downloadUpdate();
  const action = await ctx.showInternalDialog({
    title: "Обновление загружено",
    message: "Выбери, когда установить обновление. В обоих случаях текущие окна браузера будут закрыты.",
    buttons: [
      { label: "Позже", value: null },
      { label: "Выйти и переустановить", value: "quit" },
      { label: "Установить и перезапустить", value: "restart", primary: true }
    ]
  });
  if (action === "quit" || action === "restart") {
    // NSIS and AppImage honor autoRunAppAfterInstall for non-silent installs.
    autoUpdater.autoRunAppAfterInstall = action === "restart";
    autoUpdater.quitAndInstall();
  }
};
};

module.exports.register = ctx => {
ipcMain.handle("settings:update", (event, patch) => {
  ctx.assertTrustedSender(event);
  ctx.state.settings = ctx.normalizeSettings({ ...ctx.state.settings, ...(patch || {}) });
  for (const view of ctx.views.values()) {
    ctx.getLiveWebContents(view)?.setZoomFactor(ctx.state.settings.zoom);
  }
  ctx.updateActiveViewBounds();
  ctx.saveState(); ctx.emitState();
  return ctx.safeStateForRenderer();
});

ipcMain.handle("app:version", event => { ctx.assertTrustedSender(event); return app.getVersion(); });
ipcMain.handle("app:check-updates", event => { ctx.assertTrustedSender(event); return ctx.checkUpdates(); });
};

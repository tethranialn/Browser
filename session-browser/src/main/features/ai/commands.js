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

};

module.exports.register = ctx => {
ipcMain.handle("ai:enabled", event => { ctx.assertTrustedSender(event); return ctx.assistant.enabled(); });

ipcMain.handle("ai:toggle", (event, force) => { ctx.assertTrustedSender(event); ctx.assistant.toggle(force); });
};

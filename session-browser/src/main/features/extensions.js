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
ipcMain.handle("extensions:add", async event => {
  ctx.assertTrustedSender(event);
  const choice = await dialog.showOpenDialog(ctx.mainWindow, { title: "Папка распакованного расширения", properties: ["openDirectory"] });
  if (choice.canceled) return;
  try {
    ctx.getExtensions().add(choice.filePaths[0]);
    await ctx.notify("Расширение добавлено", "Перезапустите браузер. Устанавливайте только расширения, которым доверяете: они видят страницы и вход на сайты.");
  } catch (error) {
    await ctx.notify("Не удалось добавить", `В папке нет подходящего manifest.json: ${error.message}`);
  }
});

ipcMain.handle("extensions:clear", async event => {
  ctx.assertTrustedSender(event);
  const count = ctx.getExtensions().list().length;
  ctx.getExtensions().clear();
  await ctx.notify("Расширения", `Отключено: ${count}. Изменение вступит в силу после перезапуска.`);
});
};

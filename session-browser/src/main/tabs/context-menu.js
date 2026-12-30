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
const { createSidebar, HOOK: MEDIA_HOOK } = require("../features/sidebar");
const crypto = require("node:crypto");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.installContextMenu = function installContextMenu(targetWebContents, tabId, ownerView) {
  targetWebContents.on("dom-ready", () => targetWebContents.executeJavaScript(MEDIA_HOOK).catch(() => {}));
  targetWebContents.on("will-navigate", async (event, url) => {
    if (!/^(mailto|tel):/i.test(url)) return;
    event.preventDefault();
    const ok = await ctx.showInternalDialog({ title: "Внешнее приложение", message: `Открыть ${url.slice(0, 200)}?`,
      buttons: [{ label: "Отмена", value: null }, { label: "Открыть", value: "open", primary: true }] });
    if (ok) await shell.openExternal(url);
  });
  targetWebContents.on("unresponsive", async () => {
    const answer = await ctx.showInternalDialog({ title: "Страница не отвечает", message: "Подождать или перезагрузить?",
      buttons: [{ label: "Подождать", value: null }, { label: "Перезагрузить", value: "reload", primary: true }] });
    if (answer && !targetWebContents.isDestroyed()) { targetWebContents.forcefullyCrashRenderer(); targetWebContents.reload(); }
  });
  targetWebContents.on("context-menu", async (_event, params) => {
    const found = ctx.findTab(tabId);
    const account = found?.tab.accountId ? ctx.findAccount(found.tab.accountId) : null;
    const english = ctx.state.settings?.language === "en";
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
    const vaultTargetKey = `__psb_vault_target_${crypto.randomBytes(12).toString("hex")}`;
    const captureVaultTarget = editableField && ["input-password", "input-text", "input-email"].includes(controlType)
      && credentialFrame && !credentialFrame.isDestroyed()
      ? credentialFrame.executeJavaScript(`(() => {
          let active = document.activeElement;
          while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
          if (!(active instanceof HTMLInputElement) || !active.isConnected || active.disabled || active.readOnly) return false;
          const type = String(active.type || "text").toLowerCase();
          if (!["password", "text", "email"].includes(type)) return false;
          const form = active.form || active.closest("form");
          if (!form && type !== "password") return false;
          const root = form || active.parentElement;
          if (!root) return false;
          const passwords = type === "password" ? [active]
            : [...root.querySelectorAll('input[type="password"]')].filter(field => field.isConnected && !field.disabled && !field.readOnly);
          if (passwords.length !== 1) return false;
          const passwordField = passwords[0];
          const candidates = [...(form || root).querySelectorAll("input")].filter(field =>
            field !== passwordField && field.isConnected && !field.disabled && !field.readOnly
            && ["text", "email"].includes(String(field.type || "text").toLowerCase()));
          const usernameField = candidates.find(field => field.autocomplete === "username")
            || candidates.find(field => String(field.type).toLowerCase() === "email")
            || candidates.find(field => /user|login|account/i.test(String(field.name || "") + " " + String(field.id || "")))
            || (candidates.length === 1 ? candidates[0] : null);
          if (type !== "password" && active !== usernameField) return false;
          Object.defineProperty(window, ${JSON.stringify(vaultTargetKey)}, {
            value: { passwordField, usernameField }, configurable: true, enumerable: false, writable: false
          });
          setTimeout(() => { try { delete window[${JSON.stringify(vaultTargetKey)}]; } catch {} }, 30000);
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
        { label: labels.email, enabled: editableField && controlType !== "input-password", click: () => ctx.fillFocusedCredential(tabId, account.id, "email", credentialFrame, credentialTargetKey, captureCredentialTarget).catch(ctx.showCredentialError) },
        { label: labels.password, enabled: editableField && controlType === "input-password", click: () => ctx.fillFocusedCredential(tabId, account.id, "password", credentialFrame, credentialTargetKey, captureCredentialTarget).catch(ctx.showCredentialError) }
      );
    }
    if (/^https?:/i.test(params.linkURL || "")) {
      const links = [{ label: english ? "copy link" : "копировать ссылку", click: () => clipboard.writeText(params.linkURL) }];
      if (found?.group.type === "normal-browser") links.unshift({
        label: english ? "open link in new tab" : "открыть ссылку в новой вкладке",
        click: () => ctx.mainWindow?.webContents.send("browser:command", { openUrl: params.linkURL, groupId: found.group.id })
      });
      template.unshift(...links, { type: "separator" });
    }
    if (params.mediaType === "image" && /^(https?|data|blob):/i.test(params.srcURL || "")) {
      template.push({ type: "separator" },
        ...(found?.group.type === "normal-browser" && /^https?:/i.test(params.srcURL) ? [{ label: english ? "open image in new tab" : "открыть изображение в новой вкладке",
          click: () => ctx.mainWindow?.webContents.send("browser:command", { openUrl: params.srcURL, groupId: found.group.id }) }] : []),
        { label: english ? "save image" : "сохранить изображение", click: () => targetWebContents.downloadURL(params.srcURL) },
        { label: english ? "copy image" : "копировать изображение", click: () => targetWebContents.copyImageAt(params.x, params.y) });
    }
    if (params.misspelledWord) {
      template.unshift(...params.dictionarySuggestions.slice(0, 5).map(word => ({ label: word, click: () => targetWebContents.replaceMisspelling(word) })), { type: "separator" });
    }
    template.push({ type: "separator" }, { label: english ? "print" : "печать", click: () => targetWebContents.print() });
    template.push({ type: "separator" },
      { label: labels.selectAll, click: () => targetWebContents.selectAll() },
      { label: labels.reload, click: () => ctx.getLiveWebContents(ownerView)?.reload() });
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
      if (!ok) await ctx.notify("Плавающее окно", "На странице не нашлось видео, которое можно открепить. Запустите его и попробуйте ещё раз.");
    } });
    if (editableField && typeof ctx.passwordVaultContextMenuItem === "function") {
      try {
        const vaultItem = await ctx.passwordVaultContextMenuItem({
          tabId, targetFrame: credentialFrame, targetKey: vaultTargetKey, targetCaptured: captureVaultTarget
        });
        if (vaultItem) template.push({ type: "separator" }, vaultItem);
      } catch {}
    }
    Menu.buildFromTemplate(template).popup({ window: ctx.mainWindow, frame: params.frame || undefined });
  });
};

ctx.handlePageCommand = function handlePageCommand(tabId, command) {
  if (command === "reopen-tab") { ctx.reopenClosedTab().catch(error => console.error(error)); return true; }
  if (command === "anonymous-tab") {
    ctx.mainWindow?.webContents.focus();
    ctx.mainWindow?.webContents.send("browser:command", command);
    return true;
  }
  if (command === "bookmark") { ctx.toggleActiveBookmark(); return true; }
  if (command === "history") { ctx.showLibraryMenu("history"); return true; }
  if (command === "tab-search") {
    ctx.mainWindow?.webContents.focus();
    ctx.mainWindow?.webContents.send("browser:command", command);
    return true;
  }
  if (command === "fullscreen") {
    ctx.mainWindow?.setFullScreen(!ctx.mainWindow.isFullScreen());
    return true;
  }
  if (["find", "address", "new-tab", "close-tab"].includes(command)) {
    ctx.mainWindow?.webContents.focus();
    ctx.mainWindow?.webContents.send("browser:command", command);
    return true;
  }
  if (command !== "reload" && command !== "print" && !command.startsWith("zoom-")) return false;
  const contents = ctx.getLiveWebContents(ctx.views.get(tabId));
  if (!contents) return true;
  if (command === "print") contents.print();
  else if (command === "reload") contents.reload();
  else if (command.startsWith("zoom-")) ctx.setPageZoom(contents, command.slice(5));
  return true;
};

ctx.handleShortcut = function handleShortcut(tabId, shortcut) {
  if (ctx.handlePageCommand(tabId, shortcut)) return;
  const allTabs = ctx.state.groups.flatMap(group => group.tabs);
  if (/^group-[1-9]$/.test(shortcut)) {
    const group = ctx.state.groups[Number(shortcut.slice(6)) - 1];
    if (!group) return;
    const currentTab = group.tabs.find(tab => tab.isOpen);
    if (currentTab) ctx.activateTab(currentTab.id).catch(error => console.error("[PSB shortcut]", error));
    else {
      ctx.state.activeGroupId = group.id;
      ctx.state.activeTabId = null;
      const currentView = [...ctx.views.values()].find(view => ctx.mainWindow?.contentView.children.includes(view));
      if (currentView) ctx.mainWindow.contentView.removeChildView(currentView);
      ctx.saveState(); ctx.emitState();
      ctx.restoreActiveSurfaceFocus();
    }
    return;
  }
  if (/^tab-[1-9]$/.test(shortcut)) {
    const index = Number(shortcut.slice(4)) - 1;
    if (allTabs[index]) ctx.activateTab(allTabs[index].id).catch(error => console.error("[PSB shortcut]", error));
    return;
  }
  if (shortcut === "next-tab" || shortcut === "previous-tab") {
    if (!allTabs.length) return;
    const currentIndex = allTabs.findIndex(tab => tab.id === (ctx.state.activeTabId || tabId));
    const direction = shortcut === "next-tab" ? 1 : -1;
    const nextIndex = (currentIndex + direction + allTabs.length) % allTabs.length;
    ctx.activateTab(allTabs[nextIndex].id).catch(error => console.error("[PSB shortcut]", error));
    return;
  }
  if (shortcut === "next-group" || shortcut === "previous-group") {
    if (ctx.state.groups.length < 2) return;
    const currentIndex = ctx.state.groups.findIndex(group => group.id === ctx.state.activeGroupId);
    const direction = shortcut === "next-group" ? 1 : -1;
    const nextGroup = ctx.state.groups[(currentIndex + direction + ctx.state.groups.length) % ctx.state.groups.length];
    const target = nextGroup.tabs.find(tab => tab.isOpen);
    if (target) ctx.activateTab(target.id).catch(error => console.error("[PSB shortcut]", error));
    else {
      ctx.state.activeGroupId = nextGroup.id;
      ctx.state.activeTabId = null;
      ctx.saveState(); ctx.emitState();
      const currentView = [...ctx.views.values()].find(view => ctx.mainWindow?.contentView.children.includes(view));
      if (currentView) ctx.mainWindow.contentView.removeChildView(currentView);
      ctx.restoreActiveSurfaceFocus();
    }
  }
};

ctx.installMenu = function installMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: "файл",
      submenu: [
        {
          label: "свернуть",
          accelerator: "Ctrl+M",
          click: () => ctx.mainWindow?.minimize()
        },
        { type: "separator" },
        {
          label: "полностью выйти",
          accelerator: "Ctrl+Shift+Q",
          click: () => {
            ctx.isQuitting = true;
            ctx.saveState();
            app.quit();
          }
        }
      ]
    }
  ]);
  Menu.setApplicationMenu(menu);
};

ctx.setPageZoom = function setPageZoom(contents, direction) {
  const factor = direction === "reset" ? ctx.state.settings.zoom
    : Math.min(3, Math.max(0.5, Math.round((contents.getZoomFactor() + (direction === "in" ? 0.1 : -0.1)) * 10) / 10));
  contents.setZoomFactor(factor);
  const host = ctx.hostOf(contents.getURL());
  if (host && !ctx.findTab(ctx.state.activeTabId)?.tab.anonymous) {
    const { [host]: _old, ...rest } = ctx.state.settings.siteZoom || {};
    ctx.state.settings.siteZoom = factor === ctx.state.settings.zoom ? rest : { ...rest, [host]: factor };
    ctx.saveState();
  }
  ctx.mainWindow?.webContents.send("page:zoom", Math.round(factor * 100));
};
};

module.exports.register = ctx => {
ipcMain.on("browser:shortcut", (event, shortcut) => {
  const owned = [...ctx.views.entries()].find(([, view]) => view.webContents === event.sender);
  if (!owned || !["next-tab", "previous-tab", "next-group", "previous-group", ...Array.from({ length: 9 }, (_, i) => `tab-${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `group-${i + 1}`)].includes(shortcut)) return;
  ctx.handleShortcut(owned[0], shortcut);
});

ipcMain.handle("page:find", (event, { text, forward, followUp }) => {
  ctx.assertTrustedSender(event);
  const contents = ctx.getLiveWebContents(ctx.views.get(ctx.state.activeTabId));
  if (!contents || typeof text !== "string" || !text) return;
  ctx.findContents = contents;
  // In Electron, findNext: true starts a new search session.
  contents.findInPage(text.slice(0, 500), { forward: forward !== false, findNext: !followUp });
});

ipcMain.handle("page:find-stop", event => {
  ctx.assertTrustedSender(event);
  if (ctx.findContents && !ctx.findContents.isDestroyed()) ctx.findContents.stopFindInPage("keepSelection");
  ctx.findContents = null;
});

ipcMain.handle("page:zoom", (event, direction) => {
  ctx.assertTrustedSender(event);
  const contents = ctx.getLiveWebContents(ctx.views.get(ctx.state.activeTabId));
  if (!contents) return 100;
  if (direction === "menu") {
    Menu.buildFromTemplate([["Увеличить", "in"], ["Уменьшить", "out"], ["Сбросить", "reset"]]
      .map(([label, step]) => ({ label, click: () => ctx.setPageZoom(contents, step) }))).popup({ window: ctx.mainWindow });
  }
  return Math.round(contents.getZoomFactor() * 100);
});
};

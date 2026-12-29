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
ctx.clearEphemeralPermissionRules = function clearEphemeralPermissionRules(tabId) {
  const prefix = `psb_anon_${tabId}|`;
  for (const key of ctx.ephemeralPermissionRules.keys()) if (key.startsWith(prefix)) ctx.ephemeralPermissionRules.delete(key);
};

ctx.persistentPermissionSessionKeys = function persistentPermissionSessionKeys(groups) {
  const keys = new Set();
  for (const group of groups || []) {
    if (!group || typeof group.id !== "string") continue;
    if (group.type === "normal-browser") keys.add(`psb_${group.id}`);
    else for (const tab of group.tabs || []) {
      if (tab && tab.anonymous !== true && typeof tab.id === "string") keys.add(`psb_${tab.id}`);
    }
  }
  return keys;
};

// Group default, used when the site has no rule of its own.
ctx.groupRule = function groupRule(sessionKey, permission) {
  const group = ctx.state.groups.find(item => sessionKey === `psb_${item.id}` || item.tabs.some(tab => sessionKey.endsWith(tab.id)));
  const name = permission === "geolocation-approximate" ? "geolocation" : permission;
  return group?.permissionDefaults?.[name] || ctx.state.settings?.permissionDefaults?.[name] || "ask";
};

ctx.permissionKeysForRequest = function permissionKeysForRequest(permission, details = {}) {
  if (permission !== "media") return [permission];
  const types = Array.isArray(details.mediaTypes) ? details.mediaTypes : (details.mediaType ? [details.mediaType] : []);
  const keys = types.filter(type => ["audio", "video"].includes(type)).map(type => `media-${type}`);
  return keys.length ? [...new Set(keys)] : ["media-audio", "media-video"];
};

ctx.permissionSessionKey = function permissionSessionKey(tabId) {
  const info = ctx.getPartitionInfo(tabId);
  return info.directory || info.partition;
};

ctx.configurePermissionHandlers = function configurePermissionHandlers(ses, sessionKey, isEphemeral) {
  if (ctx.permissionConfiguredSessions.has(ses)) return;
  ctx.permissionConfiguredSessions.add(ses);
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details = {}) => {
    if (permission === "clipboard-sanitized-write") return true;
    if (!ctx.ELECTRON_PERMISSION_TYPES.has(permission)) return false;
    let origin = "";
    try { origin = new URL(requestingOrigin || details.securityOrigin || details.requestingUrl || webContents?.getURL() || "").origin; }
    catch { return false; }
    if (!/^https?:\/\//i.test(origin)) return false;
    const keys = ctx.permissionKeysForRequest(permission, details);
    const rules = keys.map(key => isEphemeral
      ? (ctx.ephemeralPermissionRules.get(`${sessionKey}|${origin}|${key}`) || ctx.groupRule(sessionKey, key))
      : (ctx.state.permissions?.[sessionKey]?.[origin]?.[key] || ctx.groupRule(sessionKey, key)));
    // An explicit deny wins. Ask remains false here so Chromium proceeds to the request handler.
    return rules.length > 0 && rules.every(rule => rule === "allow");
  });
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    let picked = null;
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } });
      picked = await new Promise(resolve => {
        let choice = null;
        Menu.buildFromTemplate([{ label: "Что показать сайту:", enabled: false },
          ...sources.slice(0, 25).map(source => ({ label: source.name.slice(0, 60).replace(/&/g, "&&"), click: () => { choice = source; } })),
          { type: "separator" }, { label: "Отмена" }]).popup({ window: ctx.mainWindow, callback: () => setImmediate(() => resolve(choice)) });
      });
    } catch (error) { ctx.logError("display-media", error); }
    try { callback(picked ? { video: picked } : {}); } catch { /* an empty answer refuses the request */ }
  });
  ses.setPermissionRequestHandler(async (webContents, permission, callback, details = {}) => {
    if (permission === "clipboard-sanitized-write") return callback(true);
    let completed = false;
    const finish = allowed => {
      if (completed) return;
      completed = true;
      try { callback(Boolean(allowed)); } catch {}
    };
    try {
      if (!ctx.ELECTRON_PERMISSION_TYPES.has(permission)) return finish(false);
      const ownerTabId = ctx.permissionOwners.get(webContents);
      const ownerTab = ownerTabId ? ctx.findTab(ownerTabId) : null;
      if (!ownerTab) return finish(false);
      let origin = "";
      try { origin = new URL(details.requestingUrl || webContents.getURL()).origin; } catch { return finish(false); }
      if (!/^https?:\/\//i.test(origin)) return finish(false);
      const key = sessionKey;
      const permissionKeys = ctx.permissionKeysForRequest(permission, details);
      const existingRules = permissionKeys.map(permissionKey => isEphemeral
        ? (ctx.ephemeralPermissionRules.get(`${key}|${origin}|${permissionKey}`) || ctx.groupRule(key, permissionKey))
        : (ctx.state.permissions?.[key]?.[origin]?.[permissionKey] || ctx.groupRule(key, permissionKey)));
      if (existingRules.some(rule => rule === "deny")) return finish(false);
      if (existingRules.length && existingRules.every(rule => rule === "allow")) return finish(true);
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return finish(false);
      const english = ctx.state.settings?.language === "en";
      const labels = english ? ctx.PERMISSION_LABELS_EN : ctx.PERMISSION_LABELS_RU;
      const siteName = (() => { try { return new URL(origin).hostname; } catch { return origin; } })();
      const labelText = permissionKeys.map(permissionKey => labels[permissionKey] || permissionKey).join(english ? " and " : " и ");
      const response = await dialog.showMessageBox(ctx.mainWindow, {
        type: "question",
        title: english ? "Website permission" : "Разрешение сайта",
        message: english
          ? `${siteName} requests access: ${labelText}.`
          : `Сайт ${siteName} запрашивает доступ: ${labelText}.`,
        detail: english
          ? "Choose whether to allow this request once or save a rule for this browser session."
          : "Можно разрешить доступ один раз или сохранить правило для этой Chromium-сессии.",
        buttons: english
          ? ["Allow once", "Always allow", "Deny", "Always deny"]
          : ["Разрешить один раз", "Всегда разрешать", "Запретить", "Всегда запрещать"],
        defaultId: 2, cancelId: 2, noLink: true
      });
      if (response.response === 1 || response.response === 3) {
        const rule = response.response === 1 ? "allow" : "deny";
        if (isEphemeral) {
          for (const permissionKey of permissionKeys) ctx.ephemeralPermissionRules.set(`${key}|${origin}|${permissionKey}`, rule);
        } else {
          ctx.state.permissions ||= {};
          ctx.state.permissions[key] ||= {};
          ctx.state.permissions[key][origin] ||= {};
          for (const permissionKey of permissionKeys) ctx.state.permissions[key][origin][permissionKey] = rule;
          ctx.saveState();
        }
      }
      finish(response.response === 0 || response.response === 1);
    } catch (error) {
      console.warn(`[PSB permission] ${permission}: ${error.message}`);
      finish(false);
    }
  });
};
};

module.exports.register = ctx => {
ipcMain.handle("permissions:list", event => {
  ctx.assertTrustedSender(event);
  const found = ctx.state.activeTabId ? ctx.findTab(ctx.state.activeTabId) : null;
  if (!found) throw new Error("Сначала откройте вкладку сайта.");
  let origin;
  try { origin = new URL(found.tab.currentUrl || found.tab.url).origin; }
  catch { throw new Error("Не удалось определить сайт текущей вкладки."); }
  const key = ctx.permissionSessionKey(found.tab.id);
  const rules = ctx.state.permissions?.[key]?.[origin] || {};
  return {
    origin,
    permissions: ctx.SUPPORTED_SITE_PERMISSIONS.map(name => ({
      name,
      label: (ctx.state.settings?.language === "en" ? ctx.PERMISSION_LABELS_EN : ctx.PERMISSION_LABELS_RU)[name] || name,
      value: found.tab.anonymous
        ? (ctx.ephemeralPermissionRules.get(`${key}|${origin}|${name}`) || "ask")
        : (["allow", "deny"].includes(rules[name]) ? rules[name] : "ask")
    }))
  };
});

ipcMain.handle("permissions:list-all", event => {
  ctx.assertTrustedSender(event);
  const sessionLabels = new Map();
  for (const group of ctx.state.groups) {
    if (group.type === "normal-browser") {
      sessionLabels.set(ctx.getGroupPartitionName(group), `${group.name || group.domain || group.id} · ${ctx.state.settings?.language === "en" ? "shared browser session" : "общая сессия браузера"}`);
    } else {
      for (const tab of group.tabs || []) {
        if (!tab.anonymous) sessionLabels.set(`psb_${tab.id}`, `${group.name || group.domain || group.id} / ${tab.name || tab.pageTitle || tab.id}`);
      }
    }
  }
  const labels = ctx.state.settings?.language === "en" ? ctx.PERMISSION_LABELS_EN : ctx.PERMISSION_LABELS_RU;
  const rules = [];
  for (const [sessionKey, origins] of Object.entries(ctx.state.permissions || {})) {
    for (const [origin, permissions] of Object.entries(origins || {})) {
      for (const [name, value] of Object.entries(permissions || {})) {
        if (!ctx.SUPPORTED_SITE_PERMISSIONS.includes(name) || !["allow", "deny"].includes(value)) continue;
        rules.push({ sessionKey, sessionLabel: sessionLabels.get(sessionKey) || sessionKey, origin, name, label: labels[name] || name, value, anonymous: false });
      }
    }
  }
  for (const [compoundKey, value] of ctx.ephemeralPermissionRules.entries()) {
    if (!["allow", "deny"].includes(value)) continue;
    const [sessionKey, origin, name] = compoundKey.split("|");
    if (!ctx.SUPPORTED_SITE_PERMISSIONS.includes(name)) continue;
    const tabId = sessionKey.startsWith("psb_anon_") ? sessionKey.slice("psb_anon_".length) : "";
    const found = tabId ? ctx.findTab(tabId) : null;
    rules.push({ sessionKey, sessionLabel: found ? `${found.group.name || found.group.domain || found.group.id} / ${found.tab.name || found.tab.id}` : sessionKey, origin, name, label: labels[name] || name, value, anonymous: true });
  }
  return rules.sort((a, b) => a.origin.localeCompare(b.origin) || a.sessionLabel.localeCompare(b.sessionLabel) || a.label.localeCompare(b.label));
});

ipcMain.handle("permissions:update-rules", (event, updates) => {
  ctx.assertTrustedSender(event);
  if (!Array.isArray(updates) || updates.length > 2000) throw new Error("Некорректный список разрешений.");
  const validPersistentKeys = new Set();
  const validAnonymousKeys = new Set();
  for (const group of ctx.state.groups) {
    if (group.type === "normal-browser") validPersistentKeys.add(ctx.getGroupPartitionName(group));
    else for (const tab of group.tabs || []) {
      if (tab.anonymous) validAnonymousKeys.add(`psb_anon_${tab.id}`);
      else validPersistentKeys.add(`psb_${tab.id}`);
    }
  }
  const previousPermissions = ctx.cloneJson(ctx.state.permissions || {});
  const previousEphemeralRules = new Map(ctx.ephemeralPermissionRules);
  try {
    for (const update of updates) {
      const sessionKey = String(update?.sessionKey || "");
      const name = String(update?.name || "");
      const value = String(update?.value || "ask");
      let origin;
      try {
        const parsed = new URL(String(update?.origin || ""));
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("protocol");
        origin = parsed.origin;
      } catch {
        throw new Error("Некорректный адрес сайта в разрешении.");
      }
      if (!ctx.SUPPORTED_SITE_PERMISSIONS.includes(name) || !["ask", "allow", "deny"].includes(value)) {
        throw new Error("Некорректное правило разрешения.");
      }
      if (validAnonymousKeys.has(sessionKey)) {
        const compound = `${sessionKey}|${origin}|${name}`;
        if (value === "ask") ctx.ephemeralPermissionRules.delete(compound);
        else ctx.ephemeralPermissionRules.set(compound, value);
      } else if (validPersistentKeys.has(sessionKey)) {
        ctx.state.permissions ||= {};
        ctx.state.permissions[sessionKey] ||= {};
        ctx.state.permissions[sessionKey][origin] ||= {};
        if (value === "ask") delete ctx.state.permissions[sessionKey][origin][name];
        else ctx.state.permissions[sessionKey][origin][name] = value;
        if (Object.keys(ctx.state.permissions[sessionKey][origin]).length === 0) delete ctx.state.permissions[sessionKey][origin];
        if (Object.keys(ctx.state.permissions[sessionKey]).length === 0) delete ctx.state.permissions[sessionKey];
      } else {
        throw new Error("Chromium-сессия для этого разрешения больше не существует.");
      }
    }
    ctx.saveState();
  } catch (error) {
    ctx.state.permissions = previousPermissions;
    ctx.ephemeralPermissionRules.clear();
    for (const [key, value] of previousEphemeralRules) ctx.ephemeralPermissionRules.set(key, value);
    throw error;
  }
  ctx.emitState();
  return true;
});

ipcMain.handle("permissions:update", (event, payload) => {
  ctx.assertTrustedSender(event);
  const found = ctx.state.activeTabId ? ctx.findTab(ctx.state.activeTabId) : null;
  if (!found) throw new Error("Сначала откройте вкладку сайта.");
  let origin;
  try { origin = new URL(found.tab.currentUrl || found.tab.url).origin; }
  catch { throw new Error("Не удалось определить сайт текущей вкладки."); }
  if (!(origin.startsWith("https://") || origin.startsWith("http://"))) throw new Error("Разрешения доступны только для сайтов HTTP и HTTPS.");
  const key = ctx.permissionSessionKey(found.tab.id);
  const previousPermissions = found.tab.anonymous ? null : ctx.cloneJson(ctx.state.permissions || {});
  const previousEphemeral = found.tab.anonymous
    ? new Map([...ctx.ephemeralPermissionRules.entries()].filter(([compound]) => compound.startsWith(`${key}|${origin}|`)))
    : null;
  try {
    if (!found.tab.anonymous) {
      ctx.state.permissions ||= {};
      ctx.state.permissions[key] ||= {};
      ctx.state.permissions[key][origin] ||= {};
    }
    for (const name of ctx.SUPPORTED_SITE_PERMISSIONS) {
      const value = payload?.[name];
      if (found.tab.anonymous) {
        const ephemeralKey = `${key}|${origin}|${name}`;
        if (["allow", "deny"].includes(value)) ctx.ephemeralPermissionRules.set(ephemeralKey, value);
        else ctx.ephemeralPermissionRules.delete(ephemeralKey);
      } else if (["allow", "deny"].includes(value)) ctx.state.permissions[key][origin][name] = value;
      else delete ctx.state.permissions[key][origin][name];
    }
    if (!found.tab.anonymous) {
      if (Object.keys(ctx.state.permissions[key][origin]).length === 0) delete ctx.state.permissions[key][origin];
      if (Object.keys(ctx.state.permissions[key]).length === 0) delete ctx.state.permissions[key];
      ctx.saveState();
    }
  } catch (error) {
    if (found.tab.anonymous) {
      for (const compound of [...ctx.ephemeralPermissionRules.keys()]) {
        if (compound.startsWith(`${key}|${origin}|`)) ctx.ephemeralPermissionRules.delete(compound);
      }
      for (const [compound, value] of previousEphemeral) ctx.ephemeralPermissionRules.set(compound, value);
    } else ctx.state.permissions = previousPermissions;
    throw error;
  }
  return true;
});
};

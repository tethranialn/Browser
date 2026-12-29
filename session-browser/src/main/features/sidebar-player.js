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
const fs = require("node:fs");
const {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
} = require("../core/security");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.pictureInPicture = async function pictureInPicture(contents) {
  if (!contents) return;
  // Sites with their own right-click menu hide ours, so this is also reachable from the tab menu and the player.
  for (const frame of contents.mainFrame.framesInSubtree) {
    const ok = await frame.executeJavaScript(`(async () => {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return true; }
      const area = v => v.clientWidth * v.clientHeight;
      const video = [...document.querySelectorAll("video")].filter(v => v.readyState).sort((a, b) => (a.paused - b.paused) || area(b) - area(a))[0];
      if (!video) return false;
      video.disablePictureInPicture = false;
      await video.requestPictureInPicture();
      return true;
    })()`, true).catch(() => false);
    if (ok) return;
  }
  await ctx.notify("Плавающее окно", "На странице не нашлось видео, которое можно открепить. Запустите его и попробуйте ещё раз.");
};

ctx.siteIcon = function siteIcon(address) {
  const get = url => net.fetch(url, { signal: AbortSignal.timeout(4000) });
  const image = async url => {
    const response = await get(url);
    const type = response.headers.get("content-type") || "";
    const data = Buffer.from(await response.arrayBuffer());
    return response.ok && type.startsWith("image/") && data.length < 200000 ? `data:${type};base64,${data.toString("base64")}` : "";
  };
  const declared = async () => {
    const html = await (await get(address)).text();
    const tag = html.match(/<link[^>]+rel=["'](?:shortcut )?icon["'][^>]*>/i)?.[0];
    const href = tag?.match(/href=["']([^"']+)["']/i)?.[1];
    const url = href && new URL(href, address);
    return url && /^https?:$/.test(url.protocol) ? image(url.toString()) : "";
  };
  if (!ctx.siteIcons.has(address)) ctx.siteIcons.set(address, image(new URL("/favicon.ico", address).toString())
    .catch(() => "").then(icon => icon || declared()).catch(() => ""));
  return ctx.siteIcons.get(address);
};
};

module.exports.register = ctx => {
ipcMain.handle("weather", async event => {
  ctx.assertTrustedSender(event);
  const city = String(ctx.state.settings?.weatherCity || "").trim();
  if (!city) return null;
  if (ctx.weatherCache?.city === city && Date.now() - ctx.weatherCache.at < 30 * 60000) return ctx.weatherCache.data;
  const get = async url => (await net.fetch(url, { signal: AbortSignal.timeout(6000) })).json();
  try {
    const language = ctx.state.settings.language === "en" ? "en" : "ru";
    const place = (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=${language}&name=${encodeURIComponent(city)}`)).results?.[0];
    if (!place) return { error: "Город не найден" };
    const now = (await get(`https://api.open-meteo.com/v1/forecast?latitude=${Number(place.latitude)}&longitude=${Number(place.longitude)}&current=temperature_2m,weather_code`)).current;
    const data = { place: String(place.name), temperature: Math.round(now.temperature_2m), code: Number(now.weather_code) };
    ctx.weatherCache = { city, at: Date.now(), data };
    return data;
  } catch { return { error: "Нет связи с сервисом погоды" }; }
});

ipcMain.handle("wallpaper", async (event, action) => {
  ctx.assertTrustedSender(event);
  if (action === "menu") {
    const picked = await new Promise(resolve => {
      let value = null;
      Menu.buildFromTemplate([["Своя картинка…", "custom"], ["Закат", "sunset"], ["Океан", "ocean"], ["Лес", "forest"], ["Мой градиент (цвета в настройках)", "gradient"], ["Без обоев", "none"]]
        .map(([label, id]) => ({ label, click: () => { value = id; } })))
        .popup({ window: ctx.mainWindow, callback: () => setImmediate(() => resolve(value)) });
    });
    if (picked === "custom") {
      const choice = await dialog.showOpenDialog(ctx.mainWindow, { properties: ["openFile"], filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png"] }] });
      if (!choice.canceled) {
        const image = nativeImage.createFromPath(choice.filePaths[0]);
        if (image.isEmpty()) throw new Error("Не удалось прочитать картинку.");
        const small = image.getSize().width > 2560 ? image.resize({ width: 2560 }) : image;
        fs.writeFileSync(ctx.wallpaperFile(), small.toJPEG(88));
        ctx.state.settings.wallpaper = "custom";
      }
    } else if (picked) ctx.state.settings.wallpaper = picked;
    ctx.saveState();
  }
  const name = ctx.state.settings?.wallpaper;
  if (name === "custom" && fs.existsSync(ctx.wallpaperFile())) return `url("data:image/jpeg;base64,${fs.readFileSync(ctx.wallpaperFile()).toString("base64")}") center / cover`;
  if (name === "gradient") return `linear-gradient(160deg, ${ctx.state.settings.gradientFrom}, ${ctx.state.settings.gradientTo})`;
  return ctx.WALLPAPERS[name] || "";
});

ipcMain.handle("sidebar", async (event, { action, url, before }) => {
  ctx.assertTrustedSender(event);
  const custom = ctx.state.settings.sidebarSites || [];
  if (action === "toggle" && [...ctx.sidebar.sites.map(site => site[1]), ...custom].includes(url)) ctx.sidebar.toggle(url);
  if (action === "toggle") ctx.playerDismissed = false;
  if (action === "menu") {
    const choice = await new Promise(done => {
      let picked = null;
      Menu.buildFromTemplate([["Пауза (музыка и видео)", "pause"], ["Видео в плавающем окне", "pip"], ["Выгрузить из памяти", "unload"], ["Удалить из боковой панели", "remove"], ["Скрыть боковую панель", "hide"]]
        .map(([label, id]) => ({ label, click: () => { picked = id; } })))
        .popup({ window: ctx.mainWindow, callback: () => setImmediate(() => done(picked)) });
    });
    if (choice === "pause") ctx.sidebar.pause(url);
    if (choice === "pip") await ctx.pictureInPicture(ctx.sidebar.contents(url));
    if (choice === "unload" || choice === "remove") ctx.sidebar.remove(url);
    if (choice === "remove") {
      ctx.state.settings.sidebarSites = custom.filter(site => site !== url);
      if (ctx.sidebar.sites.some(site => site[1] === url)) ctx.state.settings.hiddenSites = [...(ctx.state.settings.hiddenSites || []), url];
    }
    if (choice === "hide") { ctx.state.settings.sidebarEnabled = false; if (ctx.sidebar.open) ctx.sidebar.toggle(ctx.sidebar.open); }
    if (choice) { ctx.saveState(); ctx.emitState(); }
  }
  if (action === "add") {
    const result = await ctx.showInternalDialog({ title: "Свой сайт в боковой панели", fields: [{ name: "url", label: "Адрес", type: "text", required: true }],
      buttons: [{ label: "Отмена", value: null }, { label: "Добавить", value: "submit", primary: true }] });
    if (result?.url) {
      const added = parseWebUrl(result.url.includes("://") ? result.url : `https://${result.url}`).toString();
      if (ctx.sidebar.sites.some(site => site[1] === added)) ctx.state.settings.hiddenSites = (ctx.state.settings.hiddenSites || []).filter(site => site !== added);
      else ctx.state.settings.sidebarSites = [...custom, added];
      ctx.saveState();
    }
  }
  const rank = address => { const at = (ctx.state.settings.sidebarOrder || []).indexOf(address); return at < 0 ? 1000 : at; };
  ctx.updateActiveViewBounds();
  const all = [...ctx.sidebar.sites.filter(site => !ctx.state.settings.hiddenSites?.includes(site[1])), ...(ctx.state.settings.sidebarSites || []).map(site => [new URL(site).hostname, site])].sort((a, b) => rank(a[1]) - rank(b[1]));
  if (action === "move") {
    const order = all.map(site => site[1]);
    if (order.includes(url) && url !== before) {
      order.splice(order.indexOf(url), 1);
      order.splice(order.includes(before) ? order.indexOf(before) : order.length, 0, url);
      ctx.state.settings.sidebarOrder = order;
      all.sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1]));
      ctx.saveState();
    }
  }
  return Promise.all(all.map(async ([name, address]) => ({ name, url: address, open: ctx.sidebar.open === address, icon: await ctx.siteIcon(address) })));
});

ipcMain.handle("player", async (event, action, value) => {
  ctx.assertTrustedSender(event);
  if (action === "close") ctx.playerDismissed = true;
  else if (action === "pip") await ctx.pictureInPicture(ctx.getLiveWebContents(ctx.views.get(ctx.state.activeTabId)));
  else if (action !== "state") ctx.sidebar.control(action, value);
  const found = ctx.playerDismissed || ctx.state.settings?.playerEnabled === false ? null : await ctx.sidebar.read(ctx.getLiveWebContents(ctx.views.get(ctx.state.activeTabId)),
    url => ctx.state.settings?.playerYoutube !== false || !/^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(url));
  if (Boolean(found) !== ctx.playerShown) { ctx.playerShown = Boolean(found); ctx.updateActiveViewBounds(); }
  return found;
});
};

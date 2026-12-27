// Side strip with messengers and music, plus the one-line player that reads them.
const { WebContentsView, session, net } = require("electron");

const SITES = [["Telegram", "https://web.telegram.org/"], ["ВКонтакте", "https://vk.com/im"], ["WhatsApp", "https://web.whatsapp.com/"], ["Яндекс Музыка", "https://music.yandex.ru/"]];
const STATE = `(() => { const m = navigator.mediaSession?.metadata; const a = [...document.querySelectorAll("audio,video")].find(e => e.duration);
  return m || a && !a.paused ? { title: m?.title || document.title, artist: m?.artist || "", paused: a ? a.paused : navigator.mediaSession.playbackState !== "playing", time: a?.currentTime || 0, duration: a?.duration || 0 } : null; })()`;
const LIKED = `[...document.querySelectorAll("button,[role=button]")].map(b => [b, b.getAttribute("aria-label") || b.title || ""]).filter(([, t]) => /нравится|лайк|like/i.test(t) && !/^не |dislike/i.test(t)).map(([b, t]) => b.getAttribute("aria-pressed") === "true" || /убрать|удалить|unlike|remove/i.test(t))[0] ?? null`;
const LABELS = { prev: "предыдущ|previous", next: "следующ|next", like: "нравится|лайк|like", toggle: "пауза|играть|воспроизв|pause|play" };

const control = (action, value) => `(() => { const a = [...document.querySelectorAll("audio,video")].find(e => e.duration);
  if (${JSON.stringify(action)} === "seek") { if (a) a.currentTime = ${Number(value) || 0}; return; }
  if (${JSON.stringify(action)} === "toggle" && a) return a.paused ? a.play() : a.pause();
  const re = new RegExp(${JSON.stringify(LABELS[action])}, "i");
  [...document.querySelectorAll("button,[role=button]")].find(b => { const t = b.getAttribute("aria-label") || b.title || ""; return re.test(t) && !/^не |dislike/i.test(t); })?.click(); })()`;

function createSidebar({ getWindow }) {
  const views = new Map();
  let open = null, source = null, prepared = false;
  const alive = view => view && !view.webContents.isDestroyed();

  function view(url) {
    if (alive(views.get(url))) return views.get(url);
    const ses = session.fromPartition("persist:sidebar");
    if (!prepared) {
      prepared = true;
      const allowed = ["notifications", "fullscreen", "clipboard-sanitized-write"];
      ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed.includes(permission)));
      ses.setPermissionCheckHandler((_wc, permission) => allowed.includes(permission));
    }
    const created = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true } });
    created.webContents.setWindowOpenHandler(({ url: next }) => ({ action: /^(https:|about:blank)/.test(next) ? "allow" : "deny" }));
    created.webContents.loadURL(url).catch(() => {});
    views.set(url, created);
    return created;
  }

  function hide() {
    const win = getWindow();
    for (const item of views.values()) if (win.contentView.children.includes(item)) win.contentView.removeChildView(item);
  }

  return {
    sites: SITES,
    get open() { return open; },
    toggle(url) { hide(); open = open === url ? null : url; },
    layout(bounds) {
      hide();
      if (!open || !bounds) return;
      const item = view(open);
      getWindow().contentView.addChildView(item);
      item.setBounds(bounds);
    },
    async read(extra) {
      for (const contents of [...[...views.values()].filter(alive).map(item => item.webContents), extra].filter(Boolean)) {
        const found = await contents.executeJavaScript(STATE).catch(() => null);
        if (found) { source = contents; return { ...found, liked: await contents.executeJavaScript(LIKED).catch(() => null) }; }
      }
      source = null;
      return null;
    },
    pause(url) {
      if (alive(views.get(url))) views.get(url).webContents.executeJavaScript('document.querySelectorAll("audio,video").forEach(e => e.pause())').catch(() => {});
    },
    remove(url) {
      if (open === url) { hide(); open = null; }
      if (alive(views.get(url))) views.get(url).webContents.close();
      views.delete(url);
    },
    control(action, value) {
      if (source && !source.isDestroyed() && (LABELS[action] || action === "seek")) source.executeJavaScript(control(action, value), true).catch(() => {});
    }
  };
}

module.exports = { createSidebar };

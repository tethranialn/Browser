// Side strip with messengers and music, plus the one-line player that reads them.
const { WebContentsView, session, net } = require("electron");

const SITES = [["Telegram", "https://web.telegram.org/"], ["ВКонтакте", "https://vk.com/im"], ["WhatsApp", "https://web.whatsapp.com/"], ["Яндекс Музыка", "https://music.yandex.ru/"]];
const STATE = `(() => { const m = navigator.mediaSession?.metadata; const a = [...document.querySelectorAll("audio,video")].find(e => e.duration);
  return m || a && !a.paused ? { title: m?.title || document.title, artist: m?.artist || "", paused: a ? a.paused : navigator.mediaSession.playbackState !== "playing", time: a?.currentTime || 0, duration: a?.duration || 0 } : null; })()`;
const LABELS = { prev: "предыдущ|previous", next: "следующ|next", like: "нравится|лайк|like", toggle: "пауза|играть|воспроизв|pause|play" };

const control = action => `(() => { const a = [...document.querySelectorAll("audio,video")].find(e => e.duration);
  if (${JSON.stringify(action)} === "toggle" && a) return a.paused ? a.play() : a.pause();
  const re = new RegExp(${JSON.stringify(LABELS[action])}, "i");
  [...document.querySelectorAll("button,[role=button]")].find(b => re.test(b.getAttribute("aria-label") || b.title || ""))?.click(); })()`;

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
        if (found) { source = contents; return found; }
      }
      source = null;
      return null;
    },
    control(action) {
      if (source && !source.isDestroyed() && LABELS[action]) source.executeJavaScript(control(action), true).catch(() => {});
    }
  };
}

module.exports = { createSidebar };

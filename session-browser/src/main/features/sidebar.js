// Side strip with messengers and music, plus the one-line player that reads them.
const { WebContentsView, session, net, Menu } = require("electron");

const SITES = [["Telegram", "https://web.telegram.org/"], ["ВКонтакте", "https://vk.com/im"], ["WhatsApp", "https://web.whatsapp.com/"], ["Яндекс Музыка", "https://music.yandex.ru/"]];
// Runs in the page: music sites play through audio objects that are never added to the document.
const HOOK = `(() => { if (window.__psb) return; const p = window.__psb = { media: new Set(), current: null, handlers: {}, position: null };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) { p.media.add(this); p.current = this; if (p.media.size > 8) p.media.delete(p.media.values().next().value); return play.apply(this, args); };
  const session = navigator.mediaSession; if (!session) return;
  const set = session.setActionHandler.bind(session);
  session.setActionHandler = (name, handler) => { p.handlers[name] = handler; return set(name, handler); };
  const place = session.setPositionState?.bind(session);
  if (place) session.setPositionState = state => { p.position = state ? { ...state, at: Date.now() } : null; return place(state); };
})()`;
// The playing element, its reported position, or the page's own time slider.
const FIND = `const p = window.__psb;
  const list = [p?.current, ...(p?.media || []), ...document.querySelectorAll("audio,video")].filter(e => e && Number.isFinite(e.duration) && e.duration > 0);
  const a = list.find(e => !e.paused) || list[0];
  const slider = [...document.querySelectorAll("input[type=range]")].find(e => /таймкод|timecode|перемот|seek|прогресс трека/i.test((e.getAttribute("aria-label") || "") + " " + e.name));`;
const STATE = `(() => { ${FIND} const m = navigator.mediaSession?.metadata; const s = p?.position;
  if (!m && !(a && !a.paused)) return null;
  const paused = a ? a.paused : navigator.mediaSession.playbackState !== "playing";
  let time = 0, duration = 0;
  if (a) { time = a.currentTime; duration = a.duration; }
  else if (s?.duration) { duration = s.duration; time = Math.min(duration, s.position + (paused ? 0 : (Date.now() - s.at) / 1000 * (s.playbackRate || 1))); }
  else if (slider) { time = Number(slider.value) || 0; duration = Number(slider.max) || 0; }
  return { title: m?.title || document.title, artist: m?.artist || "", paused, time, duration }; })()`;
const LIKED = `[...document.querySelectorAll("button,[role=button]")].map(b => [b, b.getAttribute("aria-label") || b.title || ""]).filter(([, t]) => /нравится|лайк|like/i.test(t) && !/^не |dislike/i.test(t)).map(([b, t]) => b.getAttribute("aria-pressed") === "true" || /убрать|удалить|unlike|remove/i.test(t))[0] ?? null`;
const LABELS = { prev: "предыдущ|previous", next: "следующ|next", like: "нравится|лайк|like", toggle: "пауза|играть|воспроизв|pause|play" };

const control = (action, value) => `(() => { ${FIND} const action = ${JSON.stringify(action)}; const h = p?.handlers || {};
  if (action === "seek") { const t = ${Number(value) || 0};
    if (h.seekto) return h.seekto({ action: "seekto", seekTime: t });
    if (a) { a.currentTime = t; return; }
    if (slider) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, t);
      slider.dispatchEvent(new Event("input", { bubbles: true })); slider.dispatchEvent(new Event("change", { bubbles: true })); }
    return; }
  if (action === "toggle") { if (a) return a.paused ? a.play() : a.pause(); }
  const name = action === "next" ? "nexttrack" : action === "prev" ? "previoustrack" : null;
  if (name && h[name]) return h[name]({ action: name });
  const re = new RegExp(${JSON.stringify(LABELS[action] || "$^")}, "i");
  [...document.querySelectorAll("button,[role=button]")].find(b => { const t = b.getAttribute("aria-label") || b.title || ""; return re.test(t) && !/^не |dislike/i.test(t); })?.click(); })()`;

function createSidebar({ getWindow, pictureInPicture, isEnglish = () => false }) {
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
    created.webContents.on("context-menu", (event, params) => {
      if (params.mediaType !== "video") return;
      event.preventDefault();
      Menu.buildFromTemplate([{
        label: isEnglish() ? "Video in floating window" : "Видео в плавающем окне",
        click: () => pictureInPicture?.(created.webContents)
      }]).popup({ window: getWindow(), frame: params.frame || undefined });
    });
    created.webContents.on("dom-ready", () => created.webContents.executeJavaScript(HOOK).catch(() => {}));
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
      if (!open || !bounds) return hide();
      const item = view(open), content = getWindow().contentView;
      for (const other of views.values()) if (other !== item && content.children.includes(other)) content.removeChildView(other);
      if (!content.children.includes(item)) content.addChildView(item);
      item.setBounds(bounds);
    },
    async read(extra, allowed = () => true) {
      for (const contents of [...[...views.values()].filter(alive).map(item => item.webContents), extra].filter(Boolean)) {
        if (!allowed(contents.getURL())) continue;
        const found = await contents.executeJavaScript(STATE).catch(() => null);
        if (found) { source = contents; return { ...found, liked: await contents.executeJavaScript(LIKED).catch(() => null) }; }
      }
      source = null;
      return null;
    },
    contents(url) { return alive(views.get(url)) ? views.get(url).webContents : null; },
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

module.exports = { createSidebar, HOOK };

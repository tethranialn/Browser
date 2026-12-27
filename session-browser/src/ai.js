"use strict";
// Assistant panel: a separate view drawn above the site.
const fs = require("fs");
const path = require("path");
const { WebContentsView, ipcMain, net } = require("electron");
const { runAgent } = require("./ai-agent");

const WORLD = 1337; // isolated world: the site cannot see or alter these helpers
const READ = `(() => {
  const els = [...document.querySelectorAll('a[href],button,input,textarea,select,[role=button],[contenteditable=true]')]
    .filter(e => e.offsetParent !== null).slice(0, 150);
  window.__ai = els;
  const label = e => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.name || e.type || '').trim().slice(0, 80);
  return JSON.stringify({ title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, 12000),
    elements: els.map((e, id) => ({ id, tag: e.tagName.toLowerCase(), label: label(e) })) });
})()`;

function setupAi({ app, getWindow, getContents, encrypt, decrypt, checkUrl }) {
  const file = () => path.join(app.getPath("userData"), "ai.json");
  const load = () => { try { return JSON.parse(fs.readFileSync(file(), "utf8")); } catch { return {}; } };
  let view = null, open = false, history = [], abort = null, answer = null;

  const run = (contents, code) => contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);
  const send = (channel, data) => view && !view.webContents.isDestroyed() && view.webContents.send(channel, data);
  const confirm = text => new Promise(resolve => { answer = resolve; send("ai:confirm", text); });
  const stop = () => { abort?.abort(); answer?.(false); answer = null; };

  async function tool(contents, name, input) {
    if (!contents || contents.isDestroyed()) return "The tab is closed.";
    if (name === "read_page") return run(contents, READ);
    const host = () => new URL(contents.getURL()).host;
    if (name === "navigate") {
      const url = checkUrl(String(input.url));
      if (!await confirm(`Открыть ${url}?`)) return "The user refused.";
      await contents.loadURL(url);
      return "Opened.";
    }
    const id = Number.parseInt(input.id, 10);
    const info = await run(contents, `(() => { const e = window.__ai?.[${id}]; return e && e.isConnected ? { type: e.type || '', label: (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.name || e.tagName).trim().slice(0, 80) } : null; })()`);
    if (!info) return "No such element. Call read_page again.";
    if (name === "click") {
      if (!await confirm(`Нажать «${info.label}» на ${host()}?`)) return "The user refused.";
      await run(contents, `window.__ai[${id}].click()`);
      return "Clicked.";
    }
    if (name !== "type_text") return "Unknown tool.";
    if (info.type === "password" || info.type === "file") return "Typing into this field is forbidden.";
    const value = JSON.stringify(String(input.text));
    if (!await confirm(`Ввести ${value.slice(0, 200)} в «${info.label}» на ${host()}?`)) return "The user refused.";
    await run(contents, `(() => { const e = window.__ai[${id}]; e.focus();
      if (e.isContentEditable) e.textContent = ${value};
      else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${value});
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    return "Typed.";
  }

  function layout(pageVisible) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    if (!open || !pageVisible) { if (view && win.contentView.children.includes(view)) win.contentView.removeChildView(view); return; }
    if (!view) {
      view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "ai-preload.js"), sandbox: true, contextIsolation: true } });
      view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      view.webContents.on("will-navigate", event => event.preventDefault());
      view.webContents.loadFile(path.join(__dirname, "ai.html"));
    }
    win.contentView.addChildView(view); // re-adding keeps it on top of the site
    const [width, height] = win.getContentSize();
    view.setBounds({ x: width - 372, y: 126, width: 360, height: Math.max(200, height - 138) });
  }

  const own = (channel, handler) => ipcMain.handle(channel, (event, data) => {
    if (event.sender !== view?.webContents) throw new Error("Недоверенный источник запроса.");
    return handler(data);
  });
  const status = () => { const c = load(); return { enabled: Boolean(c.enabled), provider: c.provider || "anthropic", model: c.model || "claude-sonnet-5-6", baseUrl: c.baseUrl || "", hasKey: Boolean(c.key) }; };
  own("ai:status", status);
  own("ai:save", async data => {
    const old = load();
    const baseUrl = String(data.baseUrl || "").trim().replace(/\/+$/, "");
    if (baseUrl && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(baseUrl)) throw new Error("Адрес API должен начинаться с https://");
    const next = { enabled: Boolean(data.enabled), provider: data.provider === "openai" ? "openai" : "anthropic", model: String(data.model || "").trim(), baseUrl,
      // A saved key is never reused for a different service.
      key: data.key ? await encrypt(data.key) : (old.provider === data.provider && (old.baseUrl || "") === baseUrl ? old.key : undefined) };
    fs.writeFileSync(file(), JSON.stringify(next), { mode: 0o600 });
    stop(); history = [];
    getWindow()?.webContents.send("ai:enabled", next.enabled);
    return status();
  });
  own("ai:send", async prompt => {
    const config = load();
    if (!config.enabled || !config.key) throw new Error("Включите помощника и укажите API-ключ в настройках панели.");
    const contents = getContents();
    stop(); abort = new AbortController();
    const result = await runAgent({ config: { ...config, key: await decrypt(config.key) }, history, prompt: String(prompt),
      runTool: (name, input) => { abort.signal.throwIfAborted(); return tool(contents, name, input); },
      fetchImpl: (url, options) => net.fetch(url, options), signal: abort.signal });
    history = result.history;
    return result.text;
  });
  own("ai:answer", ok => { answer?.(Boolean(ok)); answer = null; });
  own("ai:reset", () => { stop(); history = []; });
  own("ai:close", () => { stop(); open = false; layout(false); });

  return { layout, enabled: () => status().enabled, toggle(force) { open = force ?? !open; layout(true); } };
}

module.exports = { setupAi };

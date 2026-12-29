// Exercises the main features through the real interface API. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const { _electron } = require("playwright-core");

(async () => {
  const server = http.createServer((q, r) => {
    if (q.url === "/file") { r.writeHead(200, { "content-disposition": "attachment; filename=a.bin" }); return r.end("1"); }
    r.writeHead(200, { "content-type": "text/html" }); r.end(`<title>${q.url.slice(1) || "home"}</title>needle needle`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "features-"));
  const app = await _electron.launch({ executablePath: require("electron"), args: ["--no-sandbox", `--user-data-dir=${profile}`, path.join(__dirname, "..")] });
  const errors = [], failed = [];
  app.process().stderr.on("data", data => { if (/TypeError|ReferenceError|Error occurred in handler/.test(data)) errors.push(String(data).slice(0, 300)); });
  const page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.waitForTimeout(3000);
  const run = async (name, body) => {
    try { await page.evaluate(`(async () => { const site = ${JSON.stringify(site)}; const s = async () => api.getState(); const g = async () => (await s()).groups[0]; const wait = () => new Promise(r => setTimeout(r, 700)); ${body} })()`); }
    catch (error) { failed.push(`${name}: ${error.message.split("\n")[0]}`); }
  };
  const need = "const ok = (v, m) => { if (!v) throw new Error(m || 'check failed'); };";
  await run("navigate", `${need} const t = (await g()).tabs[0]; await api.activateTab({ tabId: t.id }); await api.navigate({ tabId: t.id, url: site + "one" }); await wait(); ok((await g()).tabs[0].currentUrl.endsWith("one"))`);
  await run("tabs", `${need} const n = (await g()).tabs.length; await api.createTab({ groupId: (await g()).id, url: site + "two" }); await wait(); ok((await g()).tabs.length === n + 1); await api.deleteTab({ tabId: (await s()).activeTabId }); ok((await g()).tabs.length === n)`);
  await run("groups", `${need} await api.createGroup({ name: "Iso", url: site }); await wait(); const iso = (await s()).groups.find(x => x.name === "Iso"); ok(iso); await api.createTab({ groupId: iso.id }); await api.deleteGroup({ groupId: iso.id }); ok(!(await s()).groups.some(x => x.name === "Iso"))`);
  await run("settings", `${need} for (const panelPosition of ["left", "right", "bottom", "top"]) await api.updateSettings({ panelPosition }); await api.updateSettings({ design: "classic" }); await api.updateSettings({ design: "brave" }); ok((await s()).settings.panelPosition === "top")`);
  await run("motion", `${need} await api.createTab({ groupId: (await g()).id, url: site + "drag" }); await wait(); const chips = () => [...document.querySelectorAll("#tabs .tab-chip")]; const order = async () => (await g()).tabs.map(t => t.id).join(); const before = await order();
    const data = new DataTransfer(), list = chips(), last = list.at(-1), box = list[0].getBoundingClientRect(); const fire = (el, type, x) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: box.y + 5 }));
    fire(last, "dragstart", last.getBoundingClientRect().x + 5); fire(list[0], "dragover", box.x + 2); fire(list[0], "drop", box.x + 2); fire(last, "dragend", 0); await wait(); ok(await order() !== before, "drag did not reorder");
    const close = [...chips().at(-1).querySelectorAll("button")].find(b => b.textContent === "×"); close.click(); await wait(); ok(document.getElementById("tabs").classList.contains("locked"), "tab width not locked"); await api.updateSettings({ animations: false, glass: true }); await wait(); ok(document.body.classList.contains("no-animations") && document.body.classList.contains("glass"), "settings ignored"); await api.updateSettings({ animations: true, glass: false })`);
  await run("bookmarks", `${need} await api.activateTab({ tabId: (await g()).tabs[0].id }); await wait(); const before = (await api.bookmarks("list")).length; await api.bookmarks("toggle"); const rows = await api.bookmarks("list"); ok(rows.length === before + 1); await api.bookmarks("open", rows[0])`);
  await run("find-zoom", `await api.findInPage({ text: "needle", forward: true }); await api.stopFind(); await api.pageZoom("get")`);
  await run("misc", `await api.recentHistory(); await api.wallpaper("get"); await api.sidebar({ action: "list" }); await api.player("state"); await api.reload()`);
  await run("pages", `${need} for (const id of ["startPage", "settingsButton"]) { document.getElementById(id).click(); await wait(); document.querySelector(".app-page-back")?.click(); await wait(); }`);
  await run("ai-panel", `await api.updateSettings({ aiEnabled: true }); await api.toggleAi(true); await wait()`);
  if (!app.windows().some(window => window.url().endsWith("ui/ai/ai.html"))) failed.push("ai-panel: page not opened");
  await page.evaluate(() => api.getState()).catch(error => failed.push(error.message));
  await app.close(); server.close();
  try { assert.deepStrictEqual({ failed, errors }, { failed: [], errors: [] }); console.log("features: ok"); }
  catch { console.log("features: FAILED", JSON.stringify({ failed, errors: errors.slice(0, 6) }, null, 1)); process.exit(1); }
})().catch(error => { console.error(error); process.exit(1); });

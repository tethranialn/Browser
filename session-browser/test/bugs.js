// Regression tests for fixed bugs. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { _electron } = require("playwright-core");

(async () => {
  const server = http.createServer((_request, response) => response.end("ok"));
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "bugs-"));
  const errors = [];
  const start = async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: ["--no-sandbox", `--user-data-dir=${profile}`, path.join(__dirname, "..")] });
    const page = await app.firstWindow();
    page.on("pageerror", error => errors.push(error.message));
    await page.waitForTimeout(3000);
    return { app, page };
  };
  let { app, page } = await start();
  const wait = (ms = 900) => page.waitForTimeout(ms);
  const openStart = async () => {
    if (!await page.evaluate(() => document.body.classList.contains("start-page-open"))) await page.click("#startPage");
    await page.waitForSelector(".start-search");
    await wait();
  };
  const widgets = () => page.evaluate(() => [...document.querySelectorAll(".widget")].map(node => node.dataset.widget));
  try {
    // 1. Widgets are added and removed by right click and stay after a restart.
    await openStart();
    assert.deepStrictEqual(await widgets(), [], "a new profile has no widgets");
    await page.click(".start-tiles", { button: "right", position: { x: 40, y: 40 } });
    await page.getByRole("button", { name: /добавить виджет/i }).click();
    await page.getByRole("button", { name: /^календарь$/i }).click();
    await wait(1500);
    assert.deepStrictEqual(await widgets(), ["calendar"], "the calendar was not added");
    await app.close();
    ({ app, page } = await start());
    await openStart();
    assert.deepStrictEqual(await widgets(), ["calendar"], "the widget was lost after a restart");
    await page.click(".widget", { button: "right" });
    await page.getByRole("button", { name: /убрать виджет/i }).click();
    await wait(1500);
    assert.deepStrictEqual(await widgets(), [], "the widget was not removed");

    // 3. Back from the overview keeps the tab bar and returns to where it was opened from.
    const look = () => page.evaluate(() => ({ start: document.body.classList.contains("start-page-open"),
      hidden: document.body.classList.contains("internal-page-open"), tabs: document.querySelector(".tab-chip")?.offsetParent != null }));
    await page.click(".start-overview-button");
    await wait();
    await page.click(".app-page-back");
    await wait(1500);
    assert.deepStrictEqual(await look(), { start: true, hidden: false, tabs: true }, "back to the start page is broken");
    await page.click(".tab-chip");
    await wait();
    await page.evaluate(() => openAllTabsOverview());
    await wait();
    await page.click(".app-page-back");
    await wait();
    assert.deepStrictEqual(await look(), { start: false, hidden: false, tabs: true }, "back to the web page is broken");

    // 4. Tabs of an inactive group can be reordered, running or suspended, and never leave it.
    const ids = await page.evaluate(async url => {
      await api.createGroup({ url, name: "Order" });
      let group = (await api.getState()).groups.find(item => item.name === "Order");
      while (group.tabs.length < 3) {
        await api.createTab({ groupId: group.id });
        group = (await api.getState()).groups.find(item => item.id === group.id);
      }
      await api.closeTab({ tabId: group.tabs[0].id });
      const main = (await api.getState()).groups.find(item => item.type === "normal-browser");
      await api.activateTab({ tabId: main.tabs[0].id });
      return { group: group.id, tabs: group.tabs.map(tab => tab.id), main: main.tabs[0].id };
    }, site);
    await wait(1500);
    const drag = (from, to) => page.evaluate(([a, b]) => {
      const data = new DataTransfer();
      data.setData("text/tab-id", a);
      const target = document.querySelector(`.tab-chip[data-tab-id="${b}"]`);
      if (!target) throw new Error("the tab is not in the strip");
      target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    }, [from, to]);
    const order = () => page.evaluate(async id => (await api.getState()).groups.find(item => item.id === id).tabs.map(tab => tab.id), ids.group);
    const [first, second, third] = ids.tabs;
    await drag(third, first);
    await wait();
    assert.deepStrictEqual(await order(), [third, first, second], "a running tab did not move before a suspended one");
    await drag(first, third);
    await wait();
    assert.deepStrictEqual(await order(), [first, third, second], "a suspended tab did not move");
    await drag(second, ids.main);
    await wait();
    assert.deepStrictEqual(await order(), [first, third, second], "a tab left its group");

    // 0.45: start tab and sidebar order, no overlaps.
    await page.keyboard.press("Escape");
    await openStart();
    await page.evaluate(() => {
      const data = new DataTransfer(); data.setData("text/start-tab", "1");
      document.querySelector(".tab-chip[data-tab-id]").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    await wait();
    assert.ok(await page.evaluate(() => document.querySelector(".start-chip").nextElementSibling?.matches("[data-tab-id]")), "the start tab did not move");
    for (const name of [/^часы$/i, /^календарь$/i]) {
      await page.click(".start-tiles", { button: "right", position: { x: 40, y: 40 } });
      await page.getByRole("button", { name: /добавить виджет/i }).click();
      await page.getByRole("button", { name }).click();
      await wait(1500);
    }
    assert.strictEqual(await page.evaluate(() => {
      const boxes = [...document.querySelectorAll(".widget, .start-clock-block, .start-search")].map(node => node.getBoundingClientRect());
      return boxes.filter((a, i) => boxes.slice(i + 1).some(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length;
    }), 0, "widgets overlap");
    const sites = await page.evaluate(async () => {
      const before = (await api.sidebar({ action: "list" })).map(site => site.url);
      const after = (await api.sidebar({ action: "move", url: before[before.length - 1], before: before[0] })).map(site => site.url);
      return { before, after };
    });
    assert.strictEqual(sites.after[0], sites.before[sites.before.length - 1], "the sidebar order did not change");

    // 0.46: toolbar order and text size.
    await page.keyboard.press("Escape");
    await page.click(".tab-chip[data-tab-id]");
    await wait();
    const layout = await page.evaluate(async () => {
      await moveToolbarButton("downloadsButton", "historyButton");
      const moved = document.getElementById("downloadsButton").nextElementSibling?.id;
      const size = () => parseFloat(getComputedStyle(document.querySelector(".tab-chip .tab-text, .tab-chip")).fontSize);
      const small = size();
      state = await api.updateSettings({ uiFontSize: 18 }); applyTheme();
      return { moved, grew: size() > small };
    });
    assert.deepStrictEqual(layout, { moved: "historyButton", grew: true });

    // 2. About shows the real version.
    await page.evaluate(() => { aboutDialog(); });
    await wait(1200);
    const { version } = require("../package.json");
    assert.ok((await page.evaluate(() => document.body.innerText.toLowerCase())).includes(`версия ${version}`), "wrong version in About");
    assert.deepStrictEqual(errors, []);
    console.log("bugs: ok");
  } finally {
    await app.close().catch(() => {});
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });

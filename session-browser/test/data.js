// Data safety: groups, tabs and sign-ins survive a restart, and sessions in a group stay separate.
const assert = require("node:assert");
const fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { _electron } = require("playwright-core");

(async () => {
  const server = http.createServer((_request, response) => response.end("ok"));
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "data-"));
  const start = async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: ["--no-sandbox", `--user-data-dir=${profile}`, path.join(__dirname, "..")] });
    const page = await app.firstWindow();
    await page.waitForTimeout(3000);
    return { app, page };
  };
  // Runs code in every live page of the test site.
  const inPages = (app, code) => app.evaluate(({ webContents }, [url, script]) =>
    Promise.all(webContents.getAllWebContents().filter(item => item.getURL().startsWith(url)).map(item => item.executeJavaScript(script))), [site, code]);
  const names = page => page.evaluate(async () => (await api.getState()).groups.map(group => [group.name, group.tabs.length]));

  let run = await start();
  try {
    await run.page.evaluate(async url => {
      await api.createGroup({ url, name: "Data" });
      const group = (await api.getState()).groups.find(item => item.name === "Data");
      while ((await api.getState()).groups.find(item => item.id === group.id).tabs.length < 2) await api.createTab({ groupId: group.id });
    }, site);
    await run.page.waitForTimeout(2000);
    const pages = await inPages(run.app, "1");
    assert.ok(pages.length >= 2, "two tabs of the site are needed");
    // Only the first tab signs in.
    await run.app.evaluate(async ({ webContents }, url) => {
      const first = webContents.getAllWebContents().find(item => item.getURL().startsWith(url));
      await first.executeJavaScript("localStorage.account = 'first'");
      first.session.flushStorageData();
    }, site);
    const seen = await inPages(run.app, "localStorage.account || ''");
    assert.strictEqual(seen.filter(value => value === "first").length, 1, "sessions are mixed");
    const before = await names(run.page);
    await run.page.waitForTimeout(1500);
    await run.app.close();

    run = await start();
    assert.deepStrictEqual(await names(run.page), before, "groups or tabs were lost");
    await run.page.evaluate(async () => {
      const group = (await api.getState()).groups.find(item => item.name === "Data");
      for (const tab of group.tabs) await api.activateTab({ groupId: group.id, tabId: tab.id });
    });
    await run.page.waitForTimeout(2500);
    const after = await inPages(run.app, "localStorage.account || ''");
    assert.strictEqual(after.filter(value => value === "first").length, 1, "the sign-in did not survive the restart");
    console.log("data: ok");
  } finally {
    await run.app.close().catch(() => {});
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });

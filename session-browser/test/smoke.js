// Starts the real browser and walks through the main screens. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { _electron } = require("playwright-core");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-"));
  const app = await _electron.launch({ executablePath: require("electron"), args: ["--no-sandbox", `--user-data-dir=${profile}`, path.join(__dirname, "..")] });
  try {
    const page = await app.firstWindow(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.waitForTimeout(3000);
    await page.click("#startPage");
    await page.waitForSelector(".start-search");
    await page.waitForSelector(".widget");
    await page.click(".tab-chip");
    await page.click("#settingsButton");
    await page.waitForSelector(".settings-category-button");
    await page.click(".app-page-back");
    await page.evaluate(() => api.createGroup({ url: "https://example.com/", name: "Smoke" }));
    assert.ok(await page.evaluate(async () => (await api.getState()).groups.length >= 2), "group was not created");
    assert.deepStrictEqual(errors, []);
    console.log("smoke: ok");
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exit(1); });

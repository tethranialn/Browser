// The tab strip keeps unchanged elements instead of rebuilding them. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { _electron } = require("playwright-core");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "strip-"));
  const app = await _electron.launch({ executablePath: require("electron"), args: ["--no-sandbox", `--user-data-dir=${profile}`, path.join(__dirname, "..")] });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on("pageerror", error => errors.push(error.message));
    await page.waitForTimeout(3000);
    const wait = () => page.waitForTimeout(900);
    const main = await page.evaluate(() => state.groups[0].id);
    await page.evaluate(id => browserAPI.createTab({ groupId: id }), main); await wait();
    await page.evaluate(() => browserAPI.createGroup({ url: "https://example.com", name: "Group" })); await wait();
    const group = await page.evaluate(() => state.groups.find(item => item.name === "Group").id);
    await page.evaluate(id => browserAPI.createTab({ groupId: id }), group); await wait();
    await page.evaluate(() => { document.querySelectorAll("#tabs .tab-chip")[0].kept = true; });
    await page.locator("#tabs .tab-chip").nth(1).click(); await wait();
    assert.strictEqual(await page.evaluate(() => document.querySelectorAll("#tabs .tab-chip")[0].kept), true, "an unchanged tab was rebuilt");
    assert.strictEqual(await page.locator("#tabs .tab-chip.active").count(), 1);
    // A reused group label still works: collapse and expand.
    const before = await page.locator("#tabs .tab-chip").count();
    await page.locator(".strip-group").click(); await wait();
    await page.locator(".strip-group").click(); await wait();
    assert.strictEqual(await page.locator("#tabs .tab-chip").count(), before, "the group did not open again");
    await page.locator("#tabs .tab-chip").first().locator(".tab-action.danger").click(); await wait();
    assert.strictEqual(await page.locator("#tabs .tab-chip").count(), before - 1, "a tab was not removed");
    assert.deepStrictEqual(errors, []);
    console.log("strip: ok");
  } finally { await app.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error.message); process.exit(1); });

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

    // Repeated renders must not pull the active tab back over the user's scroll position.
    await page.evaluate(async id => api.activateGroup({ groupId: id }), main); await wait();
    await page.evaluate(() => {
      const group = state.groups.find(item => item.type === "normal-browser") || state.groups[0];
      const template = group.tabs[0];
      for (let index = 0; index < 18; index += 1) {
        group.tabs.push({ ...template, id: `tab_scroll_test_${index}`, name: `Scroll test ${index}`, url: "https://example.com/", currentUrl: "https://example.com/", isOpen: false });
      }
      render();
    });
    await wait(300);
    const hoverTarget = page.locator("#tabs .tab-chip").first();
    await hoverTarget.hover();
    const hoverStyle = await hoverTarget.evaluate(element => ({
      transform: getComputedStyle(element).transform,
      transition: getComputedStyle(element).transitionProperty
    }));
    assert.strictEqual(hoverStyle.transform, "none", "tab hover still applies a transform");
    assert.ok(!hoverStyle.transition.split(",").map(value => value.trim()).includes("transform"), "tab hover still animates transforms");
    const outlineColors = await hoverTarget.evaluate(element => {
      const probe = document.createElement("span");
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      document.body.append(probe);
      const accentColor = getComputedStyle(probe).color;
      probe.remove();
      return { accentColor, borderColor: getComputedStyle(element).borderTopColor };
    });
    assert.strictEqual(outlineColors.borderColor, outlineColors.accentColor, "tab hover no longer highlights the outline");
    // Hover feedback must stay static: only the tab outline is highlighted.
    const groupChip = page.locator("#groups .group-chip").first();
    if (await groupChip.count()) {
      await groupChip.hover();
      const groupStyle = await groupChip.evaluate(element => ({
        transform: getComputedStyle(element).transform,
        transition: getComputedStyle(element).transitionProperty
      }));
      assert.strictEqual(groupStyle.transform, "none", "group hover still moves the chip");
      assert.ok(!groupStyle.transition.split(",").map(value => value.trim()).includes("transform"), "group hover still animates transforms");
    }
    await page.evaluate(() => {
      const card = document.createElement("div");
      card.className = "widget motion-regression-widget";
      card.textContent = "Motion regression widget";
      card.style.cssText = "position:fixed;left:8px;top:8px;width:180px;height:80px;z-index:99999;";
      document.body.append(card);
    });
    const widgetTarget = page.locator(".motion-regression-widget");
    await widgetTarget.hover();
    const widgetStyle = await widgetTarget.evaluate(element => ({
      transform: getComputedStyle(element).transform,
      animation: getComputedStyle(element).animationName,
      transition: getComputedStyle(element).transitionProperty
    }));
    assert.strictEqual(widgetStyle.transform, "none", "widget hover still moves the card");
    assert.strictEqual(widgetStyle.animation, "none", "widget still runs an entrance animation");
    assert.ok(!widgetStyle.transition.split(",").map(value => value.trim()).includes("transform"), "widget hover still animates transforms");

    const scrollBefore = await page.evaluate(() => {
      const tabs = document.getElementById("tabs");
      tabs.scrollLeft = tabs.scrollWidth;
      return tabs.scrollLeft;
    });
    await page.evaluate(() => { render(); render(); render(); });
    const scrollAfter = await page.evaluate(() => document.getElementById("tabs").scrollLeft);
    assert.strictEqual(scrollAfter, scrollBefore, "rendering pulled the active tab back into view");

    assert.deepStrictEqual(errors, []);
    console.log("strip: ok");
  } finally { await app.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error.message); process.exit(1); });

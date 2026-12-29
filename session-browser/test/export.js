// Export creates the file: at once without sign-ins, after a restart with them. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { _electron } = require("playwright-core");
const { collectProfileFiles } = require("../src/main/data/backup/utils");

// The restarted browser is not controlled by the test, so it is stopped by its profile path.
function stopLeftovers(marker) {
  if (process.platform !== "linux") return;
  for (const id of fs.readdirSync("/proc").filter(name => /^\d+$/.test(name) && Number(name) !== process.pid)) {
    try { if (fs.readFileSync(`/proc/${id}/cmdline`, "utf8").includes(marker)) process.kill(Number(id), "SIGKILL"); } catch {}
  }
}

async function run(withSessions) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "export-"));
  const file = path.join(folder, "copy.psbbackup");
  const app = await _electron.launch({ executablePath: require("electron"), args: ["--no-sandbox", `--user-data-dir=${path.join(folder, "profile")}`, path.join(__dirname, "..")] });
  try {
    const page = await app.firstWindow();
    await page.waitForTimeout(3000);
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
      dialog.showMessageBox = async () => ({ response: 0 });
    }, file);
    page.evaluate(sessions => browserAPI.exportBackup({ includeGroups: true, includeTabs: true, includeSettings: true, includeSessionData: sessions,
      groupIds: state.groups.map(group => group.id), tabIds: state.groups.flatMap(group => group.tabs.map(tab => tab.id)), accountIds: [] }), withSessions).catch(() => {});
    await page.waitForTimeout(1500);
    for (const field of await page.locator("input[type=password]").all()) await field.fill("password123");
    await page.getByRole("button", { name: /продолжить/i }).click();
    if (withSessions) {
      await page.waitForTimeout(1500);
      await page.getByRole("button", { name: /перезапустить и создать/i }).click();
    }
    for (let attempt = 0; attempt < 60 && !fs.existsSync(file); attempt += 1) await new Promise(done => setTimeout(done, 500));
    assert.ok(fs.existsSync(file), `no archive was created (sign-ins: ${withSessions})`);
    await new Promise(done => setTimeout(done, 1500));
  } finally {
    await app.close().catch(() => {});
    stopLeftovers(folder);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "profile-"));
  fs.mkdirSync(path.join(profile, "Service Worker", "CacheStorage"), { recursive: true });
  fs.writeFileSync(path.join(profile, "Service Worker", "CacheStorage", "big"), "x".repeat(100));
  fs.writeFileSync(path.join(profile, "Cookies"), "c");
  assert.deepStrictEqual(collectProfileFiles(profile, { maxTotalBytes: 10 }).files.map(item => item.path), ["Cookies"]);
  fs.rmSync(profile, { recursive: true, force: true });
  await run(false);
  await run(true);
  console.log("export: ok");
})().catch(error => { console.error(error.message); process.exit(1); });

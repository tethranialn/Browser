// Guards the settings navigation and updater choices against accidental UI regressions.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = path.join(__dirname, "..", "src");
const settings = fs.readFileSync(path.join(src, "ui", "settings.js"), "utf8");
const vaultUi = fs.readFileSync(path.join(src, "ui", "groups.js"), "utf8");
const updates = fs.readFileSync(path.join(src, "main", "features", "updates.js"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

assert.equal(pkg.version, "0.54.0", "package version must match this patch");
const importExportSections = [
  ["Резервные копии", ["export", "import"]],
  ["Пароли CSV", ["vault-import-csv", "vault-export-csv"]],
  ["Входы на сайты", ["signins-export", "signins-import"]],
  ["Закладки HTML", ["bookmarks-export", "bookmarks-import"]]
];
for (const [title, actions] of importExportSections) {
  const start = settings.indexOf(`{ title: "${title}", layout: "vertical", buttons: [`);
  assert.ok(start >= 0, `${title} must be a subsection of Import and Export`);
  const end = settings.indexOf("] },", start);
  assert.ok(end > start, `${title} section must be complete`);
  const section = settings.slice(start, end);
  for (const action of actions) {
    assert.equal(settings.split(`value: "${action}"`).length - 1, 1, `${action} must appear once in Settings`);
    assert.ok(section.includes(`value: "${action}"`), `${action} must be inside the Import and Export tab`);
  }
}
assert.ok(settings.includes('["Импорт и экспорт", ["Резервные копии", "Пароли CSV", "Входы на сайты", "Закладки HTML"]]'),
  "all backup, import and export subsections must share one settings tab");
assert.doesNotMatch(settings, /\["Данные и аккаунты"/,
  "Import and Export must not be mixed into Accounts and Passwords");

const preload = fs.readFileSync(path.join(src, "preload", "preload.js"), "utf8");
const backupImport = fs.readFileSync(path.join(src, "main", "data", "backup", "import.js"), "utf8");
assert.ok(preload.includes('exportBookmarks: () => ipcRenderer.invoke("bookmarks:export")'));
assert.ok(backupImport.includes('ipcMain.handle("bookmarks:export"'));
assert.ok(settings.includes('result.action === "bookmarks-export") return api.exportBookmarks()'));
assert.match(settings, /result\.action === "vault-import-csv"\) return passwordVaultManager\("import"\)/,
  "CSV password import must route through the password-vault unlock flow");
assert.match(settings, /result\.action === "vault-export-csv"\) return passwordVaultManager\("export"\)/,
  "CSV password export must require the dedicated password-vault flow");
assert.match(vaultUi, /async function passwordVaultManager\(initialCommand = null\)/,
  "password vault manager must accept an initial import action");
assert.match(vaultUi, /if \(initialCommand === "import"\)[\s\S]*?api\.passwordVaultImportCsvPreview\(\)/,
  "CSV import must preview a selected file after vault unlock");
assert.match(vaultUi, /api\.passwordVaultImportCsvCommit\(/,
  "CSV import must commit only after the user reviews duplicate and conflict choices");
assert.match(vaultUi, /api\.passwordVaultExportCsv\(/,
  "CSV export must be protected by master-password re-authentication");
assert.doesNotMatch(vaultUi, /Импортировать CSV из другого браузера/,
  "the CSV import button must not remain duplicated in the password manager");
assert.match(settings, /passwordVaultAutofillEnabled/,
  "password-manager autofill must be independently configurable");
assert.match(vaultUi, /passwordVaultGenerate\(/,
  "the password generator must be available from the password manager");
assert.match(vaultUi, /passwordVaultNeverSites\(\)/,
  "the never-save site list must be manageable");
const vaultMain = fs.readFileSync(path.join(src, "main", "data", "password-vault.js"), "utf8");
assert.match(vaultMain, /Подставить пароль/,
  "HTTP autofill must require a visible confirmation");
assert.match(vaultMain, /frameOrigin !== origin/,
  "autofill must reject foreign-origin frames");
assert.match(vaultMain, /location\.origin !==/,
  "the fill script must recheck the document origin at the point of injection");
assert.match(vaultMain, /top\.location\.origin !==/,
  "the fill script must recheck the top-level origin to prevent navigation races");

assert.match(updates, /label: "Выйти и переустановить", value: "quit"/,
  "the exit-after-install choice must be visible");
assert.match(updates, /label: "Установить и перезапустить", value: "restart", primary: true/,
  "the install-and-restart choice must be visible");
assert.match(updates, /autoUpdater\.autoRunAppAfterInstall = action === "restart";/,
  "only the restart choice must relaunch after a non-silent installer");
assert.match(updates, /if \(action === "quit" \|\| action === "restart"\)[\s\S]*?autoUpdater\.quitAndInstall\(\);/,
  "both updater choices must start the installer");

console.log("settings-actions: ok");

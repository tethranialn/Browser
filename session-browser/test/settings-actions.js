// Guards the settings navigation and updater choices against accidental UI regressions.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = path.join(__dirname, "..", "src");
const settings = fs.readFileSync(path.join(src, "ui", "settings.js"), "utf8");
const vaultUi = fs.readFileSync(path.join(src, "ui", "groups.js"), "utf8");
const updates = fs.readFileSync(path.join(src, "main", "features", "updates.js"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

assert.equal(pkg.version, "0.52.0", "package version must match this patch");
const importExport = settings.match(/\{ title: "Импорт и экспорт", layout: "vertical", buttons: \[([\s\S]*?)\] \}/);
assert.ok(importExport, "a dedicated Import and Export settings tab must exist");
for (const action of ["export", "import", "vault-import-csv", "vault-export-csv", "signins-export", "signins-import", "bookmarks-import"]) {
  const occurrences = [...settings.matchAll(new RegExp(`value: "${action}"`, "g"))];
  assert.equal(occurrences.length, 1, `${action} must appear once in Settings`);
  assert.ok(importExport[1].includes(`value: "${action}"`), `${action} must be inside the Import and Export tab`);
}
assert.match(settings, /\["Импорт и экспорт", \["Импорт и экспорт"\]\]/,
  "Import and Export must have its own sidebar tab");
assert.doesNotMatch(settings, /\["Данные и аккаунты"/,
  "Import and Export must not be mixed into Accounts and Passwords");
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

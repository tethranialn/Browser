const fs = require("node:fs");
const path = require("node:path");

// Kept apart from settings so that an imported backup can never add code to load.
function createExtensionStore(file) {
  let folders = [];
  try { folders = JSON.parse(fs.readFileSync(file, "utf8")).filter(item => typeof item === "string"); } catch {}
  const save = () => fs.writeFileSync(file, JSON.stringify(folders));
  return {
    list: () => [...folders],
    add(folder) {
      JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8"));
      if (!folders.includes(folder)) { folders.push(folder); save(); }
    },
    clear() { folders = []; save(); },
    async loadInto(ses) {
      if (!ses.isPersistent()) return;
      for (const folder of folders) {
        try { await ses.extensions.loadExtension(folder); }
        catch (error) { console.error("extension not loaded", folder, error.message); }
      }
    }
  };
}

module.exports = { createExtensionStore };

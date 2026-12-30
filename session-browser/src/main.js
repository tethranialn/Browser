// Entry point. Modules share one context object, see main/startup.js.
const ctx = { srcDir: __dirname };
const modules = [
  require("./main/core/state"),
  require("./main/core/window"),
  require("./main/data/accounts"),
  require("./main/data/password-vault"),
  require("./main/data/backup/export"),
  require("./main/data/backup/import"),
  require("./main/data/backup/payload"),
  require("./main/data/downloads"),
  require("./main/data/library"),
  require("./main/features/ai/commands"),
  require("./main/features/extensions"),
  require("./main/features/sidebar-player"),
  require("./main/features/updates"),
  require("./main/sessions/partitions"),
  require("./main/sessions/permissions"),
  require("./main/tabs/context-menu"),
  require("./main/tabs/groups"),
  require("./main/tabs/layout"),
  require("./main/tabs/tabs")
];
for (const define of modules) define(ctx);
require("./main/startup")(ctx);
for (const module_ of modules) module_.register(ctx);

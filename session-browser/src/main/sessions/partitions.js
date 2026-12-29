const { nativeImage, net, clipboard,
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  Menu,
  session,
  safeStorage,
  dialog,
  shell, desktopCapturer, nativeTheme
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");

// Adds this module's functions to the shared context.
module.exports = ctx => {
ctx.configureSessionNetwork = async function configureSessionNetwork(ses, targetUrl) {
  let configured = ctx.configuredNetworkSessions.get(ses);
  if (!configured) {
    configured = (async () => {
      // Each persistent partition is its own Chromium NetworkContext.
      // Preserve the host operating system's proxy/PAC configuration.
      await ses.setProxy({ mode: "system" });
      await ses.forceReloadProxyConfig();
    })();
    ctx.configuredNetworkSessions.set(ses, configured);
    configured.catch(() => {
      if (ctx.configuredNetworkSessions.get(ses) === configured) ctx.configuredNetworkSessions.delete(ses);
    });
  }
  await configured;

  // Resolve the target against the already-configured session. This is diagnostic
  // only; a transient DNS lookup failure must not prevent Chromium from navigating.
  try { await ses.resolveProxy(targetUrl); } catch {}
};

ctx.trackSessionDownloads = function trackSessionDownloads(ses) {
  if (ctx.downloadTrackingSessions.has(ses)) return;
  ctx.downloadTrackingSessions.add(ses);
  ses.on("will-download", (_event, item) => {
    let downloads = ctx.activeSessionDownloads.get(ses);
    if (!downloads) {
      downloads = new Set();
      ctx.activeSessionDownloads.set(ses, downloads);
    }
    downloads.add(item);
    item.once("done", () => downloads.delete(item));
  });
};

ctx.sessionHasActiveDownloads = function sessionHasActiveDownloads(ses) {
  return Boolean(ctx.activeSessionDownloads.get(ses)?.size);
};

ctx.getPartitionInfo = function getPartitionInfo(tabId) {
  const found = ctx.findTab(tabId);
  if (found?.tab.anonymous) return { partition: `psb_anon_${tabId}`, directory: null, persistent: false };
  if (found?.group?.type === "normal-browser") {
    const directory = `psb_${found.group.id}`;
    return { partition: `persist:${directory}`, directory, persistent: true };
  }
  const directory = `psb_${tabId}`;
  return { partition: `persist:${directory}`, directory, persistent: true };
};

ctx.getPartition = function getPartition(tabId) {
  return ctx.getPartitionInfo(tabId).partition;
};

ctx.getGroupPartitionName = function getGroupPartitionName(group) {
  return `psb_${group.id}`;
};

ctx.clearPartitionByName = async function clearPartitionByName(partitionName, persistent = true) {
  try {
    const partition = session.fromPartition(persistent ? `persist:${partitionName}` : partitionName);
    await partition.flushStorageData();
    await partition.clearStorageData();
    await partition.clearCache();
  } catch (error) {
    console.error(`[PSB session cleanup] ${partitionName}: ${error.message}`);
  }
  if (persistent) {
    if (ctx.state.permissions && Object.prototype.hasOwnProperty.call(ctx.state.permissions, partitionName)) {
      delete ctx.state.permissions[partitionName];
    }
    // Chromium can retain open handles to a partition after its last WebContents
    // is closed. Physical deletion is deferred until the next startup, before
    // any tab sessions are created, to avoid Windows EPERM/EBUSY races.
  }
};

ctx.cleanupOrphanedPartitionTransactionDirs = function cleanupOrphanedPartitionTransactionDirs() {
  // If the process crashed while preparing staging files but before writing
  // the durable import journal, no live profile has been moved. Those exact
  // transaction-named directories are safe to remove once no journal exists.
  if (fs.existsSync(ctx.SESSION_IMPORT_TRANSACTION_FILE)) return;
  const root = app.getPath("sessionData");
  if (!fs.existsSync(root)) return;
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (error) { console.warn(`[PSB cleanup] Could not inspect abandoned import staging folders: ${error.message}`); return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^psb-import-(?:staging|previous)-\d+-[a-f0-9]{16}$/i.test(entry.name)) continue;
    try { fs.rmSync(path.join(root, entry.name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    catch (error) { console.warn(`[PSB cleanup] Deferred removal of ${entry.name}: ${error.code || error.message}`); }
  }
};

ctx.cleanupOrphanedPartitionDirectories = function cleanupOrphanedPartitionDirectories() {
  // Without a trusted state file every profile looks orphaned, so delete nothing.
  if (ctx.storageWritesBlocked || !fs.existsSync(ctx.STATE_FILE)) return;
  const root = path.join(app.getPath("sessionData"), "Partitions");
  if (!fs.existsSync(root)) return;
  const retained = new Set();
  for (const group of ctx.state.groups) {
    if (group.type === "normal-browser") retained.add(`psb_${group.id}`);
    else for (const tab of group.tabs) if (!tab.anonymous) retained.add(`psb_${tab.id}`);
  }
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (error) { console.warn(`[PSB cleanup] Could not inspect old partition folders: ${error.message}`); return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("psb_") || retained.has(entry.name)) continue;
    try {
      fs.rmSync(path.join(root, entry.name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.warn(`[PSB cleanup] Deferred removal of ${entry.name}: ${error.code || error.message}`);
    }
  }
};

ctx.deletePersistentPartition = async function deletePersistentPartition(tabId) {
  const info = ctx.getPartitionInfo(tabId);
  if (!info.persistent) ctx.clearEphemeralPermissionRules(tabId);
  await ctx.clearPartitionByName(info.directory || info.partition, info.persistent);
};
};

module.exports.register = ctx => {

};

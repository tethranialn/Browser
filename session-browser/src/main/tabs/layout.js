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

// Adds this module's functions to the shared context.
module.exports = ctx => {
// Puts the second tab into the right half and returns the area left for the active one.
ctx.layoutSplit = function layoutSplit(bounds, activeView) {
  const other = ctx.views.get(ctx.splitTabId);
  if (!ctx.getLiveWebContents(other)) return bounds;
  const attached = ctx.mainWindow.contentView.children.includes(other);
  if (!bounds || other === activeView) {
    if (attached && other !== activeView) ctx.mainWindow.contentView.removeChildView(other);
    return bounds;
  }
  if (!attached) ctx.mainWindow.contentView.addChildView(other);
  const half = Math.floor(bounds.width * (ctx.state.settings?.splitRatio || 0.5));
  ctx.splitArea = bounds;
  ctx.resizeHandles.push({ kind: "split", x: bounds.x + half - 3, y: bounds.y, height: bounds.height });
  other.setBounds({ ...bounds, x: bounds.x + half + 3, width: Math.max(0, bounds.width - half - 3) });
  return { ...bounds, width: half - 3 };
};

ctx.toggleSplit = async function toggleSplit(tabId) {
  const other = ctx.views.get(ctx.splitTabId);
  const current = ctx.state.activeTabId;
  if (ctx.splitTabId) {
    if (other && ctx.splitTabId !== current && ctx.mainWindow.contentView.children.includes(other)) ctx.mainWindow.contentView.removeChildView(other);
    ctx.splitTabId = null;
  } else if (tabId !== current) {
    await ctx.activateTab(tabId);
    ctx.splitTabId = tabId;
    await ctx.activateTab(current);
  }
  ctx.updateActiveViewBounds();
  ctx.emitState();
};

ctx.updateActiveViewBounds = function updateActiveViewBounds(panelWidthOverride = null) {
  ctx.layoutPageViews(panelWidthOverride);
  ctx.assistant?.layout(!ctx.appPageVisible);
};

ctx.layoutPageViews = function layoutPageViews(panelWidthOverride) {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
  const view = ctx.state.activeTabId ? ctx.views.get(ctx.state.activeTabId) : null;
  const [width, height] = ctx.mainWindow.getContentSize();
  const modern = ctx.state.settings?.design !== "legacy";
  const position = ctx.state.settings?.panelPosition || "top";
  const extra = ctx.playerShown ? 30 : 0;
  // These sizes must match styles.css.
  const bars = ctx.state.settings?.showBookmarksBar === false ? 84 : 118;
  const top = (modern ? (position === "top" ? bars : 43) : position === "top" ? 130 : 43) + extra;
  const strip = ctx.state.settings?.sidebarEnabled !== false ? ctx.STRIP : 0;
  const panel = ctx.state.settings?.sidePanelWidth || ctx.SIDE_PANEL;
  const open = strip && ctx.sidebar.open && !ctx.appPageVisible ? panel : 0;
  ctx.resizeHandles = open ? [{ kind: "side", x: strip + panel - 6, y: top, height: height - top }] : [];
  ctx.sidebar.layout(open ? { x: strip, y: top, width: panel - 6, height: height - top } : null);
  if (ctx.appPageVisible || !ctx.getLiveWebContents(view)) { ctx.layoutSplit(null, view); ctx.sendHandles(); return; }
  const column = modern ? 230 : Math.min(Math.max(170, Number(panelWidthOverride) || Number(ctx.state.settings?.panelWidth) || 210), Math.round(width * 0.45));
  let bounds = { x: strip + open, y: top, width: width - strip - open, height: height - top };
  if (position === "left") { bounds.x += column; bounds.width -= column; }
  else if (position === "right") bounds.width -= column;
  else if (position === "bottom") bounds.height -= 76;
  bounds = ctx.layoutSplit(bounds, view);
  ctx.sendHandles();
  view.setBounds({ x: Math.max(0, bounds.x), y: Math.max(0, bounds.y), width: Math.max(0, bounds.width), height: Math.max(0, bounds.height) });
};
};

module.exports.register = ctx => {
ipcMain.handle("layout:resize", (event, kind, x) => {
  ctx.assertTrustedSender(event);
  if (kind === "side") ctx.state.settings.sidePanelWidth = Math.round(Math.min(Math.max(260, x - ctx.STRIP), ctx.mainWindow.getContentSize()[0] * 0.6));
  if (kind === "split" && ctx.splitArea) ctx.state.settings.splitRatio = Math.min(0.8, Math.max(0.2, (x - ctx.splitArea.x) / ctx.splitArea.width));
  if (kind === "save") ctx.saveState();
  ctx.layoutPageViews();
});

ipcMain.handle("view:set-bounds", (event, bounds = {}) => {
  ctx.assertTrustedSender(event);
  const width = Number(bounds?.panelWidth);
  ctx.updateActiveViewBounds(Number.isFinite(width) ? width : null);
});

ipcMain.handle("chrome:set-collapsed", (event, collapsed) => {
  ctx.assertTrustedSender(event);
  ctx.chromeCollapsed = Boolean(collapsed);
  ctx.updateActiveViewBounds();
  return ctx.chromeCollapsed;
});

ipcMain.handle("view:set-visible", (event, visible) => {
  ctx.assertTrustedSender(event);
  const webViewVisible = Boolean(visible);
  ctx.appPageVisible = !webViewVisible;
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return false;
  const view = ctx.state.activeTabId ? ctx.views.get(ctx.state.activeTabId) : null;
  const contents = ctx.getLiveWebContents(view);
  if (webViewVisible) {
    if (view && contents && !ctx.mainWindow.contentView.children.includes(view)) {
      ctx.mainWindow.contentView.addChildView(view);
    }
  } else if (view && ctx.mainWindow.contentView.children.includes(view)) {
    // WebContentsView is a native child and paints above DOM regardless of
    // CSS z-index. Remove it before showing any in-app page or modal overlay.
    ctx.mainWindow.contentView.removeChildView(view);
  }
  ctx.updateActiveViewBounds();
  if (ctx.mainWindow.isFocused()) setTimeout(ctx.restoreActiveSurfaceFocus, 0);
  return true;
});
};

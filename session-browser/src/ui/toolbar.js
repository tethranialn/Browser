function applyPanelLayout() {
  const position = ["left", "right", "top", "bottom"].includes(state.settings?.panelPosition) ? state.settings.panelPosition : "top";
  applyDesign();
  document.body.dataset.panelPosition = position;
  const requestedWidth = Number(state.settings?.panelWidth) || 210;
  const responsiveWidth = Math.min(requestedWidth, Math.max(170, Math.round(window.innerWidth * 0.34)));
  document.documentElement.style.setProperty("--session-panel-width", `${responsiveWidth}px`);
  document.documentElement.style.setProperty("--group-name-width", `${state.settings?.groupNameMaxLength || 24}ch`);
  document.documentElement.style.setProperty("--tab-name-width", `${state.settings?.tabNameMaxLength || 26}ch`);
  requestViewBounds();
}

function clampPanelWidth(value) {
  return Math.max(170, Math.min(360, Math.round(value), Math.round(window.innerWidth * 0.45)));
}

function requestViewBounds() {
  const area = document.getElementById("browserArea");
  if (!area) return;
  // Native WebContentsView bounds are calculated in the main process
  // to avoid DPI scaling and DOM/native coordinate mismatches.
  const panelWidth = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--session-panel-width"));
  api.setViewBounds(Number.isFinite(panelWidth) ? { panelWidth } : {});
}

function runFind(forward = true, followUp = false) {
  findUi.findCount.textContent = "";
  const text = findUi.findInput.value;
  run(() => text ? api.findInPage({ text, forward, followUp }) : api.stopFind());
}

function closeFind() {
  if (findUi.findBar.hidden) return;
  findUi.findBar.hidden = true;
  run(() => api.stopFind());
}

function updateClock() {
  clock.hidden = state?.settings?.showClock === false;
  const locale = state?.settings?.language === "en" ? "en-GB" : "ru-RU";
  clock.textContent = new Date().toLocaleString(locale, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    ...(state?.settings?.showClockSeconds ? { second: "2-digit" } : {}) });
}

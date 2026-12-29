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

const MOVABLE = ["back", "forward", "reload", "home", "startPage", "zoomButton", "bookmarksButton", "historyButton", "downloadsButton"];
const HIDEABLE = MOVABLE.slice(3);

function applyToolbar() {
  const order = state.settings?.toolbarOrder || [];
  const parents = new Set(MOVABLE.map(id => document.getElementById(id)?.parentElement).filter(Boolean));
  for (const parent of parents) {
    const buttons = [...parent.children].filter(node => MOVABLE.includes(node.id));
    if (!buttons.length) continue;
    // A marker keeps the buttons at their place among the other controls.
    const marker = document.createComment("toolbar");
    buttons[0].before(marker);
    const rank = node => { const at = order.indexOf(node.id); return at < 0 ? MOVABLE.indexOf(node.id) + order.length : at; };
    for (const node of [...buttons].sort((a, b) => rank(a) - rank(b))) marker.before(node);
    marker.remove();
  }
}

async function moveToolbarButton(id, before) {
  const order = [...MOVABLE].sort((a, b) => {
    const nodes = [...document.querySelectorAll(MOVABLE.map(key => `#${key}`).join(","))].map(node => node.id);
    return nodes.indexOf(a) - nodes.indexOf(b);
  });
  if (id === before || !order.includes(id) || !order.includes(before)) return;
  order.splice(order.indexOf(id), 1);
  order.splice(order.indexOf(before), 0, id);
  state = await api.updateSettings({ toolbarOrder: order });
  applyToolbar();
}

async function toolbarButtonMenu(id) {
  const hidden = state.settings?.hiddenButtons || [];
  const result = await showModalDialog({ title: "Кнопка панели", buttons: [
    ...(HIDEABLE.includes(id) ? [{ label: "Скрыть кнопку", value: "hide", primary: true }] : []),
    ...(hidden.length ? [{ label: "Вернуть все скрытые кнопки", value: "restore" }] : []),
    { label: "Вернуть порядок по умолчанию", value: "reset" },
    { label: "Отмена", value: null }
  ] });
  if (!result) return;
  const patch = result === "hide" ? { [`hide_${id}`]: true, hiddenButtons: [...hidden, id] }
    : result === "restore" ? { ...Object.fromEntries([...HIDEABLE, "allTabsButton"].map(key => [`hide_${key}`, false])), hiddenButtons: [] }
    : { toolbarOrder: [] };
  state = await api.updateSettings(patch);
  applyTheme();
}

for (const id of MOVABLE) {
  const button = document.getElementById(id);
  if (!button) continue;
  button.draggable = true;
  button.addEventListener("dragstart", event => event.dataTransfer.setData("text/toolbar", id));
  button.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("text/toolbar")) event.preventDefault(); });
  button.addEventListener("drop", event => { event.preventDefault(); run(() => moveToolbarButton(event.dataTransfer.getData("text/toolbar"), id)); });
  button.addEventListener("contextmenu", event => { event.preventDefault(); run(() => toolbarButtonMenu(id)); });
}

function startTileKey(tile) { return `${tile.type}:${tile.id}`; }

function currentStartTiles() {
  const configured = Array.isArray(state.settings?.startTiles) ? state.settings.startTiles : [];
  const valid = configured.filter(tile => tile.type === "group"
    ? state.groups.some(group => group.id === tile.id)
    : state.groups.some(group => group.tabs.some(tab => tab.id === tile.id)));
  const lookup = new Map(valid.map(tile => [startTileKey(tile), tile]));
  const savedOrder = state.settings?.saveStartTilesPosition ? (state.settings?.startTileOrder || []) : [];
  const order = startTileOrder.length ? startTileOrder : (savedOrder.length ? savedOrder : valid.map(startTileKey));
  const result = order.map(key => lookup.get(key)).filter(Boolean);
  for (const tile of valid) if (!result.some(item => startTileKey(item) === startTileKey(tile))) result.push(tile);
  return result;
}

async function persistStartTiles(tiles, order = startTileOrder) {
  const settings = { ...(state.settings || {}), startTiles: tiles };
  if (settings.saveStartTilesPosition) settings.startTileOrder = order;
  state = await api.updateSettings(settings);
  render();
}

async function addStartTile(type, id) {
  const tiles = currentStartTiles().map(tile => ({ type: tile.type, id: tile.id, x: tile.x ?? null, y: tile.y ?? null }));
  if (tiles.some(tile => tile.type === type && tile.id === id)) return showToast("Эта плитка уже добавлена.");
  const next = [...tiles, { type, id }];
  const key = `${type}:${id}`;
  startTileOrder = [...startTileOrder.filter(item => item !== key), key];
  await persistStartTiles(next, startTileOrder);
  if (!els.appPage.hidden && document.body.classList.contains("start-page-open")) renderStartPageTiles();
}

async function removeStartTile(type, id) {
  const tiles = currentStartTiles().filter(tile => !(tile.type === type && tile.id === id));
  const key = `${type}:${id}`;
  startTileOrder = startTileOrder.filter(item => item !== key);
  await persistStartTiles(tiles, startTileOrder);
  if (!els.appPage.hidden && document.body.classList.contains("start-page-open")) renderStartPageTiles();
}

const WIDGETS = [["calendar", "Календарь"], ["weather", "Погода"], ["downloads", "Загрузки"], ["note", "Заметка"], ["recent", "Недавние страницы"], ["groups", "Мои группы"], ["quote", "Цитата дня"], ["clock", "Часы"], ["decor", "Декоративная плитка"]];
const widgetShown = id => state.settings?.showWidgets !== false && !state.settings?.hiddenWidgets?.includes(id) && (id !== "weather" || Boolean(state.settings?.weatherCity));

async function askWeatherCity() {
  const answer = await showModalDialog({ title: "Город для погоды", message: "Название города отправляется сервису Open-Meteo.",
    fields: [{ name: "city", label: "Город", value: state.settings?.weatherCity || "" }],
    buttons: [{ label: "Отмена", value: null }, { label: "Сохранить", value: "save", primary: true }] });
  return String(answer?.city || "").trim();
}

async function setWidget(id, visible) {
  const patch = {};
  if (visible && id === "weather") {
    patch.weatherCity = await askWeatherCity();
    if (!patch.weatherCity) return;
  }
  // While widgets were switched off as a whole, adding one must not bring back all the others.
  const hidden = new Set(state.settings?.showWidgets === false ? WIDGETS.map(([key]) => key) : state.settings?.hiddenWidgets || []);
  if (visible) hidden.delete(id); else hidden.add(id);
  state = await api.updateSettings({ ...patch, hiddenWidgets: [...hidden], showWidgets: true });
  await openStartPage();
}

async function showWidgetMenu(id) {
  const result = await showModalDialog({ title: WIDGETS.find(([key]) => key === id)?.[1] || "Виджет", buttons: [
    ...(id === "weather" ? [{ label: "Изменить город", value: "city" }] : []),
    { label: "Убрать виджет", value: "remove", danger: true, primary: true },
    { label: "Отмена", value: null }
  ] });
  if (result === "remove") await setWidget(id, false);
  if (result === "city") await setWidget(id, true);
}

async function showAddWidgetMenu() {
  const missing = WIDGETS.filter(([id]) => !widgetShown(id));
  if (!missing.length) return showToast("Все виджеты уже добавлены.");
  const result = await showModalDialog({ title: "Добавить виджет", buttons: [
    ...missing.map(([value, label]) => ({ value, label })), { label: "Отмена", value: null }
  ] });
  if (result) await setWidget(result, true);
}

async function showStartPageMenu(tile = null) {
  if (tile) {
    const result = await showModalDialog({
      title: tile.type === "group" ? "Плитка группы" : "Плитка вкладки",
      buttons: [
        { label: "Убрать плитку", value: "remove", danger: true, primary: true },
        { label: "Отмена", value: null }
      ]
    });
    if (result === "remove") await removeStartTile(tile.type, tile.id);
    return;
  }
  const result = await showModalDialog({
    title: "Добавить на страницу",
    buttons: [
      { label: "Добавить группу", value: "group", primary: true },
      { label: "Добавить вкладку", value: "tab" },
      { label: "Добавить виджет", value: "widget" },
      { label: "Отмена", value: null }
    ]
  });
  if (result === "widget") return showAddWidgetMenu();
  if (result === "group") {
    const options = state.groups.map(group => ({ value: group.id, label: group.name }));
    if (!options.length) return showToast("Сначала создайте группу.");
    const selection = await showModalDialog({ title: "Выбрать группу", fields: [{ name: "id", label: "Группа", type: "select", options }], buttons: [{ label: "Отмена", value: null }, { label: "Добавить", value: "submit", primary: true }] });
    if (selection?.id) await addStartTile("group", selection.id);
  } else if (result === "tab") {
    const pairs = state.groups.flatMap(group => group.tabs.map(tab => ({ group, tab })));
    if (!pairs.length) return showToast("Нет вкладок для добавления.");
    const options = pairs.map(({ group, tab }) => ({ value: tab.id, label: `${group.name} — ${tab.name}` }));
    const selection = await showModalDialog({ title: "Выбрать вкладку", fields: [{ name: "id", label: "Вкладка", type: "select", options }], buttons: [{ label: "Отмена", value: null }, { label: "Добавить", value: "submit", primary: true }] });
    if (selection?.id) await addStartTile("tab", selection.id);
  }
}

function renderStartPageTiles() {
  const container = els.appPage.querySelector(".start-tiles");
  if (!container) return;
  container.replaceChildren();
  const tiles = currentStartTiles();
  if (!tiles.length) {
    const hint = document.createElement("p");
    hint.className = "start-page-hint";
    hint.textContent = "Щёлкни правой кнопкой мыши, чтобы добавить группы и вкладки.";
    container.append(hint);
  }
  for (const tile of tiles) {
    const group = tile.type === "group" ? state.groups.find(item => item.id === tile.id) : null;
    let tab = null;
    if (tile.type === "tab") for (const candidate of state.groups) { tab = candidate.tabs.find(item => item.id === tile.id) || tab; }
    const source = group || tab;
    if (!source) continue;
    const card = document.createElement("button");
    card.type = "button";
    card.className = "start-tile";
    card.draggable = false;
    const linkedAccount = tab?.accountId ? (state.accounts || []).find(account => account.id === tab.accountId) : null;
    const parentGroup = tab ? state.groups.find(item => item.tabs.some(candidate => candidate.id === tab.id)) : null;
    const sourceColor = tab ? tabBehavior.resolveTabColor(tab, linkedAccount, parentGroup) : (group.color || "#64748b");
    card.style.setProperty("--item-color", sourceColor);
    if (Number.isFinite(tile.x) && Number.isFinite(tile.y)) { card.style.left = `${tile.x}px`; card.style.top = `${tile.y}px`; }
    else { const index = tiles.findIndex(item => startTileKey(item) === startTileKey(tile)); card.style.left = `${24 + Math.floor(index / 5) * 158}px`; card.style.top = `${24 + (index % 5) * 128}px`; }
    const icon = document.createElement("span"); icon.className = "start-tile-icon"; icon.textContent = group ? "▦" : "◫";
    const title = document.createElement("span"); title.className = "start-tile-title"; title.textContent = source.name;
    card.append(icon, title);
    if (tab) {
      const meta = document.createElement("span"); meta.className = "start-tile-meta";
      meta.textContent = parentGroup?.name || ""; card.append(meta);
      if (linkedAccount) { const accountLine = document.createElement("span"); accountLine.className = "start-tile-meta"; accountLine.textContent = linkedAccount.email; card.append(accountLine); }
    }
    let drag = null;
    card.addEventListener("pointerdown", event => {
      if (event.button !== 0 || event.detail > 1) return;
      const rect = card.getBoundingClientRect(); const areaRect = container.getBoundingClientRect();
      drag = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top, areaRect };
      card.setPointerCapture(event.pointerId);
    });
    card.addEventListener("pointermove", event => {
      if (!drag || drag.id !== event.pointerId) return;
      const x = Math.max(0, Math.min(container.clientWidth - card.offsetWidth, event.clientX - drag.areaRect.left - drag.dx));
      const y = Math.max(0, Math.min(container.clientHeight - card.offsetHeight, event.clientY - drag.areaRect.top - drag.dy));
      card.style.left = `${x}px`; card.style.top = `${y}px`;
    });
    card.addEventListener("pointerup", event => {
      if (!drag || drag.id !== event.pointerId) return;
      avoidOverlap(card);
      const x = Math.round(parseFloat(card.style.left) || 0), y = Math.round(parseFloat(card.style.top) || 0); drag = null;
      if (state.settings?.saveStartTilesPosition) {
        const updated = currentStartTiles().map(item => startTileKey(item) === startTileKey(tile) ? { ...item, x, y } : item);
        run(() => persistStartTiles(updated, startTileOrder));
      }
    });
    card.addEventListener("dblclick", () => {
      if (group) run(() => api.activateGroup({ groupId: group.id }));
      else run(() => api.activateTab({ tabId: tab.id }));
      closeStartPage();
    });
    card.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); run(() => showStartPageMenu(tile)); });
    card.addEventListener("dragstart", event => {
      event.dataTransfer.setData("text/start-tile", startTileKey(tile));
      event.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragover", event => event.preventDefault());
    card.addEventListener("drop", event => {
      event.preventDefault();
      const dragged = event.dataTransfer.getData("text/start-tile");
      const order = currentStartTiles().map(startTileKey);
      const from = order.indexOf(dragged), to = order.indexOf(startTileKey(tile));
      if (from < 0 || to < 0 || from === to) return;
      const [moved] = order.splice(from, 1); order.splice(to, 0, moved);
      startTileOrder = order;
      if (state.settings?.saveStartTilesPosition) run(() => persistStartTiles(currentStartTiles(), order));
      else renderStartPageTiles();
    });
    container.append(card);
  }
}

function closeStartPage() {
  if (startPageClockTimer) clearInterval(startPageClockTimer);
  startPageClockTimer = null;
  els.appPage.hidden = true;
  els.appPage.replaceChildren();
  document.body.classList.remove("internal-page-open", "start-page-open");
  els.appPage.style.inset = "";
  startChip.classList.remove("active");
  api.setViewVisible(true).catch(() => false);
  applyPanelLayout();
}

async function openStartPage() {
  if (startPageClockTimer) clearInterval(startPageClockTimer);
  const page = els.appPage;
  page.replaceChildren();
  page.className = "app-page start-page";
  const paint = css => { page.style.background = css; };
  api.wallpaper("get").then(css => { if (page.classList.contains("start-page")) paint(css); }).catch(() => {});
  const header = document.createElement("header"); header.className = "app-page-header";
  const back = document.createElement("button"); back.className = "app-page-back"; back.type = "button"; back.textContent = "←"; back.title = "Назад";
  const wallpaper = Object.assign(document.createElement("button"), { type: "button", className: "app-page-button wallpaper-button", textContent: "Обои" });
  wallpaper.addEventListener("click", () => run(async () => paint(await api.wallpaper("menu"))));
  header.append(wallpaper);
  startTabKept = true;
  if (state.settings?.showWidgets !== false) queueMicrotask(() => addWidgets(page).then(floatWidgets).catch(() => {}));
  const heading = document.createElement("h1"); heading.textContent = state.settings?.language === "en" ? "Browser start page" : "Стартовая страница";
  header.prepend(back);
  const content = document.createElement("div"); content.className = "app-page-content start-page-content";
  const overviewButton = document.createElement("button"); overviewButton.className = "app-page-button start-overview-button"; overviewButton.textContent = "Все группы и вкладки";
  overviewButton.addEventListener("click", () => run(openAllTabsOverview));
  overviewButton.hidden = Boolean(state.settings?.hiddenButtons?.includes("allTabsButton"));
  const clockBlock = document.createElement("section"); clockBlock.className = "start-clock-block";
  const clock = document.createElement("div"); clock.className = "start-clock";
  const date = document.createElement("div"); date.className = "start-date";
  const weekday = document.createElement("div"); weekday.className = "start-weekday";
  clockBlock.append(clock, date, weekday);
  const tileBox = document.createElement("section"); tileBox.className = "start-tiles";
  tileBox.addEventListener("contextmenu", event => { event.preventDefault(); run(() => showStartPageMenu()); });
  const search = make("input", "start-search");
  search.type = "search"; search.placeholder = state.settings?.language === "en" ? "Search or enter address" : "Поиск или адрес сайта";
  search.addEventListener("keydown", event => {
    const url = search.value.trim();
    if (event.key !== "Enter" || !url) return;
    closeStartPage();
    run(async () => {
      let main = state.groups.find(item => item.type === "normal-browser");
      if (!main) { await openOrdinaryBrowser(); state = await api.getState(); main = state.groups.find(item => item.type === "normal-browser"); }
      await api.createTab({ groupId: main.id, url });
    });
  });
  const center = make("div", "start-center");
  center.append(clockBlock, search, overviewButton);
  content.append(tileBox, center);
  page.append(header, content);
  page.hidden = false;
  document.body.classList.add("start-page-open");
  placeStartPage();
  saveStartTab({ open: true });
  placeStartTab();
  startChip.classList.add("active");
  back.addEventListener("click", closeStartPage);
  const updateClock = () => {
    const now = new Date();
    clock.textContent = now.toLocaleTimeString(state.settings?.language === "en" ? "en-GB" : "ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    date.textContent = now.toLocaleDateString(state.settings?.language === "en" ? "en-GB" : "ru-RU", { day: "numeric", month: "long", year: "numeric" });
    weekday.textContent = now.toLocaleDateString(state.settings?.language === "en" ? "en-GB" : "ru-RU", { weekday: "long" });
  };
  updateClock();
  startPageClockTimer = setInterval(updateClock, 1000);
  renderStartPageTiles();
  translateDom(page);
  const hidden = await api.setViewVisible(false).catch(() => false);
  if (!hidden) { closeStartPage(); showToast("Не удалось открыть стартовую страницу."); return; }
  applyPanelLayout();
  placeStartPage();
}

async function addWidgets(page) {
  const grid = make("section", "widgets");
  const monthView = () => {
    const now = new Date(), table = make("table", "calendar");
    const offset = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7;
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const cells = [..."пн вт ср чт пт сб вс".split(" "), ...Array(offset).fill(""), ...Array.from({ length: days }, (_, i) => i + 1)];
    for (let i = 0; i < cells.length; i += 7) {
      const row = table.insertRow();
      cells.slice(i, i + 7).forEach(value => { const cell = row.insertCell(); cell.textContent = value; if (value === now.getDate()) cell.className = "today"; });
    }
    return table;
  };
  const card = (id, title, child) => {
    if (!widgetShown(id)) return;
    const box = make("div", "widget");
    box.dataset.widget = id;
    box.append(make("b", "", title), child);
    box.addEventListener("contextmenu", event => { event.preventDefault(); run(() => showWidgetMenu(id)); });
    grid.append(box);
  };
  const note = make("textarea", "widget-note");
  note.value = state.settings?.note || ""; note.placeholder = "Заметка…";
  note.addEventListener("change", () => run(async () => { state = await api.updateSettings({ note: note.value.slice(0, 2000) }); }));
  card("calendar", "Календарь", monthView());
  const time = make("div", "widget-clock");
  const tick = () => { time.textContent = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }); };
  tick();
  const timer = setInterval(() => (grid.isConnected ? tick() : clearInterval(timer)), 5000);
  card("clock", "Часы", time);
  card("decor", "✦", make("div", "widget-decor"));
  if (state.settings?.weatherCity) {
    const report = make("div", "", "…");
    card("weather", "Погода", report);
    const weather = await api.weather().catch(() => null);
    const sky = code => code === 0 ? "☀️" : code < 4 ? "⛅" : code < 50 ? "🌫️" : code < 70 || (code >= 80 && code < 83) ? "🌧️" : code < 87 ? "❄️" : "⛈️";
    report.textContent = !weather || weather.error ? weather?.error || "Нет данных" : `${sky(weather.code)} ${weather.temperature} °C · ${weather.place}`;
  }
  const files = (await api.downloads("list").catch(() => [])).map((row, index) => ({ row, index })).slice(0, 3);
  const fileList = make("div", "widget-files");
  for (const { row, index } of files) {
    const open = make("button", "widget-file", row.name);
    open.disabled = row.state !== "completed";
    open.addEventListener("click", () => api.downloads("open", index));
    fileList.append(open);
  }
  if (!files.length) fileList.textContent = "Загрузок пока нет";
  card("downloads", "Загрузки", fileList);
  card("note", "Заметка", note);
  const recent = make("div", "widget-list");
  for (const item of await api.recentHistory()) recent.append(make("span", "", item.title));
  card("recent", "Недавние страницы", recent);
  card("groups", "Мои группы", make("span", "", state.groups.map(group => `${group.name}: ${group.tabs.length}`).join(" · ") || "Пока нет"));
  card("quote", "Цитата дня", make("span", "", QUOTES[new Date().getDate() % QUOTES.length]));
  (page.querySelector(".start-page-content") || page).append(grid);
}

function placeStartPage() {
  if (!document.body.classList.contains("start-page-open")) return;
  const box = document.getElementById("browserArea").getBoundingClientRect();
  els.appPage.style.inset = `${box.top}px ${innerWidth - box.right}px ${innerHeight - box.bottom}px ${box.left}px`;
}

const START_ITEMS = ".widget, .start-tile, .start-clock-block, .start-search, .start-overview-button";
function avoidOverlap(node) {
  const area = node.parentElement.getBoundingClientRect();
  const width = node.offsetWidth, height = node.offsetHeight;
  const taken = [...els.appPage.querySelectorAll(START_ITEMS)]
    .filter(item => item !== node && item.offsetParent && (!item.classList.contains("widget") || item.dataset.placed))
    .map(item => item.getBoundingClientRect())
    .map(box => ({ left: box.left - area.left, top: box.top - area.top, right: box.right - area.left, bottom: box.bottom - area.top }));
  const free = (left, top) => taken.every(box => left + width <= box.left || left >= box.right || top + height <= box.top || top >= box.bottom);
  const x = node.offsetLeft, y = node.offsetTop;
  if (free(x, y)) return;
  let best = null;
  for (let left = 0; left <= area.width - width; left += 20) for (let top = 0; top <= area.height - height; top += 20) {
    const distance = (left - x) ** 2 + (top - y) ** 2;
    if ((!best || distance < best.distance) && free(left, top)) best = { left, top, distance };
  }
  if (best) { node.style.left = `${best.left}px`; node.style.top = `${best.top}px`; }
}

function floatWidgets() {
  const widgets = els.appPage.querySelectorAll(".widget");
  widgets.forEach((widget, index) => {
    const key = `widget-pos:${widget.querySelector("b").textContent}`;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
    const area = widget.parentElement;
    const clamp = (value, max) => Math.max(0, Math.min(Math.max(0, max), value));
    const move = (x, y) => { widget.style.left = `${clamp(x, area.clientWidth - widget.offsetWidth)}px`; widget.style.top = `${clamp(y, area.clientHeight - widget.offsetHeight)}px`; };
    const settle = (x, y) => {
      move(x, y);
      avoidOverlap(widget);
      widget.dataset.placed = "1";
    };
    const calendar = Boolean(widget.querySelector(".calendar"));
    const side = [...widgets].filter(item => !item.querySelector(".calendar"));
    const sizeKey = `widget-size:${widget.dataset.widget}`;
    try {
      const size = JSON.parse(localStorage.getItem(sizeKey));
      if (size) Object.assign(widget.style, { width: `${size.width}px`, height: `${size.height}px`, maxHeight: "none" });
    } catch {}
    let resizing = false;
    widget.addEventListener("pointerdown", event => {
      const box = widget.getBoundingClientRect();
      resizing = event.clientX > box.right - 18 && event.clientY > box.bottom - 18;
      if (resizing) widget.style.maxHeight = "none";
    });
    widget.addEventListener("pointerup", () => {
      if (!resizing) return;
      resizing = false;
      avoidOverlap(widget);
      try {
        localStorage.setItem(sizeKey, JSON.stringify({ width: widget.offsetWidth, height: widget.offsetHeight }));
        localStorage.setItem(key, JSON.stringify({ x: widget.offsetLeft, y: widget.offsetTop }));
      } catch {}
    });
    widget.reposition = ({ preserve = false } = {}) => {
      // Resize should keep the saved layout. Only clamp cards that no longer fit;
      // running the overlap solver repeatedly made widgets jump between grid slots.
      if (preserve && widget.dataset.placed) {
        move(widget.offsetLeft, widget.offsetTop);
        return;
      }
      try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
      settle(saved?.x ?? (calendar ? 190 : area.clientWidth - 244),
      saved?.y ?? (calendar ? area.clientHeight - widget.offsetHeight - 48 : 64 + side.indexOf(widget) * (area.clientHeight - 72) / side.length));
    };
    widget.reposition();
    let drag = null;
    widget.addEventListener("pointerdown", event => {
      const box = widget.getBoundingClientRect();
      if (event.button !== 0 || event.target.closest("textarea") || (event.clientX > box.right - 18 && event.clientY > box.bottom - 18)) return;
      drag = { x: event.clientX - widget.offsetLeft, y: event.clientY - widget.offsetTop };
      widget.setPointerCapture(event.pointerId);
    });
    widget.addEventListener("pointermove", event => { if (drag) move(event.clientX - drag.x, event.clientY - drag.y); });
    widget.addEventListener("pointerup", () => {
      if (!drag) return;
      drag = null;
      settle(Math.round(widget.offsetLeft / 20) * 20, Math.round(widget.offsetTop / 20) * 20);
      try { localStorage.setItem(key, JSON.stringify({ x: widget.offsetLeft, y: widget.offsetTop })); } catch {}
    });
  });
}

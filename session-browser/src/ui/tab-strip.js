function activeTab() {
  for (const group of state.groups) {
    const tab = group.tabs.find(item => item.id === state.activeTabId);
    if (tab) return tab;
  }
  return null;
}

let lastAutoScrollToken = null;
let autoScrollFrame = 0;

function keepStripItemVisible(container, item) {
  if (!container || !item) return;
  const containerRect = container.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  const vertical = getComputedStyle(container).flexDirection.startsWith("column");
  if (vertical) {
    const top = containerRect.top + container.clientTop;
    const bottom = top + container.clientHeight;
    if (itemRect.top < top) container.scrollTop -= top - itemRect.top;
    else if (itemRect.bottom > bottom) container.scrollTop += itemRect.bottom - bottom;
  } else {
    const left = containerRect.left + container.clientLeft;
    const right = left + container.clientWidth;
    if (itemRect.left < left) container.scrollLeft -= left - itemRect.left;
    else if (itemRect.right > right) container.scrollLeft += itemRect.right - right;
  }
}

function keepActiveTabVisibleWhenSelectionChanges() {
  const token = `${state.activeGroupId || ""}:${state.activeTabId || ""}`;
  if (token === lastAutoScrollToken) return;
  lastAutoScrollToken = token;
  if (autoScrollFrame) cancelAnimationFrame(autoScrollFrame);
  autoScrollFrame = requestAnimationFrame(() => {
    autoScrollFrame = 0;
    if (token !== `${state.activeGroupId || ""}:${state.activeTabId || ""}`) return;
    keepStripItemVisible(els.groups, els.groups.querySelector(".group-chip.active"));
    keepStripItemVisible(els.tabs, els.tabs.querySelector(".tab-chip.active"));
  });
}

function render() {
  // Both strips are built aside; only the elements that differ are swapped in afterwards.
  const groupNodes = document.createElement("div"), tabNodes = document.createElement("div");
  // A reused element keeps its listeners, so they must look the group up again when they fire.
  const liveGroup = id => state.groups.find(item => item.id === id);

  const modern = state.settings?.design !== "legacy";
  const main = state.groups.find(item => item.type === "normal-browser");
  state.groups.filter(group => !modern || (group !== main && !group.barHidden)).forEach(group => {
    const chip = document.createElement("button");
    chip.className = `group-chip${group.id === state.activeGroupId ? " active" : ""}${group.type === "normal-browser" ? " normal-browser-group" : ""}`;
    chip.draggable = true;
    chip.dataset.groupId = group.id;
    chip.style.setProperty("--item-color", group.color || "#64748b");

    const grip = document.createElement("span");
    grip.className = "grip";
    grip.textContent = "⠿";
    const label = document.createElement("span");
    label.className = "group-label";
    label.textContent = group.name;

    if (group.type === "normal-browser") {
      const browserMark = document.createElement("span");
      browserMark.className = "group-browser-mark";
      browserMark.textContent = "🌐";
      browserMark.title = "Обычный браузер · общая сессия группы";
      chip.append(grip, browserMark, label);
    } else chip.append(grip, label);
    chip.addEventListener("click", () => run(() => api.activateGroup({ groupId: group.id })));
    if (modern) chip.addEventListener("contextmenu", event => { event.preventDefault(); api.groupContextMenu({ groupId: group.id, place: "bar" }); });
    chip.addEventListener("dragstart", event => {
      event.dataTransfer.setData("text/group-id", group.id);
      event.dataTransfer.effectAllowed = "move";
    });
    chip.addEventListener("dragover", event => event.preventDefault());
    chip.addEventListener("drop", event => {
      event.preventDefault();
      const fromId = event.dataTransfer.getData("text/group-id");
      if (fromId && fromId !== group.id) run(() => api.reorderGroup({ fromId, toId: group.id }));
    });
    groupNodes.append(chip);
  });

  const group = activeGroup();
  // A group opens in the strip when it becomes active; after that the label collapses it.
  if (group && group.id !== lastActiveGroupId) expandedGroups.add(group.id);
  lastActiveGroupId = group?.id || null;
  const strip = !modern ? (group ? [group] : []) : [...(main ? [main] : []), ...state.groups.filter(item => item !== main && (!item.stripHidden || item === group))];
  strip.forEach(current => {
    const grouped = modern && current !== main;
    const open = !grouped || expandedGroups.has(current.id);
    if (grouped) {
      const label = Object.assign(document.createElement("button"), { className: "strip-group", textContent: current.name, title: "Щелчок: развернуть или свернуть. Правая кнопка: меню группы" });
      label.style.setProperty("--item-color", current.color || "#64748b");
      label.dataset.stripGroup = current.id;
      label.draggable = true;
      label.addEventListener("dragstart", event => event.dataTransfer.setData("text/strip-group", current.id));
      label.addEventListener("click", () => run(async () => {
        if (!expandedGroups.has(current.id)) {
          expandedGroups.add(current.id);
          if (liveGroup(current.id)?.tabs.length) await api.activateGroup({ groupId: current.id });
          render();
        } else {
          expandedGroups.delete(current.id);
          if (current.id === state.activeGroupId) await openOrdinaryBrowser();
          render();
        }
      }));
      label.addEventListener("contextmenu", event => { event.preventDefault(); api.groupContextMenu({ groupId: current.id, place: "strip" }); });
      tabNodes.append(label);
    }
    if (open) current.tabs.forEach(tab => {
      const chip = document.createElement("div");
      chip.className = `tab-chip${tab.id === state.activeTabId ? " active" : ""}${tab.isOpen ? "" : " closed"}${tab.anonymous ? " anonymous-tab" : ""}`;
      chip.draggable = true;
      chip.dataset.tabId = tab.id;
      const linkedAccount = (state.accounts || []).find(account => account.id === tab.accountId);
      const tabColor = tabBehavior.resolveTabColor(tab, linkedAccount, current);
      chip.style.setProperty("--item-color", tabColor);

      const dot = document.createElement("span");
      dot.className = `tab-dot${tab.anonymous ? " anonymous-dot" : ""}`;
      if (tab.anonymous) { dot.textContent = "◈"; dot.title = "Анонимная вкладка · временная сессия"; }
      const text = document.createElement("div");
      text.className = "tab-text";
      const name = document.createElement("div");
      name.className = "tab-name";
      name.textContent = tab.name;
      name.style.color = tabColor !== "#64748b" ? tabColor : "";
      const email = document.createElement("div");
      email.className = "tab-email";
      email.textContent = tab.email && tab.email !== tab.name ? tab.email : "";
      email.hidden = !email.textContent;
      text.append(name, email);
      text.title = [tab.name, tab.email, tab.currentUrl || tab.url].filter(Boolean).join("\n");
      if (tab.anonymous) {
        const privateBadge = document.createElement("span");
        privateBadge.className = "private-mode-badge";
        privateBadge.textContent = state.settings?.language === "en" ? "private" : "анонимная";
        privateBadge.title = state.settings?.language === "en" ? "Temporary isolated session" : "Временная изолированная сессия";
        text.append(privateBadge);
      }

      const actions = document.createElement("div");
      actions.className = "tab-actions";

      const remove = make("button", "tab-action danger", "×");
      remove.title = "Удалить вкладку и сессию";
      remove.addEventListener("click", event => { event.stopPropagation(); const owner = liveGroup(current.id);
        run(() => deleteTabFromGroup(owner.tabs.find(item => item.id === tab.id), owner)); });
      actions.append(remove);

      if (tab.audible || tab.muted) {
        const sound = document.createElement("button");
        sound.className = "tab-action";
        sound.textContent = tab.muted ? "🔇" : "🔊";
        sound.title = tab.muted ? "Включить звук" : "Выключить звук";
        sound.addEventListener("click", event => { event.stopPropagation(); run(() => api.toggleMuted(tab.id)); });
        actions.prepend(sound);
      }
      if (tab.pinned) name.textContent = `📌 ${name.textContent}`;
      chip.addEventListener("contextmenu", event => {
        event.preventDefault(); event.stopPropagation();
        run(() => api.tabFlagsMenu(tab.id));
      });

      chip.title = text.title;
      chip.dataset.tabId = tab.id;
      chip.dataset.owner = current.id;
      chip.append(dot, text, actions);
      chip.addEventListener("click", () => run(() => api.activateTab({ tabId: tab.id })));
      chip.addEventListener("dragend", () => chip.classList.remove("dragging"));
      chip.addEventListener("dragstart", event => {
        chip.classList.add("dragging");
        event.dataTransfer.setData("text/tab-id", tab.id);
        event.dataTransfer.effectAllowed = "move";
      });
      chip.addEventListener("dragover", event => event.preventDefault());
      chip.addEventListener("drop", event => {
        event.preventDefault();
        const fromId = event.dataTransfer.getData("text/tab-id");
        if (fromId && fromId !== tab.id) reorderTabs(liveGroup(current.id), fromId, tab.id);
      });
      if (grouped) { chip.classList.add("grouped-tab"); chip.style.setProperty("--group-color", current.color || "#64748b"); }
      tabNodes.append(chip);
    });
  });

  translateDom(groupNodes);
  placeStripGroups(tabNodes);
  translateDom(tabNodes);
  patchChildren(els.groups, groupNodes);
  patchChildren(els.tabs, tabNodes);

  const current = activeTab();
  const shownUrl = current?.currentUrl || current?.url || "";
  const typing = document.activeElement === els.address && els.address.dataset.tabId === current?.id
    && els.address.value !== els.address.dataset.shown;
  if (!typing) {
    els.address.value = shownUrl;
    Object.assign(els.address.dataset, { tabId: current?.id || "", shown: shownUrl });
  }
  els.reload.textContent = current?.loading ? "×" : "↻";
  document.body.classList.toggle("page-loading", Boolean(current?.loading));
  const lock = document.querySelector(".address-lock");
  const insecure = shownUrl.startsWith("http://");
  lock.textContent = shownUrl.startsWith("https://") ? "🔒" : insecure ? "⚠" : "●";
  lock.title = shownUrl.startsWith("https://") ? "Соединение зашифровано (HTTPS)" : insecure ? "Соединение не защищено (HTTP)" : "";
  drawTabIcon(current?.id);
  els.emptyState.style.display = current ? "none" : "flex";
  els.addTab.disabled = !group && !modern;
  els.addTab.title = modern ? "Новая вкладка" : group ? "Добавить аккаунт в эту группу" : "Сначала создайте группу";
  translateDom(document.body);
  requestViewBounds();
  keepActiveTabVisibleWhenSelectionChanges();
}

// Keeps every element that still looks the same, so hover, scroll and animations are not reset.
function patchChildren(container, next) {
  const keyOf = node => node.dataset?.tabId || node.dataset?.groupId || node.dataset?.stripGroup || node.dataset?.addTo || node.className;
  const old = new Map([...container.children].map(node => [keyOf(node), node]));
  const wanted = [...next.children].map(node => {
    const previous = old.get(keyOf(node));
    return previous && previous !== node && previous.isEqualNode(node) ? previous : node;
  });
  for (const node of [...container.children]) if (!wanted.includes(node)) node.remove();
  wanted.forEach((node, index) => { if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null); });
}

function reorderTabs(group, fromId, toId) {
  const from = group.tabs.findIndex(tab => tab.id === fromId);
  const to = group.tabs.findIndex(tab => tab.id === toId);
  if (from < 0 || to < 0) return;
  const [moved] = group.tabs.splice(from, 1);
  group.tabs.splice(to, 0, moved);
  render();
  run(() => api.reorderTabs({ groupId: group.id, fromId, toId }));
}

async function createTab() {
  const group = activeGroup();
  if (!group) return showToast("Сначала создайте группу.");
  if (group.type === "normal-browser") {
    await api.createTab({ groupId: group.id });
    return;
  }
  const options = [
    { value: "__choose__", label: "Сначала выбери вариант" },
    { value: "", label: "Создать без аккаунта" },
    ...(state.accounts || []).map(item => ({ value: item.id, label: item.email, color: item.color }))
  ];
  const fields = [
    { name: "accountId", label: "Аккаунт", type: "select", options, value: group.accountId || "__choose__" },
    { name: "anonymous", label: "Анонимная вкладка (временная изолированная сессия)", type: "checkbox", value: false }
  ];
  if (group.type === "normal-browser") fields.unshift({ name: "url", label: "Адрес или поисковый запрос", value: group.homeUrl || group.url, placeholder: "Адрес сайта или поисковый запрос" });
  const result = await showDialog({
    title: "Новая вкладка",
    message: group.type === "normal-browser"
      ? "Обычные вкладки используют общую сессию этой группы. Анонимная вкладка получает отдельную временную сессию."
      : `Выбери сохранённый аккаунт для ${group.domain} или создание без аккаунта. Анонимная вкладка не использует обычные cookies и авторизации.`,
    fields,
    buttons: [
      { label: "Отмена", value: null },
      { label: "Создать новый аккаунт", value: "new-account" },
      { label: "Создать вкладку", value: "submit", primary: true }
    ]
  });
  if (!result) return;
  const anonymous = result.anonymous === true;
  if (result.action === "new-account") {
    if (result.values?.anonymous) { showToast("Для анонимной вкладки нельзя привязать аккаунт."); return; }
    const account = await createAccount();
    if (!account) return;
    await api.createTab({ groupId: group.id, url: group.homeUrl || group.url || `https://${group.domain}`, accountId: account.id });
    return;
  }
  if (!anonymous && result.accountId === "__choose__") {
    showToast("Выбери аккаунт или вариант «Создать без аккаунта».");
    return;
  }
  await api.createTab({
    groupId: group.id,
    url: (group.type === "normal-browser" ? result.url : null) || group.homeUrl || group.url || `https://${group.domain}`,
    accountId: anonymous ? null : (result.accountId || null),
    anonymous
  });
}

let overviewFromStart = false;
async function openAllTabsOverview() {
  const classes = document.body.classList;
  if (!els.appPage.classList.contains("tabs-overview-page") || els.appPage.hidden) {
    overviewFromStart = classes.contains("start-page-open") && !classes.contains("internal-page-open");
  }
  if (classes.contains("start-page-open")) closeStartPage();
  if (startPageClockTimer) clearInterval(startPageClockTimer);
  startPageClockTimer = null;
  const english = state.settings?.language === "en";
  const page = els.appPage;
  page.replaceChildren();
  page.className = "app-page tabs-overview-page";

  const header = document.createElement("header");
  header.className = "app-page-header overview-header";
  const back = document.createElement("button");
  back.className = "app-page-back"; back.type = "button";
  back.textContent = "←"; back.title = english ? "Back" : "Назад";
  const heading = document.createElement("h1");
  heading.textContent = english ? "All groups and tabs" : "Все группы и вкладки";
  const total = state.groups.reduce((sum, group) => sum + group.tabs.length, 0);
  const count = document.createElement("span");
  count.className = "overview-count";
  count.textContent = `${state.groups.length} ${english ? "groups" : "групп"} · ${total} ${english ? "tabs" : "вкладок"}`;
  const create = document.createElement("button");
  create.className = "app-page-button primary overview-create-group";
  create.type = "button"; create.textContent = english ? "Create group" : "Создать группу";
  create.addEventListener("click", async () => { await createGroup(); await openAllTabsOverview(); });
  header.append(back, heading, count, create);

  const toolbar = document.createElement("div");
  toolbar.className = "overview-toolbar";
  const search = document.createElement("input");
  search.className = "overview-search"; search.type = "search";
  search.placeholder = english ? "Search groups, tabs, accounts or addresses…" : "Поиск по группам, вкладкам, аккаунтам и адресам…";
  search.setAttribute("aria-label", search.placeholder); toolbar.append(search);

  const content = document.createElement("div");
  content.className = "app-page-content tabs-overview-content";
  const sections = [];
  for (const group of state.groups) {
    const section = document.createElement("section");
    section.className = "app-page-section overview-group";
    const groupHeader = document.createElement("div");
    groupHeader.className = "overview-group-header";
    const title = document.createElement("h2");
    title.className = "app-page-section-title"; title.textContent = group.name;
    title.style.borderLeft = `4px solid ${group.color || "#64748b"}`;
    const groupActions = document.createElement("div"); groupActions.className = "overview-group-actions";
    const openGroup = document.createElement("button");
    openGroup.className = "app-page-button overview-open-group";
    openGroup.textContent = english ? "Open" : "Открыть";
    openGroup.addEventListener("click", async () => { await api.activateGroup({ groupId: group.id }); closeStartPage(); });
    const editGroup = document.createElement("button");
    editGroup.className = "app-page-button"; editGroup.textContent = english ? "Edit" : "Изменить";
    editGroup.addEventListener("click", async () => { await groupMenu(group); await openAllTabsOverview(); });
    const deleteGroup = document.createElement("button");
    deleteGroup.className = "app-page-button danger"; deleteGroup.textContent = english ? "Delete" : "Удалить";
    deleteGroup.addEventListener("click", async () => {
      if (await askConfirm("Удалить группу?", `Группа «${group.name}», все её вкладки и локальные Chromium-сессии будут удалены.`, true)) {
        await api.deleteGroup({ groupId: group.id });
        state = await api.getState();
        await openAllTabsOverview();
      }
    });
    groupActions.append(openGroup, editGroup, deleteGroup);
    if (group.barHidden) {
      const pin = Object.assign(document.createElement("button"), { className: "app-page-button", textContent: english ? "Pin to bar" : "Закрепить на панели" });
      pin.addEventListener("click", async () => { await api.updateGroupSettings({ groupId: group.id, barHidden: false }); state = await api.getState(); await openAllTabsOverview(); });
      groupActions.append(pin);
    }
    groupHeader.append(title, groupActions);
    section.append(groupHeader);

    const tabRows = [];
    for (const tab of group.tabs) {
      const account = (state.accounts || []).find(item => item.id === tab.accountId);
      const row = document.createElement("button"); row.type = "button";
      row.className = `app-page-button overview-tab${tab.anonymous ? " overview-tab-private" : ""}`;
      const titleText = tab.name || tab.pageTitle || tab.currentUrl || tab.url || (english ? "Untitled tab" : "Без названия");
      const details = [];
      if (account?.email) details.push(account.email);
      if (tab.anonymous) details.push(english ? "Private" : "Анонимная");
      else if (!tab.isOpen) details.push(english ? "Suspended" : "Приостановлена");
      const label = document.createElement("span"); label.className = "overview-tab-label"; label.textContent = titleText; row.title = titleText;
      const meta = document.createElement("small"); meta.className = "overview-tab-meta"; meta.textContent = details.join(" · ");
      row.append(label); if (details.length) row.append(meta);
      row.title = `${group.name} · ${tab.currentUrl || tab.url || ""}`;
      row.addEventListener("click", async () => { await api.activateTab({ tabId: tab.id }); closeStartPage(); });
      section.append(row);
      tabRows.push({ element: row, searchText: `${titleText} ${account?.email || ""} ${tab.currentUrl || ""} ${tab.url || ""} ${tab.anonymous ? "private анонимная" : ""}`.toLocaleLowerCase() });
    }
    if (!group.tabs.length) {
      const empty = document.createElement("p"); empty.className = "overview-tab-meta";
      empty.textContent = english ? "No tabs in this group." : "В группе пока нет вкладок."; section.append(empty);
    }
    content.append(section);
    sections.push({ element: section, groupName: group.name.toLocaleLowerCase(), tabRows });
  }
  const noResults = document.createElement("p");
  noResults.className = "overview-no-results";
  noResults.textContent = english ? "Nothing found." : "Ничего не найдено.";
  noResults.hidden = true; content.append(noResults);
  search.addEventListener("input", () => {
    const query = search.value.trim().toLocaleLowerCase(); let visibleSections = 0;
    for (const item of sections) {
      const groupMatches = !query || item.groupName.includes(query); let visibleTabs = 0;
      for (const row of item.tabRows) {
        const visible = groupMatches || row.searchText.includes(query); row.element.hidden = !visible; if (visible) visibleTabs++;
      }
      const visible = groupMatches || visibleTabs > 0; item.element.hidden = !visible; if (visible) visibleSections++;
    }
    noResults.hidden = visibleSections > 0;
  });
  page.append(header, toolbar, content); page.hidden = false;
  document.body.classList.add("internal-page-open");
  back.addEventListener("click", () => {
    closeStartPage();
    if (overviewFromStart) run(openStartPage);
  });
  const hidden = await api.setViewVisible(false).catch(() => false);
  if (!hidden) { closeStartPage(); showToast("Не удалось открыть обзор вкладок."); return; }
  updateClock(); startPageClockTimer = setInterval(updateClock, 1000);
  renderStartPageTiles(); translateDom(page); applyPanelLayout(); search.focus();
}

async function newOrdinaryTab() {
  const main = state.groups.find(item => item.type === "normal-browser");
  if (state.settings?.design === "legacy") return createTab();
  if (!main) return openOrdinaryBrowser();
  await api.createTab({ groupId: main.id });
}

async function addSessionTab(groupId) {
  await api.activateGroup({ groupId });
  state = await api.getState();
  expandedGroups.add(groupId);
  await createTab();
}

function isChromeEditableElement(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
  const tag = String(element.tagName || "").toLowerCase();
  const type = String(element.type || "").toLowerCase();
  return tag === "textarea" || tag === "select"
    || (tag === "input" && !["button", "submit", "reset", "checkbox", "radio", "color", "file", "image"].includes(type))
    || element.isContentEditable === true
    || element.getAttribute?.("role") === "textbox"
    || element.getAttribute?.("aria-multiline") === "true";
}

function reportChromeEditableFocus() {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  api.setChromeEditableFocus(isChromeEditableElement(element));
}

function renderWindowMaximizeState(maximized) {
  maximizeButton.textContent = maximized ? "❐" : "□";
  maximizeButton.title = maximized ? "Восстановить" : "Развернуть";
  maximizeButton.setAttribute("aria-label", maximizeButton.title);
}

async function drawTabIcon(tabId) {
  iconTab = tabId;
  const source = tabId ? await api.tabIcon(tabId).catch(() => "") : "";
  if (iconTab !== tabId) return;
  addressIcon.hidden = !source;
  if (source) addressIcon.src = source;
}

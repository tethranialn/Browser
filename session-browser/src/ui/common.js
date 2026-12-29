function translateDom(root = document) {
  const dictionary = state.settings?.language === "en" ? en : ru;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) { const key = node.nodeValue.trim().toLowerCase(); if (dictionary[key]) node.nodeValue = node.nodeValue.replace(node.nodeValue.trim(), dictionary[key]); }
  root.querySelectorAll?.("[title], [placeholder], [aria-label]").forEach(el => {
    for (const attr of ["title", "placeholder", "aria-label"]) { const key = el.getAttribute(attr)?.trim().toLowerCase(); if (key && dictionary[key]) el.setAttribute(attr, dictionary[key]); }
  });
}

async function run(action) {
  try { await action(); }
  catch (error) { showToast(error.message || "Произошла ошибка."); }
}

async function askText(title, label, value = "", placeholder = "") {
  const result = await showDialog({
    title,
    fields: [{ name: "value", label, value, placeholder }],
    buttons: [
      { label: "Отмена", value: null },
      { label: "Сохранить", value: "submit", primary: true }
    ]
  });
  return result ? result.value : null;
}

async function showGettingStarted() {
  const english = state.settings?.language === "en";
  await showDialog({ title: english ? "How to get started" : "Как начать работу?", message: english
    ? "1. Regular tabs share one sign-in. In a site group every tab has its own account.\n2. Right-click a tab or group for its settings and actions.\n3. The start page has search, tiles and widgets: right-click to add tiles, drag to arrange.\n4. Colors, fonts, buttons and effects are in Settings.\n5. Right-click a page with video to open it in a floating window.\n6. Make encrypted backups to move your data.\n\nCtrl+1…9 switches tabs, Ctrl+Shift+1…9 switches groups."
    : "1. В обычных вкладках вход общий. В группе сайта у каждой вкладки свой аккаунт.\n2. Настройки и действия вкладки или группы открываются правой кнопкой.\n3. На стартовой странице есть поиск, плитки и виджеты: плитки добавляются правой кнопкой, всё перетаскивается мышью.\n4. Цвета, шрифт, кнопки и эффекты меняются в настройках.\n5. Видео открывается в плавающем окне через правую кнопку по странице.\n6. Для переноса данных делайте зашифрованные резервные копии.\n\nCtrl+1…9 — вкладки, Ctrl+Shift+1…9 — группы.",
    buttons: [{ label: english ? "Close" : "Закрыть", value: "ok", primary: true }] });
}

async function permissionsManager() {
  const current = await api.listPermissions();
  const options = [
    { value: "ask", label: state.settings?.language === "en" ? "Ask every time" : "Спрашивать каждый раз" },
    { value: "allow", label: state.settings?.language === "en" ? "Allow" : "Разрешить" },
    { value: "deny", label: state.settings?.language === "en" ? "Block" : "Запретить" }
  ];
  const fields = current.permissions.map(permission => ({
    name: permission.name, label: permission.label, type: "select", value: permission.value, options
  }));
  const result = await showDialog({
    title: state.settings?.language === "en" ? "Website permissions" : "Разрешения сайта",
    message: `${current.origin} · ${state.settings?.language === "en" ? "Rules apply only to this Chromium session." : "Правила действуют только для текущей Chromium-сессии."}`,
    fields,
    buttons: [
      { label: state.settings?.language === "en" ? "Cancel" : "Отмена", value: null },
      { label: state.settings?.language === "en" ? "Save" : "Сохранить", value: "submit", primary: true }
    ]
  });
  if (result) {
    await api.updatePermissions(result);
    showToast(state.settings?.language === "en" ? "Website permissions saved." : "Разрешения сайта сохранены.");
  }
}

async function allPermissionsManager() {
  const rules = await api.listAllPermissions();
  const english = state.settings?.language === "en";
  if (!rules.length) {
    showToast(english ? "No saved website permission rules." : "Сохранённых разрешений сайтов пока нет.");
    return;
  }
  const options = [
    { value: "ask", label: english ? "Ask every time" : "Спрашивать каждый раз" },
    { value: "allow", label: english ? "Allow" : "Разрешить" },
    { value: "deny", label: english ? "Block" : "Запретить" }
  ];
  const fields = rules.map((rule, index) => ({
    name: `permission_${index}`,
    label: `${rule.sessionLabel} · ${rule.origin} · ${rule.label}${rule.anonymous ? (english ? " · temporary" : " · временная") : ""}`,
    type: "select",
    value: rule.value,
    options
  }));
  const result = await showDialog({
    title: english ? "All website permissions" : "Все разрешения сайтов",
    message: english
      ? "Rules are kept separately for each Chromium session. Set a rule to Ask every time to remove the saved decision."
      : "Правила хранятся отдельно для каждой Chromium-сессии. Значение «Спрашивать каждый раз» удаляет сохранённое решение.",
    fields,
    buttons: [
      { label: english ? "Cancel" : "Отмена", value: null },
      { label: english ? "Save changes" : "Сохранить изменения", value: "submit", primary: true }
    ]
  });
  if (!result) return;
  const updates = rules.map((rule, index) => ({
    sessionKey: rule.sessionKey,
    origin: rule.origin,
    name: rule.name,
    value: result[`permission_${index}`] || "ask"
  }));
  await api.updatePermissionRules(updates);
  showToast(english ? "Website permissions updated." : "Разрешения сайтов обновлены.");
}

function applyDesign() {
  const modern = state?.settings?.design !== "legacy";
  document.body.dataset.design = modern ? "new" : "legacy";
  document.body.classList.toggle("no-bookmarks-bar", state?.settings?.showBookmarksBar === false);
  const addGroup = document.getElementById("addGroup");
  addGroup.title = modern ? "Новая группа сессий" : "Создать группу";
}

// A plain browser with one shared session is the starting point of the new design.
async function openOrdinaryBrowser() {
  let group = state.groups.find(item => item.type === "normal-browser");
  if (!group) {
    await api.createGroup({ normalBrowser: true, name: "Вкладки" });
    state = await api.getState();
    group = state.groups.find(item => item.type === "normal-browser");
  }
  if (!group) return;
  if (!group.tabs.length) await api.createTab({ groupId: group.id });
  else await api.activateTab({ groupId: group.id, tabId: (group.tabs.find(tab => tab.id === state.activeTabId) || group.tabs[0]).id });
}

async function drawBattery() {
  const enabled = state?.settings?.showBattery === true && Boolean(navigator.getBattery);
  batteryBadge.hidden = !enabled;
  if (!enabled) return;
  const battery = await navigator.getBattery();
  batteryBadge.textContent = `${battery.charging ? "⚡" : "🔋"} ${Math.round(battery.level * 100)}%`;
}

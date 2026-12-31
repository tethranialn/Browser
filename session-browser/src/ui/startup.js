const api = window.browserAPI;
const tabBehavior = window.PSBTabBehavior;
const els = {
  groups: document.getElementById("groups"),
  tabs: document.getElementById("tabs"),
  addGroup: document.getElementById("addGroup"),
  addTab: document.getElementById("addTab"),
  address: document.getElementById("address"),
  addressForm: document.getElementById("addressForm"),
  back: document.getElementById("back"),
  forward: document.getElementById("forward"),
  reload: document.getElementById("reload"),
  emptyState: document.getElementById("emptyState"),
  emptyCreateGroup: document.getElementById("emptyCreateGroup"),
  toast: document.getElementById("toast"),
  appPage: document.getElementById("appPage"),
  allTabsButton: document.getElementById("allTabsButton"),
  home: document.getElementById("home"),
  startPage: document.getElementById("startPage")
};
let state = { groups: [], activeGroupId: null, activeTabId: null, settings: {} };
let toastTimer = null;
const en = {
  "локальный браузер аккаунтов": "local account browser", "твои аккаунты. раздельно.": "your accounts. separated.",
  "создай группу сайта, затем добавь в неё отдельные аккаунты.": "create a site group, then add separate accounts to it.",
  "создать первую группу": "create your first group", "назад": "back", "перейти": "go",
  "аккаунты": "accounts", "настройки": "settings", "добавить группу": "add group", "добавить аккаунт": "add account",
  "настройки группы": "group settings", "настройки вкладки": "tab settings", "назад": "back",
  "настройки браузера": "browser settings", "панели и кнопки": "panels and buttons", "вкладки и группы": "tabs and groups",
  "стартовая и поиск": "start page and search", "приватность": "privacy", "данные и аккаунты": "data and accounts", "основные": "general", "дополнительно": "more", "внешний вид": "appearance", "тема оформления": "theme",
  "тёмная": "dark", "светлая": "light", "масштаб веб-страниц": "web page zoom", "сохранить настройки": "save settings",
  "импорт и экспорт": "import and export", "резервные копии": "backups",
  "пароли csv": "passwords csv", "входы на сайты": "website sign-ins", "закладки html": "html bookmarks",
  "создать резервную копию": "create backup", "восстановить из резервной копии": "restore from backup",
  "импорт csv паролей": "import password csv", "экспорт csv паролей": "export password csv",
  "экспорт входа на сайты": "export website sign-ins", "импорт входа на сайты": "import website sign-ins",
  "экспорт закладок в html-файл": "export bookmarks to html file",
  "импорт закладок из html-файла": "import bookmarks from html file",
  "резервное копирование": "backup", "экспорт данных": "export data", "импорт данных": "import data",
  "очистка данных": "data cleanup", "очистить кэш": "clear cache", "очистить данные сайтов": "clear website data",
  "о браузере": "about", "менеджер аккаунтов": "account manager", "сохранённые аккаунты": "saved accounts",
  "менеджер паролей": "password manager", "создать менеджер паролей": "create password manager",
  "разблокировать менеджер паролей": "unlock password manager", "заблокировать хранилище": "lock vault",
  "открыть менеджер паролей": "open password manager", "добавить пароль": "add password",
  "импортировать csv из другого браузера": "import csv from another browser",
  "изменить мастер-пароль": "change master password", "сохранить пароль": "save password",
  "обновить сохранённый пароль?": "update saved password?", "сохранить пароль?": "save password?",
  "создать хранилище": "create vault", "повтори мастер-пароль": "confirm master password",
  "копировать выбранный пароль": "copy selected password", "изменить выбранную запись": "edit selected entry",
  "удалить выбранную запись": "delete selected entry", "сохранённые входы": "saved logins",
  "сайт и логин": "website and username", "мастер-пароли не совпадают.": "master passwords do not match.",
  "пароль скопирован в буфер обмена.": "password copied to clipboard.",
  "менеджер паролей заблокирован.": "password manager locked.",
  "пароль сохранён в менеджере паролей.": "password saved in password manager.",
  "мастер-пароль изменён.": "master password changed.",
  "установить и перезапустить": "install and restart", "выйти и переустановить": "exit and reinstall",
  "выбор аккаунта": "select account", "выбери аккаунт": "choose an account", "аккаунтов пока нет": "no accounts yet",
  "действия": "actions", "изменить выбранный аккаунт": "edit selected account", "удалить выбранный аккаунт": "delete selected account",
  "почта": "email", "пароль": "password", "название вкладки": "tab name", "без аккаунта": "no account",
  "новая группа сайтов": "new site group", "укажи адрес сайта и название группы.": "enter the site address and group name.",
  "сайт": "website", "название": "name", "создать группу": "create group", "отмена": "cancel", "сохранить": "save",
  "новый аккаунт": "new account", "сохранить аккаунт": "save account", "изменить аккаунт": "edit account",
  "удалить аккаунт": "delete account", "telegram": "telegram", "канал с творчеством": "creative channel",
  "личный telegram-канал, щитпост": "personal telegram channel, shitposting",
  "tetrania — канал с творчеством": "tetrania — creative channel",
  "shitrania — личный telegram-канал, щитпост": "shitrania — personal telegram channel, shitposting",
  "создано с использованием искусственного интеллекта": "created with the help of artificial intelligence",
  "автор: tethranialn": "author: tethranialn",
  "язык интерфейса": "interface language", "русский": "russian", "английский": "english",
  "переименовать группу": "rename group", "управление вкладками": "tab management", "закрыть все вкладки": "close all tabs",
  "удалить все вкладки": "delete all tabs", "удалить группу": "delete group", "основное": "general",
  "настройки браузера": "browser settings", "настройки вкладки": "tab settings", "новая вкладка": "new tab",
  "создать без аккаунта": "create without an account", "сначала выбери вариант": "choose an option first",
  "создать новый аккаунт": "create new account", "создать вкладку": "create tab", "сохранить настройки": "save settings",
  "удалить вкладку?": "delete tab?", "удалить аккаунт?": "delete account?", "удалить группу?": "delete group?",
  "подтвердить": "confirm", "удалить": "delete", "сохранить аккаунт": "save account", "без изменений": "unchanged",
  "сначала создайте группу": "create a group first", "сначала откройте вкладку.": "open a tab first.",
  "кэш очищен.": "cache cleared.", "данные сайтов очищены.": "website data cleared.",
  "резервная копия создана.": "backup created.", "данные восстановлены.": "data restored.",
  "настройки сохранены.": "settings saved.", "аккаунт сохранён.": "account saved.",
  "аккаунт": "account", "группа": "group", "название группы": "group name", "новый пароль": "new password",
  "пароль аккаунта": "account password", "например, работа": "for example, work", "перейти": "go",
  "возобновить вкладку": "resume tab", "приостановить (выгрузить страницу, сохранив сессию)": "suspend (unload page, keep session)",
  "добавить аккаунт в эту группу": "add account to this group", "сначала создайте группу": "create a group first",
  "сначала создайте группу.": "create a group first.", "сначала откройте вкладку.": "open a tab first.",
  "здесь хранятся только почта и пароль. привязки к сайтам нет.": "only email and password are stored here. credentials are not tied to websites.",
  "аккаунт хранится отдельно от сайтов. пароль шифруется защищённым хранилищем windows.": "the account is stored separately from websites. the password is encrypted using windows secure storage.",
  "оставь поле пароля пустым, чтобы не менять сохранённый пароль.": "leave the password field empty to keep the saved password unchanged.",
  "укажи адрес сайта и название группы.": "enter the website address and group name.",
  "выбери аккаунт или вариант «создать без аккаунта».": "choose an account or select “create without an account”.",
  "будет очищен только кэш сайтов. cookies, авторизации, аккаунты и настройки останутся.": "only website cache will be cleared. cookies, sign-ins, accounts and settings will remain.",
  "будут удалены cookies, авторизации, local storage, indexeddb, кэш и другие данные сайтов во всех вкладках и группах. сами группы, вкладки, их названия и аккаунты в менеджере аккаунтов сохранятся. после очистки на сайтах потребуется войти заново.": "cookies, sign-ins, local storage, indexeddb, cache and other website data will be removed from all tabs and groups. groups, tabs, their names and saved accounts will remain. you will need to sign in again.",
  "произошла ошибка.": "an error occurred.", "импорт данных": "import data", "экспорт данных": "export data",
  "обычная группа изолирует каждую вкладку. режим «обычный браузер» использует один общий профиль chromium для всех вкладок этой группы.": "a standard group isolates each tab. the ‘regular browser’ mode uses one shared chromium profile for every tab in the group.",
  "начальный сайт": "initial website", "обычный браузер (общая сессия вкладок)": "regular browser (shared tab session)",
  "поисковая система обычного браузера": "regular browser search engine", "домашняя страница": "home page",
  "аккаунт группы (необязательно)": "group account (optional)", "без привязки к аккаунту": "not linked to an account",
  "адрес или поисковый запрос": "address or search query", "анонимная вкладка (временная изолированная сессия)": "private tab (temporary isolated session)",
  "обычные вкладки используют общую сессию этой группы. анонимная вкладка получает отдельную временную сессию.": "regular tabs share this group's session. a private tab receives a separate temporary session.",
  "выбери сохранённый аккаунт для": "choose a saved account for", "или создание без аккаунта. анонимная вкладка не использует обычные cookies и авторизации.": "or create without an account. a private tab does not use regular cookies or sign-ins.",
  "для анонимной вкладки нельзя привязать аккаунт.": "a private tab cannot be linked to an account.",
  "разрешения сайтов": "website permissions", "настроить разрешения текущего сайта": "configure current website permissions",
  "разрешения сайта": "website permissions", "спрашивать каждый раз": "ask every time", "разрешить": "allow", "запретить": "block",
  "сохранять расположение плиток": "save tile positions", "положение панели": "panel position",
  "слева": "left", "справа": "right", "сверху": "top", "снизу": "bottom",
  "обычная группа сайта": "isolated site group", "обычный браузер": "regular browser",
  "подтверждать удаление вкладок": "confirm tab deletion", "создать группу": "create group",
  "положение панели групп и вкладок": "groups and tabs panel position", "ширина боковой панели": "side panel width",
  "скрывать панель групп и вкладок по умолчанию после запуска": "hide the groups and tabs panel by default after startup",
  "автоматически приостанавливать неактивные вкладки": "automatically suspend inactive tabs",
  "автоматическая приостановка вкладок": "automatic tab suspension", "время бездействия (минуты)": "idle time (minutes)",
  "цвет интерфейса (hex)": "interface color (hex)", "цвет аккаунта": "account color", "цвет группы": "group color",
  "цвет вкладки": "tab color", "цвет (hex)": "color (hex)",
  "сначала откройте вкладку сайта.": "open a website tab first.", "не удалось определить сайт текущей вкладки.": "could not determine the current tab's website.",
  "разрешения сайта сохранены.": "website permissions saved.",
  "управление всеми разрешениями сайтов": "manage all website permissions",
  "сохранённых разрешений сайтов пока нет.": "no saved website permission rules.",
  "все разрешения сайтов": "all website permissions",
  "правила хранятся отдельно для каждой chromium-сессии. значение «спрашивать каждый раз» удаляет сохранённое решение.": "rules are kept separately for each chromium session. set a rule to ask every time to remove the saved decision.",
  "сохранить изменения": "save changes",
  "сохранить настройки группы": "save group settings", "изменить цвет группы": "change group color",
  "закрыть все вкладки": "close all tabs", "обычная группа сайта": "isolated site group",
  "подтверждать удаление вкладок": "confirm tab deletion", "создать группу": "create group",
  "все группы и вкладки": "all groups and tabs", "изменить": "edit", "удалить": "delete",
  "открыть": "open", "создать группу": "create group", "создать обычный браузер": "create regular browser",
  "положение панели групп и вкладок": "groups and tabs panel position", "ширина боковой панели": "side panel width",
  "разрешения сайтов обновлены.": "website permissions updated.",
  "группы и вкладки": "groups and tabs",
  "включать вкладки выбранных групп": "include tabs from selected groups",
  "настройки браузера и разрешения сайтов": "browser settings and website permissions",
  "cookies и данные сессий chromium": "cookies and chromium session data",
  "состав резервной копии": "backup contents",
  "отметь категории и отдельные записи. пароли, cookies и данные сессий попадут в архив только при явном выборе. весь архив будет зашифрован паролем.": "select categories and individual records. passwords, cookies and session data are included only when explicitly selected. the entire archive will be encrypted with a password.",
  "продолжить": "continue",
  "выбери хотя бы одну категорию данных.": "select at least one data category.",
  "создать обычный браузер": "create regular browser", "обычный браузер": "regular browser",
  "все группы и вкладки": "all groups and tabs", "начните работу": "get started",
  "создайте группу сайта или отдельное пространство браузера.": "create a site group or a separate browser space.",
  "открывать стартовую страницу браузера в первой вкладке": "open the browser start page in the first tab",
  "стартовая страница": "start page", "анонимная": "private",
  "создать браузер": "create browser", "название браузера": "browser name",
  "поисковая система": "search engine", "домашняя страница (необязательно)": "home page (optional)",
  "например, личный браузер": "for example, personal browser",
  "оставьте пустым, чтобы использовать поисковик": "leave empty to use the search engine",
  "все обычные вкладки этой группы используют одну общую chromium-сессию. другие браузерные группы и изолированные группы останутся отдельными. адрес домашней страницы необязателен: без него используется выбранный поисковик. при включённой отметке первая вкладка откроет стартовую страницу браузера; если отметку снять, откроется указанный адрес или пустая вкладка.": "all regular tabs in this group use one shared chromium session. other browser groups and isolated groups remain separate. the home page address is optional: the selected search engine is used when it is blank. when checked, the first tab opens the browser start page; when unchecked, it opens the entered address or a blank tab.",
  "обычный браузер · общая сессия группы": "regular browser · shared group session",
  "свернуть": "minimize", "развернуть": "maximize", "восстановить": "restore", "закрыть": "close"
};
const ru = Object.fromEntries(Object.entries(en).map(([source, translated]) => [translated.toLowerCase(), source]));
const searchOptions = [["google","Google"],["yandex","Яндекс"],["duckduckgo","DuckDuckGo"],["bing","Bing"]].map(([value, label]) => ({ value, label }));
const expandedGroups = new Set();
let lastActiveGroupId = null;
let pageDialogSequence = 0;
let activePageDialog = null;
let modalDialogSequence = 0;
let activeModalDialog = null;
api.onModalDialog(payload => { renderModalDialog(payload, true); });
api.onToast(message => showToast(message));
const GROUP_PERMISSIONS = [["media-video", "Камера"], ["media-audio", "Микрофон"], ["geolocation", "Местоположение"],
  ["notifications", "Уведомления"], ["clipboard-read", "Чтение буфера обмена"]];
let startTileOrder = [];
let startPageClockTimer = null;
// Resizable side rail. The width is previewed live and persisted once on release.
const panelResizeHandle = document.getElementById("panelResizeHandle");
let panelResizeState = null;
if (panelResizeHandle) {
  panelResizeHandle.addEventListener("pointerdown", event => {
    const position = document.body.dataset.panelPosition;
    if (event.button !== 0 || !['left', 'right'].includes(position) || document.body.classList.contains("internal-page-open")) return;
    event.preventDefault();
    const width = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--session-panel-width")) || 210;
    panelResizeState = { pointerId: event.pointerId, position, width };
    document.body.classList.add("panel-resizing");
    panelResizeHandle.setPointerCapture(event.pointerId);
  });
  panelResizeHandle.addEventListener("pointermove", event => {
    if (!panelResizeState || panelResizeState.pointerId !== event.pointerId) return;
    const raw = panelResizeState.position === "left" ? event.clientX : window.innerWidth - event.clientX;
    const width = clampPanelWidth(raw);
    document.documentElement.style.setProperty("--session-panel-width", `${width}px`);
    requestViewBounds();
  });
  const finishPanelResize = async event => {
    if (!panelResizeState || (event && panelResizeState.pointerId !== event.pointerId)) return;
    const width = clampPanelWidth(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--session-panel-width")) || panelResizeState.width);
    panelResizeState = null;
    document.body.classList.remove("panel-resizing");
    try {
      state = await api.updateSettings({ panelWidth: width });
      applyPanelLayout();
    } catch (error) {
      applyPanelLayout();
      showToast(error.message || "Не удалось сохранить ширину панели.");
    }
  };
  panelResizeHandle.addEventListener("pointerup", finishPanelResize);
  panelResizeHandle.addEventListener("pointercancel", finishPanelResize);
  panelResizeHandle.addEventListener("lostpointercapture", event => {
    if (panelResizeState) finishPanelResize(event);
  });
  panelResizeHandle.addEventListener("keydown", event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const position = document.body.dataset.panelPosition;
    if (!['left', 'right'].includes(position)) return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 12 : -12;
    const current = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--session-panel-width")) || 210;
    const width = clampPanelWidth(current + (position === 'right' ? -delta : delta));
    document.documentElement.style.setProperty("--session-panel-width", `${width}px`);
    requestViewBounds();
    clearTimeout(panelResizeHandle._saveTimer);
    panelResizeHandle._saveTimer = setTimeout(async () => {
      state = await api.updateSettings({ panelWidth: width });
      applyPanelLayout();
    }, 350);
  });
}
// Credentials are offered contextually by Chromium field focus; no hotkey or toolbar fill action.

els.addGroup.addEventListener("click", () => run(state.settings?.design === "legacy" ? createGroup : createIsolatedGroup));
els.emptyCreateGroup.addEventListener("click", () => run(createGroup));
els.allTabsButton.addEventListener("click", () => run(openAllTabsOverview));
for (const rail of [els.groups, els.tabs]) {
  rail.addEventListener("wheel", event => {
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      const position = document.body.dataset.panelPosition || "top";
      if (position === "left" || position === "right") rail.scrollTop += event.deltaY;
      else rail.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  }, { passive: false });
}
document.getElementById("emptyStartPage").addEventListener("click", () => run(openStartPage));
const welcomeHelp = document.getElementById("welcomeHelp");
if (welcomeHelp) welcomeHelp.addEventListener("click", () => run(showGettingStarted));
els.addTab.addEventListener("click", () => run(newOrdinaryTab));
const aiButton = Object.assign(document.createElement("button"), { id: "aiButton", className: "nav-button", textContent: "🤖", title: "ИИ-помощник", hidden: true });
document.getElementById("downloadsButton").after(aiButton);
aiButton.addEventListener("click", () => api.toggleAi());
api.aiEnabled().then(value => { aiButton.hidden = !value; });
api.onAiEnabled(value => { aiButton.hidden = !value; });
els.tabs.addEventListener("contextmenu", event => { if (event.target === els.tabs) api.stripMenu(); });
api.onCommand(command => {
  if (command === "new-ordinary-tab") run(newOrdinaryTab);
  if (command === "new-session-group") run(createIsolatedGroup);
  if (command === "anonymous-tab") run(async () => {
    const group = state.groups.find(item => item.type === "normal-browser");
    if (group) await api.createTab({ groupId: group.id, anonymous: true });
  });
  if (typeof command !== "string") return; // saved pages arrive as objects
  if (command.startsWith("open-url:")) run(async () => {
    const main = state.groups.find(item => item.type === "normal-browser");
    if (main) await api.createTab({ groupId: main.id, url: command.slice(9) });
  });
  const tabCommand = /^tabui:(settings|suspend|delete):(.+)$/.exec(command);
  if (tabCommand) {
    const [, action, tabId] = tabCommand;
    const group = state.groups.find(item => item.tabs.some(tab => tab.id === tabId));
    const tab = group?.tabs.find(item => item.id === tabId);
    if (tab) run(() => action === "settings" ? tabSettings(tab, group) : action === "delete" ? deleteTabFromGroup(tab, group)
      : tab.isOpen ? api.closeTab({ tabId }) : api.activateTab({ tabId }));
  }
  const match = /^group:([^:]+):(.+)$/.exec(command);
  if (match) run(() => groupCommand(match[1], match[2]));
});
els.addTab.addEventListener("contextmenu", event => {
  event.preventDefault();
  const group = activeGroup();
  if (!group) return;
  run(async () => {
    const result = await showModalDialog({ title: "Анонимная вкладка", message: "Будет создана временная изолированная сессия без обычных cookies и авторизаций.", buttons: [{ label: "Создать", value: "create", primary: true }, { label: "Отмена", value: null }] });
    if (result === "create") await api.createTab({ groupId: group.id, url: group.type === "normal-browser" ? "" : group.url, anonymous: true });
  });
});
els.back.addEventListener("click", () => api.back());
els.forward.addEventListener("click", () => api.forward());
els.reload.addEventListener("click", () => api.reload());
els.home.addEventListener("click", () => {
  const tab = activeTab(); const group = activeGroup();
  if (!tab || !group) return showToast("Сначала откройте вкладку.");
  run(() => api.home(tab.id));
});
els.startPage.addEventListener("click", () => run(openStartPage));
els.addressForm.addEventListener("submit", event => {
  event.preventDefault();
  const tab = activeTab();
  if (!tab) return showToast("Сначала откройте вкладку.");
  run(() => api.navigate({ tabId: tab.id, url: els.address.value }));
});
document.addEventListener("focusin", reportChromeEditableFocus, true);
document.addEventListener("focusout", () => setTimeout(reportChromeEditableFocus, 0), true);
window.addEventListener("focus", reportChromeEditableFocus);
window.addEventListener("blur", () => api.setChromeEditableFocus(false));
reportChromeEditableFocus();
document.getElementById("accountsButton").addEventListener("click", () => run(accountsManager));
document.getElementById("minimizeWindow").addEventListener("click", () => api.minimizeWindow());
document.getElementById("maximizeWindow").addEventListener("click", () => api.toggleMaximizeWindow());
document.getElementById("closeWindow").addEventListener("click", () => api.closeWindow());
const maximizeButton = document.getElementById("maximizeWindow");
api.isWindowMaximized().then(renderWindowMaximizeState).catch(() => {});
api.onWindowMaximizeState(renderWindowMaximizeState);
document.getElementById("settingsButton").addEventListener("click", () => run(settingsManager));
let chromeCollapsed = false;
api.onStateChanged(nextState => {
  state = nextState;
  applyTheme();
  render();
  if (document.body.classList.contains("start-page-open")) renderStartPageTiles();
});
window.addEventListener("resize", requestViewBounds);
const browserAreaElement = document.getElementById("browserArea");
if (browserAreaElement && "ResizeObserver" in window) {
  new ResizeObserver(() => requestViewBounds()).observe(browserAreaElement);
}
(async () => {
  state = await api.getState();
  chromeCollapsed = false;
  startTileOrder = state.settings?.saveStartTilesPosition ? [...(state.settings?.startTileOrder || [])] : [];
  applyTheme();
  render();
  if (state.settings?.design === "legacy") {
    if (state.settings?.openStartPageOnStartup !== false) openStartPage().catch(() => {});
  } else run(openOrdinaryBrowser);
})();
const findUi = Object.fromEntries(["findBar", "findInput", "findCount", "findPrev", "findNext", "findClose"]
  .map(id => [id, document.getElementById(id)]));
let findTabId = null;
findUi.findInput.addEventListener("input", () => runFind());
findUi.findInput.addEventListener("keydown", event => {
  if (event.key === "Enter") runFind(!event.shiftKey, true);
  if (event.key === "Escape") closeFind();
});
findUi.findPrev.addEventListener("click", () => runFind(false, true));
findUi.findNext.addEventListener("click", () => runFind(true, true));
findUi.findClose.addEventListener("click", closeFind);
api.onFound(({ active, total }) => { findUi.findCount.textContent = `${active}/${total}`; });
api.onStateChanged(nextState => { if (nextState.activeTabId !== findTabId) closeFind(); });
api.onCommand(command => {
  if (command.externalUrl) return run(async () => {
    closeStartPage();
    let main = state.groups.find(item => item.type === "normal-browser");
    if (!main) { await openOrdinaryBrowser(); state = await api.getState(); main = state.groups.find(item => item.type === "normal-browser"); }
    await api.createTab({ groupId: main.id, url: command.externalUrl });
  });
  if (command.openUrl) return run(async () => {
    const { groupId, tabId, accountId, openUrl: url } = command;
    if (!tabId) return api.createTab({ groupId, url, ...(accountId ? { accountId } : {}) });
    await api.activateTab({ groupId, tabId });
    // Switch to the existing tab; load the address only if the tab has moved elsewhere.
    const tab = (await api.getState()).groups.find(item => item.id === groupId)?.tabs.find(item => item.id === tabId);
    if (tab && (tab.currentUrl || tab.url) !== url) return api.navigate({ tabId, url });
  });
  if (document.querySelector("[aria-modal=\"true\"]")) return;
  const group = state?.groups.find(item => item.id === state.activeGroupId);
  if (command === "tab-search") {
    openAllTabsOverview().then(() => document.querySelector(".overview-search")?.focus());
  } else if (command === "address") {
    const address = document.getElementById("address");
    address.focus(); address.select();
  } else if (command === "new-tab" && group) run(createTab);
  else if (command === "close-tab" && state?.activeTabId) {
    // Ordinary tabs are closed for good (Ctrl+Shift+T brings them back); session tabs are only unloaded.
    const ordinary = state.settings?.design !== "legacy" && group?.type === "normal-browser" && group === state.groups.find(item => item.type === "normal-browser");
    run(() => ordinary ? api.deleteTab({ tabId: state.activeTabId }) : api.closeTab({ tabId: state.activeTabId }));
  }
  else if (command === "find" && state?.activeTabId) {
    findTabId = state.activeTabId;
    findUi.findBar.hidden = false;
    findUi.findInput.focus(); findUi.findInput.select();
    if (findUi.findInput.value) runFind();
  }
});
const clock = document.getElementById("clock");
updateClock();
setInterval(updateClock, 1000);
document.getElementById("downloadsButton").addEventListener("click", () => run(() => showDownloadsPage()));
for (const kind of ["history"]) {
  document.getElementById(`${kind}Button`).addEventListener("click", () => run(() => api.showLibrary(kind)));
}
const zoomButton = document.getElementById("zoomButton");
const showZoom = percent => { zoomButton.textContent = percent === 100 ? "🔍" : `🔍${percent}%`; };
api.onZoom(showZoom);
api.onStateChanged(() => api.pageZoom("get").then(showZoom).catch(() => {}));
zoomButton.addEventListener("click", () => run(() => api.pageZoom("menu")));
const starButton = document.getElementById("bookmarksButton");
starButton.title = "Добавить или убрать закладку (Ctrl+D). Правая кнопка: список закладок";
starButton.addEventListener("click", () => run(async () => {
  if (!activeTab() || !els.appPage.hidden) return showToast("Сначала откройте страницу.");
  await api.bookmarks("toggle");
  await drawBarBookmarks();
  if (state.settings?.showBookmarksBar === false) showToast(starButton.textContent === "★" ? "Закладка добавлена." : "Закладка убрана.");
}));
starButton.addEventListener("contextmenu", event => { event.preventDefault(); api.libraryMenu("bookmarks"); });
const barBookmarks = Object.assign(document.createElement("div"), { className: "bar-bookmarks" });
document.querySelector(".group-row").append(barBookmarks);
let drawnBookmarks = "", draggedBookmark = null;
api.onStateChanged(() => drawBarBookmarks().catch(() => {}));
drawBarBookmarks().catch(() => {});
// Other pages reuse the same element and must not inherit the wallpaper.
new MutationObserver(() => { if (!els.appPage.classList.contains("start-page")) els.appPage.style.background = ""; })
  .observe(els.appPage, { attributes: true, attributeFilter: ["class"] });
const make = (tag, className, text = "") => Object.assign(document.createElement(tag), { className, textContent: text });
const sideStrip = make("nav", "side-strip");
const playerBar = make("div", "player-bar");
const track = make("span", "player-track");
const progress = make("input", "player-progress");
progress.type = "range";
progress.min = 0;
let seeking = false;
progress.addEventListener("input", () => { seeking = true; });
progress.addEventListener("change", () => api.player("seek", Number(progress.value)).then(drawPlayer).finally(() => { seeking = false; }));
const clockText = make("span", "player-time");
const playerButton = (text, action) => {
  const button = make("button", "nav-button", text);
  button.addEventListener("click", () => api.player(action).then(drawPlayer));
  return button;
};
const toggleButton = playerButton("⏸", "toggle");
const likeButton = playerButton("♡", "like");
playerBar.append(playerButton("⏮", "prev"), toggleButton, playerButton("⏭", "next"), track, progress, clockText, likeButton, playerButton("✕", "close"));
playerBar.hidden = true;
document.body.append(sideStrip, playerBar);
const minutes = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
let playerBusy = false;
setInterval(() => {
  if (playerBusy || document.hidden || (state?.settings?.playerEnabled === false && playerBar.hidden)) return;
  playerBusy = true;
  api.player("state").then(drawPlayer).catch(() => {}).finally(() => { playerBusy = false; });
}, 1000);
drawSideStrip().catch(() => {});
api.onStateChanged(next => document.body.classList.toggle("has-sidebar", next.settings?.sidebarEnabled !== false));
const QUOTES = ["Начать — уже половина дела.", "Лучше сделать сегодня, чем идеально никогда.", "Спешите медленно.", "Порядок во вкладках — порядок в голове."];
const batteryBadge = make("span", "clock battery");
document.getElementById("clock").before(batteryBadge);
setInterval(() => drawBattery().catch(() => {}), 30000);
let downloadsTimer = null;
// Address suggestions from bookmarks and history, refreshed when the field gets focus.
const suggestionList = Object.assign(document.createElement("datalist"), { id: "addressSuggestions" });
document.body.append(suggestionList);
els.address.setAttribute("list", suggestionList.id);
els.address.addEventListener("focus", async () => {
  const items = await api.suggestions();
  suggestionList.replaceChildren(...items.map(item => new Option(item.title || item.url, item.url)));
});
// The start page behaves like a tab: the header stays, a chip in the tab strip reopens or closes it.
let startTabKept = false;
const startChip = make("div", "start-chip");
startChip.hidden = true;
const startChipOpen = make("button", "", "⌂ Стартовая");
const startChipClose = make("button", "", "×");
startChipClose.title = "Закрыть стартовую страницу";
startChip.append(startChipOpen, startChipClose);
startChip.draggable = true;
startChip.addEventListener("dragstart", event => event.dataTransfer.setData("text/start-tab", "1"));
const startTab = () => { try { return JSON.parse(localStorage.getItem("start-tab")) || {}; } catch { return {}; } };
const saveStartTab = patch => { try { localStorage.setItem("start-tab", JSON.stringify({ ...startTab(), ...patch })); } catch {} };
function placeStartTab(root = els.tabs) {
  const { before, open } = startTab();
  startChip.hidden = !open;
  const target = before && root.querySelector(`[data-tab-id="${CSS.escape(before)}"]`);
  if (target) { if (target.previousElementSibling !== startChip) target.before(startChip); }
  else if (root.lastElementChild !== startChip) root.append(startChip);
}
els.tabs.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("text/start-tab")) event.preventDefault(); }, true);
els.tabs.addEventListener("drop", event => {
  if (!event.dataTransfer.types.includes("text/start-tab")) return;
  event.preventDefault(); event.stopPropagation();
  saveStartTab({ before: event.target.closest("[data-tab-id]")?.dataset.tabId || null });
  render();
}, true);
placeStartTab();
startChipOpen.addEventListener("click", () => { if (!document.body.classList.contains("start-page-open")) run(openStartPage); });
startChipClose.addEventListener("click", () => { saveStartTab({ open: false }); startChip.hidden = true; startTabKept = false; if (document.body.classList.contains("start-page-open")) closeStartPage(); });
document.querySelector(".app-header").addEventListener("click", event => {
  if (document.body.classList.contains("start-page-open") && !event.target.closest(".start-chip")) closeStartPage();
}, true);
let widgetResizeFrame = 0;
let lastWidgetAreaSize = "";
addEventListener("resize", () => {
  placeStartPage();
  if (widgetResizeFrame) cancelAnimationFrame(widgetResizeFrame);
  widgetResizeFrame = requestAnimationFrame(() => {
    widgetResizeFrame = 0;
    const grid = els.appPage.querySelector(".widgets");
    if (!grid) return;
    const size = `${grid.clientWidth}x${grid.clientHeight}`;
    if (size === lastWidgetAreaSize) return;
    lastWidgetAreaSize = size;
    // Keep each card where the user placed it. Repositioning/overlap solving
    // is only for first render; resize merely clamps the old coordinates.
    for (const widget of grid.querySelectorAll(".widget")) widget.reposition?.({ preserve: true });
  });
});
// Where each group sits in the strip: id of the ordinary tab it stands before.
const stripPositions = () => { try { return JSON.parse(localStorage.getItem("strip-positions")) || {}; } catch { return {}; } };
const stripObserver = new MutationObserver(() => {
  stripObserver.disconnect();
  placeStripGroups();
  stripObserver.observe(els.tabs, { childList: true });
});
stripObserver.observe(els.tabs, { childList: true });
els.tabs.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("text/strip-group")) event.preventDefault(); }, true);
els.tabs.addEventListener("drop", event => {
  const groupId = event.dataTransfer.getData("text/strip-group");
  if (!groupId) return;
  event.preventDefault(); event.stopPropagation();
  const positions = stripPositions();
  const target = event.target.closest("[data-tab-id]");
  const main = state.groups.find(group => group.type === "normal-browser");
  if (target && target.dataset.owner === main?.id) positions[groupId] = target.dataset.tabId; else delete positions[groupId];
  try { localStorage.setItem("strip-positions", JSON.stringify(positions)); } catch {}
  render();
}, true);
const handleLayer = make("div", "resize-handles");
document.body.append(handleLayer);
api.onHandles(list => {
  if (handleLayer.querySelector(".dragging")) return;
  handleLayer.replaceChildren(...list.map(item => {
    const node = make("div", "resize-handle");
    Object.assign(node.style, { left: `${item.x}px`, top: `${item.y}px`, height: `${item.height}px` });
    node.addEventListener("pointerdown", event => { node.setPointerCapture(event.pointerId); node.classList.add("dragging"); });
    node.addEventListener("pointermove", event => {
      if (!node.classList.contains("dragging")) return;
      node.style.left = `${event.clientX - 3}px`;
      const pending = node.pendingX !== undefined;
      node.pendingX = event.clientX;
      if (!pending) requestAnimationFrame(() => { api.resizeLayout(item.kind, node.pendingX); node.pendingX = undefined; });
    });
    node.addEventListener("lostpointercapture", () => { node.classList.remove("dragging"); api.resizeLayout("save"); });
    return node;
  }));
});
api.resizeLayout();
// Ask for links passed on the command line once the state has loaded.
setTimeout(() => api.linksReady(), 1500);
const addressIcon = make("img", "address-icon");
addressIcon.alt = "";
addressIcon.hidden = true;
els.address.before(addressIcon);
let iconTab = null;

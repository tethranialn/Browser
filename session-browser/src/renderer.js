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
  "резервное копирование": "backup", "экспорт данных": "export data", "импорт данных": "import data",
  "очистка данных": "data cleanup", "очистить кэш": "clear cache", "очистить данные сайтов": "clear website data",
  "о браузере": "about", "менеджер аккаунтов": "account manager", "сохранённые аккаунты": "saved accounts",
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
  "версия 0.25.0": "version 0.25.0", "автор: tethranialn": "author: tethranialn",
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
  "{session::browser}\nверсия 0.25.0\nавтор: tethranialn\n\nсоздано с использованием искусственного интеллекта": "{session::browser}\nversion 0.25.0\nauthor: tethranialn\n\ncreated with the help of artificial intelligence",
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
function translateDom(root = document) {
  const dictionary = state.settings?.language === "en" ? en : ru;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) { const key = node.nodeValue.trim().toLowerCase(); if (dictionary[key]) node.nodeValue = node.nodeValue.replace(node.nodeValue.trim(), dictionary[key]); }
  root.querySelectorAll?.("[title], [placeholder], [aria-label]").forEach(el => {
    for (const attr of ["title", "placeholder", "aria-label"]) { const key = el.getAttribute(attr)?.trim().toLowerCase(); if (key && dictionary[key]) el.setAttribute(attr, dictionary[key]); }
  });
}

function activeGroup() {
  return state.groups.find(group => group.id === state.activeGroupId) || null;
}
function activeTab() {
  for (const group of state.groups) {
    const tab = group.tabs.find(item => item.id === state.activeTabId);
    if (tab) return tab;
  }
  return null;
}
function showToast(message) {
  const dictionary = state.settings?.language === "en" ? en : ru;
  const normalized = String(message || "").trim().toLocaleLowerCase();
  els.toast.textContent = dictionary[normalized] || normalized;
  els.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("visible"), 2600);
}
async function run(action) {
  try { await action(); }
  catch (error) { showToast(error.message || "Произошла ошибка."); }
}

const searchOptions = [["google","Google"],["yandex","Яндекс"],["duckduckgo","DuckDuckGo"],["bing","Bing"]].map(([value, label]) => ({ value, label }));
const expandedGroups = new Set();
let lastActiveGroupId = null;

function render() {
  els.groups.replaceChildren();
  els.tabs.replaceChildren();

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
    els.groups.append(chip);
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
          if (current.tabs.length) await api.activateGroup({ groupId: current.id });
          render();
        } else {
          expandedGroups.delete(current.id);
          if (current.id === state.activeGroupId) await openOrdinaryBrowser();
          render();
        }
      }));
      label.addEventListener("contextmenu", event => { event.preventDefault(); api.groupContextMenu({ groupId: current.id, place: "strip" }); });
      els.tabs.append(label);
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
      remove.addEventListener("click", event => { event.stopPropagation(); run(() => deleteTabFromGroup(tab, current)); });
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
        if (fromId && fromId !== tab.id) reorderTabs(group, fromId, tab.id);
      });
      if (grouped) { chip.classList.add("grouped-tab"); chip.style.setProperty("--group-color", current.color || "#64748b"); }
      els.tabs.append(chip);
    });
  });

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
  requestAnimationFrame(() => {
    els.groups.querySelector(".group-chip.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    els.tabs.querySelector(".tab-chip.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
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


let pageDialogSequence = 0;
let activePageDialog = null;
let modalDialogSequence = 0;
let activeModalDialog = null;

async function renderPageDialog(payload) {
  if (activePageDialog) await activePageDialog.finish(null);
  return new Promise(resolve => {
    const id = payload.id || `renderer-dialog-${++pageDialogSequence}`;
    const spec = payload.spec || {};
    const page = els.appPage;
    page.replaceChildren();
    page.hidden = true;
    page.className = `app-page${spec.pageClass ? ` ${spec.pageClass}` : ""}`;

    const header = document.createElement("header");
    header.className = "app-page-header";
    const back = document.createElement("button");
    back.className = "app-page-back";
    back.type = "button";
    back.textContent = "←";
    back.title = "назад";
    const heading = document.createElement("h1");
    heading.textContent = spec.title || "";
    header.append(back, heading);
    page.append(header);

    const content = document.createElement("div");
    content.className = "app-page-content";
    if (spec.message) {
      const message = document.createElement("p");
      message.className = "app-page-message";
      message.textContent = spec.message;
      content.append(message);
    }
    const controls = {};
    let removeKeyListener = () => {};

    function addField(field, parent) {
      if (field.type === "section") {
        const h = document.createElement("h2"); h.className = "app-page-section-title"; h.textContent = field.label || ""; parent.append(h); return;
      }
      const label = document.createElement("label"); label.className = "app-page-field";
      const caption = document.createElement("span"); caption.textContent = field.label || field.name || "поле"; label.append(caption);
      let input;
      if (field.type === "select") {
        input = document.createElement("select");
        for (const option of field.options || []) { const opt = document.createElement("option"); opt.value = option.value; opt.textContent = String(option.label ?? option.value ?? "").toLocaleLowerCase(); input.append(opt); }
        input.value = field.value ?? (field.options?.[0]?.value || "");
        [...input.options].forEach(option => {
          const source = (field.options || []).find(item => String(item.value) === option.value);
          if (source?.color) option.style.color = source.color;
        });
      } else {
        input = document.createElement("input");
        input.type = ["email", "password", "url", "text", "color", "number", "checkbox"].includes(field.type) ? field.type : "text";
        if (input.type === "checkbox") {
          input.checked = Boolean(field.value);
          input.className = "dialog-checkbox";
          label.classList.add("checkbox-field");
        } else {
          input.value = field.value ?? (input.type === "color" ? "#64748b" : "");
          input.placeholder = field.placeholder || "";
          input.maxLength = field.maxLength || 500;
          input.autocomplete = field.type === "password" ? "new-password" : "off";
          if (field.min !== undefined) input.min = String(field.min);
          if (field.max !== undefined) input.max = String(field.max);
          input.required = Boolean(field.required);
        }
      }
      if (field.type === "color") {
        const colorRow = document.createElement("div"); colorRow.className = "color-input-row";
        const hexInput = document.createElement("input"); hexInput.type = "text"; hexInput.className = "color-hex-input";
        hexInput.value = input.value; hexInput.placeholder = "#RRGGBB"; hexInput.maxLength = 7; hexInput.spellcheck = false;
        hexInput.setAttribute("aria-label", "HEX цвет");
        hexInput.addEventListener("input", () => {
          const value = hexInput.value.trim();
          if (/^#[0-9a-f]{6}$/i.test(value)) input.value = value;
        });
        input.addEventListener("input", () => { hexInput.value = input.value; });
        colorRow.append(input, hexInput);
        const palette = document.createElement("div"); palette.className = "color-swatches";
        for (const color of ["#64748b", "#e74c3c", "#e67e22", "#f1c40f", "#2ecc71", "#16a085", "#3498db", "#5865d8", "#8e44ad", "#e84393"]) {
          const swatch = document.createElement("button"); swatch.type = "button"; swatch.className = "color-swatch"; swatch.style.background = color; swatch.title = color;
          swatch.addEventListener("click", () => { input.value = color; input.dispatchEvent(new Event("input", { bubbles: true })); });
          palette.append(swatch);
        }
        label.append(colorRow, palette);
      } else if (field.type === "password") {
        const wrap = document.createElement("span"); wrap.className = "password-input-wrap";
        const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "password-toggle";
        toggle.textContent = "◉"; toggle.title = "Показать пароль"; toggle.setAttribute("aria-label", "Показать пароль");
        toggle.addEventListener("click", () => {
          const show = input.type === "password";
          input.type = show ? "text" : "password";
          toggle.textContent = show ? "◎" : "◉";
          toggle.title = show ? "Скрыть пароль" : "Показать пароль";
          toggle.setAttribute("aria-label", toggle.title);
        });
        wrap.append(input, toggle); label.append(wrap);
      } else if (field.type !== "color") label.append(input);
      parent.append(label); if (field.name) controls[field.name] = input;
    }
    function collect() { const values = {}; for (const [name, input] of Object.entries(controls)) values[name] = input.type === "checkbox" ? input.checked : (input.type === "password" ? input.value : input.value.trim()); return values; }
    function finish(value) {
      if (!activePageDialog || activePageDialog.id !== id) return;
      removeKeyListener();
      activePageDialog = null;
      page.hidden = true;
      page.replaceChildren();
      document.body.classList.remove("internal-page-open", "group-settings-open", "start-page-open");
      page.style.inset = ""; startChip.classList.remove("active");
      return api.setViewVisible(true).catch(() => false).finally(() => resolve(value));
    }
    function makeButton(button, parent) {
      const element = document.createElement("button"); element.type = "button"; element.className = "app-page-button";
      if (button.primary) element.classList.add("primary"); if (button.danger) element.classList.add("danger"); if (button.link) element.classList.add("link");
      if (button.fullWidth) element.classList.add("full-width"); element.textContent = button.label || "ок";
      if (button.enabledWhen === "account-selected") element.disabled = !controls.accountId?.value;
      if (button.enabledWhen === "account-selected") controls.accountId?.addEventListener("change", () => { element.disabled = !controls.accountId.value; });
      element.addEventListener("click", () => {
        if (button.value === null) return finish(null);
        if (button.value === "submit") {
          const invalid = Object.values(controls).find(input => !input.reportValidity()); if (invalid) return;
          return finish(collect());
        }
        const values = collect();
        finish(Object.keys(values).length ? { action: button.value, values } : button.value);
      });
      parent.append(element);
    }

    if (Array.isArray(spec.sections) && spec.sections.length) {
      const sectionCards = [];
      const list = spec.title === "Настройки браузера" ? groupSettingsSections(spec.sections) : spec.sections;
      for (const section of list) {
        const card = document.createElement("section"); card.className = `app-page-section${section.className ? ` ${section.className}` : ""}`;
        if (section.title) { const h = document.createElement("h2"); h.className = "app-page-section-title"; h.textContent = section.title; card.append(h); }
        for (const part of section.parts || [section]) {
          if (section.parts?.length > 1) card.append(make("h3", "settings-subtitle", part.title));
          for (const field of part.fields || []) addField(field, card);
          if (part.buttons?.length) { const row = document.createElement("div"); row.className = `app-page-actions${part.layout === "vertical" ? " vertical" : ""}`; part.buttons.forEach(button => makeButton(button, row)); card.append(row); }
        }
        sectionCards.push(card);
      }
      if (spec.sidebarNavigation) {
        content.classList.add("settings-layout");
        const nav = document.createElement("nav"); nav.className = "settings-category-nav"; nav.setAttribute("aria-label", "Категории настроек");
        const panels = document.createElement("div"); panels.className = "settings-category-panels";
        sectionCards.forEach((card, index) => {
          const label = list[index].title || `Раздел ${index + 1}`;
          const button = document.createElement("button"); button.type = "button"; button.className = `settings-category-button${index === 0 ? " active" : ""}`; button.textContent = label;
          button.addEventListener("click", () => {
            sectionCards.forEach((item, itemIndex) => { item.hidden = itemIndex !== index; });
            nav.querySelectorAll("button").forEach(item => item.classList.toggle("active", item === button));
          });
          nav.append(button); card.hidden = index !== 0; panels.append(card);
        });
        const pinnedActions = sectionCards[0]?.querySelector(":scope > .app-page-actions");
        if (pinnedActions) { pinnedActions.classList.add("settings-save-actions"); content.append(pinnedActions); }
        content.append(nav, panels);
      } else sectionCards.forEach(card => content.append(card));
    } else {
      const fields = spec.fields || [];
      if (fields.length) {
        const card = document.createElement("section"); card.className = "app-page-section";
        for (const field of fields) addField(field, card);
        content.append(card);
      }
      if (spec.buttons?.length) {
        const row = document.createElement("div"); row.className = "app-page-actions";
        spec.buttons.forEach(button => makeButton(button, row));
        content.append(row);
      }
    }
    page.append(content);
    translateDom(page);
    back.addEventListener("click", () => finish(null));
    const onKey = event => { if (event.key === "Escape") finish(null); };
    window.addEventListener("keydown", onKey);
    removeKeyListener = () => window.removeEventListener("keydown", onKey);
    activePageDialog = { id, finish };
    document.body.classList.add("internal-page-open");
    if (spec.hideGroups) document.body.classList.add("group-settings-open");
    api.setViewVisible(false).then(hidden => {
      if (activePageDialog?.id !== id) return;
      if (!hidden) {
        showToast("не удалось открыть внутреннюю страницу.");
        finish(null);
        return;
      }
      page.hidden = false;
      const first = Object.values(controls)[0];
      first?.focus();
    }).catch(() => {
      if (activePageDialog?.id !== id) return;
      showToast("не удалось открыть внутреннюю страницу.");
      finish(null);
    });
  });
}

async function showDialog(spec) {
  return renderPageDialog({ id: `renderer-dialog-${++pageDialogSequence}`, spec }, false);
}

async function renderModalDialog(payload, external = false) {
  if (activeModalDialog) await activeModalDialog.finish(null);
  return new Promise(resolve => {
    const id = payload.id || `modal-${++modalDialogSequence}`;
    const spec = payload.spec || {};
    const restoreWebView = !activePageDialog && els.appPage.hidden;
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    overlay.setAttribute("role", "presentation");

    const dialog = document.createElement("section");
    dialog.className = "app-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    if (spec.title) {
      const heading = document.createElement("h2");
      heading.textContent = String(spec.title).toLocaleLowerCase();
      dialog.append(heading);
    }
    if (spec.message) {
      const message = document.createElement("p");
      message.className = "dialog-message";
      message.textContent = spec.message;
      dialog.append(message);
    }

    const controls = {};
    for (const field of spec.fields || []) {
      if (field.type === "heading") {
        const heading = document.createElement("div");
        heading.className = "dialog-section-heading";
        heading.textContent = String(field.label || "");
        dialog.append(heading);
        continue;
      }
      const label = document.createElement("label");
      label.className = "dialog-field";
      const caption = document.createElement("span");
      caption.textContent = String(field.label || field.name || "поле").toLocaleLowerCase();
      label.append(caption);
      let input;
      if (field.type === "select") {
        input = document.createElement("select");
        for (const option of field.options || []) {
          const item = document.createElement("option");
          item.value = option.value;
          item.textContent = String(option.label ?? option.value ?? "").toLocaleLowerCase();
          input.append(item);
        }
        input.value = field.value ?? (field.options?.[0]?.value || "");
        [...input.options].forEach(option => {
          const source = (field.options || []).find(item => String(item.value) === option.value);
          if (source?.color) option.style.color = source.color;
        });
      } else {
        input = document.createElement("input");
        input.type = ["email", "password", "url", "text", "checkbox", "number"].includes(field.type) ? field.type : "text";
        if (input.type === "checkbox") {
          input.checked = Boolean(field.value);
          label.classList.add("checkbox-field");
        } else {
          input.value = field.value ?? "";
          input.placeholder = String(field.placeholder || "").toLocaleLowerCase();
          input.maxLength = field.maxLength || 500;
          input.autocomplete = field.type === "password" ? "new-password" : "off";
          if (field.min !== undefined) input.min = String(field.min);
          if (field.max !== undefined) input.max = String(field.max);
          input.required = Boolean(field.required);
        }
      }
      label.append(input);
      dialog.append(label);
      if (field.name) controls[field.name] = input;
    }

    const collect = () => Object.fromEntries(Object.entries(controls).map(([name, input]) => [
      name, input.type === "checkbox" ? input.checked : (input.type === "password" ? input.value : input.value.trim())
    ]));
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const buttons = spec.buttons || [{ label: "ок", value: true, primary: true }];
    let removeKeyListener = () => {};

    function finish(value) {
      if (!activeModalDialog || activeModalDialog.id !== id) return;
      removeKeyListener();
      activeModalDialog = null;
      overlay.remove();
      return api.setViewVisible(restoreWebView).catch(() => false).finally(() => {
        if (external) api.submitModalDialog({ id, value });
        else resolve(value);
      });
    }

    for (const button of buttons) {
      const element = document.createElement("button");
      element.type = "button";
      element.className = "dialog-button";
      if (button.primary) element.classList.add("primary");
      if (button.danger) element.classList.add("danger");
      element.textContent = String(button.label || "ок").toLocaleLowerCase();
      element.addEventListener("click", () => {
        if (button.value === "submit") {
          for (const control of Object.values(controls)) {
            if (!control.reportValidity()) return;
          }
          return finish(collect());
        }
        if (button.value === null || typeof button.value === "boolean" || typeof button.value === "string") {
          return finish(button.value);
        }
        finish({ action: button.value, values: collect() });
      });
      actions.append(element);
    }
    dialog.append(actions);
    translateDom(dialog);
    overlay.append(dialog);
    overlay.addEventListener("pointerdown", event => {
      if (event.target === overlay) finish(null);
    });
    const onKey = event => {
      if (event.key === "Escape") finish(null);
      if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.target.multiline) {
        const submit = buttons.find(button => button.value === "submit");
        if (submit) {
          event.preventDefault();
          const primary = [...actions.children].find((item, index) => buttons[index] === submit);
          primary?.click();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    removeKeyListener = () => window.removeEventListener("keydown", onKey);
    activeModalDialog = { id, finish };

    // Do not display the overlay until the native WebContentsView has been
    // removed; native child views ignore CSS z-index and otherwise cover it.
    api.setViewVisible(false).then(hidden => {
      if (activeModalDialog?.id !== id) return;
      if (!hidden) {
        showToast("не удалось открыть диалог.");
        finish(null);
        return;
      }
      document.body.append(overlay);
      const first = Object.values(controls)[0];
      if (first) first.focus();
      else actions.querySelector("button")?.focus();
    }).catch(() => {
      if (activeModalDialog?.id !== id) return;
      showToast("не удалось открыть диалог.");
      finish(null);
    });
  });
}

async function showModalDialog(spec) {
  return renderModalDialog({ id: `renderer-modal-${++modalDialogSequence}`, spec }, false);
}

api.onModalDialog(payload => { renderModalDialog(payload, true); });
api.onToast(message => showToast(message));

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

async function askConfirm(title, message, danger = false) {
  return (await showModalDialog({
    title,
    message,
    buttons: [
      { label: "Отмена", value: false },
      { label: danger ? "Удалить" : "Подтвердить", value: true, primary: true, danger }
    ]
  })) === true;
}

const GROUP_PERMISSIONS = [["media-video", "Камера"], ["media-audio", "Микрофон"], ["geolocation", "Местоположение"],
  ["notifications", "Уведомления"], ["clipboard-read", "Чтение буфера обмена"]];

async function groupMenu(group) {
  const result = await showDialog({
    title: `Настройки группы: ${group.name}`,
    hideGroups: true,
    fields: [
      { name: "name", label: "Название", value: group.name },
      ...(group.type === "normal-browser" ? [] : [{ name: "url", label: "Сайт группы", value: group.url, required: true }]),
      { name: "homeUrl", label: "Домашняя страница", value: group.homeUrl || "" },
      { name: "confirmTabDeletion", label: "Подтверждать удаление вкладок", type: "checkbox", value: group.confirmTabDeletion !== false },
      ...GROUP_PERMISSIONS.map(([name, label]) => ({ name: `perm_${name}`, label: `Разрешения группы · ${label}`, type: "select",
        value: group.permissionDefaults?.[name] || "ask",
        options: [{ value: "ask", label: "Как в настройках браузера" }, { value: "allow", label: "Разрешить" }, { value: "deny", label: "Запретить" }] }))
    ],
    buttons: [
      { label: "Сохранить настройки группы", value: "submit", primary: true },
      { label: "Переименовать группу", value: "rename" },
      { label: "Изменить цвет группы", value: "color" },
      { label: "Закрыть все вкладки", value: "close" },
      { label: "Удалить все вкладки", value: "delete-tabs", danger: true },
      { label: "Удалить группу", value: "delete", danger: true }
    ]
  });
  if (!result) return;
  const action = typeof result === "string" ? result : result.action;
  const values = typeof result === "object" ? (result.values || result) : {};
  if (values.name && values.name !== group.name) await api.renameGroup({ groupId: group.id, name: values.name });
  if (values.homeUrl !== undefined && (values.homeUrl !== (group.homeUrl || "") || (values.url ?? group.url) !== group.url)) {
    await api.updateGroupSettings({ groupId: group.id, url: values.url, homeUrl: values.homeUrl });
  }
  if (typeof values.confirmTabDeletion === "boolean" && values.confirmTabDeletion !== (group.confirmTabDeletion !== false)) {
    await api.updateGroupSettings({ groupId: group.id, confirmTabDeletion: values.confirmTabDeletion });
    group.confirmTabDeletion = values.confirmTabDeletion;
  }
  if (values[`perm_${GROUP_PERMISSIONS[0][0]}`]) {
    const permissionDefaults = Object.fromEntries(GROUP_PERMISSIONS.map(([name]) => [name, values[`perm_${name}`]]));
    await api.updateGroupSettings({ groupId: group.id, permissionDefaults });
  }
  if (!action) { showToast("Настройки группы сохранены."); return; }
  if (action === "rename") {
    const name = await askText("Переименовать группу", "Название группы", group.name);
    if (name) await api.renameGroup({ groupId: group.id, name });
  } else if (action === "color") {
    const colorResult = await showDialog({ title: "Цвет группы", fields: [{ name: "color", label: "Цвет (HEX)", type: "color", value: group.color || "#64748b" }], buttons: [{ label: "Отмена", value: null }, { label: "Сохранить", value: "submit", primary: true }] });
    if (colorResult) await api.setGroupColor({ groupId: group.id, color: colorResult.color });
  } else if (action === "close") {
    await api.closeAllGroupTabs({ groupId: group.id });
  } else if (action === "delete-tabs") {
    if (await askConfirm("Удалить все вкладки?", `Все вкладки группы «${group.name}» и их локальные сессии будут удалены. Сама группа и сохранённые аккаунты останутся.`, true)) {
      await api.deleteAllGroupTabs({ groupId: group.id });
    }
  } else if (action === "delete") {
    if (await askConfirm("Удалить группу?", `Группа «${group.name}», все её вкладки и локальные Chromium-сессии будут удалены. Сохранённые аккаунты останутся.`, true)) {
      await api.deleteGroup({ groupId: group.id });
    }
  }
}

async function showGettingStarted() {
  const english = state.settings?.language === "en";
  await showDialog({ title: english ? "How to get started" : "Как начать работу?", message: english
    ? "1. Regular tabs share one sign-in. In a site group every tab has its own account.\n2. Right-click a tab or group for its settings and actions.\n3. The start page has search, tiles and widgets: right-click to add tiles, drag to arrange.\n4. Colors, fonts, buttons and effects are in Settings.\n5. Right-click a page with video to open it in a floating window.\n6. Make encrypted backups to move your data.\n\nCtrl+1…9 switches tabs, Ctrl+Shift+1…9 switches groups."
    : "1. В обычных вкладках вход общий. В группе сайта у каждой вкладки свой аккаунт.\n2. Настройки и действия вкладки или группы открываются правой кнопкой.\n3. На стартовой странице есть поиск, плитки и виджеты: плитки добавляются правой кнопкой, всё перетаскивается мышью.\n4. Цвета, шрифт, кнопки и эффекты меняются в настройках.\n5. Видео открывается в плавающем окне через правую кнопку по странице.\n6. Для переноса данных делайте зашифрованные резервные копии.\n\nCtrl+1…9 — вкладки, Ctrl+Shift+1…9 — группы.",
    buttons: [{ label: english ? "Close" : "Закрыть", value: "ok", primary: true }] });
}

async function createGroup() {
  const type = await showDialog({
    title: "Создать группу",
    message: "Выбери тип нового пространства.",
    buttons: [
      { label: "Обычная группа сайта", value: "isolated", primary: true },
      { label: "Обычный браузер", value: "normal-browser" },
      { label: "Отмена", value: null }
    ]
  });
  if (type === "isolated") return createIsolatedGroup();
  if (type === "normal-browser") return createNormalBrowserGroup();
}

async function createIsolatedGroup() {
  const result = await showDialog({
    title: "Новая группа сайтов",
    message: "Обычная группа изолирует каждую вкладку от остальных. Для отдельного пространства с общими cookies и авторизацией используйте «Создать обычный браузер».",
    fields: [
      { name: "url", label: "Сайт группы", value: "", placeholder: "https://сайт.example", required: true },
      { name: "name", label: "Название", value: "", placeholder: "Например, Работа" },
      { name: "homeUrl", label: "Домашняя страница (необязательно)", value: "", placeholder: "По умолчанию сайт группы" }
    ],
    buttons: [
      { label: "Отмена", value: null },
      { label: "Создать группу", value: "submit", primary: true }
    ]
  });
  if (!result || !result.url) return;
  state = await api.createGroup({ url: result.url, name: result.name || "", homeUrl: result.homeUrl || result.url, normalBrowser: false, confirmTabDeletion: true });
}

async function createNormalBrowserGroup() {
  const accountOptions = [
    { value: "", label: "Без привязки к аккаунту" },
    ...(state.accounts || []).map(item => ({ value: item.id, label: item.email, color: item.color }))
  ];
  const result = await showDialog({
    title: "Создать обычный браузер",
    message: "Все обычные вкладки этой группы используют одну общую Chromium-сессию. Другие браузерные группы и изолированные группы останутся отдельными. Адрес домашней страницы необязателен: без него используется выбранный поисковик. При включённой отметке первая вкладка откроет стартовую страницу браузера; если отметку снять, откроется указанный адрес или пустая вкладка.",
    fields: [
      { name: "name", label: "Название браузера", value: "", placeholder: "Например, Личный браузер" },
      { name: "searchEngine", label: "Поисковая система", type: "select", value: "google", options: [
        { value: "google", label: "Google" }, { value: "duckduckgo", label: "DuckDuckGo" }, { value: "bing", label: "Bing" }
      ] },
      { name: "homeUrl", label: "Домашняя страница (необязательно)", value: "", placeholder: "Оставьте пустым, чтобы использовать поисковик" },
      { name: "accountId", label: "Аккаунт браузера (необязательно)", type: "select", value: "", options: accountOptions },
      { name: "firstTabUseBrowserStartPage", label: "Открывать стартовую страницу браузера в первой вкладке", type: "checkbox", value: true }
    ],
    buttons: [
      { label: "Отмена", value: null },
      { label: "Создать браузер", value: "submit", primary: true }
    ]
  });
  if (!result) return;
  state = await api.createGroup({
    normalBrowser: true,
    name: result.name || "",
    searchEngine: result.searchEngine || "google",
    homeUrl: result.homeUrl || "",
    accountId: result.accountId || null,
    firstTabUseBrowserStartPage: result.firstTabUseBrowserStartPage === true,
    confirmTabDeletion: true
  });
}

async function createAccount() {
  const result = await showDialog({
    title: "Новый аккаунт",
    message: "Аккаунт хранится отдельно от сайтов. Пароль шифруется защищённым хранилищем Windows.",
    fields: [
      { name: "email", label: "Почта", type: "email", placeholder: "name@example.com" },
      { name: "password", label: "Пароль", type: "password", placeholder: "Пароль аккаунта" },
      { name: "color", label: "Цвет аккаунта", type: "color", value: "#64748b" }
    ],
    buttons: [
      { label: "Отмена", value: null },
      { label: "Сохранить аккаунт", value: "submit", primary: true }
    ]
  });
  if (!result) return null;
  const account = await api.createAccount(result);
  state = await api.getState();
  applyTheme();
  render();
  showToast("Аккаунт сохранён.");
  return account;
}

async function accountsManager() {
  while (true) {
    const list = state.accounts || [];
    const options = [
      { value: "", label: list.length ? "Выбери аккаунт" : "Аккаунтов пока нет" },
      ...list.map(item => ({ value: item.id, label: item.email, color: item.color }))
    ];
    const action = await showDialog({
      title: "Менеджер аккаунтов",
      message: "Здесь хранятся только почта и пароль. Привязки к сайтам нет.",
      sections: [
        { title: "Сохранённые аккаунты", fields: [{ name: "accountId", label: "Выбор аккаунта", type: "select", options, value: "" }] },
        { title: "Действия", layout: "vertical", buttons: [
          { label: "Добавить аккаунт", value: "add", primary: true, fullWidth: true },
          { label: "Изменить выбранный аккаунт", value: "edit", enabledWhen: "account-selected", fullWidth: true },
          { label: "Удалить выбранный аккаунт", value: "delete", danger: true, enabledWhen: "account-selected", fullWidth: true }
        ] }
      ]
    });
    if (!action) return;
    const command = typeof action === "string" ? action : action.action;
    if (command === "add") {
      await createAccount();
      continue;
    }
    const selected = typeof action === "object" ? action.values?.accountId : "";
    if (!selected) continue;
    const account = list.find(item => item.id === selected);
    if (!account) continue;
    if (command === "edit") {
      const result = await showDialog({
        title: "Изменить аккаунт",
        message: "Оставь поле пароля пустым, чтобы не менять сохранённый пароль.",
        fields: [
          { name: "email", label: "Почта", type: "email", value: account.email },
          { name: "password", label: "Новый пароль", type: "password", placeholder: "Без изменений" },
          { name: "color", label: "Цвет аккаунта", type: "color", value: account.color || "#64748b" }
        ],
        buttons: [{ label: "Сохранить", value: "submit", primary: true }]
      });
      if (result) await api.updateAccount({ accountId: account.id, ...result });
    } else if (command === "delete") {
      if (await askConfirm("Удалить аккаунт?", `Удалить ${account.email}? Вкладки останутся, но потеряют привязку к этим учётным данным.`, true)) {
        await api.deleteAccount({ accountId: account.id });
      }
    }
    state = await api.getState();
    render();
  }
}

async function deleteTabFromGroup(tab, group) {
  const ordinary = state.settings?.design !== "legacy" && group === state.groups.find(item => item.type === "normal-browser");
  if (!ordinary && tabBehavior.requiresTabDeletionConfirmation(group)) {
    const confirmed = await askConfirm("Удалить вкладку?", `Будут удалены вкладка «${tab.name}» и её локальные данные авторизации.`, true);
    if (!confirmed) return;
  }
  await api.deleteTab({ tabId: tab.id });
}

async function tabSettings(tab, group) {
  const options = [
    { value: "", label: "Без аккаунта" },
    ...(state.accounts || []).map(item => ({ value: item.id, label: item.email, color: item.color }))
  ];
  const fields = [
    { name: "name", label: "Название вкладки", value: tab.name },
    ...(!tab.anonymous && group.type !== "normal-browser" ? [{ name: "accountId", label: "Аккаунт", type: "select", options, value: tab.accountId || "" }] : []),
    ...(!tab.accountId ? [{ name: "color", label: "Цвет вкладки", type: "color", value: tab.color || "#64748b" }] : [])
  ];
  const result = await showDialog({
    title: "Настройки вкладки",
    fields,
    buttons: [{ label: "Отмена", value: null }, { label: "Сохранить", value: "submit", primary: true }]
  });
  if (result) await api.updateTabSettings({ tabId: tab.id, ...result });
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

let startTileOrder = [];
let startPageClockTimer = null;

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

// Resizable side rail. The width is previewed live and persisted once on release.
const panelResizeHandle = document.getElementById("panelResizeHandle");
let panelResizeState = null;
function clampPanelWidth(value) {
  return Math.max(170, Math.min(360, Math.round(value), Math.round(window.innerWidth * 0.45)));
}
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
    title: "Добавить плитку",
    buttons: [
      { label: "Добавить группу", value: "group", primary: true },
      { label: "Добавить вкладку", value: "tab" },
      { label: "Отмена", value: null }
    ]
  });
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

async function openAllTabsOverview() {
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
  document.body.classList.add("internal-page-open", "start-page-open");
  back.addEventListener("click", () => openStartPage());
  const hidden = await api.setViewVisible(false).catch(() => false);
  if (!hidden) { closeStartPage(); showToast("Не удалось открыть обзор вкладок."); return; }
  updateClock(); startPageClockTimer = setInterval(updateClock, 1000);
  renderStartPageTiles(); translateDom(page); applyPanelLayout(); search.focus();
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
  overviewButton.addEventListener("click", () => { closeStartPage(); openAllTabsOverview(); });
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
  startChip.hidden = false;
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

function requestViewBounds() {
  const area = document.getElementById("browserArea");
  if (!area) return;
  // Native WebContentsView bounds are calculated in the main process
  // to avoid DPI scaling and DOM/native coordinate mismatches.
  const panelWidth = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--session-panel-width"));
  api.setViewBounds(Number.isFinite(panelWidth) ? { panelWidth } : {});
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

async function groupCommand(action, groupId) {
  const group = state.groups.find(item => item.id === groupId);
  if (!group) return;
  if (action === "add") return addSessionTab(groupId);
  if (action === "settings") return groupMenu(group);
  if (action === "rename") {
    const name = await askText("Переименовать группу", "Название группы", group.name);
    if (name) await api.renameGroup({ groupId, name });
  } else if (action.startsWith("color#")) await api.setGroupColor({ groupId, color: action.slice(5) });
  else if (action === "color") {
    const result = await showDialog({ title: "Цвет группы", fields: [{ name: "color", label: "Цвет", type: "color", value: group.color || "#64748b" }], buttons: [{ label: "Отмена", value: null }, { label: "Сохранить", value: "submit", primary: true }] });
    if (result?.color) await api.setGroupColor({ groupId, color: result.color });
  } else if (action === "unpin") await api.updateGroupSettings({ groupId, barHidden: true });
  else if (action === "close") {
    // Pages are unloaded; sessions and sign-ins stay.
    const wasActive = state.activeGroupId === groupId;
    await api.closeAllGroupTabs({ groupId });
    await api.updateGroupSettings({ groupId, stripHidden: true });
    expandedGroups.delete(groupId);
    state = await api.getState();
    if (wasActive) await openOrdinaryBrowser();
    render();
  } else if (action === "delete" && await askConfirm("Удалить группу?", `Группа «${group.name}», все её вкладки и сессии будут удалены.`, true)) {
    await api.deleteGroup({ groupId });
  }
}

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
function renderWindowMaximizeState(maximized) {
  maximizeButton.textContent = maximized ? "❐" : "□";
  maximizeButton.title = maximized ? "Восстановить" : "Развернуть";
  maximizeButton.setAttribute("aria-label", maximizeButton.title);
}
api.isWindowMaximized().then(renderWindowMaximizeState).catch(() => {});
api.onWindowMaximizeState(renderWindowMaximizeState);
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

async function settingsManager() {
  const current = state.settings || {};
  const result = await showDialog({
    title: "Настройки браузера", pageClass: "settings-page", sidebarNavigation: true,
    sections: [
      { title: "Основные", fields: [
        { name: "theme", label: "Тема оформления", type: "select", value: current.theme || "dark", options: [{ value: "dark", label: "Тёмная" }, { value: "light", label: "Светлая" }, { value: "system", label: "Как в системе" }] },
        { name: "language", label: "Язык интерфейса", type: "select", value: current.language || "ru", options: [{ value: "ru", label: "Русский" }, { value: "en", label: "English" }] },
        { name: "openStartPageOnStartup", label: "Открывать стартовую страницу при запуске", type: "checkbox", value: current.openStartPageOnStartup !== false }
      ], buttons: [{ label: "Сохранить настройки", value: "submit", primary: true, fullWidth: true }] },
      { title: "Оформление", fields: [
        { name: "zoom", label: "Масштаб веб-страниц", type: "select", value: String(current.zoom || 1), options: [{ value: "0.75", label: "75%" }, { value: "0.9", label: "90%" }, { value: "1", label: "100%" }, { value: "1.1", label: "110%" }, { value: "1.25", label: "125%" }, { value: "1.5", label: "150%" }] },
        { name: "panelPosition", label: "Расположение панели", type: "select", value: current.panelPosition || "top", options: [{ value: "top", label: "Сверху" }, { value: "bottom", label: "Снизу" }, { value: "left", label: "Слева" }, { value: "right", label: "Справа" }] },
        { name: "panelWidth", label: "Ширина боковой панели", type: "number", min: 170, max: 360, value: current.panelWidth || 210 },
        { name: "uiColor", label: "Цвет интерфейса (HEX)", type: "color", value: current.uiColor || "#8999f7" },
        { name: "groupNameMaxLength", label: "Максимум символов в названии группы", type: "number", min: 8, max: 60, value: current.groupNameMaxLength || 24 },
        { name: "tabNameMaxLength", label: "Максимум символов в названии вкладки", type: "number", min: 8, max: 60, value: current.tabNameMaxLength || 26 }
      ] },
      { title: "Вкладки и группы", fields: [
        { name: "autoSuspendEnabled", label: "Автоматически приостанавливать неактивные вкладки", type: "checkbox", value: Boolean(current.autoSuspendEnabled) },
        { name: "autoSuspendMinutes", label: "Время бездействия (минуты)", type: "number", min: 1, max: 1440, value: current.autoSuspendMinutes || 30 },
        { name: "saveStartTilesPosition", label: "Сохранять расположение плиток рабочего стола", type: "checkbox", value: current.saveStartTilesPosition !== false }
      ] },
      { title: "Разрешения по умолчанию для всего браузера", fields: GROUP_PERMISSIONS.map(([name, label]) => ({ name: `all_${name}`, label, type: "select",
        value: current.permissionDefaults?.[name] || "ask",
        options: [{ value: "ask", label: "Спрашивать" }, { value: "allow", label: "Разрешить" }, { value: "deny", label: "Запретить" }] })) },
      { title: "Поиск и новая вкладка", fields: [
        { name: "searchEngine", label: "Поисковая система", type: "select", value: current.searchEngine || "google", options: searchOptions },
        { name: "anonymousSearchEngine", label: "Поиск в анонимных вкладках", type: "select", value: current.anonymousSearchEngine || "duckduckgo", options: searchOptions },
        { name: "newTabPage", label: "Новая вкладка и «Домой»", type: "select", value: current.newTabPage || "search", options: [
          { value: "search", label: "Страница поисковика" }, { value: "blank", label: "Пустая (открывается мгновенно)" }, { value: "url", label: "Свой адрес" }] },
        { name: "newTabUrl", label: "Свой адрес стартовой страницы", value: current.newTabUrl || "", placeholder: "example.com" }
      ] },
      { title: "Дизайн", fields: [
        { name: "design", label: "Вид браузера", type: "select", value: current.design || "new",
          options: [{ value: "new", label: "New" }, { value: "legacy", label: "Legacy" }] },
        { name: "showBookmarksBar", label: "Показывать панель групп и закладок", type: "checkbox", value: current.showBookmarksBar !== false }
      ] },
      { title: "Цвета и шрифт", fields: [
        { name: "colorPreset", label: "Готовая палитра (заменит цвета ниже)", type: "select", value: "",
          options: [["", "Не менять"], ["graphite", "Графит"], ["forest", "Лес"], ["sand", "Песок (светлая)"], ["ocean", "Океан"], ["plum", "Слива"], ["reset", "Сбросить к стандартным"]].map(([value, label]) => ({ value, label })) },
        { name: "customColors", label: "Использовать свои цвета", type: "checkbox", value: Boolean(current.customColors) },
        ...[["bgColor", "Фон"], ["topBarColor", "Верхняя панель"], ["panelColor", "Нижние панели"], ["buttonColor", "Кнопки и поля"], ["textColor", "Текст"], ["mutedColor", "Второстепенный текст"], ["lineColor", "Линии и рамки"], ["gradientFrom", "Градиент обоев: начало"], ["gradientTo", "Градиент обоев: конец"]]
          .map(([name, label]) => ({ name, label, type: "color", value: current[name] })),
        { name: "uiFont", label: "Шрифт", type: "select", value: current.uiFont || "", options: ["", "Arial", "Verdana", "Tahoma", "Georgia", "Consolas"].map(value => ({ value, label: value || "Segoe UI" })) },
        { name: "uiFontSize", label: "Размер текста (11–18)", type: "number", value: current.uiFontSize || 13 },
        { name: "animations", label: "Анимации и эффекты", type: "checkbox", value: current.animations !== false },
        { name: "tabOutline", label: "Обводка вкладок и групп", type: "checkbox", value: current.tabOutline !== false }
      ] },
      { title: "Виджеты стартовой страницы", fields: [{ name: "weatherCity", label: "Город для погоды (пусто — выключено)", value: current.weatherCity || "" }, ...[["calendar", "Календарь"], ["downloads", "Загрузки"], ["note", "Заметка"], ["recent", "Недавние страницы"], ["groups", "Мои группы"], ["quote", "Цитата дня"]]
        .map(([id, label]) => ({ name: `nowidget_${id}`, label: `Скрыть: ${label}`, type: "checkbox", value: Boolean(current.hiddenWidgets?.includes(id)) }))] },
      { title: "Кнопки на панели", fields: [["home", "Домой"], ["startPage", "Стартовая страница"], ["zoomButton", "Масштаб"], ["bookmarksButton", "Закладки"], ["historyButton", "История"], ["downloadsButton", "Загрузки"], ["accountsButton", "Менеджер аккаунтов"], ["allTabsButton", "Все группы и вкладки"]]
        .map(([id, label]) => ({ name: `hide_${id}`, label: `Скрыть: ${label}`, type: "checkbox", value: Boolean(current.hiddenButtons?.includes(id)) })) },
      { title: "Боковая панель, плеер, виджеты", fields: [
        { name: "sidebarEnabled", label: "Боковая панель с мессенджерами и музыкой", type: "checkbox", value: current.sidebarEnabled !== false },
        { name: "playerEnabled", label: "Плеер под адресной строкой", type: "checkbox", value: current.playerEnabled !== false },
        { name: "playerYoutube", label: "Показывать плеер для YouTube", type: "checkbox", value: current.playerYoutube !== false },
        { name: "animations", label: "Анимации интерфейса", type: "checkbox", value: current.animations !== false },
        { name: "showWidgets", label: "Виджеты на стартовой странице", type: "checkbox", value: current.showWidgets !== false }
      ] },
      { title: "Часы и вход на сайты", fields: [
        { name: "showBattery", label: "Показывать заряд батареи (для ноутбука)", type: "checkbox", value: Boolean(current.showBattery) },
        { name: "checkUpdatesOnStart", label: "Проверять обновления при запуске", type: "checkbox", value: current.checkUpdatesOnStart !== false },
        { name: "showClock", label: "Показывать дату и время на панели", type: "checkbox", value: current.showClock !== false },
        { name: "showClockSeconds", label: "Показывать секунды", type: "checkbox", value: Boolean(current.showClockSeconds) },
        { name: "keepSignedIn", label: "Сохранять вход на сайты после перезапуска", type: "checkbox", value: current.keepSignedIn !== false }
      ] },
      { title: "Аккаунты", layout: "vertical", buttons: [
        { label: "Открыть менеджер аккаунтов", value: "accounts", fullWidth: true }
      ] },
      { title: "Импорт и экспорт", layout: "vertical", buttons: [
        { label: "Экспорт данных", value: "export", fullWidth: true },
        { label: "Импорт данных", value: "import", fullWidth: true }
      ] },
      { title: "Конфиденциальность", layout: "vertical", buttons: [
        { label: "Настроить разрешения текущего сайта", value: "permissions", fullWidth: true },
        { label: "Управление всеми разрешениями сайтов", value: "all-permissions", fullWidth: true },
        { label: "Очистить данные сайтов", value: "clear-data", danger: true, fullWidth: true }
      ] },
      { title: "Дополнительно", layout: "vertical", buttons: [
        { label: "Очистить кэш", value: "clear-cache", fullWidth: true },
        { label: "ИИ-помощник", value: "ai", fullWidth: true },
        { label: "Папка для загрузок", value: "folder", fullWidth: true },
        { label: "Проверить обновления", value: "check-updates", fullWidth: true },
        { label: "Сделать браузером по умолчанию", value: "default-browser", fullWidth: true },
        { label: "Экспорт входа на сайты", value: "signins-export", fullWidth: true },
        { label: "Импорт входа на сайты", value: "signins-import", fullWidth: true },
        { label: "Импорт закладок из HTML-файла", value: "bookmarks-import", fullWidth: true },
        { label: "Добавить расширение из папки", value: "extensions-add", fullWidth: true },
        { label: "Отключить расширения", value: "extensions-clear", fullWidth: true },
        { label: "О браузере", value: "about", link: true }
      ] }
    ]
  });
  if (!result) return;
  if (result.theme) {
    state = await api.updateSettings({
      ...result,
      permissionDefaults: Object.fromEntries(GROUP_PERMISSIONS.map(([name]) => [name, result[`all_${name}`] || "ask"])),
      zoom: Number(result.zoom) || 1,
      autoSuspendMinutes: Number(result.autoSuspendMinutes) || 30
    });
    applyTheme();
    applyPanelLayout();
    showToast("Настройки сохранены.");
    return;
  }
  if (result.action === "about") return aboutDialog();
  const [area, verb] = String(result.action).split("-");
  if (area === "signins" || area === "extensions") return api[area](verb);
  if (result.action === "folder") {
    const folder = await api.downloadFolder();
    return showToast(folder ? `Загрузки сохраняются в ${folder}` : "Папка загрузок будет спрашиваться каждый раз.");
  }
  if (result.action === "ai") return api.toggleAi(true);
  if (result.action === "check-updates") return api.checkUpdates();
  if (result.action === "bookmarks-import") return api.importBookmarks();
  if (result.action === "default-browser") return api.setDefaultBrowser();
  if (result.action === "accounts") return accountsManager();
  if (result.action === "permissions") return permissionsManager();
  if (result.action === "all-permissions") return allPermissionsManager();
  if (result.action === "clear-cache") {
    if (await askConfirm("Очистить кэш?", "Будет очищен только кэш сайтов. Cookies, авторизации, аккаунты и настройки останутся.", true)) {
      await api.clearCache(); showToast("Кэш очищен.");
    }
  } else if (result.action === "clear-data") {
    if (await askConfirm("Очистить данные сайтов?", "Будут удалены cookies, авторизации, Local Storage, IndexedDB, кэш и другие данные сайтов во всех вкладках и группах. Сами группы, вкладки, их названия и аккаунты в менеджере аккаунтов сохранятся. После очистки на сайтах потребуется войти заново.", true)) {
      await api.clearSiteData(); showToast("Данные сайтов очищены.");
    }
  } else if (result.action === "export") {
    const inventory = await api.backupInventory();
    const fields = [
      { name: "includeGroups", label: "Группы и вкладки", type: "checkbox", value: inventory.groups.length > 0 },
      { name: "includeTabs", label: "Включать вкладки выбранных групп", type: "checkbox", value: true },
      { name: "includeAccounts", label: "Аккаунты", type: "checkbox", value: inventory.accounts.length > 0 },
      { name: "includePasswords", label: "Логины и пароли аккаунтов", type: "checkbox", value: false },
      { name: "includeSettings", label: "Настройки браузера и разрешения сайтов", type: "checkbox", value: true },
      { name: "includeSessionData", label: "Вход на сайты (cookies и данные сессий)", type: "checkbox", value: false },
      { type: "heading", label: "Группы и вкладки" }
    ];
    for (const group of inventory.groups) {
      const english = state.settings?.language === "en";
      fields.push({ name: `group_${group.id}`, label: `${english ? "Group" : "Группа"}: ${group.name} · ${group.tabs.length} ${english ? "tabs" : "вкладок"}${group.type === "normal-browser" ? (english ? " · regular browser" : " · обычный браузер") : ""}`, type: "checkbox", value: true });
      for (const tab of group.tabs) {
        fields.push({ name: `tab_${tab.id}`, label: `${english ? "Tab" : "Вкладка"}: ${tab.name}`, type: "checkbox", value: true });
      }
    }
    fields.push({ type: "heading", label: "Аккаунты" });
    for (const account of inventory.accounts) {
      fields.push({ name: `account_${account.id}`, label: `${state.settings?.language === "en" ? "Account" : "Аккаунт"}: ${account.email}`, type: "checkbox", value: true });
    }
    const english = state.settings?.language === "en";
    const hasSharedSessionGroups = inventory.groups.some(group => group.type === "normal-browser");
    const backupMessage = english
      ? `Select categories and individual records. Passwords, cookies and Chromium profile data are included only when explicitly selected. The archive is encrypted with your password. The app restarts first; the archive is created only after the previous Chromium process has fully exited. Cache and transient lock files are omitted, while SQLite journals and LevelDB logs are preserved.${hasSharedSessionGroups ? "\n\nImportant: tabs in a regular-browser group share one Chromium profile. When session data is selected, the complete shared profile of each selected group is exported, even if only some of its tabs are checked." : ""}`
      : `Отметь категории и отдельные записи. Пароли, Cookies и данные профилей Chromium попадут в архив только при явном выборе. Архив будет зашифрован паролем. Сначала приложение перезапустится; архив создастся только после полного завершения предыдущего процесса Chromium. Кэш и временные файлы блокировок исключаются, а журналы SQLite и LevelDB сохраняются.${hasSharedSessionGroups ? "\n\nВажно: вкладки группы «Обычный браузер» используют общий профиль Chromium. При выборе данных сессии экспортируется весь общий профиль каждой выбранной группы, даже если отмечены не все её вкладки." : ""}`;
    const selection = await showModalDialog({
      title: "Состав резервной копии",
      message: backupMessage,
      fields,
      buttons: [{ label: "Отмена", value: null }, { label: "Продолжить", value: "submit", primary: true }]
    });
    if (selection) {
      selection.groupIds = inventory.groups.filter(group => selection[`group_${group.id}`] === true).map(group => group.id);
      selection.tabIds = inventory.groups.flatMap(group => group.tabs.filter(tab => selection[`tab_${tab.id}`] === true).map(tab => tab.id));
      selection.accountIds = inventory.accounts.filter(account => selection[`account_${account.id}`] === true).map(account => account.id);
      selection.includeGroups = selection.includeGroups === true && selection.groupIds.length > 0;
      selection.includeTabs = selection.includeGroups && selection.includeTabs === true;
      selection.includeAccounts = selection.includeAccounts === true && selection.accountIds.length > 0;
      selection.includePasswords = selection.includeAccounts && selection.includePasswords === true;
      selection.includeSettings = selection.includeSettings === true;
      selection.includeSessionData = selection.includeGroups && selection.includeTabs && selection.includeSessionData === true;
      if (!selection.includeGroups && !selection.includeAccounts && !selection.includeSettings) {
        showToast("Выбери хотя бы одну категорию данных.");
        return;
      }
      if (await api.exportBackup(selection)) showToast("Приложение перезапускается. Архив будет создан автоматически.");
    }
  } else if (result.action === "import") {
    if (await api.importBackup()) showToast("Приложение перезапускается. Импорт будет выполнен автоматически.");
  }
}

function applyTheme() {
  const systemLight = matchMedia("(prefers-color-scheme: light)");
  systemLight.onchange = applyTheme;
  const theme = state.settings?.theme;
  document.documentElement.dataset.theme = theme === "light" || (theme === "system" && systemLight.matches) ? "light" : "dark";
  document.documentElement.style.setProperty("--accent", state.settings?.uiColor || "#8999f7");
  document.documentElement.style.setProperty("--accent-soft", `${state.settings?.uiColor || "#8999f7"}26`);
  const settings = state.settings || {};
  const root = document.documentElement.style;
  for (const [key, name] of [["bgColor", "--bg"], ["topBarColor", "--topbar"], ["panelColor", "--panel"], ["buttonColor", "--panel-3"], ["textColor", "--text"], ["mutedColor", "--muted"], ["lineColor", "--line"]]) {
    if (settings.customColors) root.setProperty(name, settings[key]); else root.removeProperty(name);
  }
  document.body.classList.toggle("custom-colors", Boolean(settings.customColors));
  document.body.classList.toggle("animated", settings.animations !== false);
  document.body.classList.toggle("no-outline", settings.tabOutline === false);
  root.setProperty("--ui-font", settings.uiFont || "Segoe UI");
  root.setProperty("--ui-size", `${settings.uiFontSize || 13}px`);
  for (const id of ["home", "startPage", "zoomButton", "bookmarksButton", "historyButton", "downloadsButton", "accountsButton", "allTabsButton"]) {
    const button = document.getElementById(id);
    if (button) button.hidden = Boolean(settings.hiddenButtons?.includes(id));
  }
  document.body.classList.toggle("no-animations", settings.animations === false);
  drawBattery();
  applyPanelLayout();
  translateDom(document.body);
}

async function aboutDialog() {
  const result = await showDialog({
    title: "О браузере",
    pageClass: "about-page",
    message: "{session::browser}\nВерсия 0.29.0\nАвтор: tethranialn\n\nСоздано с использованием искусственного интеллекта",
    sections: [{ className: "about-links", title: "Telegram", layout: "vertical", buttons: [
      { label: "tetrania — канал с творчеством", value: "tetrania" },
      { label: "shitrania — личный telegram-канал, щитпост", value: "shitrania" }
    ] }]
  });
  if (result === "tetrania" || result === "shitrania") await api.openAuthorLink(result);
}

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
function updateClock() {
  clock.hidden = state?.settings?.showClock === false;
  const locale = state?.settings?.language === "en" ? "en-GB" : "ru-RU";
  clock.textContent = new Date().toLocaleString(locale, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    ...(state?.settings?.showClockSeconds ? { second: "2-digit" } : {}) });
}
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

let drawnBookmarks = "", draggedBookmark = null;
async function drawBarBookmarks() {
  const rows = await api.bookmarks("list");
  const url = activeTab()?.currentUrl;
  starButton.textContent = rows.some(row => row.url === url) ? "★" : "☆";
  const signature = JSON.stringify(rows);
  if (signature === drawnBookmarks) return; // nothing to redraw
  drawnBookmarks = signature;
  barBookmarks.replaceChildren(...rows.map((row, index) => {
    const button = Object.assign(document.createElement("button"), { className: "bar-bookmark", textContent: row.label.split("  —  ")[0], title: row.url, draggable: true });
    button.addEventListener("click", () => run(() => api.bookmarks("open", row)));
    button.addEventListener("contextmenu", async event => { event.preventDefault(); await api.bookmarks("context", row); drawBarBookmarks(); });
    button.addEventListener("dragstart", () => { draggedBookmark = index; });
    button.addEventListener("dragover", event => event.preventDefault());
    button.addEventListener("drop", async event => { event.preventDefault(); if (draggedBookmark !== null) await api.bookmarks("move", { from: draggedBookmark, to: index }); draggedBookmark = null; drawBarBookmarks(); });
    return button;
  }));
}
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
progress.type = "range"; progress.min = 0;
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
function drawPlayer(found) {
  playerBar.hidden = !found;
  document.body.classList.toggle("has-player", Boolean(found));
  if (!found) return;
  track.textContent = [found.artist, found.title].filter(Boolean).join(" — ");
  toggleButton.textContent = found.paused ? "▶" : "⏸";
  progress.max = found.duration || 1; progress.disabled = !found.duration;
  if (!seeking) progress.value = found.time;
  likeButton.textContent = found.liked ? "♥" : "♡";
  likeButton.classList.toggle("liked", Boolean(found.liked));
  likeButton.title = found.liked === null ? "Лайк: состояние неизвестно" : found.liked ? "Лайк стоит" : "Поставить лайк";
  clockText.textContent = found.duration ? `${minutes(found.time)} / ${minutes(found.duration)}` : "";
}
let playerBusy = false;
setInterval(() => {
  if (playerBusy || document.hidden || (state?.settings?.playerEnabled === false && playerBar.hidden)) return;
  playerBusy = true;
  api.player("state").then(drawPlayer).catch(() => {}).finally(() => { playerBusy = false; });
}, 1000);

async function drawSideStrip(payload = { action: "list" }) {
  const sites = await api.sidebar(payload);
  document.body.classList.toggle("has-side-panel", sites.some(site => site.open));
  sideStrip.replaceChildren(...sites.map(site => {
    const button = make("button", `side-item${site.open ? " active" : ""}`, site.icon ? "" : site.name.replace(/^www\./, "").slice(0, 1).toUpperCase());
    button.title = site.name;
    if (site.icon) { const image = make("img", "side-icon"); image.src = site.icon; image.alt = ""; button.append(image); }
    button.addEventListener("contextmenu", event => { event.preventDefault(); run(() => drawSideStrip({ action: "menu", url: site.url })); });
    button.addEventListener("click", () => run(() => drawSideStrip({ action: "toggle", url: site.url })));
    return button;
  }));
  const plus = make("button", "side-item", "+");
  plus.title = "Добавить сайт";
  plus.addEventListener("click", () => run(() => drawSideStrip({ action: "add" })));
  sideStrip.append(plus);
}
drawSideStrip().catch(() => {});
api.onStateChanged(next => document.body.classList.toggle("has-sidebar", next.settings?.sidebarEnabled !== false));

const QUOTES = ["Начать — уже половина дела.", "Лучше сделать сегодня, чем идеально никогда.", "Спешите медленно.", "Порядок во вкладках — порядок в голове."];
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
  const card = (id, title, child) => { if (state.settings?.hiddenWidgets?.includes(id)) return; const box = make("div", "widget"); box.append(make("b", "", title), child); grid.append(box); };
  const note = make("textarea", "widget-note");
  note.value = state.settings?.note || ""; note.placeholder = "Заметка…";
  note.addEventListener("change", () => run(async () => { state = await api.updateSettings({ note: note.value.slice(0, 2000) }); }));
  card("calendar", "Календарь", monthView());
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

const batteryBadge = make("span", "clock battery");
document.getElementById("clock").before(batteryBadge);
async function drawBattery() {
  const enabled = state?.settings?.showBattery === true && Boolean(navigator.getBattery);
  batteryBadge.hidden = !enabled;
  if (!enabled) return;
  const battery = await navigator.getBattery();
  batteryBadge.textContent = `${battery.charging ? "⚡" : "🔋"} ${Math.round(battery.level * 100)}%`;
}
setInterval(() => drawBattery().catch(() => {}), 30000);

let downloadsTimer = null;
async function showDownloadsPage() {
  if (document.body.classList.contains("internal-page-open")) return;
  if (!await api.setViewVisible(false).catch(() => false)) return;
  const page = document.getElementById("appPage");
  const list = make("div", "downloads-list");
  const button = (text, click) => { const node = make("button", "app-page-button", text); node.addEventListener("click", click); return node; };
  const size = bytes => `${(bytes / 1048576).toFixed(1)} МБ`;
  let shown = "";
  const draw = async (action = "list", index) => {
    const rows = await api.downloads(action, index);
    const next = JSON.stringify(rows);
    if (next === shown) return;
    shown = next;
    list.replaceChildren(...rows.map((row, i) => {
      const item = make("div", "download-row");
      const status = { completed: "готово", cancelled: "отменено", interrupted: "прервано" }[row.state] || (row.paused ? "пауза" : "загружается");
      item.append(make("b", "", row.name), make("span", "", `${status} · ${size(row.received)}${row.total ? ` из ${size(row.total)}` : ""}`));
      if (row.state !== "completed") { const bar = make("progress", ""); bar.max = row.total || 1; bar.value = row.received; item.append(bar); }
      if (row.state === "completed") item.append(button("Открыть", () => draw("open", i)), button("Показать в папке", () => draw("folder", i)));
      else if (row.state !== "cancelled") item.append(button("Пауза / продолжить", () => draw("pause", i)), button("Отменить", () => draw("cancel", i)));
      return item;
    }));
    if (!rows.length) list.textContent = "Загрузок пока нет.";
  };
  const close = () => {
    clearInterval(downloadsTimer);
    page.hidden = true; page.replaceChildren();
    document.body.classList.remove("internal-page-open");
    api.setViewVisible(true).catch(() => {});
  };
  page.className = "app-page";
  page.replaceChildren(button("← Назад", close), make("h2", "", "Загрузки"), button("Очистить список", () => draw("clear")), list);
  page.hidden = false;
  document.body.classList.add("internal-page-open");
  await draw();
  downloadsTimer = setInterval(() => (page.contains(list) ? draw().catch(() => {}) : clearInterval(downloadsTimer)), 700);
}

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
els.tabs.before(startChip);
startChipOpen.addEventListener("click", () => { if (!document.body.classList.contains("start-page-open")) run(openStartPage); });
startChipClose.addEventListener("click", () => { startChip.hidden = true; startTabKept = false; if (document.body.classList.contains("start-page-open")) closeStartPage(); });
document.querySelector(".app-header").addEventListener("click", event => {
  if (document.body.classList.contains("start-page-open") && !event.target.closest(".start-chip")) closeStartPage();
}, true);
function placeStartPage() {
  if (!document.body.classList.contains("start-page-open")) return;
  const box = document.getElementById("browserArea").getBoundingClientRect();
  els.appPage.style.inset = `${box.top}px ${innerWidth - box.right}px ${innerHeight - box.bottom}px ${box.left}px`;
}
addEventListener("resize", () => {
  placeStartPage();
  requestAnimationFrame(() => {
    const widgets = els.appPage.querySelectorAll(".widget");
    widgets.forEach(widget => delete widget.dataset.placed);
    widgets.forEach(widget => widget.reposition?.());
  });
});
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
      const others = [...widgets].slice(0).filter(item => item !== widget && item.dataset.placed);
      const free = (left, top) => others.every(item => left + widget.offsetWidth <= item.offsetLeft || left >= item.offsetLeft + item.offsetWidth
        || top + widget.offsetHeight <= item.offsetTop || top >= item.offsetTop + item.offsetHeight);
      const startX = widget.offsetLeft, startY = widget.offsetTop;
      if (!free(startX, startY)) {
        let best = null;
        for (let left = 0; left <= area.clientWidth - widget.offsetWidth; left += 20) for (let top = 0; top <= area.clientHeight - widget.offsetHeight; top += 20) {
          const distance = (left - startX) ** 2 + (top - startY) ** 2;
          if ((!best || distance < best.distance) && free(left, top)) best = { left, top, distance };
        }
        if (best) move(best.left, best.top);
      }
      widget.dataset.placed = "1";
    };
    const calendar = Boolean(widget.querySelector(".calendar"));
    const side = [...widgets].filter(item => !item.querySelector(".calendar"));
    widget.reposition = () => {
      try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
      settle(saved?.x ?? (calendar ? 190 : area.clientWidth - 244),
      saved?.y ?? (calendar ? area.clientHeight - widget.offsetHeight - 48 : 64 + side.indexOf(widget) * (area.clientHeight - 72) / side.length));
    };
    widget.reposition();
    let drag = null;
    widget.addEventListener("pointerdown", event => {
      if (event.button !== 0 || event.target.closest("textarea")) return;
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

// Related settings share one category, with the old section names kept as subheadings.
function groupSettingsSections(sections) {
  const plan = [
    ["Основные", ["Основные", "Часы и вход на сайты"]],
    ["Внешний вид", ["Дизайн", "Оформление", "Цвета и шрифт"]],
    ["Панели и кнопки", ["Кнопки на панели", "Боковая панель, плеер, виджеты"]],
    ["Вкладки и группы", ["Вкладки и группы"]],
    ["Стартовая и поиск", ["Поиск и новая вкладка", "Виджеты стартовой страницы"]],
    ["Приватность", ["Разрешения по умолчанию для всего браузера", "Конфиденциальность"]],
    ["Данные и аккаунты", ["Аккаунты", "Импорт и экспорт"]]
  ];
  const used = new Set();
  const grouped = plan.map(([title, names]) => {
    const parts = names.map(name => sections.find(section => section.title === name)).filter(Boolean);
    parts.forEach(part => used.add(part));
    return { title, parts };
  }).filter(group => group.parts.length);
  return [...grouped, ...sections.filter(section => !used.has(section))];
}

// Where each group sits in the strip: id of the ordinary tab it stands before.
const stripPositions = () => { try { return JSON.parse(localStorage.getItem("strip-positions")) || {}; } catch { return {}; } };
function placeStripGroups() {
  for (const [groupId, before] of Object.entries(stripPositions())) {
    const label = els.tabs.querySelector(`[data-strip-group="${CSS.escape(groupId)}"]`);
    const target = els.tabs.querySelector(`[data-tab-id="${CSS.escape(before)}"]`);
    if (!label || !target) continue;
    const block = [label, ...els.tabs.querySelectorAll(`[data-owner="${CSS.escape(groupId)}"]`)];
    for (const node of block) target.before(node);
  }
}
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
addressIcon.alt = ""; addressIcon.hidden = true;
els.address.before(addressIcon);
let iconTab = null;
async function drawTabIcon(tabId) {
  iconTab = tabId;
  const source = tabId ? await api.tabIcon(tabId).catch(() => "") : "";
  if (iconTab !== tabId) return;
  addressIcon.hidden = !source;
  if (source) addressIcon.src = source;
}

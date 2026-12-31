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
        { name: "glass", label: "Эффект стекла", type: "checkbox", value: Boolean(current.glass) },
        { name: "tabOutline", label: "Обводка вкладок и групп", type: "checkbox", value: current.tabOutline !== false }
      ] },
      { title: "Кнопки на панели", fields: [["home", "Домой"], ["startPage", "Стартовая страница"], ["zoomButton", "Масштаб"], ["bookmarksButton", "Закладки"], ["historyButton", "История"], ["downloadsButton", "Загрузки"], ["accountsButton", "Менеджер аккаунтов"], ["allTabsButton", "Все группы и вкладки"]]
        .map(([id, label]) => ({ name: `hide_${id}`, label: `Скрыть: ${label}`, type: "checkbox", value: Boolean(current.hiddenButtons?.includes(id)) })) },
      { title: "Боковая панель, плеер, виджеты", fields: [
        { name: "sidebarEnabled", label: "Боковая панель с мессенджерами и музыкой", type: "checkbox", value: current.sidebarEnabled !== false },
        { name: "playerEnabled", label: "Плеер под адресной строкой", type: "checkbox", value: current.playerEnabled !== false },
        { name: "playerYoutube", label: "Показывать плеер для YouTube", type: "checkbox", value: current.playerYoutube !== false },
        { name: "showWidgets", label: "Виджеты на стартовой странице", type: "checkbox", value: current.showWidgets !== false }
      ] },
      { title: "Часы и вход на сайты", fields: [
        { name: "showBattery", label: "Показывать заряд батареи (для ноутбука)", type: "checkbox", value: Boolean(current.showBattery) },
        // Auto-suspend remains configured in the existing Tabs and groups section.

        { name: "checkUpdatesOnStart", label: "Проверять обновления при запуске", type: "checkbox", value: current.checkUpdatesOnStart !== false },
        { name: "showClock", label: "Показывать дату и время на панели", type: "checkbox", value: current.showClock !== false },
        { name: "showClockSeconds", label: "Показывать секунды", type: "checkbox", value: Boolean(current.showClockSeconds) },
        { name: "keepSignedIn", label: "Сохранять вход на сайты после перезапуска", type: "checkbox", value: current.keepSignedIn !== false }
      ] },
      { title: "Аккаунты и пароли", layout: "vertical",
        fields: [
          { name: "passwordSavePromptEnabled", label: "Предлагать сохранять пароли после входа", type: "checkbox", value: current.passwordSavePromptEnabled !== false },
          { name: "passwordVaultAutofillEnabled", label: "Подстановка из менеджера паролей в меню сайта", type: "checkbox", value: current.passwordVaultAutofillEnabled !== false }
        ],
        buttons: [
          { label: "Открыть менеджер аккаунтов", value: "accounts", fullWidth: true },
          { label: "Открыть менеджер паролей", value: "password-vault", fullWidth: true }
        ]
      },
      { title: "Резервные копии", layout: "vertical", buttons: [
        { label: "Создать резервную копию", value: "export", fullWidth: true },
        { label: "Восстановить из резервной копии", value: "import", fullWidth: true }
      ] },
      { title: "Пароли CSV", layout: "vertical", buttons: [
        { label: "Импорт CSV паролей", value: "vault-import-csv", fullWidth: true },
        { label: "Экспорт CSV паролей", value: "vault-export-csv", fullWidth: true }
      ] },
      { title: "Входы на сайты", layout: "vertical", buttons: [
        { label: "Экспорт входа на сайты", value: "signins-export", fullWidth: true },
        { label: "Импорт входа на сайты", value: "signins-import", fullWidth: true }
      ] },
      { title: "Закладки HTML", layout: "vertical", buttons: [
        { label: "Экспорт закладок в HTML-файл", value: "bookmarks-export", fullWidth: true },
        { label: "Импорт закладок из HTML-файла", value: "bookmarks-import", fullWidth: true }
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
  if (result.action === "bookmarks-export") return api.exportBookmarks();
  if (result.action === "bookmarks-import") return api.importBookmarks();
  if (result.action === "vault-import-csv") return passwordVaultManager("import");
  if (result.action === "vault-export-csv") return passwordVaultManager("export");
  if (result.action === "default-browser") return api.setDefaultBrowser();
  if (result.action === "accounts") return accountsManager();
  if (result.action === "password-vault") return passwordVaultManager();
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
      { name: "includePasswordVault", label: "Менеджер паролей (сохранится его отдельный мастер-пароль)", type: "checkbox", value: inventory.passwordVaultConfigured === true },
      { name: "includeLibrary", label: `Закладки и история (${inventory.library.bookmarkCount} закладок, ${inventory.library.historyCount} записей)`, type: "checkbox", value: true },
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
      selection.includePasswordVault = inventory.passwordVaultConfigured === true && selection.includePasswordVault === true;
      selection.includeLibrary = selection.includeLibrary === true;
      if (!selection.includeGroups && !selection.includeAccounts && !selection.includeSettings && !selection.includePasswordVault && !selection.includeLibrary) {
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
  root.setProperty("--ui-scale", String((settings.uiFontSize || 13) / 13));
  api.aiStyle().catch(() => {});
  applyToolbar();
  for (const id of ["home", "startPage", "zoomButton", "bookmarksButton", "historyButton", "downloadsButton", "accountsButton", "allTabsButton"]) {
    const button = document.getElementById(id);
    if (button) button.hidden = Boolean(settings.hiddenButtons?.includes(id));
  }
  document.body.classList.toggle("no-animations", settings.animations === false);
  document.body.classList.toggle("glass", Boolean(settings.glass));
  drawBattery();
  applyPanelLayout();
  translateDom(document.body);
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
    ["Аккаунты и пароли", ["Аккаунты и пароли"]],
    ["Импорт и экспорт", ["Резервные копии", "Пароли CSV", "Входы на сайты", "Закладки HTML"]]
  ];
  const used = new Set();
  const grouped = plan.map(([title, names]) => {
    const parts = names.map(name => sections.find(section => section.title === name)).filter(Boolean);
    parts.forEach(part => used.add(part));
    return { title, parts };
  }).filter(group => group.parts.length);
  return [...grouped, ...sections.filter(section => !used.has(section))];
}

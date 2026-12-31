function activeGroup() {
  return state.groups.find(group => group.id === state.activeGroupId) || null;
}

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

async function passwordVaultManager(initialCommand = null) {
  let status = await api.passwordVaultStatus();
  let searchQuery = "";
  if (initialCommand === "export") {
    if (!status.configured) return showToast("Сначала создай менеджер паролей.");
    if (!(await askConfirm("Экспортировать пароли в CSV?", "CSV-файл не шифруется и будет содержать все пароли открытым текстом. Храни его в безопасном месте и удали после импорта в другой браузер."))) return;
    const authentication = await showDialog({
      title: "Подтвердить экспорт паролей",
      message: "Для экспорта повторно введи мастер-пароль. Он не передаётся в файл.",
      fields: [{ name: "masterPassword", label: "Мастер-пароль", type: "password", required: true, maxLength: 1024 }],
      buttons: [{ label: "Отмена", value: null }, { label: "Экспортировать", value: "submit", primary: true }]
    });
    if (!authentication) return;
    try {
      const exported = await api.passwordVaultExportCsv(authentication.masterPassword);
      if (exported.canceled) showToast("Экспорт отменён.");
      else showToast(`Экспортировано записей: ${exported.exported}. Файлов: ${exported.files}.`);
    } catch (error) { showToast(error.message); }
    return;
  }
  if (!status.configured) {
    const setup = await showDialog({
      title: "Создать менеджер паролей",
      message: "Мастер-пароль шифрует всё хранилище. Он не восстанавливается через Windows или разработчика: не теряй его. Используй пароль, отличный от паролей сайтов.",
      fields: [
        { name: "masterPassword", label: "Мастер-пароль (не менее 10 символов)", type: "password", required: true, maxLength: 1024 },
        { name: "confirmPassword", label: "Повтори мастер-пароль", type: "password", required: true, maxLength: 1024 }
      ],
      buttons: [{ label: "Отмена", value: null }, { label: "Создать хранилище", value: "submit", primary: true }]
    });
    if (!setup) return;
    if (setup.masterPassword !== setup.confirmPassword) return showToast("Мастер-пароли не совпадают.");
    try { await api.passwordVaultSetup(setup.masterPassword); }
    catch (error) { return showToast(error.message); }
  }

  while (true) {
    status = await api.passwordVaultStatus();
    if (!status.unlocked) {
      const unlock = await showDialog({
        title: "Разблокировать менеджер паролей",
        fields: [{ name: "masterPassword", label: "Мастер-пароль", type: "password", required: true, maxLength: 1024 }],
        buttons: [{ label: "Отмена", value: null }, { label: "Разблокировать", value: "submit", primary: true }]
      });
      if (!unlock) return;
      try { await api.passwordVaultUnlock(unlock.masterPassword); }
      catch (error) { showToast(error.message); continue; }
    }

    if (initialCommand === "import") {
      initialCommand = null;
      try {
        const preview = await api.passwordVaultImportCsvPreview();
        if (preview.canceled) { showToast("Импорт отменён."); return; }
        const decision = await showDialog({
          title: "Предпросмотр импорта CSV",
          message: `Файл: ${preview.fileName}\nФормат: ${preview.format}\nСтрок: ${preview.totalRows}\nПригодных записей: ${preview.validRows}\nПропущено при разборе: ${preview.invalidRows}\nДубликатов в файле: ${preview.duplicateRows} (${preview.duplicateGroups} групп)\nКонфликтов с хранилищем: ${preview.conflicts}\nУже сохранено без изменений: ${preview.alreadySaved}\n\nПароли остаются в главном процессе и не передаются интерфейсу.`,
          fields: [
            { name: "conflictStrategy", label: "Если сайт и логин уже есть, но пароль другой", type: "select", value: "skip", options: [
              { value: "skip", label: "Оставить сохранённый пароль" },
              { value: "replace", label: "Заменить сохранённый пароль" }
            ] },
            { name: "duplicateStrategy", label: "Если в CSV несколько одинаковых сайтов и логинов", type: "select", value: "first", options: [
              { value: "first", label: "Оставить первую строку" },
              { value: "last", label: "Оставить последнюю строку" },
              { value: "skip", label: "Пропустить всю группу дублей" }
            ] }
          ],
          buttons: [{ label: "Отмена", value: null }, { label: "Импортировать", value: "submit", primary: true }]
        });
        if (!decision) return;
        const result = await api.passwordVaultImportCsvCommit({
          token: preview.token,
          conflictStrategy: decision.conflictStrategy,
          duplicateStrategy: decision.duplicateStrategy
        });
        const shownRows = result.skippedRows.slice(0, 60)
          .map(item => `Строка ${item.row}: ${item.reason}`).join("\n");
        const remaining = result.skippedRows.length - Math.min(result.skippedRows.length, 60);
        const report = `Добавлено: ${result.imported}\nОбновлено: ${result.updated}\nПропущено: ${result.skipped}\n\n${shownRows}${remaining > 0 ? `\n… и ещё ${remaining} строк.` : ""}`;
        await showDialog({
          title: "Отчёт импорта паролей",
          message: report,
          buttons: [{ label: "Закрыть", value: "close", primary: true }]
        });
      } catch (error) { showToast(error.message); }
      return;
    }

    let entries;
    try { entries = await api.passwordVaultList(); }
    catch (error) {
      showToast(error.message);
      if (!(await api.passwordVaultStatus()).unlocked) continue;
      return;
    }
    const query = searchQuery.toLocaleLowerCase();
    const filtered = query ? entries.filter(item =>
      [item.origin, item.title, item.username].some(value => String(value || "").toLocaleLowerCase().includes(query))
    ) : entries;
    const options = [
      { value: "", label: filtered.length ? "Выбери сохранённый вход" : "Совпадений нет" },
      ...filtered.map(item => {
        const badges = [
          item.strength === "weak" ? "⚠ слабый" : "",
          item.reused ? `повторяется ×${item.reuseCount}` : ""
        ].filter(Boolean);
        return { value: item.id, label: `${item.title} · ${item.username || "без логина"}${badges.length ? ` · ${badges.join(", ")}` : ""}` };
      })
    ];
    const action = await showDialog({
      title: "Менеджер паролей",
      message: `Зашифрованное хранилище разблокировано. Записей: ${entries.length}. Автоблокировка через 10 минут. Пароли не передаются интерфейсу.`,
      sections: [
        { title: "Поиск", fields: [{ name: "query", label: "Сайт, адрес или логин", value: searchQuery }], buttons: [
          { label: "Найти", value: "search", fullWidth: true }
        ] },
        { title: "Сохранённые входы", fields: [{ name: "entryId", label: "Сайт и логин", type: "select", options, value: "" }] },
        { title: "Управление", layout: "vertical", buttons: [
          { label: "Добавить пароль", value: "add", primary: true, fullWidth: true },
          { label: "Генератор паролей", value: "generate", fullWidth: true },
          { label: "Скопировать выбранный пароль", value: "copy", fullWidth: true },
          { label: "Изменить выбранную запись", value: "edit", fullWidth: true },
          { label: "Удалить выбранную запись", value: "delete", danger: true, fullWidth: true },
          { label: "Никогда не сохранять для сайта…", value: "never-sites", fullWidth: true },
          { label: "Изменить мастер-пароль", value: "change-master", fullWidth: true },
          { label: "Заблокировать хранилище", value: "lock", fullWidth: true }
        ] }
      ]
    });
    if (!action) return;
    const command = typeof action === "string" ? action : action.action;
    if (command === "search") {
      searchQuery = String(action.values?.query || "").trim().slice(0, 254);
      if (searchQuery && !entries.some(item =>
        [item.origin, item.title, item.username].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase()))
      )) showToast("Ничего не найдено.");
      continue;
    }
    if (command === "never-sites") {
      try {
        const origins = await api.passwordVaultNeverSites();
        if (!origins.length) { showToast("Список исключений пуст."); continue; }
        const result = await showDialog({
          title: "Никогда не сохранять для сайта",
          message: "Для выбранных адресов браузер не будет предлагать сохранить или обновить пароль.",
          fields: [{ name: "origin", label: "Сайт", type: "select", options: origins.map(origin => ({ value: origin, label: origin })) }],
          buttons: [{ label: "Назад", value: null }, { label: "Убрать исключение", value: "remove", danger: true, primary: true }]
        });
        if (result?.action === "remove" && result.values?.origin) {
          await api.passwordVaultNeverRemove(result.values.origin);
          showToast("Сайт удалён из списка исключений.");
        }
      } catch (error) { showToast(error.message); }
      continue;
    }
    if (command === "generate") {
      const settings = await showDialog({
        title: "Генератор паролей",
        message: "Создаётся случайный пароль с буквами разного регистра, цифрами и символами.",
        fields: [{ name: "length", label: "Длина (12–64)", type: "number", min: 12, max: 64, value: 20 }],
        buttons: [{ label: "Отмена", value: null }, { label: "Создать", value: "generate", primary: true }]
      });
      if (!settings) continue;
      try {
        const generated = await api.passwordVaultGenerate({ length: Number(settings.values?.length) || 20 });
        const result = await showDialog({
          title: "Сгенерированный пароль",
          message: "Сохрани его в записи сайта или скопируй. Буфер обмена очистится через 30 секунд.",
          fields: [{ name: "password", label: "Пароль", type: "password", value: generated, maxLength: 64 }],
          buttons: [{ label: "Готово", value: null }, { label: "Скопировать", value: "copy", primary: true }]
        });
        if (result?.action === "copy") {
          await api.passwordVaultCopyGenerated(generated);
          showToast("Пароль скопирован; буфер очистится через 30 секунд или при блокировке хранилища.");
        }
      } catch (error) { showToast(error.message); }
      continue;
    }

    const selected = typeof action === "object" ? action.values?.entryId : "";
    const current = entries.find(item => item.id === selected);
    if (command === "lock") {
      await api.passwordVaultLock();
      showToast("Менеджер паролей заблокирован.");
      return;
    }
    if ((command === "copy" || command === "edit" || command === "delete") && !current) {
      showToast("Сначала выбери сохранённый вход.");
      continue;
    }
    if (command === "add" || command === "edit") {
      const result = await showDialog({
        title: command === "add" ? "Добавить пароль" : "Изменить запись",
        message: command === "edit" ? "Оставь поле пароля пустым, чтобы сохранить текущий пароль." : "Пароль будет зашифрован мастер-паролем до записи на диск.",
        fields: [
          { name: "origin", label: "Адрес сайта", type: "url", value: current?.origin || "", placeholder: "https://example.com", required: true },
          { name: "title", label: "Название", value: current?.title || "", placeholder: "Название сайта" },
          { name: "username", label: "Логин или почта", value: current?.username || "", maxLength: 254 },
          { name: "password", label: "Пароль", type: "password", value: "", placeholder: command === "edit" ? "Без изменений" : "", required: command === "add", maxLength: 4096 }
        ],
        buttons: [{ label: "Отмена", value: null }, { label: "Сохранить", value: "submit", primary: true }]
      });
      if (result) {
        try {
          await api.passwordVaultSave({ ...(command === "edit" ? { id: current.id } : {}), ...result });
          showToast("Пароль сохранён.");
        } catch (error) { showToast(error.message); }
      }
    } else if (command === "copy") {
      try { await api.passwordVaultCopy(current.id); showToast("Пароль скопирован; буфер очистится через 30 секунд или при блокировке хранилища."); }
      catch (error) { showToast(error.message); }
    } else if (command === "delete") {
      if (await askConfirm("Удалить пароль?", `Удалить сохранённый вход для ${current.origin}?`, true)) {
        try { await api.passwordVaultDelete(current.id); }
        catch (error) { showToast(error.message); }
      }
    } else if (command === "change-master") {
      const result = await showDialog({
        title: "Изменить мастер-пароль",
        fields: [
          { name: "password", label: "Новый мастер-пароль (не менее 10 символов)", type: "password", required: true, maxLength: 1024 },
          { name: "confirmPassword", label: "Повтори новый пароль", type: "password", required: true, maxLength: 1024 }
        ],
        buttons: [{ label: "Отмена", value: null }, { label: "Изменить", value: "submit", primary: true }]
      });
      if (result) {
        if (result.password !== result.confirmPassword) showToast("Мастер-пароли не совпадают.");
        else {
          try { await api.passwordVaultChangeMasterPassword(result.password); showToast("Мастер-пароль изменён."); }
          catch (error) { showToast(error.message); }
        }
      }
    }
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

function placeStripGroups(root = els.tabs) {
  placeStartTab(root);
  for (const [groupId, before] of Object.entries(stripPositions())) {
    const label = root.querySelector(`[data-strip-group="${CSS.escape(groupId)}"]`);
    const target = root.querySelector(`[data-tab-id="${CSS.escape(before)}"]`);
    if (!label || !target) continue;
    const block = [label, ...root.querySelectorAll(`[data-owner="${CSS.escape(groupId)}"]`)];
    if (block.at(-1).nextElementSibling === target) continue;
    for (const node of block) target.before(node);
  }
}

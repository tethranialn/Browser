function showToast(message) {
  const dictionary = state.settings?.language === "en" ? en : ru;
  const normalized = String(message || "").trim().toLocaleLowerCase();
  els.toast.textContent = dictionary[normalized] || normalized;
  els.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("visible"), 2600);
}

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

async function aboutDialog() {
  const version = await api.appVersion();
  const english = state.settings?.language === "en";
  const result = await showDialog({
    title: "О браузере",
    pageClass: "about-page",
    message: english ? `{session::browser}\nVersion ${version}\nAuthor: tethranialn\n\nMade with the help of artificial intelligence`
      : `{session::browser}\nВерсия ${version}\nАвтор: tethranialn\n\nСоздано с использованием искусственного интеллекта`,
    sections: [{ className: "about-links", title: "GitHub", layout: "vertical", buttons: [
      { label: "Electron-версия", value: "repoElectron" },
      { label: "Rust-версия (альфа)", value: "repoRust" }
    ] }, { className: "about-links", title: "Telegram", layout: "vertical", buttons: [
      { label: "tetrania — канал с творчеством", value: "tetrania" },
      { label: "shitrania — личный telegram-канал, щитпост", value: "shitrania" }
    ] }]
  });
  if (["tetrania", "shitrania", "repoElectron", "repoRust"].includes(result)) await api.openAuthorLink(result);
}

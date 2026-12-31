const $ = id => document.getElementById(id);
const el = (tag, className, text = "") => Object.assign(document.createElement(tag), { className, textContent: text });
const STEPS = { read_page: "Читает страницу", click: "Нажимает", type_text: "Вводит текст", navigate: "Открывает адрес", list_tabs: "Смотрит вкладки",
  switch_tab: "Переключает вкладку", open_tab: "Открывает вкладку", wait_for_page: "Ждёт страницу", propose_plan: "Согласует план",
  list_folders: "Проверяет разрешённые папки", list_files: "Просматривает файлы", search_files: "Ищет в папке",
  read_file: "Читает выбранный файл", activity_journal: "Открывает журнал действий" };

// Minimal Markdown built from DOM nodes only: the reply is never treated as HTML.
function inline(parent, text) {
  for (const part of text.split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
    if (part.startsWith("`") && part.length > 2) parent.append(el("code", "", part.slice(1, -1)));
    else if (part.startsWith("**") && part.length > 4) parent.append(el("b", "", part.slice(2, -2)));
    else parent.append(part);
  }
}
function render(box, text) {
  box.replaceChildren();
  text.split("```").forEach((chunk, index) => {
    if (index % 2) {
      const code = chunk.replace(/^[\w+-]*\n/, "");
      const pre = el("pre", "", code);
      const copy = el("button", "copy", "Копировать");
      copy.onclick = () => navigator.clipboard.writeText(code);
      box.append(pre, copy);
      return;
    }
    for (const line of chunk.split("\n")) {
      const heading = /^#{1,4}\s+(.*)/.exec(line), item = /^\s*[-*]\s+(.*)/.exec(line);
      const row = el("div", heading ? "heading" : item ? "item" : "line");
      inline(row, heading?.[1] ?? item?.[1] ?? line);
      box.append(row);
    }
  });
}
function add(text, me) {
  const box = el("div", me ? "msg me" : "msg");
  if (me) box.textContent = text; else render(box, text);
  $("log").append(box);
  box.scrollIntoView();
  return box;
}

let config = null, editing = "", busy = false, live = null, liveText = "";
function fillProfile(profile) {
  editing = profile?.id || "";
  $("name").value = profile?.name || "";
  $("provider").value = profile?.provider || "anthropic";
  $("modelId").value = profile?.model || (editing ? "" : "claude-sonnet-5-6");
  $("baseUrl").value = profile?.baseUrl || "";
  $("effort").value = profile?.effort || "";
  $("key").value = "";
  $("key").placeholder = profile?.hasKey ? "Ключ сохранён" : "";
}
function fill(next) {
  config = next;
  document.documentElement.dataset.theme = next.theme;
  $("model").replaceChildren(...next.profiles.map(item => new Option(item.name, item.id)));
  $("model").value = next.active;
  for (const id of ["enabled", "askEach", "stream"]) $(id).checked = next[id];
  $("instructions").value = next.instructions;
  $("maxSteps").value = next.maxSteps;
  fillProfile(next.profiles.find(item => item.id === next.active));
}
const report = error => add(error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
ai.call("status").then(next => { fill(next); $("settings").hidden = next.enabled && next.profiles.some(item => item.hasKey); });
$("gear").onclick = () => { $("settings").hidden = !$("settings").hidden; };
$("close").onclick = () => ai.call("close");
$("wide").onclick = () => ai.call("wide");
$("model").onchange = async () => fill(await ai.call("use", $("model").value));
$("addModel").onclick = () => fillProfile(null);
$("forget").onclick = async () => { if (editing) fill(await ai.call("forget", editing)); };
$("settings").onsubmit = async event => {
  event.preventDefault();
  const data = { id: editing, model: $("modelId").value };
  for (const id of ["name", "provider", "key", "baseUrl", "effort", "instructions", "maxSteps"]) data[id] = $(id).value;
  for (const id of ["enabled", "askEach", "stream"]) data[id] = $(id).checked;
  try { fill(await ai.call("save", data)); $("settings").hidden = true; } catch (error) { report(error); }
};

const listChats = async () => {
  const chats = await ai.call("chats");
  $("chats").replaceChildren(new Option("История чатов…", ""), ...chats.map(chat => new Option(chat.title, chat.id)));
};
const clearLog = () => { $("log").replaceChildren(); $("confirm").hidden = true; };
$("reset").onclick = () => { ai.call("reset"); clearLog(); listChats(); };
$("chats").onchange = async () => {
  if (!$("chats").value) return;
  const log = await ai.call("open", $("chats").value);
  clearLog();
  for (const item of log) add(item.text, item.me);
};
$("remove").onclick = async () => { await ai.call("delete"); clearLog(); listChats(); };
listChats().catch(report);

async function ask(text) {
  if (!text || busy) return;
  busy = true; liveText = "";
  $("send").textContent = "■"; $("send").title = "Остановить";
  add(text, true);
  live = add("…");
  const started = Date.now();
  const clock = el("small", "meta");
  $("log").append(clock);
  const timer = setInterval(() => { clock.textContent = `${clock.dataset.step || "Думает"} · ${Math.round((Date.now() - started) / 1000)} с`; }, 500);
  try {
    const reply = await ai.call("send", text);
    render(live, reply.text);
    clock.textContent = `${reply.seconds.toFixed(1)} с`;
    const copy = el("button", "copy", "Копировать ответ");
    copy.onclick = () => navigator.clipboard.writeText(reply.text);
    live.append(copy);
  } catch (error) { live.remove(); clock.remove(); report(error); }
  clearInterval(timer);
  busy = false; live = null; $("send").textContent = "➤"; $("send").title = ""; $("confirm").hidden = true; listChats();
}
$("chat").onsubmit = event => {
  event.preventDefault();
  if (busy) return ai.call("stop");
  const text = $("prompt").value.trim();
  $("prompt").value = "";
  ask(text);
};
$("prompt").onkeydown = event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (!busy) $("chat").requestSubmit(); } };
for (const button of document.querySelectorAll("#quick button")) button.onclick = () => ask(button.dataset.ask);
ai.onDelta(text => { if (!live) return; liveText += text; render(live, liveText); $("log").scrollTop = $("log").scrollHeight; });
ai.onStep(name => { const clock = $("log").querySelector("small:last-of-type"); if (clock) clock.dataset.step = STEPS[name] || name; });
ai.onConfirm(text => { $("manage").hidden = true; delete document.body.dataset.manage; $("confirm").querySelector("p").textContent = text; $("confirm").hidden = false; });
for (const [id, ok] of [["yes", true], ["no", false]]) $(id).onclick = () => { $("confirm").hidden = true; ai.call("answer", ok); };

const bar = document.querySelector("header");
let grip = null;
bar.style.cursor = "move";
bar.addEventListener("pointerdown", event => {
  if (event.button !== 0 || event.target.closest("button,select")) return;
  grip = { x: event.screenX, y: event.screenY };
  bar.setPointerCapture(event.pointerId);
});
bar.addEventListener("pointermove", event => {
  if (!grip) return;
  window.ai.call("move", { x: event.screenX - grip.x, y: event.screenY - grip.y });
  grip = { x: event.screenX, y: event.screenY };
});
bar.addEventListener("pointerup", () => { grip = null; });


async function managePanel(kind) {
  $("settings").hidden = true;
  const panel = $("manage");
  panel.hidden = false;
  document.body.dataset.manage = "true";
  panel.replaceChildren();
  const heading = el("div", "manage-heading");
  const title = el("b", "", kind === "folders" ? "Папка помощника" : "Журнал действий");
  const back = el("button", "", "← Назад");
  back.onclick = () => { panel.hidden = true; delete document.body.dataset.manage; };
  heading.append(title, back);
  panel.append(heading);
  const showError = error => {
    const row = el("p", "manage-error", error.message || String(error));
    panel.append(row);
  };
  if (kind === "folders") {
    try {
      let state = await ai.call("folders");
      const renderFolders = () => {
        panel.querySelectorAll(".manage-content").forEach(node => node.remove());
        const content = el("div", "manage-content");
        const enabledRow = el("label", "manage-enabled");
        const enabled = document.createElement("input");
        enabled.type = "checkbox"; enabled.checked = state.enabled;
        enabled.onchange = async () => {
          try { state = await ai.call("folder-toggle", enabled.checked); await managePanel("folders"); }
          catch (error) { showError(error); }
        };
        enabledRow.append(enabled, el("span", "", "Разрешить помощнику доступ к выбранным папкам"));
        content.append(enabledRow);
        const hint = el("p", "manage-hint", "Помощник видит только эти папки. Скрытые файлы, пароли, ключи и секреты исключаются.");
        content.append(hint);
        for (const root of state.roots) {
          const row = el("div", "folder-row");
          const details = el("div", "folder-details");
          details.append(el("b", "", root.name), el("small", "", root.path));
          const remove = el("button", "folder-remove", "Убрать");
          remove.onclick = async () => {
            try { await ai.call("folder-remove", root.id); await managePanel("folders"); }
            catch (error) { showError(error); }
          };
          row.append(details, remove); content.append(row);
        }
        const add = el("button", "primary manage-add", "＋ Добавить папки");
        add.onclick = async () => {
          try { await ai.call("folder-add"); await managePanel("folders"); }
          catch (error) { showError(error); }
        };
        content.append(add);
        if (!state.roots.length) content.append(el("p", "manage-empty", "Папки ещё не выбраны."));
        panel.append(content);
      };
      renderFolders();
    } catch (error) { showError(error); }
  } else {
    try {
      const rows = await ai.call("journal");
      const content = el("div", "manage-content journal-list");
      if (!rows.length) content.append(el("p", "manage-empty", "Записей пока нет."));
      for (const item of rows) {
        const row = el("div", "journal-row");
        const when = el("small", "", new Date(item.at).toLocaleString());
        const label = ({ list: "Просмотр папки", search: "Поиск", read: "Чтение файла", attach: "Прикрепление" })[item.action] || item.action;
        row.append(el("b", "", label));
        row.append(el("div", "journal-path", [item.folder, item.path].filter(Boolean).join(" / ")));
        if (item.query) row.append(el("div", "", "Запрос: " + item.query));
        if (item.destination) row.append(el("div", "", "Куда: " + item.destination));
        if (item.count != null) row.append(el("div", "", "Результатов: " + item.count));
        row.append(when); content.append(row);
      }
      panel.append(content);
    } catch (error) { showError(error); }
  }
}
$("folders").onclick = () => managePanel("folders");
$("journal").onclick = () => managePanel("journal");

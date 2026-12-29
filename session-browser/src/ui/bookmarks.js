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

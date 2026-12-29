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

async function drawSideStrip(payload = { action: "list" }) {
  const sites = await api.sidebar(payload);
  document.body.classList.toggle("has-side-panel", sites.some(site => site.open));
  sideStrip.replaceChildren(...sites.map(site => {
    const button = make("button", `side-item${site.open ? " active" : ""}`, site.icon ? "" : site.name.replace(/^www\./, "").slice(0, 1).toUpperCase());
    button.title = site.name;
    button.draggable = true;
    button.addEventListener("dragstart", event => event.dataTransfer.setData("text/side-site", site.url));
    button.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("text/side-site")) event.preventDefault(); });
    button.addEventListener("drop", event => {
      event.preventDefault();
      const url = event.dataTransfer.getData("text/side-site");
      if (url) run(() => drawSideStrip({ action: "move", url, before: site.url }));
    });
    if (site.icon) { const image = make("img", "side-icon"); image.src = site.icon; image.alt = ""; button.append(image); }
    button.addEventListener("contextmenu", event => { event.preventDefault(); run(() => drawSideStrip({ action: "menu", url: site.url })); });
    button.addEventListener("click", () => run(() => drawSideStrip({ action: "toggle", url: site.url })));
    return button;
  }));
  const plus = make("button", "side-item", "+");
  plus.title = "Добавить сайт";
  plus.addEventListener("dragover", event => event.preventDefault());
  plus.addEventListener("drop", event => {
    const url = event.dataTransfer.getData("text/side-site");
    if (url) run(() => drawSideStrip({ action: "move", url, before: null }));
  });
  plus.addEventListener("click", () => run(() => drawSideStrip({ action: "add" })));
  sideStrip.append(plus);
}

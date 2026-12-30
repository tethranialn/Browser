// Drag motion is limited to an explicit drag gesture; ordinary renders stay still.
const SORTABLE = ".tab-chip, .group-chip, .side-item, .bar-bookmark, .bookmark-row, .nav-button[draggable=true]";
const motionOn = () => !document.body.classList.contains("no-animations") && !matchMedia("(prefers-reduced-motion: reduce)").matches;
// Layout changes are intentionally not animated. The old FLIP observer treated
// normal widget refreshes and group renders as movement, causing visible jitter.
// Drag and drop: neighbours move aside while the pointer is over the list.
let drag = null;
let replaying = false;
function endDrag() {
  for (const item of drag?.items || []) { item.style.translate = ""; item.style.transition = ""; }
  drag?.source.classList.remove("motion-source");
  drag = null;
}
document.addEventListener("dragstart", event => {
  const source = event.target.closest?.(SORTABLE);
  if (!source || !motionOn()) return;
  const items = [...source.parentElement.children].filter(item => item.matches(SORTABLE) && item.offsetWidth);
  const rects = items.map(item => item.getBoundingClientRect());
  drag = { source, items, rects, from: items.indexOf(source), to: items.indexOf(source),
    vertical: rects.length > 1 && Math.abs(rects[1].y - rects[0].y) > Math.abs(rects[1].x - rects[0].x) };
  setTimeout(() => drag?.source.classList.add("motion-source"));
}, true);
document.addEventListener("dragover", event => {
  if (!drag) return;
  const { rects, vertical, from } = drag;
  const inside = rects.some(rect => vertical ? event.clientX >= rect.left - 20 && event.clientX <= rect.right + 20
    : event.clientY >= rect.top - 20 && event.clientY <= rect.bottom + 20);
  const point = vertical ? event.clientY : event.clientX;
  const middle = rect => vertical ? rect.y + rect.height / 2 : rect.x + rect.width / 2;
  // The new position is the number of other items whose middle is before the pointer.
  drag.to = inside ? rects.filter((rect, index) => index !== from && middle(rect) < point).length : from;
  const size = vertical ? rects[from].height : rects[from].width;
  drag.items.forEach((item, index) => {
    const shift = index > from && index <= drag.to ? -size : index < from && index >= drag.to ? size : 0;
    item.style.transition = "translate .16s ease";
    item.style.translate = vertical ? `0 ${shift}px` : `${shift}px 0`;
  });
  if (inside) event.preventDefault();
}, true);
document.addEventListener("drop", event => {
  if (!drag || replaying || drag.to === drag.from) return;
  // The shifted items are no longer under the pointer, so hand the drop to the intended one.
  const target = drag.items[drag.to];
  event.preventDefault();
  event.stopPropagation();
  endDrag();
  replaying = true;
  target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: event.dataTransfer }));
  replaying = false;
}, true);
document.addEventListener("dragend", endDrag, true);

// After closing with the cross, tabs keep their width while the pointer stays on the strip.
// The width is set on the strip: its tabs are replaced on every render.
document.addEventListener("click", event => {
  const chip = event.target.closest?.(".tab-row .tab-chip");
  if (!chip || event.target.closest("button")?.textContent !== "×") return;
  const list = document.getElementById("tabs"), strip = list.closest(".tab-row");
  list.style.setProperty("--locked-width", `${chip.getBoundingClientRect().width}px`);
  list.classList.add("locked");
  strip.addEventListener("mouseleave", () => list.classList.remove("locked"), { once: true });
}, true);


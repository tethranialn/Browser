// Minimal page-side bridge: report editable focus so main-process shortcuts
// can work while a WebContentsView owns keyboard focus without stealing input
// from forms, search fields, or contenteditable regions.
const { ipcRenderer } = require("electron");

let lastActivitySent = 0;
let lastEditableState = null;

function reportActivity() {
  const now = Date.now();
  if (now - lastActivitySent < 4000) return;
  lastActivitySent = now;
  ipcRenderer.send("browser:activity");
}

function isTextControl(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
  const tag = String(element.tagName || "").toLowerCase();
  const type = String(element.type || "").toLowerCase();
  return tag === "textarea"
    || tag === "select"
    // Cross-origin iframe focus cannot be inspected safely from this preload;
    // conservatively treat it as editable so shortcuts never steal typing.
    || tag === "iframe"
    || tag === "object"
    || tag === "embed"
    || (tag === "input" && !["button", "submit", "reset", "checkbox", "radio", "color", "file", "image"].includes(type))
    || element.isContentEditable === true
    || element.getAttribute?.("role") === "textbox"
    || element.getAttribute?.("aria-multiline") === "true";
}

function deepActiveElement(root = document) {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function reportEditableFocus(force = false) {
  const editable = isTextControl(deepActiveElement());
  if (!force && editable === lastEditableState) return;
  lastEditableState = editable;
  ipcRenderer.send("browser:editable-focus", editable);
}

for (const eventName of ["pointerdown", "pointermove", "wheel", "touchstart", "scroll", "keydown"]) {
  window.addEventListener(eventName, reportActivity, { capture: true, passive: true });
}

document.addEventListener("focusin", () => reportEditableFocus(true), true);
document.addEventListener("focusout", () => setTimeout(() => reportEditableFocus(true), 0), true);
window.addEventListener("blur", () => {
  lastEditableState = false;
  ipcRenderer.send("browser:editable-focus", false);
});
window.addEventListener("focus", () => reportEditableFocus(true));
reportEditableFocus(true);

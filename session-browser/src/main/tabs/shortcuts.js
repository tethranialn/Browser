"use strict";

const PAGE_COMMANDS = {
  KeyF: "find", KeyL: "address", KeyT: "new-tab", KeyW: "close-tab", KeyR: "reload", KeyP: "print", KeyD: "bookmark", KeyH: "history",
  Equal: "zoom-in", NumpadAdd: "zoom-in", Minus: "zoom-out", NumpadSubtract: "zoom-out",
  Digit0: "zoom-reset", Numpad0: "zoom-reset"
};

function resolveBrowserShortcut(input, editableFocus = false) {
  if (!input || (input.repeat || input.isAutoRepeat) || input.alt || input.meta) return null;
  if (!input.control) return !input.shift ? ({ F5: "reload", F11: "fullscreen" }[input.key] || null) : null;
  // Physical key codes, so these work in any keyboard layout and inside text fields.
  if (input.shift && input.code === "KeyA") return "tab-search";
  if (input.shift && input.code === "KeyT") return "reopen-tab";
  if (input.shift && input.code === "KeyN") return "anonymous-tab";
  const command = PAGE_COMMANDS[input.code];
  if (command && (!input.shift || command === "zoom-in")) return command;
  if (editableFocus) return null;
  const digitCode = /^(?:Digit|Numpad)([1-9])$/.exec(String(input.code || ""));
  const key = digitCode ? digitCode[1] : String(input.key || "").toLowerCase();
  if (input.shift) {
    if (key === "arrowright") return "next-group";
    if (key === "arrowleft") return "previous-group";
    if (/^[1-9]$/.test(key)) return `group-${key}`;
    return null;
  }
  if (key === "arrowright") return "next-tab";
  if (key === "arrowleft") return "previous-tab";
  if (/^[1-9]$/.test(key)) return `tab-${key}`;
  return null;
}

module.exports = { resolveBrowserShortcut };

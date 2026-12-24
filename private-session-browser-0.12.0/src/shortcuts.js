"use strict";

function resolveBrowserShortcut(input, editableFocus = false) {
  if (!input || editableFocus || (input.repeat || input.isAutoRepeat) || !input.control || input.alt || input.meta) return null;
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

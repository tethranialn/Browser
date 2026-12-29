const nodeNet = require("node:net");

const PERMISSION_RULE_NAMES = new Set([
  "media-audio", "media-video", "display-capture", "geolocation", "geolocation-approximate",
  "notifications", "clipboard-read", "clipboard-sanitized-write", "midi", "midiSysex",
  "pointerLock", "fullscreen", "openExternal", "serial", "usb", "hid", "local-fonts",
  "idle-detection", "local-network", "loopback-network"
]);

function parseWebUrl(value) {
  const url = new URL(String(value));
  if (!(url.protocol === "http:" || url.protocol === "https:")) {
    throw new Error("Разрешены только адреса HTTP и HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("Нельзя указывать логин или пароль внутри адреса сайта.");
  }
  return url;
}

function normalizePermissionRules(input, validSessionKeys) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const validKeys = validSessionKeys instanceof Set ? validSessionKeys : new Set();
  const normalized = {};
  for (const [sessionKey, byOrigin] of Object.entries(input).slice(0, 1000)) {
    if (!validKeys.has(sessionKey) || !byOrigin || typeof byOrigin !== "object" || Array.isArray(byOrigin)) continue;
    const origins = {};
    for (const [origin, byPermission] of Object.entries(byOrigin).slice(0, 1000)) {
      let canonicalOrigin;
      try {
        const parsed = new URL(origin);
        if (!(parsed.protocol === "http:" || parsed.protocol === "https:") || parsed.origin !== origin) continue;
        canonicalOrigin = parsed.origin;
      } catch { continue; }
      if (!byPermission || typeof byPermission !== "object" || Array.isArray(byPermission)) continue;
      const rules = {};
      for (const [name, value] of Object.entries(byPermission)) {
        if (PERMISSION_RULE_NAMES.has(name) && (value === "allow" || value === "deny")) rules[name] = value;
      }
      if (Object.keys(rules).length) origins[canonicalOrigin] = rules;
    }
    if (Object.keys(origins).length) normalized[sessionKey] = origins;
  }
  return normalized;
}

function importedAccountCredentials(account, includePasswords) {
  if (includePasswords) return { ...account };
  return { ...account, encryptedPassword: null, hasPassword: false };
}

module.exports = {
  parseWebUrl,
  normalizePermissionRules,
  importedAccountCredentials
};

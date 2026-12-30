const { toPersistentCookie } = require("./session-cookies");

// Flush pending cookie writes before reading so an export is a durable snapshot.
async function collectCookies(ses) {
  if (typeof ses.cookies.flushStore === "function") await ses.cookies.flushStore();
  const cookies = await ses.cookies.get({});
  if (!Array.isArray(cookies)) throw new Error("Не удалось получить список cookies из профиля.");
  return cookies;
}

// Restore cookies independently: one site cookie rejected by Chromium must not
// prevent the remaining cookies or profiles from being imported.
async function applyCookies(ses, cookies) {
  const source = Array.isArray(cookies) ? cookies : [];
  const results = await Promise.allSettled(source.map(async cookie => {
    if (!cookie || typeof cookie !== "object") throw new Error("Некорректная запись cookie.");
    const details = toPersistentCookie(cookie);
    if (!cookie.session && Number.isFinite(cookie.expirationDate) && cookie.expirationDate > 0) {
      details.expirationDate = cookie.expirationDate;
    }
    await ses.cookies.set(details);
  }));
  const imported = results.filter(result => result.status === "fulfilled").length;
  let flushError = null;
  if (imported && typeof ses.cookies.flushStore === "function") {
    try { await ses.cookies.flushStore(); }
    catch (error) { flushError = error.message || String(error); }
  }
  return {
    imported,
    failed: results.length - imported,
    flushError
  };
}

module.exports = { collectCookies, applyCookies };

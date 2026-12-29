const { toPersistentCookie } = require("./session-cookies");

// Cookies on disk are tied to this computer's key, so moving them needs a decrypted copy.
async function collectCookies(ses) {
  return ses.cookies.get({});
}

async function applyCookies(ses, cookies) {
  const results = await Promise.allSettled((cookies || []).map(cookie => {
    const details = toPersistentCookie(cookie);
    if (!cookie.session && cookie.expirationDate) details.expirationDate = cookie.expirationDate;
    return ses.cookies.set(details);
  }));
  return results.filter(result => result.status === "fulfilled").length;
}

module.exports = { collectCookies, applyCookies };

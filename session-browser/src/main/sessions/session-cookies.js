const KEEP_DAYS = 30;

// Chromium drops cookies without an expiry date on exit, which signs the user out of many sites.
function toPersistentCookie(cookie, now = Date.now()) {
  const host = cookie.domain.replace(/^\./, "");
  const result = {
    url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path || "/"}`,
    name: cookie.name, value: cookie.value, path: cookie.path,
    secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite,
    expirationDate: Math.floor(now / 1000) + KEEP_DAYS * 86400
  };
  if (!cookie.hostOnly) result.domain = cookie.domain;
  return result;
}

async function keepSessionCookies(ses) {
  const cookies = await ses.cookies.get({ session: true });
  await Promise.allSettled(cookies.map(cookie => ses.cookies.set(toPersistentCookie(cookie))));
}

module.exports = { toPersistentCookie, keepSessionCookies };

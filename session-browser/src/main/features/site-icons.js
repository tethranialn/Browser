const ICON_MAX_BYTES = 200 * 1024;
const PAGE_MAX_BYTES = 256 * 1024;
const WEB_PROTOCOLS = new Set(["http:", "https:"]);

function safeWebUrl(value, base) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    if (!WEB_PROTOCOLS.has(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function parseTagAttributes(tag) {
  const attributes = {};
  const pattern = /([^\s=/>]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of tag.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (name === "link") continue;
    attributes[name] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attributes;
}

function parseIconCandidates(html, address) {
  const base = safeWebUrl(address);
  if (!base) return [];
  const found = [];
  const seen = new Set();
  for (const match of String(html).matchAll(/<link\b[^>]*>/gi)) {
    const attributes = parseTagAttributes(match[0]);
    const rel = String(attributes.rel || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!rel.some(value => ["icon", "apple-touch-icon", "apple-touch-icon-precomposed", "mask-icon"].includes(value))) continue;
    const icon = safeWebUrl(attributes.href, base);
    if (!icon) continue;
    icon.hash = "";
    if (!seen.has(icon.href)) {
      seen.add(icon.href);
      found.push(icon.href);
    }
  }
  return found;
}

async function readBounded(response, limit) {
  const length = Number(response.headers?.get("content-length"));
  if (Number.isFinite(length) && length > limit) return null;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > limit) {
          await reader.cancel();
          return null;
        }
        chunks.push(chunk);
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    return Buffer.concat(chunks, total);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length <= limit ? bytes : null;
}

function imageMime(response, url, bytes) {
  const declared = String(response.headers?.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (declared.startsWith("image/")) return declared;
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("ascii"))) return "image/gif";
  if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return "image/x-icon";
  if (/\.svg(?:$|[?#])/i.test(url) && /<svg[\s>]/i.test(bytes.subarray(0, Math.min(bytes.length, 1024)).toString("utf8"))) return "image/svg+xml";
  return "";
}

async function resolveSiteIcon(address, fetchImpl, options = {}) {
  const base = safeWebUrl(address);
  if (!base || typeof fetchImpl !== "function") return "";
  const timeoutMs = Math.max(500, Number(options.timeoutMs) || 4000);
  const maxIconBytes = Math.max(1024, Number(options.maxIconBytes) || ICON_MAX_BYTES);
  const maxPageBytes = Math.max(4096, Number(options.maxPageBytes) || PAGE_MAX_BYTES);
  const request = url => fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
  const candidates = [];

  const page = await request(base.href);
  if (page?.ok) {
    const type = String(page.headers?.get("content-type") || "").toLowerCase();
    if (type.includes("text/html") || type.includes("application/xhtml+xml")) {
      const bytes = await readBounded(page, maxPageBytes).catch(() => null);
      if (bytes) candidates.push(...parseIconCandidates(bytes.toString("utf8"), base.href));
    }
  }

  const fallback = new URL("/favicon.ico", base).href;
  if (!candidates.includes(fallback)) candidates.push(fallback);

  for (const url of candidates) {
    const response = await request(url);
    if (!response?.ok) continue;
    const bytes = await readBounded(response, maxIconBytes).catch(() => null);
    if (!bytes?.length) continue;
    const mime = imageMime(response, url, bytes);
    if (mime) return `data:${mime};base64,${bytes.toString("base64")}`;
  }
  return "";
}

module.exports = { ICON_MAX_BYTES, PAGE_MAX_BYTES, parseIconCandidates, resolveSiteIcon };

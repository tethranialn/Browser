// Cookie and Chromium-profile transfer regression tests. Run: npm run smoke
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { collectCookies, applyCookies } = require("../src/main/sessions/cookie-transfer");
const { preparePartitionImport, recoverPartitionImport } = require("../src/main/sessions/partition-transaction");
const { shouldImportPartitionProfile, isSafeProfileRelativePath } = require("../src/main/data/backup/utils");

async function testCookies() {
  const saved = [];
  let flushes = 0;
  let gets = 0;
  const session = {
    cookies: {
      async get() { gets += 1; return [{ name: "snapshot", value: "ok" }]; },
      async set(details) {
        saved.push(details);
        if (details.name === "broken") throw new Error("mock rejected cookie");
      },
      async flushStore() { flushes += 1; }
    }
  };

  const snapshot = await collectCookies(session);
  assert.deepStrictEqual(snapshot, [{ name: "snapshot", value: "ok" }]);
  assert.strictEqual(gets, 1);
  assert.strictEqual(flushes, 1, "cookie store was not flushed before export");

  const now = Math.floor(Date.now() / 1000);
  const expiry = now + 3600;
  const result = await applyCookies(session, [
    {
      domain: ".example.com", name: "persistent", value: "secret", path: "/",
      secure: true, httpOnly: true, sameSite: "strict", hostOnly: false,
      session: false, expirationDate: expiry
    },
    {
      domain: "login.example.net", name: "session", value: "temporary", path: "/auth",
      secure: false, httpOnly: false, sameSite: "lax", hostOnly: true, session: true
    },
    {
      domain: ".example.org", name: "broken", value: "nope", path: "/",
      secure: true, httpOnly: true, sameSite: "lax", hostOnly: false, session: false
    },
    null
  ]);

  assert.deepStrictEqual(result, { imported: 2, failed: 2, flushError: null });
  assert.strictEqual(saved[0].domain, ".example.com");
  assert.strictEqual(saved[0].url, "https://example.com/");
  assert.strictEqual(saved[0].expirationDate, expiry, "persistent cookie expiry changed during transfer");
  assert.strictEqual(saved[0].httpOnly, true);
  assert.strictEqual(saved[0].sameSite, "strict");
  assert.strictEqual(saved[1].url, "http://login.example.net/auth");
  assert.strictEqual(saved[1].domain, undefined, "host-only cookie was widened to subdomains");
  assert.ok(saved[1].expirationDate >= now + 29 * 86400, "session cookie was not made persistent for 30 days");
  assert.strictEqual(flushes, 2, "imported cookies were not flushed to disk");

  assert.strictEqual(shouldImportPartitionProfile("merge", true), false);
  assert.strictEqual(shouldImportPartitionProfile("merge", false), true);
  assert.strictEqual(shouldImportPartitionProfile("replace", true), true);
  assert.strictEqual(shouldImportPartitionProfile("keep", false), false);
  assert.strictEqual(isSafeProfileRelativePath("../outside"), false);
  assert.strictEqual(isSafeProfileRelativePath("Cookies"), true);
}

function partition(name, content) {
  return {
    name,
    files: [{ path: "Cookies", data: Buffer.from(content).toString("base64") }]
  };
}

function testProfileRecovery(root, committed) {
  const sessionDataRoot = path.join(root, "session-data");
  const partitionsRoot = path.join(sessionDataRoot, "Partitions");
  const markerPath = path.join(root, "session-import.json");
  const stateFile = path.join(root, "state.json");
  const accountsFile = path.join(root, "accounts.json");
  const sourceName = "psb_tab_tab_source";
  const destinationName = "psb_tab_tab_destination";
  const destination = path.join(partitionsRoot, destinationName);
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, "Cookies"), "old-profile");

  const transactionId = committed ? "a".repeat(32) : "b".repeat(32);
  const stateData = Buffer.from(JSON.stringify({ __psbSessionImportTransactionId: transactionId }));
  const accountsData = Buffer.from(JSON.stringify({ version: 1, accounts: [] }));
  preparePartitionImport({
    markerPath,
    sessionDataRoot,
    partitions: [partition(sourceName, "imported-profile")],
    partitionMap: new Map([[sourceName, destinationName]]),
    transactionId,
    stateData,
    accountsData
  });

  assert.strictEqual(fs.readFileSync(path.join(destination, "Cookies"), "utf8"), "imported-profile");
  if (committed) {
    fs.writeFileSync(stateFile, stateData);
    fs.writeFileSync(accountsFile, accountsData);
  }

  const result = recoverPartitionImport({ markerPath, sessionDataRoot, stateFile, accountsFile });
  assert.strictEqual(result, committed ? "committed" : "rolled-back");
  assert.strictEqual(fs.existsSync(markerPath), false, "transaction journal was left behind");
  assert.strictEqual(
    fs.readFileSync(path.join(destination, "Cookies"), "utf8"),
    committed ? "imported-profile" : "old-profile",
    "profile recovery left the wrong Chromium data in place"
  );
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-"));
  try {
    await testCookies();
    testProfileRecovery(path.join(root, "committed"), true);
    testProfileRecovery(path.join(root, "rolled-back"), false);
    console.log("transfer: ok");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

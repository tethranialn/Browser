// Master-password vault crypto and browser CSV import regression tests.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { commitJsonPairTransaction } = require("../src/main/core/persistence");
const {
  createVault, unlockVault, encryptWithKey, parsePasswordCsv, normalizeOrigin, validateEntries
} = require("../src/main/data/password-vault-core");

(async () => {
  const password = "master-secret-123";
  const created = await createVault(password, []);
  const id = `vault_${"a".repeat(24)}`;
  const entries = [{
    id,
    origin: "https://example.com/login",
    title: "Example",
    username: "alice@example.com",
    password: "p@ss,word\nwith newline",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z"
  }];
  const envelope = encryptWithKey(created.key, created.salt, entries);
  const reopened = await unlockVault(password, envelope);
  assert.deepStrictEqual(reopened.entries, validateEntries(entries));
  assert.notStrictEqual(envelope.ciphertext, Buffer.from(JSON.stringify({ entries })).toString("base64"));
  await assert.rejects(() => unlockVault("wrong-master-password", envelope), /Неверный мастер-пароль/);
  await assert.rejects(() => createVault("short", []), /не менее 10/);
  assert.strictEqual(normalizeOrigin("https://example.com/path?q=1"), "https://example.com");
  assert.throws(() => normalizeOrigin("file:///etc/passwd"), /HTTP и HTTPS/);

  const csv = [
    "name,url,username,password",
    '"Site, Work",https://example.org/login,alice,"p,ass"',
    'Another,https://example.net,bob,"line one',
    'line two"'
  ].join("\r\n");
  const imported = parsePasswordCsv(csv);
  assert.strictEqual(imported.length, 2);
  assert.deepStrictEqual(imported[0], {
    origin: "https://example.org",
    title: "Site, Work",
    username: "alice",
    password: "p,ass"
  });
  assert.strictEqual(imported[1].password, "line one\r\nline two");
  assert.throws(() => parsePasswordCsv("title,password\nexample,secret"), /URL и Password/);
  assert.throws(() => validateEntries([{ ...entries[0], id: "broken" }]), /идентификатор/);

  // The encrypted vault joins state and account data in the same journaled transaction.
  const transactionRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vault-transaction-"));
  try {
    const stateFile = path.join(transactionRoot, "browser-state.json");
    const accountsFile = path.join(transactionRoot, "accounts.json");
    const vaultFile = path.join(transactionRoot, "password-vault.json");
    const markerFile = path.join(transactionRoot, "profile-transaction.json");
    commitJsonPairTransaction(markerFile, [
      { path: stateFile, data: JSON.stringify({ version: 1 }) },
      { path: accountsFile, data: JSON.stringify({ accounts: [] }) },
      { path: vaultFile, data: JSON.stringify(envelope) }
    ]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(stateFile, "utf8")), { version: 1 });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(accountsFile, "utf8")), { accounts: [] });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(vaultFile, "utf8")), envelope);
    assert.strictEqual(fs.existsSync(markerFile), false, "profile transaction journal was not finalized");
  } finally {
    fs.rmSync(transactionRoot, { recursive: true, force: true });
  }

  created.key.fill(0);
  reopened.key.fill(0);
  console.log("password vault: ok");
})().catch(error => {
  console.error(error);
  process.exit(1);
});

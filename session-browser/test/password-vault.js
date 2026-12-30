// Master-password vault crypto and browser CSV import regression tests.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { commitJsonPairTransaction } = require("../src/main/core/persistence");
const {
  FORMAT, VERSION, createVault, unlockVault, encryptWithKey, parsePasswordCsv,
  normalizeOrigin, validateEntries, validateNeverSaveOrigins, passwordStrength, auditPasswords, generatePassword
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
  const neverSaveOrigins = validateNeverSaveOrigins(["https://example.net/path", "https://example.net"]);
  assert.deepStrictEqual(neverSaveOrigins, ["https://example.net"]);
  const envelope = encryptWithKey(created.key, created.salt, entries, neverSaveOrigins);
  const reopened = await unlockVault(password, envelope);
  assert.deepStrictEqual(reopened.entries, validateEntries(entries));
  assert.deepStrictEqual(reopened.neverSaveOrigins, neverSaveOrigins);

  // The previous encrypted payload contains only { entries }; unlock must still accept it.
  const legacyIv = crypto.randomBytes(12);
  const legacyCipher = crypto.createCipheriv("aes-256-gcm", created.key, legacyIv);
  legacyCipher.setAAD(Buffer.from(`${FORMAT}:${VERSION}`));
  const legacyPlaintext = Buffer.from(JSON.stringify({ entries: validateEntries(entries) }), "utf8");
  const legacyCiphertext = Buffer.concat([legacyCipher.update(legacyPlaintext), legacyCipher.final()]);
  const legacyEnvelope = {
    ...envelope,
    iv: legacyIv.toString("base64"),
    tag: legacyCipher.getAuthTag().toString("base64"),
    ciphertext: legacyCiphertext.toString("base64")
  };
  const legacyReopened = await unlockVault(password, legacyEnvelope);
  assert.deepStrictEqual(legacyReopened.neverSaveOrigins, [], "older password-vault files must still unlock");

  const reusedEntries = [
    { ...entries[0] },
    { ...entries[0], id: `vault_${"b".repeat(24)}`, origin: "https://other.example" }
  ];
  const audit = auditPasswords(reusedEntries);
  assert.ok(audit.every(item => item.reused && item.reuseCount === 2));
  assert.ok(audit.every(item => ["weak", "medium", "strong"].includes(item.strength)));
  assert.equal(passwordStrength("aaaaaaaaaaaaA1!"), "weak", "long repeated-character passwords are weak");
  const generated = generatePassword({ length: 24 });
  assert.equal(generated.length, 24);
  assert.match(generated, /[a-z]/);
  assert.match(generated, /[A-Z]/);
  assert.match(generated, /[0-9]/);
  assert.match(generated, /[^a-zA-Z0-9]/);
  assert.throws(() => generatePassword({ length: 8 }), /12 до 64/);
  assert.throws(() => validateNeverSaveOrigins(["file:///etc/passwd"]), /HTTP и HTTPS/);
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
  legacyReopened.key.fill(0);
  console.log("password vault: ok");
})().catch(error => {
  console.error(error);
  process.exit(1);
});

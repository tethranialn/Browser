const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { preparePartitionImport, recoverPartitionImport } = require("../src/partition-transaction");

function makeTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "psb-partition-test-"));
}

function write(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, data);
}

function setup() {
  const root = makeTemp();
  const stateFile = path.join(root, "config", "browser-state.json");
  const accountsFile = path.join(root, "config", "accounts.json");
  const markerPath = path.join(root, "config", "session-import-transaction.json");
  const sessionDataRoot = path.join(root, "sessionData");
  write(stateFile, "old-state");
  write(accountsFile, "old-accounts");
  write(path.join(sessionDataRoot, "Partitions", "psb_tab_tab_old", "Cookies"), "old-cookie-db");
  return { root, stateFile, accountsFile, markerPath, sessionDataRoot };
}

const newPartition = {
  name: "psb_tab_tab_exported",
  files: [{ path: "Cookies", data: Buffer.from("new-cookie-db").toString("base64") }]
};

function prepare(env, stateData = null, accountsData = "new-accounts", transactionId = "a".repeat(32)) {
  const committedState = stateData ?? JSON.stringify({ groups: [], __psbSessionImportTransactionId: transactionId });
  return preparePartitionImport({
    markerPath: env.markerPath,
    sessionDataRoot: env.sessionDataRoot,
    partitions: [newPartition],
    partitionMap: new Map([["psb_tab_tab_exported", "psb_tab_tab_old"]]),
    transactionId,
    stateData: committedState,
    accountsData
  });
}

test("interrupted profile import restores the previous Chromium profile", () => {
  const env = setup();
  try {
    prepare(env);
    assert.equal(fs.readFileSync(path.join(env.sessionDataRoot, "Partitions", "psb_tab_tab_old", "Cookies"), "utf8"), "new-cookie-db");
    const result = recoverPartitionImport({ ...env });
    assert.equal(result, "rolled-back");
    assert.equal(fs.readFileSync(path.join(env.sessionDataRoot, "Partitions", "psb_tab_tab_old", "Cookies"), "utf8"), "old-cookie-db");
    assert.equal(fs.existsSync(env.markerPath), false);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test("completed JSON commit keeps the imported session and removes old copies", () => {
  const env = setup();
  try {
    const transactionId = "b".repeat(32);
    const stateData = JSON.stringify({ groups: [], __psbSessionImportTransactionId: transactionId });
    const accountsData = "new-accounts";
    prepare(env, stateData, accountsData, transactionId);
    write(env.stateFile, stateData);
    write(env.accountsFile, accountsData);
    const result = recoverPartitionImport({ ...env });
    assert.equal(result, "committed");
    assert.equal(fs.readFileSync(path.join(env.sessionDataRoot, "Partitions", "psb_tab_tab_old", "Cookies"), "utf8"), "new-cookie-db");
    assert.equal(fs.existsSync(env.markerPath), false);
    assert.deepEqual(fs.readdirSync(env.sessionDataRoot), ["Partitions"]);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test("a failed state commit can roll back imported Chromium profile directories", () => {
  const env = setup();
  try {
    const transaction = prepare(env);
    transaction.rollback();
    assert.equal(fs.readFileSync(path.join(env.sessionDataRoot, "Partitions", "psb_tab_tab_old", "Cookies"), "utf8"), "old-cookie-db");
    assert.equal(fs.existsSync(env.markerPath), false);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});


test("profile import accepts real Chromium directory names with spaces and Unicode", () => {
  const env = setup();
  try {
    const partition = {
      name: "psb_tab_tab_exported",
      files: [
        { path: "Local Storage/leveldb/000001.log", data: Buffer.from("leveldb-journal").toString("base64") },
        { path: "IndexedDB/Сайт.example/000003.ldb", data: Buffer.from("indexeddb-data").toString("base64") }
      ]
    };
    const transaction = preparePartitionImport({
      markerPath: env.markerPath,
      sessionDataRoot: env.sessionDataRoot,
      partitions: [partition],
      partitionMap: new Map([["psb_tab_tab_exported", "psb_tab_tab_old"]]),
      stateData: JSON.stringify({ groups: [], __psbSessionImportTransactionId: "c".repeat(32) }),
      accountsData: "new-accounts",
      transactionId: "c".repeat(32)
    });
    const profile = path.join(env.sessionDataRoot, "Partitions", "psb_tab_tab_old");
    assert.equal(fs.readFileSync(path.join(profile, "Local Storage", "leveldb", "000001.log"), "utf8"), "leveldb-journal");
    assert.equal(fs.readFileSync(path.join(profile, "IndexedDB", "Сайт.example", "000003.ldb"), "utf8"), "indexeddb-data");
    transaction.rollback();
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});


test("unchanged state content cannot make an uncommitted profile import look committed", () => {
  const env = setup();
  try {
    const transactionId = "d".repeat(32);
    const baseState = JSON.stringify({ groups: [{ id: "group_existing" }] });
    const committedState = JSON.stringify({ groups: [{ id: "group_existing" }], __psbSessionImportTransactionId: transactionId });
    const accountsData = "old-accounts";
    write(env.stateFile, baseState);
    write(env.accountsFile, accountsData);
    prepare(env, committedState, accountsData, transactionId);

    // Simulate a crash after profile directories moved but before JSON commit.
    // The logical state and accounts are otherwise unchanged. The unique marker
    // must force rollback instead of incorrectly finalizing the partial import.
    const result = recoverPartitionImport({ ...env });
    assert.equal(result, "rolled-back");
    assert.equal(fs.readFileSync(path.join(env.sessionDataRoot, "Partitions", "psb_tab_tab_old", "Cookies"), "utf8"), "old-cookie-db");
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

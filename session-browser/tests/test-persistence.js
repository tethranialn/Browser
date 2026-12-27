const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  atomicWriteFileSync,
  readJsonWithBackup,
  commitJsonPairTransaction,
  recoverJsonPairTransaction
} = require("../src/persistence");

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "psb-persistence-test-"));
}

test("atomic JSON writes keep a recoverable previous copy", () => {
  const directory = temporaryDirectory();
  try {
    const file = path.join(directory, "state.json");
    atomicWriteFileSync(file, JSON.stringify({ revision: 1 }));
    atomicWriteFileSync(file, JSON.stringify({ revision: 2 }));
    assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")), { revision: 1 });
    fs.writeFileSync(file, "{broken json");
    let recovered = false;
    const value = readJsonWithBackup(file, item => Number.isInteger(item?.revision), () => { recovered = true; });
    assert.deepEqual(value, { revision: 1 });
    assert.equal(recovered, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { revision: 1 });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("paired profile writes update both files and retain old snapshots", () => {
  const directory = temporaryDirectory();
  try {
    const state = path.join(directory, "browser-state.json");
    const accounts = path.join(directory, "accounts.json");
    const journal = path.join(directory, "profile-transaction.json");
    atomicWriteFileSync(state, JSON.stringify({ revision: 1 }));
    atomicWriteFileSync(accounts, JSON.stringify({ revision: 1 }));
    commitJsonPairTransaction(journal, [
      { path: state, data: { revision: 2 } },
      { path: accounts, data: { revision: 2 } }
    ]);
    assert.deepEqual(JSON.parse(fs.readFileSync(state, "utf8")), { revision: 2 });
    assert.deepEqual(JSON.parse(fs.readFileSync(accounts, "utf8")), { revision: 2 });
    assert.deepEqual(JSON.parse(fs.readFileSync(`${state}.bak`, "utf8")), { revision: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(`${accounts}.bak`, "utf8")), { revision: 1 });
    assert.equal(fs.existsSync(journal), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("startup recovery rolls back a partially applied paired write", () => {
  const directory = temporaryDirectory();
  try {
    const state = path.join(directory, "browser-state.json");
    const accounts = path.join(directory, "accounts.json");
    const journal = path.join(directory, "profile-transaction.json");
    fs.writeFileSync(state, JSON.stringify({ revision: 9 }));
    fs.writeFileSync(accounts, JSON.stringify({ revision: 9 }));
    fs.writeFileSync(`${state}.rollback-sim`, JSON.stringify({ revision: 1 }));
    fs.writeFileSync(`${accounts}.rollback-sim`, JSON.stringify({ revision: 1 }));
    fs.writeFileSync(`${state}.stage-sim`, JSON.stringify({ revision: 2 }));
    fs.writeFileSync(`${accounts}.stage-sim`, JSON.stringify({ revision: 2 }));
    fs.writeFileSync(journal, JSON.stringify({
      version: 1,
      entries: [
        { target: "browser-state.json", stage: "browser-state.json.stage-sim", backup: "browser-state.json.rollback-sim", hadOriginal: true },
        { target: "accounts.json", stage: "accounts.json.stage-sim", backup: "accounts.json.rollback-sim", hadOriginal: true }
      ]
    }));
    assert.equal(recoverJsonPairTransaction(journal), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(state, "utf8")), { revision: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(accounts, "utf8")), { revision: 1 });
    assert.equal(fs.existsSync(journal), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

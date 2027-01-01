import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { all, beforeUpdate, getSetting, openDb, run, setSetting, STEPS, VERSION } from '../server/db.ts';
import { seedDemo } from '../server/demo.ts';
import { RULES_VERSION } from '../server/logic/merchants.ts';

const TABLES = ['settings', 'categories', 'accounts', 'imports', 'merchants', 'transactions', 'import_rows', 'transfers', 'balances', 'budgets', 'recurring_marks', 'planned', 'debt_terms', 'mappings'];
const V1 = {
  categories: 'id, name, kind, position',
  merchants: 'key, name, category_id',
  transactions: 'id, account_id, date, time, description, canonical, amount, balance, merchant_key, merchant, auto_category, own_category, hint, instalment_no, instalment_of, note',
} as Record<string, string>;

/**
 * A database at version 1 with made-up data and a few corrections, as the app before version 2 left it. Today's
 * import code needs today's columns, so the demo is made by today's app and copied into the old layout.
 */
function version1(file: string) {
  const seed = file.replace(/\.db$/, '-seed.db');
  const today = openDb(seed);
  seedDemo(today, '2026-12-21');
  today.close();
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(STEPS[0]!);
  db.exec(`ATTACH '${seed}' AS seed`);
  for (const t of TABLES) db.exec(V1[t] ? `INSERT INTO ${t} (${V1[t]}) SELECT ${V1[t]} FROM seed.${t}` : `INSERT INTO ${t} SELECT * FROM seed.${t}`);
  db.exec('DETACH seed');
  fs.rmSync(seed);
  db.exec('PRAGMA user_version = 1');
  run(db, "UPDATE transactions SET own_category = 'travel', note = 'contoh' WHERE id = 3");
  run(db, "INSERT INTO merchants (key, name, category_id) VALUES ('SHOPEE', 'Toko Contoh', 'shopping')");
  db.close();
}

const snapshot = (db: DatabaseSync) => ({
  ...Object.fromEntries(TABLES.map((t) => [t, all(db, `SELECT ${V1[t] ?? '*'} FROM ${t} ORDER BY 1, 2`)])),
  ledger: all(db, 'SELECT id, account_id, date, amount, merchant, category, category_source FROM ledger ORDER BY id'),
});

test('an old database is brought up to date with every row, setting and total unchanged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-migrate-'));
  const file = path.join(dir, 'real.db');
  version1(file);
  const old = new DatabaseSync(file);
  const before = snapshot(old);
  old.close();

  const db = openDb(file);
  assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, VERSION);
  assert.deepEqual(snapshot(db), before);
  assert.deepEqual(all(db, 'SELECT SUM(amount) s FROM entries'), all(db, 'SELECT SUM(amount) s FROM transactions'));
  db.close();

  // The copy from before the update is the old database, readable by itself and only by its owner.
  const copy = new DatabaseSync(beforeUpdate(file));
  assert.equal((copy.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
  assert.deepEqual(snapshot(copy), before);
  copy.close();
  assert.equal(fs.statSync(beforeUpdate(file)).mode & 0o777, 0o600);

  // Opening it again changes nothing.
  const again = openDb(file);
  assert.deepEqual(snapshot(again), before);
  again.close();
  fs.rmSync(dir, { recursive: true });
});

test('a database at version 2 gets goals and keeps every row', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-migrate-'));
  const file = path.join(dir, 'real.db');
  version1(file);
  const old = new DatabaseSync(file);
  old.exec(STEPS[1]!);
  old.exec("PRAGMA user_version = 2; INSERT INTO parts (transaction_id, amount, category_id) SELECT id, amount, 'food' FROM transactions WHERE id = 5");
  const rows = () => ({ ...snapshot(old), parts: all(old, 'SELECT * FROM parts'), entries: all(old, 'SELECT * FROM entries ORDER BY id') });
  const before = rows();
  old.close();
  const db = openDb(file);
  assert.deepEqual({ ...snapshot(db), parts: all(db, 'SELECT * FROM parts'), entries: all(db, 'SELECT * FROM entries ORDER BY id') }, before);
  assert.deepEqual(all(db, 'SELECT * FROM goals'), []);
  db.close();
  fs.rmSync(dir, { recursive: true });
});

test('a database at version 3 gets loan links and keeps every row', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-migrate-'));
  const file = path.join(dir, 'real.db');
  version1(file);
  const old = new DatabaseSync(file);
  old.exec(STEPS[1]! + STEPS[2]!);
  old.exec("PRAGMA user_version = 3; INSERT INTO parts (transaction_id, amount, category_id) SELECT id, amount, 'food' FROM transactions WHERE id = 5; INSERT INTO goals SELECT id, 'Dana Contoh', 100, NULL FROM accounts WHERE id = 2");
  const rows = (db: DatabaseSync) => ({ ...snapshot(db), parts: all(db, 'SELECT * FROM parts'), goals: all(db, 'SELECT * FROM goals'), entries: all(db, 'SELECT * FROM entries ORDER BY id') });
  const before = rows(old);
  old.close();
  const db = openDb(file);
  assert.deepEqual(rows(db), before);
  assert.deepEqual(all(db, 'SELECT id FROM ledger WHERE loan IS NOT NULL'), []);
  db.close();
  fs.rmSync(dir, { recursive: true });
});

test('an update that fails half way leaves the old database as it was', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-migrate-'));
  const file = path.join(dir, 'real.db');
  version1(file);
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE parts (x INTEGER)'); // makes the second step fail after its first statements
  const before = snapshot(old);
  old.close();
  assert.throws(() => openDb(file), /already exists/);
  const db = new DatabaseSync(file);
  assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
  assert.deepEqual(snapshot(db), before);
  assert.deepEqual(all(db, "SELECT name FROM pragma_table_info('transactions') WHERE name = 'entered'"), []);
  // Once the cause is gone, the next start updates it, over the copy the failed start left.
  db.exec('DROP TABLE parts');
  const kept = snapshot(db);
  db.close();
  assert.equal(fs.existsSync(beforeUpdate(file)), true);
  const fixed = openDb(file);
  assert.equal((fixed.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, VERSION);
  assert.deepEqual(snapshot(fixed), kept);
  fixed.close();
  fs.rmSync(dir, { recursive: true });
});

test('new rules get a copy from before them, and a failure changes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-migrate-'));
  const file = path.join(dir, 'real.db');
  const db = openDb(file);
  seedDemo(db, '2026-12-21');
  db.close();
  openDb(file).close();
  assert.equal(fs.existsSync(beforeUpdate(file)), false, 'nothing to update, so no copy');
  const old = new DatabaseSync(file);
  run(old, "UPDATE transactions SET merchant = 'Nama Lama' WHERE id = 3");
  setSetting(old, 'rules', 'old');
  old.exec("CREATE TRIGGER stop BEFORE UPDATE ON transactions WHEN old.id = 5 BEGIN SELECT RAISE(ABORT, 'contoh'); END");
  const before = snapshot(old);
  old.close();
  assert.throws(() => openDb(file), /contoh/);
  const failed = new DatabaseSync(file);
  assert.deepEqual(snapshot(failed), before);
  failed.exec('DROP TRIGGER stop');
  failed.close();

  const now = openDb(file), copy = new DatabaseSync(beforeUpdate(file));
  const name = (d: DatabaseSync) => all<{ merchant: string }>(d, 'SELECT merchant FROM transactions WHERE id = 3')[0]!.merchant;
  assert.deepEqual([getSetting(now, 'rules'), getSetting(copy, 'rules')], [String(RULES_VERSION), 'old']);
  assert.notEqual(name(now), 'Nama Lama');
  assert.deepEqual(snapshot(copy), before);
  assert.equal(fs.statSync(beforeUpdate(file)).mode & 0o777, 0o600);
  now.close();
  copy.close();
  fs.rmSync(dir, { recursive: true });
});

test('a database from a newer version is refused, not changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-migrate-'));
  const file = path.join(dir, 'real.db');
  openDb(file).close();
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA user_version = ${VERSION + 1}`);
  db.close();
  assert.throws(() => openDb(file), /newer version/);
  assert.equal(fs.existsSync(beforeUpdate(file)), false);
  fs.rmSync(dir, { recursive: true });
});

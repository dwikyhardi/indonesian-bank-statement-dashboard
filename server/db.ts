import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { CATEGORIES, type CategoryKind, type StoredCategory } from '../shared/categories.ts';
import { identify, RULES_VERSION } from './logic/merchants.ts';
import { shareNames } from './logic/names.ts';
import { matchTransfers } from './logic/transfers.ts';

export type Db = DatabaseSync;
export const APP_ID = 0x4d4e4459;

// Each step brings a database one version further, in one transaction. A new database takes them all, so
// it ends up exactly like an old one that was brought up to date.
export const STEPS = [`
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, position INTEGER NOT NULL) STRICT;
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  institution TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('bank','savings','ewallet','cash','credit','loan','investment','asset')),
  last4 TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE imports (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  layout TEXT NOT NULL,
  kind TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  period_start TEXT, period_end TEXT,
  opening INTEGER, closing INTEGER, movement INTEGER NOT NULL, difference INTEGER,
  status TEXT NOT NULL CHECK (status IN ('ok','mismatch','unknown')),
  balances_checked INTEGER NOT NULL, balances_broken INTEGER NOT NULL,
  rows_total INTEGER NOT NULL, rows_new INTEGER NOT NULL, rows_known INTEGER NOT NULL, rows_left_out INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE merchants (key TEXT PRIMARY KEY, name TEXT, category_id TEXT REFERENCES categories(id)) STRICT;
CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  date TEXT NOT NULL, time TEXT,
  description TEXT NOT NULL,
  canonical TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  balance INTEGER,
  merchant_key TEXT NOT NULL, merchant TEXT NOT NULL,
  auto_category TEXT REFERENCES categories(id),
  own_category TEXT REFERENCES categories(id),
  hint TEXT, instalment_no INTEGER, instalment_of INTEGER,
  note TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX tx_identity ON transactions (account_id, date, amount);
CREATE INDEX tx_date ON transactions (date);
CREATE INDEX tx_merchant ON transactions (merchant_key);
-- Which statements showed which transaction. Undoing one import keeps what another also contains.
CREATE TABLE import_rows (
  import_id INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  PRIMARY KEY (import_id, transaction_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX import_rows_tx ON import_rows (transaction_id);
-- One leg may be missing: the other account is simply not imported.
CREATE TABLE transfers (
  id INTEGER PRIMARY KEY,
  out_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  in_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('auto','confirmed','suggested','rejected')),
  kind TEXT NOT NULL CHECK (kind IN ('own','card','wallet')),
  reason TEXT NOT NULL,
  CHECK (out_id IS NOT NULL OR in_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX transfer_out ON transfers (out_id) WHERE status IN ('auto','confirmed');
CREATE UNIQUE INDEX transfer_in ON transfers (in_id) WHERE status IN ('auto','confirmed');
CREATE INDEX transfer_out_all ON transfers (out_id);
CREATE INDEX transfer_in_all ON transfers (in_id);
CREATE TABLE balances (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  date TEXT NOT NULL, balance INTEGER NOT NULL,
  PRIMARY KEY (account_id, date)
) STRICT;
CREATE TABLE budgets (category_id TEXT PRIMARY KEY REFERENCES categories(id), monthly INTEGER NOT NULL CHECK (monthly > 0)) STRICT;
CREATE TABLE recurring_marks (merchant_key TEXT NOT NULL, direction TEXT NOT NULL, verdict TEXT NOT NULL, PRIMARY KEY (merchant_key, direction)) STRICT;
CREATE TABLE planned (id INTEGER PRIMARY KEY, name TEXT NOT NULL, amount INTEGER NOT NULL, cadence TEXT NOT NULL, next_date TEXT NOT NULL) STRICT;
CREATE TABLE debt_terms (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  rate_bp INTEGER NOT NULL, rate_period TEXT NOT NULL, min_bp INTEGER NOT NULL, min_amount INTEGER NOT NULL
) STRICT;
CREATE TABLE mappings (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, signature TEXT NOT NULL, config TEXT NOT NULL) STRICT;
-- The one place that decides a transaction's category: this transaction, then this merchant, then the rules.
CREATE VIEW ledger AS
  SELECT t.id, t.account_id, t.date, t.time, t.description, t.amount, t.balance, t.merchant_key, t.hint, t.note,
         t.instalment_no, t.instalment_of,
         COALESCE(m.name, t.merchant) AS merchant,
         COALESCE(t.own_category, m.category_id, t.auto_category) AS category,
         CASE WHEN t.own_category IS NOT NULL THEN 'once' WHEN m.category_id IS NOT NULL THEN 'remembered'
              WHEN t.auto_category IS NOT NULL THEN 'rule' ELSE 'none' END AS category_source
  FROM transactions t LEFT JOIN merchants m ON m.key = t.merchant_key;
`, `
ALTER TABLE categories ADD COLUMN own INTEGER NOT NULL DEFAULT 0;
ALTER TABLE categories ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
-- Typed by the user, not read from a statement.
ALTER TABLE transactions ADD COLUMN entered INTEGER NOT NULL DEFAULT 0;
-- Cash that came out of this withdrawal and went into the cash account. Goes when the withdrawal goes.
ALTER TABLE transactions ADD COLUMN cash_from INTEGER REFERENCES transactions(id) ON DELETE CASCADE;
CREATE INDEX tx_cash ON transactions (cash_from);
-- A transaction split over several categories. Its parts add up to its amount exactly.
CREATE TABLE parts (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  category_id TEXT NOT NULL REFERENCES categories(id),
  note TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX parts_tx ON parts (transaction_id);
DROP VIEW ledger;
-- The one place that decides a transaction's category: its parts, this transaction, then this merchant, then the rules.
-- A split transaction has no category of its own; its parts have one each.
CREATE VIEW ledger AS
  SELECT t.id, t.account_id, t.date, t.time, t.description, t.amount, t.balance, t.merchant_key, t.hint, t.note,
         t.instalment_no, t.instalment_of, t.entered, t.cash_from,
         COALESCE(m.name, t.merchant) AS merchant,
         s.n IS NOT NULL AS split,
         IIF(s.n IS NOT NULL, NULL, COALESCE(t.own_category, m.category_id, t.auto_category)) AS category,
         CASE WHEN s.n IS NOT NULL THEN 'split' WHEN t.own_category IS NOT NULL THEN 'once' WHEN m.category_id IS NOT NULL THEN 'remembered'
              WHEN t.auto_category IS NOT NULL THEN 'rule' ELSE 'none' END AS category_source
  FROM transactions t LEFT JOIN merchants m ON m.key = t.merchant_key
  LEFT JOIN (SELECT transaction_id, COUNT(*) AS n FROM parts GROUP BY transaction_id) s ON s.transaction_id = t.id;
-- What adds up by category: every part of a split transaction, and every other transaction whole.
CREATE VIEW entries AS
  SELECT l.id, NULL AS part_id, l.account_id, l.date, l.amount, l.category, l.merchant_key, l.merchant, l.hint, l.instalment_no, l.entered FROM ledger l WHERE NOT l.split
  UNION ALL
  SELECT l.id, p.id, l.account_id, l.date, p.amount, p.category_id, l.merchant_key, l.merchant, l.hint, l.instalment_no, l.entered FROM parts p JOIN ledger l ON l.id = p.transaction_id;
`, `
-- A savings goal is the balance of one account, so no money can count for two goals.
CREATE TABLE goals (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL, target INTEGER NOT NULL CHECK (target > 0), due TEXT
) STRICT;
`, `
-- The loan a payment belongs to. It is saved next to the category it was chosen with, and goes when that category goes.
ALTER TABLE transactions ADD COLUMN loan_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE merchants ADD COLUMN loan_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
DROP VIEW ledger;
-- The one place that decides a transaction's category: its parts, this transaction, then this merchant, then the rules.
-- A split transaction has no category of its own; its parts have one each.
-- The loan comes from where the category comes from. Money in from a lender is only a payment when it was sent back.
CREATE VIEW ledger AS
  SELECT t.id, t.account_id, t.date, t.time, t.description, t.amount, t.balance, t.merchant_key, t.hint, t.note,
         t.instalment_no, t.instalment_of, t.entered, t.cash_from,
         COALESCE(m.name, t.merchant) AS merchant,
         s.n IS NOT NULL AS split,
         IIF(s.n IS NOT NULL, NULL, COALESCE(t.own_category, m.category_id, t.auto_category)) AS category,
         CASE WHEN s.n IS NOT NULL THEN 'split' WHEN t.own_category IS NOT NULL THEN 'once' WHEN m.category_id IS NOT NULL THEN 'remembered'
              WHEN t.auto_category IS NOT NULL THEN 'rule' ELSE 'none' END AS category_source,
         CASE WHEN t.amount < 0 OR t.hint = 'refund' THEN
              (SELECT a.id FROM accounts a WHERE a.type = 'loan' AND a.id = IIF(t.own_category IS NOT NULL, t.loan_id, m.loan_id)) END AS loan
  FROM transactions t LEFT JOIN merchants m ON m.key = t.merchant_key
  LEFT JOIN (SELECT transaction_id, COUNT(*) AS n FROM parts GROUP BY transaction_id) s ON s.transaction_id = t.id;
`];
export const VERSION = STEPS.length;

export function openDb(file: string): Db {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // Created here so it is owner-only from its first byte; the -wal and -shm files copy its mode.
    fs.closeSync(fs.openSync(file, 'a', 0o600));
    fs.chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -4000; PRAGMA trusted_schema = OFF;');
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (version > VERSION) {
    db.close();
    throw new NewerVersion();
  }
  try {
    const rules = version === 0 || getSetting(db, 'rules') !== String(RULES_VERSION);
    // A copy from before the update, in case the new version gets something wrong. Delete everything removes it.
    if (version > 0 && (version < VERSION || rules) && file !== ':memory:') {
      const copy = beforeUpdate(file);
      fs.rmSync(copy, { force: true });
      db.prepare('VACUUM INTO ?').run(copy);
      fs.chmodSync(copy, 0o600);
    }
    // All steps and new rules, or none: a failure leaves the database as it was, so the next start copies the same data again.
    tx(db, () => {
      for (let v = version; v < VERSION; v++) db.exec(STEPS[v]!);
      if (version < VERSION) db.exec(`PRAGMA user_version = ${VERSION}`);
      if (version === 0) db.exec(`PRAGMA application_id = ${APP_ID}`);
      // Built-in categories a newer version brings are added; names the user changed stay.
      const add = db.prepare('INSERT OR IGNORE INTO categories (id, name, kind, position) VALUES (?, ?, ?, ?)');
      CATEGORIES.forEach((c, i) => add.run(c.id, c.name, c.kind, i));
      if (rules) reidentify(db);
    });
  } catch (e) {
    db.close(); // the next request tries again on a fresh connection
    throw e;
  }
  return db;
}

/** A database from a newer version of the app, which this one cannot read. */
export class NewerVersion extends Error {
  constructor() { super('This database was written by a newer version of the app.'); }
}

/** `real.db` → `real-before-update.db`. */
export const beforeUpdate = (file: string) => file.replace(/\.db$/, '') + '-before-update.db';

/** Every category, in order, with the names the user gave them. Hidden ones too: transactions may still use them. */
export const categories = (db: Db): StoredCategory[] => all<{ id: string; name: string; kind: CategoryKind; own: number; hidden: number }>(db, 'SELECT id, name, kind, own, hidden FROM categories ORDER BY position, id')
  .map((c) => ({ ...c, own: !!c.own, hidden: !!c.hidden }));
export const categoryMap = (db: Db) => new Map(categories(db).map((c) => [c.id, c]));

/** Applies changed rules to stored transactions. Corrections follow a merchant to its new key. Call inside a transaction. */
function reidentify(db: Db) {
  const set = db.prepare('UPDATE transactions SET merchant_key = ?, merchant = ?, auto_category = ?, hint = ?, instalment_no = ?, instalment_of = ? WHERE id = ?');
  const moved = new Map<string, { from: string; to: string; n: number }>();
  for (const r of all<{ id: number; date: string; description: string; amount: number; merchant_key: string; type: string }>(db, 'SELECT t.id, t.date, t.description, t.amount, t.merchant_key, a.type FROM transactions t JOIN accounts a ON a.id = t.account_id')) {
    const i = identify(r.description, r.amount, r.type === 'credit', r.date);
    if (i.key !== r.merchant_key) {
      const k = `${r.merchant_key}\n${i.key}`;
      moved.set(k, { from: r.merchant_key, to: i.key, n: (moved.get(k)?.n ?? 0) + 1 });
    }
    set.run(i.key, i.name, i.category, i.hint, i.instalment?.no ?? null, i.instalment?.of ?? null, r.id);
  }
  // When several names become one, the one used most gives its correction; one already there stays.
  for (const { from, to } of [...moved.values()].sort((a, b) => b.n - a.n)) {
    run(db, `INSERT INTO merchants (key, name, category_id, loan_id) SELECT ?, name, category_id, loan_id FROM merchants WHERE key = ?
             ON CONFLICT (key) DO UPDATE SET name = COALESCE(merchants.name, excluded.name), category_id = COALESCE(merchants.category_id, excluded.category_id),
               loan_id = IIF(merchants.category_id IS NULL, excluded.loan_id, merchants.loan_id)`, to, from);
    run(db, 'INSERT OR IGNORE INTO recurring_marks SELECT ?, direction, verdict FROM recurring_marks WHERE merchant_key = ?', to, from);
  }
  setSetting(db, 'rules', String(RULES_VERSION));
  shareNames(db);
  matchTransfers(db);
}

/** The first and last day a statement `i` covers. Some print no first day, and some name the end of a month that was still running when they were saved. */
const COVERS_FROM = "COALESCE(i.period_start, date(i.period_end, '-30 day'))";
export const COVERS_TO = "MIN(i.period_end, date(i.created_at, '+7 hours'))";
/**
 * A typed transaction (`t`, or the name given) that a statement will take the place of. It is an estimate until then, so
 * it never says how far the data of its account goes. What was kept by hand before the first statement is not.
 */
export const provisional = (t = 't') => `(${t}.entered = 1 AND EXISTS (SELECT 1 FROM imports i WHERE i.account_id = ${t}.account_id AND ${COVERS_FROM} <= ${t}.date))`;
/** A typed transaction `t` inside a statement that did not show it yet, so the closing balance does not have it either. */
export const WAITING = `(t.entered = 1 AND EXISTS (SELECT 1 FROM imports i WHERE i.account_id = t.account_id AND t.date BETWEEN ${COVERS_FROM} AND ${COVERS_TO}))`;

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const all = <T>(db: Db, sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as T[];
export const get = <T>(db: Db, sql: string, ...args: SQLInputValue[]) => db.prepare(sql).get(...args) as T | undefined;
export const run = (db: Db, sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
export const getSetting = (db: Db, key: string) => get<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key)?.value;
export const setSetting = (db: Db, key: string, value: string) => run(db, 'INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);

// Cash typed by hand, and ATM withdrawals that move into the cash account. All data is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, get, getSetting, run, type Db } from '../server/db.ts';
import { removeTransactions, undoImport } from '../server/import/commit.ts';
import { listAccounts } from '../server/logic/balances.ts';
import { buildFlow, imbalances } from '../server/logic/flow.ts';
import { matchTransfers } from '../server/logic/transfers.ts';
import { changed, type Body } from '../server/input.ts';
import { cashRoutes } from '../server/routes/cash.ts';
import { splitRoutes } from '../server/routes/split.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const MAY = { from: '2026-05-01', to: '2026-05-31' };
const call = (db: Db, name: string, b: Body) => cashRoutes[name]!({ db, mode: 'demo', q: new URLSearchParams(), b }) as { id: number; difference: number };
const flow = (db: Db) => {
  const f = buildFlow(db, MAY);
  assert.deepEqual(imbalances(f), []);
  return f;
};
const rows = (db: Db, sql: string, ...args: number[]) => all<object>(db, sql, ...args).map((r) => ({ ...r }));
const row = (db: Db, sql: string, ...args: (number | string)[]) => ({ ...get<object>(db, sql, ...args) });
const mirrors = (db: Db) => rows(db, 'SELECT amount, cash_from FROM transactions WHERE cash_from IS NOT NULL') as { amount: number; cash_from: number }[];
const balance = (db: Db, id: number) => listAccounts(db).find((a) => a.id === id)!.balance;

/** A bank statement with a salary and an ATM withdrawal of Rp500.000 on 5 May, and a cash account from that day with Rp200.000. */
function start(since = '2026-05-05') {
  const db = memory();
  const bank = addAccount(db, 'Rekening Contoh');
  const { importId } = put(db, bank, statement([['2026-05-01', 'GAJI PT CONTOH', 3_000_000], ['2026-05-05', 'TARIK TUNAI ATM CONTOH', -500_000]]));
  const cash = call(db, 'POST cash/setup', { name: 'Dompet', start: 200_000_00, since }).id;
  const withdrawal = get<{ id: number }>(db, "SELECT id FROM transactions WHERE hint = 'cash' AND cash_from IS NULL")!.id;
  return { db, bank, cash, importId, withdrawal };
}

test('a withdrawal counts as spending once, when the cash is spent', () => {
  const { db, cash, withdrawal } = start();
  assert.deepEqual(mirrors(db), [{ amount: 500_000_00, cash_from: withdrawal }]);
  call(db, 'POST cash/entry', { account: cash, date: '2026-05-06', amount: -50_000_00, name: 'Nasi goreng', category: 'food', note: 'Contoh' });
  const f = flow(db);
  assert.equal(f.totals.spending, 50_000_00);
  assert.equal(balance(db, cash), 200_000_00 + 450_000_00);
  const entry = row(db, 'SELECT merchant_key, own_category, entered FROM transactions WHERE account_id = ? AND cash_from IS NULL', cash);
  assert.deepEqual(entry, { merchant_key: 'NASI GORENG', own_category: 'food', entered: 1 });
  // Running it again adds nothing.
  matchTransfers(db);
  assert.equal(mirrors(db).length, 1);
  assert.equal(flow(db).totals.spending, 50_000_00);
});

test('a cash deposit comes out of the cash account and is not income', () => {
  const { db, bank, cash } = start();
  put(db, bank, statement([['2026-05-20', 'SETOR TUNAI CONTOH', 100_000]]));
  assert.deepEqual(mirrors(db).map((m) => m.amount).sort((a, b) => a - b), [-100_000_00, 500_000_00]);
  assert.equal(flow(db).totals.income, 3_000_000_00);
  assert.equal(balance(db, cash), 600_000_00);
});

test('withdrawals before the start stay spending', () => {
  const { db, cash } = start('2026-05-06');
  assert.deepEqual(mirrors(db), []);
  assert.equal(flow(db).totals.spending, 500_000_00);
  assert.equal(balance(db, cash), 200_000_00);
});

test('typed entries go only into accounts without statements, and change or go only when typed', () => {
  const { db, bank, cash, withdrawal } = start();
  assert.throws(() => call(db, 'POST cash/entry', { account: bank, date: '2026-05-06', amount: -1_000_00, name: 'Parkir' }), /without statements/);
  assert.throws(() => call(db, 'POST cash/entry', { account: cash, date: '2026-05-06', amount: 0, name: 'Parkir' }), /amount/);
  assert.throws(() => call(db, 'POST cash/entry', { account: cash, date: '2026-05-06', amount: 1.5, name: 'Parkir' }), /not valid/);
  assert.throws(() => call(db, 'POST cash/entry', { id: withdrawal, account: cash, date: '2026-05-06', amount: -1_000_00, name: 'Parkir' }), /Only entries you typed/);
  assert.throws(() => call(db, 'POST cash/delete', { id: withdrawal }), /Only entries you typed/);
  const { id } = call(db, 'POST cash/entry', { account: cash, date: '2026-05-06', amount: -1_000_00, name: 'Parkir' });
  call(db, 'POST cash/entry', { id, account: cash, date: '2026-05-07', amount: -2_000_00, name: 'Parkir', category: 'transport' });
  assert.deepEqual(row(db, 'SELECT date, amount, own_category FROM transactions WHERE id = ?', id), { date: '2026-05-07', amount: -2_000_00, own_category: 'transport' });
  call(db, 'POST cash/delete', { id });
  assert.equal(get(db, 'SELECT 1 FROM transactions WHERE id = ?', id), undefined);
});

test('a statement never goes into an account with typed entries, nor into the cash account', () => {
  const { db, cash } = start();
  const wallet = addAccount(db, 'Dompet Rekaan', 'ewallet');
  call(db, 'POST cash/entry', { account: wallet, date: '2026-05-06', amount: -10_000_00, name: 'Kopi' });
  assert.throws(() => put(db, wallet, statement([['2026-05-07', 'KOPI CONTOH', -10_000]])), /entries you typed/);
  assert.throws(() => put(db, cash, statement([['2026-05-07', 'KOPI CONTOH', -10_000]])), /cash account/);
});

test('undoing the bank statement takes the cash it gave, and keeps what was typed', () => {
  const { db, cash, importId } = start();
  call(db, 'POST cash/entry', { account: cash, date: '2026-05-06', amount: -50_000_00, name: 'Nasi goreng', category: 'food' });
  undoImport(db, importId);
  assert.deepEqual(mirrors(db), []);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM transactions WHERE entered = 1')!.n, 1);
  assert.equal(flow(db).totals.spending, 50_000_00);
  assert.equal(balance(db, cash), 150_000_00);
});

test('"not a transfer" puts the withdrawal back in spending for good, and "check again" brings the cash back', () => {
  const { db, cash, withdrawal } = start();
  run(db, "UPDATE transfers SET status = 'rejected' WHERE out_id = ?", withdrawal);
  matchTransfers(db);
  matchTransfers(db);
  assert.deepEqual(mirrors(db), []);
  assert.deepEqual(rows(db, 'SELECT out_id, in_id, status FROM transfers'), [{ out_id: withdrawal, in_id: null, status: 'rejected' }]);
  assert.equal(flow(db).totals.spending, 500_000_00);
  assert.equal(balance(db, cash), 200_000_00);
  run(db, "DELETE FROM transfers WHERE status = 'rejected'");
  matchTransfers(db);
  assert.equal(mirrors(db).length, 1);
  assert.equal(flow(db).totals.spending, 0);
});

test('"it is my own transfer" said about a withdrawal alone gets the cash as its other side', () => {
  const { db, withdrawal } = start();
  run(db, 'DELETE FROM transfers');
  run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, NULL, 'confirmed', 'own', 'You marked this as your own transfer')", withdrawal);
  matchTransfers(db);
  assert.deepEqual(rows(db, 'SELECT status FROM transfers WHERE out_id = ? AND in_id IS NOT NULL', withdrawal), [{ status: 'confirmed' }]);
  assert.equal(flow(db).totals.spending, 0);
});

test('turning it off, moving the date or deleting the cash account removes or rebuilds the cash', () => {
  const { db, cash } = start();
  call(db, 'POST cash/setup', { account: cash, start: 300_000_00, since: '2026-05-06' });
  assert.deepEqual(mirrors(db), []);
  assert.deepEqual(rows(db, 'SELECT date, balance FROM balances'), [{ date: '2026-05-05', balance: 300_000_00 }]);
  call(db, 'POST cash/setup', { account: cash, start: 200_000_00, since: '2026-05-01' });
  assert.equal(mirrors(db).length, 1);
  call(db, 'POST cash/setup', { off: true });
  assert.deepEqual(mirrors(db), []);
  assert.equal(flow(db).totals.spending, 500_000_00);
  call(db, 'POST cash/setup', { account: cash, start: 200_000_00, since: '2026-05-01' });
  changed(db, () => {
    removeTransactions(db, 'account_id = ?', cash);
    run(db, 'DELETE FROM accounts WHERE id = ?', cash);
  });
  assert.equal(getSetting(db, 'cash_account'), undefined);
  assert.equal(flow(db).totals.spending, 500_000_00);
});

test('withdrawals keep moving while cash entries need them, so nothing counts twice', () => {
  const { db, cash } = start();
  const { id } = call(db, 'POST cash/entry', { account: cash, date: '2026-05-06', amount: -50_000_00, name: 'Nasi goreng', category: 'food' });
  assert.throws(() => call(db, 'POST cash/setup', { off: true }), /count twice/);
  assert.equal(mirrors(db).length, 1);
  assert.equal(flow(db).totals.spending, 50_000_00);
  call(db, 'POST cash/delete', { id });
  call(db, 'POST cash/setup', { off: true });
  assert.equal(flow(db).totals.spending, 500_000_00);
});

test('a withdrawal moves into cash as soon as its split is taken away', () => {
  const { db, cash, withdrawal } = start('2026-05-06');
  splitRoutes['POST split']!({ db, mode: 'demo', q: new URLSearchParams(), b: { id: withdrawal, parts: [{ amount: -400_000_00, category: 'cash' }, { amount: -100_000_00, category: 'food' }] } });
  call(db, 'POST cash/setup', { account: cash, start: 200_000_00, since: '2026-05-01' });
  assert.deepEqual(mirrors(db), []);
  splitRoutes['POST split/remove']!({ db, mode: 'demo', q: new URLSearchParams(), b: { id: withdrawal } });
  assert.deepEqual(mirrors(db), [{ amount: 500_000_00, cash_from: withdrawal }]);
  assert.equal(flow(db).totals.spending, 0);
});

test('counting the cash adds exactly the difference, and nothing when it matches', () => {
  const { db, cash } = start();
  assert.throws(() => call(db, 'POST cash/count', { date: '2026-05-04', amount: 0 }), /or later/);
  assert.equal(call(db, 'POST cash/count', { date: '2026-05-10', amount: 620_000_00 }).difference, -80_000_00);
  assert.deepEqual(row(db, 'SELECT amount, own_category, entered FROM transactions WHERE merchant_key = ?', 'CASH COUNT'), { amount: -80_000_00, own_category: 'cash', entered: 1 });
  assert.equal(balance(db, cash), 620_000_00);
  assert.equal(flow(db).totals.spending, 80_000_00);
  assert.equal(call(db, 'POST cash/count', { date: '2026-05-10', amount: 620_000_00 }).difference, 0);
  assert.equal(call(db, 'POST cash/count', { date: '2026-05-20', amount: 650_000_00 }).difference, 30_000_00);
  assert.equal(balance(db, cash), 650_000_00);
  assert.equal(flow(db).totals.spending, 50_000_00);
});

test('only "not a transfer" said about the cash keeps a withdrawal from its cash, and a category of its own does too', () => {
  const db = memory();
  const a = addAccount(db, 'Rekening Contoh'), b = addAccount(db, 'Tabungan Rekaan');
  put(db, a, statement([['2026-05-05', 'TARIK TUNAI ATM CONTOH', -500_000], ['2026-05-06', 'TARIK TUNAI ATM CONTOH', -100_000]]));
  const other = put(db, b, statement([['2026-05-05', 'SETOR TUNAI CONTOH', 500_000]])).importId;
  assert.equal(run(db, "UPDATE transfers SET status = 'rejected' WHERE status = 'suggested'").changes, 1);
  run(db, "UPDATE transactions SET own_category = 'family' WHERE amount = -10000000");
  call(db, 'POST cash/setup', { name: 'Dompet', start: 0, since: '2026-05-01' });
  undoImport(db, other); // the rejected pair loses its other side
  assert.deepEqual(mirrors(db).map((m) => m.amount), [500_000_00]);
  assert.equal(flow(db).totals.spending, 100_000_00);
});

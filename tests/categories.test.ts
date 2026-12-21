import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, categories, get, run, type Db } from '../server/db.ts';
import { UserError } from '../server/input.ts';
import { buildFlow } from '../server/logic/flow.ts';
import { categoryRoutes } from '../server/routes/categories.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const MAY = { from: '2026-05-01', to: '2026-05-31', maxCategories: 60, maxMerchants: 60 };
const call = (db: Db, route: string, b: Record<string, unknown> = {}) => categoryRoutes[route]!({ db, mode: 'real', q: new URLSearchParams(), b }) as any;
const refused = (fn: () => unknown, message: RegExp) => assert.throws(fn, (e) => e instanceof UserError && message.test(e.message));
const listed = (db: Db, id: string) => (call(db, 'GET categories') as any[]).find((c) => c.id === id);

/** A bank with two purchases in May; the first one is given `category`, once. */
function withSpending(db: Db, category: string) {
  const bank = addAccount(db, 'Rekening Contoh');
  put(db, bank, statement([['2026-05-01', 'GAJI PT CONTOH', 1000], ['2026-05-03', 'TOKO REKAAN', -120], ['2026-05-04', 'WARUNG CONTOH', -80]]));
  const [a, b] = all<{ id: number }>(db, 'SELECT id FROM transactions WHERE amount < 0 ORDER BY date');
  run(db, 'UPDATE transactions SET own_category = ? WHERE id = ?', category, a!.id);
  return { bank, first: a!.id, second: b!.id };
}

test('an own category is added, renamed and hidden', () => {
  const db = memory();
  const { id } = call(db, 'POST categories', { name: '  Kopi Contoh ', kind: 'expense' });
  assert.match(id, /^own_[0-9a-f]{8}$/);
  assert.deepEqual(categories(db).at(-1), { id, name: 'Kopi Contoh', kind: 'expense', own: true, hidden: false });
  // Another case of the same name is still the same name, for itself.
  call(db, 'POST categories', { id, name: 'KOPI CONTOH' });
  call(db, 'POST categories', { id: 'groceries', name: 'Belanja dapur' });
  assert.equal(listed(db, 'groceries').name, 'Belanja dapur');
  call(db, 'POST categories/hide', { id: 'groceries', hidden: true });
  call(db, 'POST categories/hide', { id, hidden: true });
  assert.deepEqual(categories(db).filter((c) => c.hidden).map((c) => c.id), ['groceries', id]);
  call(db, 'POST categories/hide', { id, hidden: false });
  assert.equal(listed(db, id).hidden, false);
  refused(() => call(db, 'POST categories/hide', { id, hidden: 'yes' }), /not valid/);
  refused(() => call(db, 'POST categories/hide', { id: '' }), /does not exist/);
});

test('names are 1 to 40 characters and unique, ignoring case', () => {
  const db = memory();
  refused(() => call(db, 'POST categories', { name: 'groceries' }), /already/);
  refused(() => call(db, 'POST categories', { name: 'GROCERIES' }), /already/);
  refused(() => call(db, 'POST categories', { name: '   ' }), /1 to 40/);
  refused(() => call(db, 'POST categories', { name: 'x'.repeat(41) }), /1 to 40/);
  refused(() => call(db, 'POST categories', { name: 'Rekaan', kind: 'transfer' }), /Kind/);
  const { id } = call(db, 'POST categories', { name: 'Rekaan' });
  refused(() => call(db, 'POST categories', { id: 'salary', name: 'rekaan' }), /already/);
  assert.equal(listed(db, id).kind, 'expense');
});

test('ids never hold the characters flow keys and addresses use', () => {
  const db = memory();
  for (let i = 0; i < 50; i++) assert.doesNotMatch(call(db, 'POST categories', { name: `Contoh ${i}` }).id, /[:>|&\s]/);
});

test('a built-in category can be hidden, never removed or given another kind', () => {
  const db = memory();
  refused(() => call(db, 'POST categories/delete', { id: 'food' }), /cannot be removed/);
  refused(() => call(db, 'POST categories', { id: 'food', name: 'Makan', kind: 'income' }), /built-in/);
  assert.equal(listed(db, 'food').kind, 'expense');
});

test('the kind of an own category changes only while nothing uses it', () => {
  const db = memory();
  const { id } = call(db, 'POST categories', { name: 'Rekaan', kind: 'expense' });
  call(db, 'POST categories', { id, name: 'Rekaan', kind: 'savings' });
  assert.equal(listed(db, id).kind, 'savings');
  run(db, 'INSERT INTO budgets VALUES (?, 100)', id);
  assert.equal(listed(db, id).used, true);
  refused(() => call(db, 'POST categories', { id, name: 'Rekaan', kind: 'expense' }), /in use/);
  assert.equal(listed(db, id).kind, 'savings');
});

test('a hidden category keeps its name and still counts in the totals', () => {
  const db = memory();
  const { id } = call(db, 'POST categories', { name: 'Jajan Contoh' });
  withSpending(db, id);
  call(db, 'POST categories/hide', { id, hidden: true });
  const f = buildFlow(db, MAY);
  const node = f.nodes.find((n) => n.id === `c:${id}`);
  assert.deepEqual([node?.name, node?.value], ['Jajan Contoh', 12000]);
  assert.equal(f.totals.spending, 20000);
  assert.equal(listed(db, id).transactions, 1);
});

test('a used own category moves everything to one of its kind before it goes, and every total stays', () => {
  const db = memory();
  const { id } = call(db, 'POST categories', { name: 'Jajan Contoh' });
  const { first, second } = withSpending(db, id);
  const key = get<{ k: string }>(db, 'SELECT merchant_key k FROM transactions WHERE id = ?', second)!.k;
  run(db, 'INSERT INTO merchants (key, category_id) VALUES (?, ?)', key, id);
  run(db, 'INSERT INTO merchants (key, category_id) VALUES (?, ?)', 'rekaan-tanpa-transaksi', id);
  run(db, 'INSERT INTO parts (transaction_id, amount, category_id) VALUES (?, -5000, ?), (?, -7000, ?)', first, id, first, 'shopping');
  run(db, 'INSERT INTO budgets VALUES (?, 50000), (?, 90000)', id, 'shopping');
  assert.deepEqual([listed(db, id).merchants, listed(db, id).budgets], [2, 1]);
  const before = buildFlow(db, MAY).totals;

  refused(() => call(db, 'POST categories/delete', { id }), /in use/);
  refused(() => call(db, 'POST categories/delete', { id, to: 'salary' }), /same kind/);
  refused(() => call(db, 'POST categories/delete', { id, to: id }), /same kind/);
  refused(() => call(db, 'POST categories/delete', { id, to: 'nothing' }), /does not exist/);
  call(db, 'POST categories/delete', { id, to: 'shopping' });

  assert.deepEqual(buildFlow(db, MAY).totals, before);
  assert.equal(listed(db, id), undefined);
  for (const t of ['transactions WHERE own_category', 'merchants WHERE category_id', 'parts WHERE category_id', 'budgets WHERE category_id'])
    assert.equal(get<{ n: number }>(db, `SELECT COUNT(*) n FROM ${t} = ?`, id)!.n, 0, t);
  // The budget `shopping` already had is the one kept.
  assert.deepEqual(all<object>(db, 'SELECT category_id, monthly FROM budgets').map((r) => ({ ...r })), [{ category_id: 'shopping', monthly: 90000 }]);
});

test('an unused own category is simply removed', () => {
  const db = memory();
  const { id } = call(db, 'POST categories', { name: 'Rekaan', kind: 'income' });
  call(db, 'POST categories/delete', { id });
  assert.equal(listed(db, id), undefined);
});

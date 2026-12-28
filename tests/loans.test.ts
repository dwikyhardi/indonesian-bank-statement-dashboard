import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, cookieOf, PASSWORD, setCookie, stop } from './server.ts';
import { database } from '../server/databases.ts';
import { get, run, setSetting, type Db } from '../server/db.ts';
import { findRecurring, recurringPage } from '../server/logic/recurring.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

after(stop);
const ok = async (route: string, body?: unknown) => {
  const a = await call(`/api/real/${route}`, body === undefined ? {} : { body });
  assert.equal(a.status, 200, `${route}: ${a.json?.error}`);
  return a.json;
};

let db: Db, bank = 0, motor = 0, home = 0;
const idOf = (text: string, date: string) => get<{ id: number }>(db, 'SELECT id FROM transactions WHERE description = ? AND date = ?', text, date)!.id;
const paid = async (loan: number) => (await ok('debts')).debts.find((d: { id: number }) => d.id === loan).payments;
const PAY = 'ANGSURAN KREDIT REKAAN';

before(async () => {
  setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } })));
  db = database('real');
  [bank, motor, home] = [addAccount(db, 'Bank'), addAccount(db, 'Motor', 'loan'), addAccount(db, 'Rumah', 'loan')];
  run(db, 'INSERT INTO balances VALUES (?, ?, ?)', motor, '2026-02-28', -10_000_000_00);
  put(db, bank, statement([['2026-01-05', PAY, -900_000], ['2026-02-05', PAY, -900_000], ['2026-03-05', PAY, -900_000], ['2026-03-09', 'WARUNG REKAAN', -50_000]], 9_000_000, 6_250_000, '2026-03-31'));
});

test('a linked merchant covers past and later payments, and changes no total or balance', async () => {
  const totals = async () => [await ok('flow?from=2026-01-01&to=2026-03-31'), (await ok('networth')).months, (await ok('forecast')).forecast];
  const was = await totals();
  await ok('transactions/category', { id: idOf(PAY, '2026-02-05'), category: 'loan', scope: 'merchant', loan: motor });
  assert.deepEqual(await totals(), was);
  assert.deepEqual(await paid(motor), { count: 3, total: 2_700_000_00, last: '2026-03-05', since: 900_000_00 });
  put(db, bank, statement([['2026-04-05', PAY, -900_000]], 6_250_000, 5_350_000, '2026-04-30'));
  assert.equal((await paid(motor)).count, 4);
  const list = await ok(`transactions?loan=${motor}`);
  assert.deepEqual([list.total, list.moneyOut, list.rows[0].loan], [4, 3_600_000_00, motor]);
});

test('one payment can belong to another loan, or to none', async () => {
  const id = idOf(PAY, '2026-01-05');
  await ok('transactions/category', { id, category: 'loan', scope: 'once', loan: home });
  assert.deepEqual([(await paid(motor)).count, (await paid(home)).count], [3, 1]);
  await ok('transactions/category', { id, category: 'other', scope: 'once' });
  assert.deepEqual([(await paid(motor)).count, (await paid(home)).count], [3, 0]);
  await ok('transactions/category', { id, category: 'loan', scope: 'merchant' });
  assert.equal((await paid(motor)).count, 4, 'the same category again keeps the loan of the merchant');
});

test('a split payment counts with its debt part, here and in the list', async () => {
  const id = idOf(PAY, '2026-03-05');
  await ok('split', { id, parts: [{ amount: -700_000_00, category: 'loan' }, { amount: -200_000_00, category: 'card_interest' }] });
  assert.deepEqual([(await paid(motor)).total, (await ok(`transactions?loan=${motor}`)).moneyOut], [3_400_000_00, 3_400_000_00]);
  await ok('split', { id, parts: [{ amount: -700_000_00, category: 'food' }, { amount: -200_000_00, category: 'card_interest' }] });
  assert.equal((await paid(motor)).count, 3);
  await ok('split/remove', { id });
});

test('money borrowed from the lender is no payment, one that was sent back is taken off, and an own transfer never counts', async () => {
  const { merchant_key: key } = get<{ merchant_key: string }>(db, 'SELECT merchant_key FROM transactions WHERE id = ?', idOf(PAY, '2026-01-05'))!;
  const add = (amount: number, hint: string | null) => Number(run(db, "INSERT INTO transactions (account_id, date, description, canonical, amount, merchant_key, merchant, hint) VALUES (?, '2026-04-10', 'x', 'x', ?, ?, 'x', ?)", bank, amount, key, hint).lastInsertRowid);
  const ids = [add(5_000_000_00, null), add(900_000_00, 'refund')];
  assert.equal((await paid(motor)).total, 2_700_000_00);
  for (const id of ids) run(db, 'DELETE FROM transactions WHERE id = ?', id);
  const { transfers } = await ok('transfers/mark', { id: idOf(PAY, '2026-02-05') });
  assert.equal((await paid(motor)).count, 3);
  await ok('transfers/decide', { ids: transfers, decision: 'undecided' });
  assert.equal((await paid(motor)).count, 4);
});

test('a link needs a loan and a debt category', async () => {
  const id = idOf(PAY, '2026-01-05');
  for (const bad of [{ loan: bank }, { loan: 999 }, { loan: 'x' }, { category: 'food' }, { category: null }])
    assert.notEqual((await call('/api/real/transactions/category', { body: { id, category: 'loan', scope: 'once', loan: motor, ...bad } })).status, 200, JSON.stringify(bad));
  assert.equal((await paid(motor)).count, 4);
});

test('a typed payment keeps its loan when it is changed and when its statement row comes', async () => {
  const entry = { account: bank, date: '2026-05-05', amount: -800_000_00, name: 'Cicilan rumah contoh', category: 'loan' };
  const { id } = await ok('cash/entry', entry);
  // Said about every payment with this name, so it has to go along to the name the bank uses.
  await ok('transactions/category', { id, category: 'loan', scope: 'merchant', loan: home });
  put(db, bank, statement([['2026-05-05', 'TRSF REKAAN SEJAHTERA', -800_000]], 5_350_000, 4_550_000, '2026-05-31'));
  assert.deepEqual(await paid(home), { count: 1, total: 800_000_00, last: '2026-05-05', since: 0 });
  const later = (await ok('cash/entry', { ...entry, date: '2026-06-05' })).id;
  await ok('cash/entry', { ...entry, id: later, date: '2026-06-06' });
  assert.equal((await paid(home)).count, 2);
  await ok('cash/entry', { ...entry, id: later, date: '2026-06-06', category: 'food' });
  assert.equal((await paid(home)).count, 1);
});

test('links follow a merchant to a new key and go with their loan', async () => {
  run(db, "UPDATE merchants SET key = 'OLD REKAAN' WHERE loan_id = ?", motor);
  run(db, "UPDATE transactions SET merchant_key = 'OLD REKAAN' WHERE description = ?", PAY);
  setSetting(db, 'rules', '0');
  const { closeDb } = await import('../server/databases.ts');
  closeDb('real');
  db = database('real');
  assert.equal((await paid(motor)).count, 4);
  await ok('accounts/delete', { id: motor });
  assert.equal(get<{ n: number }>(db, "SELECT COUNT(*) n FROM ledger WHERE loan IS NOT NULL AND description = ?", PAY)!.n, 0);
  assert.equal(get<{ category: string }>(db, 'SELECT category FROM ledger WHERE id = ?', idOf(PAY, '2026-01-05'))!.category, 'loan');
});

test('a pace chosen for one payment lists it, also next to what was found', async () => {
  const mem = memory(), a = addAccount(mem, 'A');
  put(mem, a, statement([['2026-01-09', 'NETFLIX.COM', -100], ['2026-02-09', 'NETFLIX.COM', -100], ['2026-03-09', 'NETFLIX.COM', -100], ['2026-02-20', 'NETFLIX.COM', -900], ['2026-03-12', 'DOMAIN REKAAN', -500], ['2026-03-31', 'TOKO', -1]]));
  const seen = () => findRecurring(mem).map((r) => [r.name, r.cadence, r.amount / 100, r.yearly / 100, r.active]).sort();
  const key = (text: string) => get<{ k: string }>(mem, 'SELECT merchant_key k FROM transactions WHERE description = ?', text)!.k;
  assert.deepEqual(seen(), [['Netflix', 'monthly', 100, 1200, true]]);
  const mark = (text: string, verdict: string) => run(mem, "INSERT INTO recurring_marks VALUES (?, 'out', ?) ON CONFLICT DO UPDATE SET verdict = excluded.verdict", key(text), verdict);
  mark('DOMAIN REKAAN', 'yearly');
  mark('NETFLIX.COM', 'monthly');
  assert.deepEqual(seen().map((r) => r.slice(1)), [['yearly', 500, 500, true], ['monthly', 100, 1200, true]]);
  mark('NETFLIX.COM', 'yearly');
  assert.deepEqual(seen().map((r) => r.slice(1)), [['yearly', 500, 500, true], ['monthly', 100, 1200, true], ['yearly', 900, 900, true]]);
  mark('NETFLIX.COM', 'no');
  assert.deepEqual(recurringPage(mem, '2026-04-01').list.filter((r) => r.group === 'refused').length, 1);

  const id = idOf('WARUNG REKAAN', '2026-03-09');
  const row = async () => (await ok('transactions?q=WARUNG')).rows[0];
  assert.deepEqual([(await row()).repeats, (await row()).can_repeat], [null, 1]);
  await ok('recurring/mark', { key: (await row()).merchant_key, direction: 'out', verdict: 'quarterly' });
  assert.equal((await row()).repeats, 'quarterly');
  assert.ok((await ok('recurring')).list.some((r: { key: string; cadence: string }) => r.cadence === 'quarterly'));
  assert.equal((await call('/api/real/recurring/mark', { body: { key: 'x', direction: 'out', verdict: 'daily' } })).status, 400);
  assert.ok(id);
});

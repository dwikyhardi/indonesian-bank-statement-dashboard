// Entries typed into an account with statements, and the statement that takes their place. All data is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays } from '../shared/dates.ts';
import { all, get, provisional, run, type Db } from '../server/db.ts';
import { plan, undoImport } from '../server/import/commit.ts';
import { typedEntries } from '../server/import/typed.ts';
import type { Statement } from '../server/import/types.ts';
import { remember, type Body } from '../server/input.ts';
import { balancesAt, listAccounts } from '../server/logic/balances.ts';
import { forecast } from '../server/logic/forecast.ts';
import { monthReview } from '../server/logic/month.ts';
import { findRecurring } from '../server/logic/recurring.ts';
import { trends } from '../server/logic/trends.ts';
import { cashRoutes } from '../server/routes/cash.ts';
import { splitRoutes } from '../server/routes/split.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const call = (db: Db, name: string, b: Body) => (cashRoutes[name] ?? splitRoutes[name])!({ db, mode: 'demo', q: new URLSearchParams(), b }) as { id: number };
const enter = (db: Db, account: number, date: string, name: string, rupiah: number, more: Body = {}) => call(db, 'POST cash/entry', { account, date, name, amount: rupiah * 100, ...more }).id;
const seen = (db: Db, account: number, s: Statement) => typedEntries(db, account, s, plan(db, account, s));
const rows = (db: Db, account: number) => all<{ date: string; description: string; amount: number; entered: number }>(db, 'SELECT date, description, amount, entered FROM transactions WHERE account_id = ? ORDER BY date, id', account).map((r) => ({ ...r }));
const total = (db: Db) => get<{ s: number }>(db, 'SELECT SUM(amount) s FROM transactions')!.s;

/** April is imported: it opens with Rp1.000.000 and closes with Rp900.000. */
function start(type = 'bank') {
  const db = memory();
  const id = addAccount(db, 'Rekening Contoh', type);
  put(db, id, statement([['2026-04-10', 'TOKO REKAAN', -100_000]], 1_000_000, 900_000, '2026-04-30'));
  return { db, id };
}

test('the statement takes the place of a typed entry, which keeps its category and note', () => {
  const { db, id } = start();
  const typed = enter(db, id, '2026-05-02', 'Kopi', -25_000, { category: 'food', note: 'Dengan teman' });
  assert.equal(listAccounts(db)[0]!.balance, 875_000_00);
  const may = statement([['2026-05-04', 'KOPI KENANGAN 0123 JKT', -25_000], ['2026-05-20', 'TOKO REKAAN', -50_000]], 900_000, 825_000, '2026-05-31');
  assert.deepEqual(seen(db, id, may).map((e) => [e.id, e.row]), [[typed, 0]]);
  const { known, added } = put(db, id, may);
  assert.deepEqual([known, added], [1, 1]);
  assert.deepEqual({ ...get<object>(db, 'SELECT date, description, entered, own_category, note FROM transactions WHERE id = ?', typed) },
    { date: '2026-05-04', description: 'KOPI KENANGAN 0123 JKT', entered: 0, own_category: 'food', note: 'Dengan teman' });
  assert.equal(total(db), -175_000_00);
  assert.equal(listAccounts(db)[0]!.balance, 825_000_00);
  // The row belongs to the statement now.
  assert.throws(() => call(db, 'POST cash/delete', { id: typed }), /Only entries you typed/);
  // The same statement again adds nothing.
  assert.equal(put(db, id, may).added, 0);
});

test('an entry the statement does not show has to be decided, and cannot stay when the statement is complete', () => {
  const { db, id } = start();
  const typed = enter(db, id, '2026-05-02', 'Kopi', -25_000);
  const may = statement([['2026-05-02', 'KOPI KENANGAN', -26_000], ['2026-05-31', 'TOKO REKAAN', -50_000]], 900_000, 824_000, '2026-05-31');
  assert.deepEqual(seen(db, id, may), [{ id: typed, date: '2026-05-02', description: 'Kopi', amount: -25_000_00, split: false, row: null, canWait: false }]);
  assert.throws(() => put(db, id, may), /Entries you typed/);
  assert.throws(() => put(db, id, may, {}, { [typed]: 'wait' }), /Entries you typed/);
  assert.equal(rows(db, id).length, 2, 'a refused import changes nothing');
  // The amount was mistyped: the user points at the row, and the bank's amount wins.
  put(db, id, may, {}, { [typed]: 0 });
  assert.deepEqual(rows(db, id).slice(1), [{ date: '2026-05-02', description: 'KOPI KENANGAN', amount: -26_000_00, entered: 0 }, { date: '2026-05-31', description: 'TOKO REKAAN', amount: -50_000_00, entered: 0 }]);

  const other = start();
  const gone = enter(other.db, other.id, '2026-05-02', 'Kopi', -25_000);
  put(other.db, other.id, may, {}, { [gone]: 'delete' });
  assert.equal(total(other.db), -176_000_00);
});

test('an unproven statement, or one that ends too early to show it, lets an entry wait', () => {
  const { db, id } = start();
  const typed = enter(db, id, '2026-05-30', 'Kopi', -25_000);
  const may = statement([['2026-05-20', 'TOKO REKAAN', -50_000], ['2026-05-31', 'TOKO REKAAN', -50_000]], 900_000, 800_000, '2026-05-31');
  assert.equal(seen(db, id, may)[0]!.canWait, true);
  put(db, id, may, {}, { [typed]: 'wait' });
  // It may still be changed on its own day, and the next statement finds it.
  call(db, 'POST cash/entry', { id: typed, account: id, date: '2026-05-30', name: 'Kopi susu', amount: -25_000_00 });
  assert.throws(() => call(db, 'POST cash/entry', { id: typed, account: id, date: '2026-05-29', name: 'Kopi', amount: -25_000_00 }), /go up to 31 May/);
  const june = statement([['2026-06-01', 'KOPI SUSU REKAAN', -25_000], ['2026-06-28', 'TOKO REKAAN', -50_000]], 800_000, 725_000, '2026-06-30');
  assert.equal(seen(db, id, june)[0]!.row, 0);

  // When June does not show it either, it must be decided there: no later statement will bring it.
  const without = statement([['2026-06-12', 'TOKO REKAAN', -50_000], ['2026-06-28', 'TOKO REKAAN', -50_000]], 800_000, 700_000, '2026-06-30');
  assert.deepEqual(seen(db, id, without).map((e) => [e.row, e.canWait]), [[null, false]]);

  const { db: d2, id: i2 } = start();
  enter(d2, i2, '2026-05-02', 'Kopi', -25_000);
  assert.equal(seen(d2, i2, statement([['2026-05-01', 'TOKO REKAAN', -50_000], ['2026-05-20', 'TOKO REKAAN', -50_000]]))[0]!.canWait, true, 'no balances, so it may be incomplete');
});

test('entries of another period are left alone', () => {
  const { db, id } = start();
  enter(db, id, '2026-05-10', 'Kopi', -25_000);
  enter(db, id, '2026-06-20', 'Kopi', -25_000);
  const june = statement([['2026-06-05', 'TOKO REKAAN', -50_000], ['2026-06-28', 'TOKO REKAAN', -10_000]], 875_000, 815_000, '2026-06-30');
  assert.deepEqual(seen(db, id, june).map((e) => e.date), ['2026-06-20'], 'May is not imported yet, so its entry waits without a question');
});

test('a statement without a printed period answers for the quiet days before its first row', () => {
  const later = (opening: number | null, first = '2026-05-20') => statement([[first, 'TOKO REKAAN', -50_000], ['2026-06-28', 'TOKO REKAAN', -50_000]], opening, opening && opening - 100_000, '2026-06-30');
  const { db, id } = start();
  enter(db, id, '2026-05-02', 'Kopi', -25_000);
  assert.equal(seen(db, id, later(900_000)).length, 1, 'it opens with the balance April closed with');
  assert.equal(seen(db, id, later(875_000)).length, 0, 'another balance: a statement is missing in between');
  assert.equal(seen(db, id, later(null)).length, 1);
  assert.equal(seen(db, id, later(null, '2026-06-05')).length, 0, 'a whole month without a balance to go by');
});

test('only a clear match is made without asking', () => {
  const { db, id } = start();
  const parking = ['04', '05', '06'].map((d) => enter(db, id, `2026-05-${d}`, 'Parkir', -5_000));
  const s = (list: [string, string, number][]) => statement(list, null, null, '2026-05-31');
  // The same payment every day, one of them posted a day late, next to another shop with the same amount.
  const daily = s([['2026-05-04', 'PARKIR GEDUNG REKAAN', -5_000], ['2026-05-05', 'PARKIR GEDUNG REKAAN', -5_000], ['2026-05-05', 'WARUNG REKAAN', -5_000], ['2026-05-07', 'PARKIR GEDUNG REKAAN', -5_000]]);
  assert.deepEqual(seen(db, id, daily).map((e) => [e.id, e.row]), [[parking[0], 0], [parking[1], 1], [parking[2], 3]]);
  // One row fewer than entries: one entry is left to ask about.
  assert.deepEqual(seen(db, id, s([['2026-05-04', 'PARKIR GEDUNG REKAAN', -5_000], ['2026-05-06', 'PARKIR GEDUNG REKAAN', -5_000]])).map((e) => e.row), [0, null, 1]);

  const two = start();
  enter(two.db, two.id, '2026-05-04', 'Jajan', -25_000);
  assert.deepEqual(seen(two.db, two.id, s([['2026-05-05', 'KEDAI REKAAN', -25_000], ['2026-05-06', 'APOTEK CONTOH', -25_000]])).map((e) => e.row), [null], 'either of two shops');
  assert.deepEqual(seen(two.db, two.id, s([['2026-05-04', 'KEDAI REKAAN', -25_000], ['2026-05-06', 'APOTEK CONTOH', -25_000]])).map((e) => e.row), [null], 'the same day alone proves nothing');
  assert.deepEqual(seen(two.db, two.id, s([['2026-05-04', 'KEDAI REKAAN', -25_000], ['2026-05-06', 'JAJAN PASAR CONTOH', -25_000]])).map((e) => e.row), [1], 'the name does');
  assert.deepEqual(seen(two.db, two.id, s([['2026-05-01', 'TOKO REKAAN', -1_000], ['2026-05-08', 'KEDAI REKAAN', -25_000]])).map((e) => e.row), [null], 'four days is too far for a bank');

  const card = start('credit');
  enter(card.db, card.id, '2026-05-04', 'Jajan', -25_000);
  assert.deepEqual(seen(card.db, card.id, s([['2026-05-09', 'KEDAI REKAAN', -25_000]])).map((e) => e.row), [0], 'a card posts later');
});

test('two entries never share a row, and a row that is stored already takes none', () => {
  const { db, id } = start();
  const a = enter(db, id, '2026-05-02', 'Kopi', -25_000), b = enter(db, id, '2026-05-02', 'Teh', -20_000);
  const may = statement([['2026-05-02', 'KEDAI REKAAN', -45_000], ['2026-05-20', 'TOKO REKAAN', -5_000]], 900_000, 850_000, '2026-05-31');
  assert.throws(() => put(db, id, may, {}, { [a]: 0, [b]: 0 }), /Entries you typed/);
  const overlap = statement([['2026-04-10', 'TOKO REKAAN', -100_000], ['2026-05-02', 'KEDAI REKAAN', -45_000]], 1_000_000, 855_000, '2026-05-31');
  assert.throws(() => put(db, id, overlap, {}, { [a]: 0, [b]: 'delete' }), /Entries you typed/);
  assert.equal(rows(db, id).length, 3);
});

test('a split stays when the amount agrees and goes when the bank says another amount', () => {
  for (const [rupiah, left] of [[-30_000, 2], [-32_500, 0]] as const) {
    const { db, id } = start();
    const typed = enter(db, id, '2026-05-02', 'Pasar', -30_000);
    call(db, 'POST split', { id: typed, parts: [{ amount: -20_000_00, category: 'food' }, { amount: -10_000_00, category: 'shopping' }] });
    put(db, id, statement([['2026-05-02', 'PASAR REKAAN', rupiah]], null, null, '2026-05-31'), {}, { [typed]: 0 });
    assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM parts')!.n, left);
  }
});

test('an account kept by hand can change over to statements, and undoing one takes what it replaced', () => {
  const db = memory();
  const wallet = addAccount(db, 'Dompet Rekaan', 'ewallet');
  enter(db, wallet, '2026-04-02', 'Kopi', -10_000);
  enter(db, wallet, '2026-05-06', 'Kopi', -12_000);
  const { importId } = put(db, wallet, statement([['2026-05-06', 'KOPI CONTOH', -12_000]], 50_000, 38_000, '2026-05-31'));
  assert.deepEqual(rows(db, wallet).map((r) => [r.description, r.entered]), [['Kopi', 1], ['KOPI CONTOH', 0]]);
  assert.equal(undoImport(db, importId), 1);
  assert.deepEqual(rows(db, wallet).map((r) => r.description), ['Kopi']);
});

test('one typed entry does not say how far the statements go', () => {
  const db = memory();
  const id = addAccount(db, 'Rekening Contoh');
  let balance = 10_000_000;
  for (const m of ['02', '03', '04', '05', '06', '07', '08']) {
    put(db, id, statement([[`2026-${m}-01`, 'GAJI PT CONTOH', 3_000_000], [`2026-${m}-05`, 'NETFLIX.COM', -54_000], [`2026-${m}-28`, 'TOKO REKAAN', -400_000]], balance, balance += 2_546_000, `2026-${m}-28`));
  }
  const look = () => ({
    recurring: findRecurring(db).map((r) => [r.key, r.active, r.next]), month: monthReview(db, []), trends: trends(db, []).months, goal: listAccounts(db)[0]!.balanceDate,
    start: forecast(db, '2026-10-20')!.start, events: forecast(db, '2026-10-20')!.events,
  });
  const before = look();
  enter(db, id, '2026-10-20', 'Kopi', -25_000);
  const after = look();
  assert.deepEqual(after.events.filter((e) => e.name === 'Kopi').map((e) => [e.date, e.amount]), [['2026-10-20', -25_000_00]]);
  assert.deepEqual({ ...after, events: after.events.filter((e) => e.name !== 'Kopi') }, before);
  const a = listAccounts(db)[0]!;
  assert.deepEqual([a.balance, a.typed, a.lastTransaction], [(balance - 25_000) * 100, 1, '2026-10-20'], 'but the balance has it');
});

test('a typed withdrawal moves into cash, and follows the statement that replaces it', () => {
  const { db, id } = start();
  const cash = call(db, 'POST cash/setup', { name: 'Dompet', start: 0, since: '2026-05-01' }).id;
  const typed = enter(db, id, '2026-05-02', 'Tarik tunai ATM', -500_000);
  const mirror = () => rows(db, cash).map((r) => [r.date, r.amount]);
  assert.deepEqual(mirror(), [['2026-05-02', 500_000_00]]);
  call(db, 'POST cash/entry', { id: typed, account: id, date: '2026-05-02', name: 'Tarik tunai ATM', amount: -300_000_00 });
  assert.deepEqual(mirror(), [['2026-05-02', 300_000_00]]);
  put(db, id, statement([['2026-05-04', 'TARIK TUNAI ATM CONTOH', -300_000]], 900_000, 600_000, '2026-05-31'));
  assert.deepEqual(mirror(), [['2026-05-04', 300_000_00]]);
  assert.equal(balancesAt(db, ['2026-05-31']).get(cash)![0]!.balance, 300_000_00);
});

test('a statement that names the end of a running month leaves the days after its import open', () => {
  const { db, id } = start();
  put(db, id, statement([['2026-05-02', 'TOKO REKAAN', -50_000]], 900_000, 850_000, '2099-12-31'));
  const { covered } = (cashRoutes['GET cash']!({ db, mode: 'demo', q: new URLSearchParams(), b: {} }) as { accounts: { covered: string }[] }).accounts[0]!;
  assert.ok(covered < '2099-01-01');
  enter(db, id, '2099-12-30', 'Kopi', -25_000);
  assert.equal(listAccounts(db)[0]!.balance, 825_000_00);
});

test('checking a balance shows the difference, and adds it only where no statement will come', () => {
  const { db, id } = start();
  const wallet = addAccount(db, 'Dompet Rekaan', 'ewallet'), gold = addAccount(db, 'Emas Contoh', 'asset');
  run(db, 'INSERT INTO balances VALUES (?, ?, ?), (?, ?, ?)', wallet, '2026-04-30', 100_000_00, gold, '2026-04-30', 5_000_000_00);
  const check = (account: number, date: string, amount: number) => ({ ...cashRoutes['GET cash/check']!({ db, mode: 'demo', q: new URLSearchParams({ account: `${account}`, date, amount: `${amount}` }), b: {} }) as object });
  enter(db, id, '2026-05-02', 'Kopi', -25_000);
  assert.deepEqual(check(id, '2026-05-10', 860_000_00), { expected: 875_000_00, difference: -15_000_00, typed: 1, canAdd: false });
  assert.throws(() => call(db, 'POST cash/count', { account: id, date: '2026-05-10', amount: 860_000_00 }), /gets statements/);

  assert.deepEqual(check(wallet, '2026-05-10', 60_000_00), { expected: 100_000_00, difference: -40_000_00, typed: 0, canAdd: true });
  assert.equal(rows(db, wallet).length, 0, 'looking changes nothing');
  call(db, 'POST cash/count', { account: wallet, date: '2026-05-10', amount: 60_000_00 });
  assert.deepEqual(rows(db, wallet), [{ date: '2026-05-10', description: 'Balance check', amount: -40_000_00, entered: 1 }]);
  assert.deepEqual(check(wallet, '2026-05-10', 60_000_00), { expected: 60_000_00, difference: 0, typed: 0, canAdd: true });

  assert.throws(() => check(gold, '2026-05-10', 1), /Net worth/);
  assert.throws(() => check(wallet, '2026-04-01', 1), /No balance is known/);
  assert.throws(() => check(wallet, '2026-04-30', 1), /already/);
});

test('an entry that waits for the next statement stays in the balance', () => {
  const { db, id } = start();
  const typed = enter(db, id, '2026-05-30', 'Kopi', -25_000);
  put(db, id, statement([['2026-05-31', 'TOKO REKAAN', -50_000]], 900_000, 850_000, '2026-05-31'), {}, { [typed]: 'wait' });
  const a = () => { const { balance, typed: n } = listAccounts(db)[0]!; return [balance, n]; };
  assert.deepEqual(a(), [825_000_00, 1]);
  const q = new URLSearchParams({ account: `${id}`, date: '2026-06-05', amount: `${825_000_00}` });
  assert.deepEqual({ ...cashRoutes['GET cash/check']!({ db, mode: 'demo', q, b: {} }) as object }, { expected: 825_000_00, difference: 0, typed: 1, canAdd: false });
  put(db, id, statement([['2026-06-02', 'KOPI REKAAN', -25_000]], 850_000, 825_000, '2026-06-30'));
  assert.deepEqual(a(), [825_000_00, 0], 'counted once when it arrives');
});

test('what was kept by hand before the first statement stays history', () => {
  const db = memory();
  const wallet = addAccount(db, 'Dompet Rekaan', 'ewallet');
  for (const m of ['01', '02', '03']) enter(db, wallet, `2026-${m}-05`, 'Kopi', -10_000);
  run(db, 'INSERT INTO balances VALUES (?, ?, ?)', wallet, '2025-12-31', 130_000_00);
  put(db, wallet, statement([['2026-04-01', 'KOPI CONTOH', -12_000], ['2026-04-30', 'KOPI CONTOH', -12_000]], 100_000, 76_000, '2026-04-30'));
  assert.deepEqual(trends(db, []).months.map((m) => m.month), ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01']);
  assert.deepEqual([listAccounts(db)[0]!.balance, listAccounts(db)[0]!.typed], [76_000_00, 0]);
  const shown = () => all<{ date: string }>(db, `SELECT date FROM transactions t WHERE ${provisional('t')}`).map((r) => r.date);
  assert.deepEqual(shown(), []);
  enter(db, wallet, '2026-05-02', 'Kopi', -10_000);
  assert.deepEqual(shown(), ['2026-05-02']);
});

test('the forecast counts a typed payment once', () => {
  const db = memory();
  const id = addAccount(db, 'Rekening Contoh');
  // Rp10.000 leaves every day for three months, so that is the usual day.
  const days = Array.from({ length: 91 }, (_, i) => addDays('2026-05-01', i));
  put(db, id, statement(days.map((d) => [d, 'WARUNG REKAAN', -10_000]), 10_000_000, 9_090_000, days.at(-1)));
  const last = () => forecast(db, '2026-08-30')!.days.at(-1)!.expected;
  const f = forecast(db, '2026-08-30')!;
  assert.deepEqual([f.start, f.startBalance, f.dailySpend], ['2026-07-30', 9_090_000_00, 10_000_00]);
  const before = last();
  enter(db, id, '2026-08-05', 'Kopi', -25_000);
  assert.equal(last(), before, 'an everyday payment is part of what a usual month costs');
  const laptop = enter(db, id, '2026-08-06', 'Laptop', -8_000_000);
  const g = forecast(db, '2026-08-30')!;
  assert.equal(g.days.at(-1)!.expected, before - 8_025_000_00 + 31 * 10_000_00, 'more than usual lowers it, less the usual days it stands for');
  assert.equal(g.startBalance + g.totals.in + g.totals.out + g.totals.everyday, g.days.at(-1)!.expected);
  call(db, 'POST cash/delete', { id: laptop });
  run(db, "INSERT INTO planned (name, amount, cadence, next_date) VALUES ('Pajak contoh', ?, 'once', '2026-08-20')", -400_000_00);
  assert.equal(last(), before - 400_000_00);
  enter(db, id, '2026-08-21', 'Pajak contoh', -400_000);
  assert.equal(forecast(db, '2026-08-30')!.events.filter((e) => e.amount === -400_000_00).length, 1, 'a planned payment that was made');
});

test('a category remembered for the name you typed goes along to the row of the bank', () => {
  const { db, id } = start();
  const category = (t: number) => get<{ category: string }>(db, 'SELECT category FROM ledger WHERE id = ?', t)!.category;
  const a = enter(db, id, '2026-05-02', 'Titipan Rekaan', -25_000), b = enter(db, id, '2026-05-10', 'Titipan Rekaan', -30_000);
  remember(db, get<{ k: string }>(db, 'SELECT merchant_key k FROM transactions WHERE id = ?', a)!.k, 'family');
  const known = get<{ k: string }>(db, "SELECT merchant_key k FROM transactions WHERE description = 'TOKO REKAAN'")!.k;
  remember(db, known, 'shopping');
  put(db, id, statement([['2026-05-02', 'ANEKA CONTOH', -25_000], ['2026-05-10', 'TOKO REKAAN', -30_000]], 900_000, 845_000, '2026-05-31'));
  assert.deepEqual([category(a), category(b)], ['family', 'shopping'], 'what was said about the merchant of the bank wins');
});

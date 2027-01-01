import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DebtInput } from '../shared/api.ts';
import { get, run } from '../server/db.ts';
import { balancesAt, netWorth } from '../server/logic/balances.ts';
import { comparePlans, simulate } from '../server/logic/debt.ts';
import { forecast } from '../server/logic/forecast.ts';
import { findInstalments, findRecurring, recurringPage } from '../server/logic/recurring.ts';
import { findGaps } from '../server/import/commit.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const debt = (id: number, balance: number, rateBp: number, minAmount: number, ratePeriod: 'month' | 'year' = 'month'): DebtInput => ({ id, name: `D${id}`, balance: balance * 100, rateBp, ratePeriod, minBp: 0, minAmount: minAmount * 100 });

test('a debt without interest ends when it should and costs nothing extra', () => {
  const p = simulate([debt(1, 1_200_000, 0, 100_000)], 0, 'minimum');
  assert.deepEqual([p.months, p.interest, p.paid], [12, 0, 120_000_000]);
});

test('interest is added monthly on whole sen, and paid equals debt plus interest', () => {
  const p = simulate([debt(1, 1_000_000, 200, 500_000)], 0, 'minimum');
  // 1.000.000 → +20.000 −500.000 = 520.000 → +10.400 −500.000 = 30.400 → +608 = 31.008
  assert.deepEqual([p.months, p.interest, p.paid], [3, 3_100_800, 103_100_800]);
  const y = simulate([debt(1, 1_200_000, 1200, 1_300_000, 'year')], 0, 'minimum');
  assert.equal(y.interest, 1_200_000);
});

test('avalanche never costs more than snowball, and both beat minimum payments', () => {
  const debts = [debt(1, 5_000_000, 175, 250_000), debt(2, 1_000_000, 50, 100_000), debt(3, 9_000_000, 100, 400_000)];
  const [m, a, s] = (['minimum', 'avalanche', 'snowball'] as const).map((x) => simulate(debts, 500_000_00, x));
  assert.ok(a!.interest <= s!.interest && s!.interest < m!.interest);
  assert.ok(a!.months! < m!.months!);
  for (const p of [m!, a!, s!]) assert.equal(p.paid, 15_000_000_00 + p.interest);
  assert.equal(s!.payoff.find((x) => x.id === 2)!.month! < a!.months!, true);
});

test('minimum only follows the balance down, and the other plans keep paying what is due today', () => {
  const card = { ...debt(1, 1_000_000, 100, 50_000), minBp: 1000 };
  const [least, level] = comparePlans([card], 0);
  // 10% of 1.000.000, then of 910.000: +10.000 −100.000, +9.100 −91.000
  assert.deepEqual(least!.series.slice(0, 3), [100_000_000, 91_000_000, 82_810_000]);
  assert.deepEqual(level!.series.slice(0, 3), [100_000_000, 91_000_000, 81_910_000]);
  assert.ok(least!.months! > level!.months! && level!.saved! > 0);
  assert.equal(least!.paid, 100_000_000 + least!.interest);
  // Without a smallest amount a percentage never gets to zero.
  assert.equal(simulate([{ ...card, minAmount: 0 }], 0, 'minimum').months, null);
});

test('interest saved is counted against the minimum, and unknown when that never ends', () => {
  const plans = comparePlans([debt(1, 5_000_000, 175, 250_000)], 500_000_00);
  const [least, best] = plans;
  assert.deepEqual([least!.saved, best!.saved], [0, least!.interest - best!.interest]);
  assert.deepEqual(comparePlans([debt(1, 10_000_000, 300, 100_000)], 500_000_00).map((p) => p.saved), [null, null, null]);
});

test('a payment below the interest is called never-ending, not a number', () => {
  const p = simulate([debt(1, 10_000_000, 300, 100_000)], 0, 'minimum');
  assert.equal(p.months, null);
});

const monthly = (text: string, amounts: number[], day = 9): [string, string, number][] => amounts.map((a, i) => [`2026-0${i + 1}-${String(day).padStart(2, '0')}`, text, a]);

test('subscriptions: found, price change noticed, stopped ones marked, weekly groceries ignored', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([...monthly('NETFLIX.COM', [-153000, -153000, -153000, -186000, -186000]), ...monthly('VIDIO', [-49000, -49000, -49000]),
    ...['03', '05', '14', '16', '27'].map((d) => [`2026-05-${d}`, 'INDOMARET', -42000] as [string, string, number]), ['2026-05-28', 'TOKO', -1]]));
  const r = findRecurring(db);
  const netflix = r.find((x) => x.name === 'Netflix')!;
  assert.deepEqual([netflix.cadence, netflix.active, netflix.next, netflix.amount], ['monthly', true, '2026-06-09', 18600000]);
  assert.deepEqual([netflix.change, netflix.changed, netflix.steady], [3300000, '2026-04-09', true]);
  assert.equal(r.find((x) => x.name === 'Vidio')!.active, false);
  assert.equal(r.some((x) => x.name === 'Indomaret'), false);
});

test('the page Subscriptions gets its lists, totals and the next 30 days from the server', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([...monthly('NETFLIX.COM', [-100, -100, -100, -100, -100], 1), ...monthly('PLN TOKEN LISTRIK', [-300, -300, -300, -300, -300]), ...monthly('VIDIO', [-49, -49, -49]),
    ...['02', '09', '16', '23', '30'].map((d) => [`2026-05-${d}`, 'SPOTIFY', -10] as [string, string, number])]));
  const old = recurringPage(db, '2026-12-20');
  const got = (r: typeof old) => r.list.map((x) => [x.name, x.group, x.coming]);
  // Old statements: the window follows the last one. Weekly comes back several times.
  assert.deepEqual(old.window, { from: '2026-05-31', to: '2026-06-29' });
  assert.deepEqual(got(old).sort(), [['Netflix', 'subscriptions', ['2026-06-01']], ['PLN', 'bills', ['2026-06-09']], ['Spotify', 'subscriptions', ['2026-06-06', '2026-06-13', '2026-06-20', '2026-06-27']], ['Vidio', 'stopped', []]]);
  // Fresh statements: it starts today, and a date before that is left out. 30 days can hold the same day of two months.
  assert.deepEqual(recurringPage(db, '2026-06-02').list.find((x) => x.name === 'Netflix')!.coming, ['2026-07-01']);
  assert.deepEqual(old.totals, { subscriptions: { month: 14333, year: 172000 }, bills: { month: 30000, year: 360000 }, instalments: { month: 0, remaining: 0 } });
});

test('a bill that differs every month is not a price change', () => {
  const db = memory();
  put(db, addAccount(db, 'A'), statement(monthly('PLN TOKEN LISTRIK', [-300000, -340000, -280000, -390000, -310000])));
  const [pln] = findRecurring(db);
  assert.deepEqual([pln!.change, pln!.changed, pln!.steady], [0, null, false]);
});

test('instalments are kept apart from subscriptions and count down', () => {
  const db = memory();
  const a = addAccount(db, 'Card', 'credit');
  put(db, a, statement([['2026-01-11', 'CICILAN LAPTOP 03/12', -100], ['2026-02-11', 'CICILAN LAPTOP 04/12', -100], ['2026-03-11', 'CICILAN LAPTOP 05/12', -100]]));
  assert.equal(findRecurring(db).length, 0);
  assert.deepEqual(findInstalments(db).map((i) => [i.no, i.left, i.remaining, i.next]), [[5, 7, 70000, '2026-04-11']]);
});

test('balances start from statements and move with later entries', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([['2026-05-10', 'X', -100]], 1000, 900, '2026-05-31'));
  put(db, a, statement([['2026-06-05', 'Y', 50]]));
  const at = balancesAt(db, ['2026-05-09', '2026-05-31', '2026-06-30']).get(a)!.map((b) => b!.balance / 100);
  assert.deepEqual(at, [1000, 900, 950]);
  run(db, 'INSERT INTO balances VALUES (?, ?, ?)', addAccount(db, 'Loan', 'loan'), '2026-05-31', -40000);
  const n = netWorth(db, '2026-06-30', 2);
  assert.deepEqual(n.months.map((m) => [m.assets, m.debts, m.net, m.change]), [[90000, -40000, 50000, null], [95000, -40000, 55000, 5000]]);
  // A month that is still running ends with the data, not in the future.
  assert.deepEqual(netWorth(db, '2026-06-05', 2).months.map((m) => [m.date, m.net]), [['2026-05-31', 50000], ['2026-06-05', 55000]]);
});

test('a missing statement shows up as a gap', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([['2026-01-10', 'X', -1]], 10, 9, '2026-01-31'));
  put(db, a, statement([['2026-03-10', 'Y', -1]], 5, 4, '2026-03-31'));
  assert.deepEqual(findGaps(db).map((g) => [g.after, g.difference]), [['2026-01-31', -400]]);
});

test('forecast: starts where the data ends, plans known items, and keeps a single card payment in daily spending', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([...monthly('GAJI CONTOH', [1000, 1000, 1000], 1), ...monthly('NETFLIX', [-100, -100, -100], 5), ['2026-03-20', 'TOKO BEBAS', -90], ['2026-03-31', 'PEMBAYARAN KARTU KREDIT', -500]], 0, 2110, '2026-03-31'));
  const f = forecast(db, '2026-12-20')!;
  assert.deepEqual([f.start, f.startBalance, f.days.length], ['2026-03-31', 211000, 91]);
  assert.equal(f.dailySpend, 656); // (Rp90 + Rp500) over 90 days: one card payment is too few to plan
  assert.deepEqual(f.events.map((e) => [e.date, e.amount]), [['2026-04-01', 100000], ['2026-04-05', -10000], ['2026-05-01', 100000], ['2026-05-05', -10000], ['2026-06-01', 100000], ['2026-06-05', -10000]]);
  assert.equal(f.days.at(-1)!.known, 211000 + 270000);
  assert.deepEqual([f.totals.in, f.totals.out], [300000, -30000]);
  assert.equal(f.startBalance + f.totals.in + f.totals.out + f.totals.everyday, f.days.at(-1)!.expected);
  assert.deepEqual(new Set(f.events.map((e) => e.category)), new Set(['salary', 'subscriptions']));
  assert.equal(forecast(memory(), '2026-01-01'), null);
});

type Row = [string, string, number];
const months = (n: number, make: (month: string, i: number) => Row[]) => Array.from({ length: n }, (_, i) => make(`2026-0${i + 1}`, i)).flat().sort((a, b) => (a[0] < b[0] ? -1 : 1));
const shown = (f: ReturnType<typeof forecast>, kind: string) => f!.events.filter((e) => e.kind === kind && e.date < '2026-05-01').map((e) => [e.date, e.name, e.amount / 100]);

test('forecast: each card paid from one account keeps its own payment', () => {
  const db = memory();
  const bank = addAccount(db, 'Bank'), a = addAccount(db, 'Kartu A', 'credit'), b = addAccount(db, 'Kartu B', 'credit');
  put(db, bank, statement([...months(3, (m) => [[`${m}-05`, 'PEMBAYARAN KARTU KREDIT', -3_000_000], [`${m}-20`, 'PEMBAYARAN KARTU KREDIT', -1_000_000]]), ['2026-03-31', 'X', -90]], 50_000_000, 37_999_910));
  put(db, a, statement(months(3, (m) => [[`${m}-05`, 'PAYMENT - THANK YOU', 3_000_000]])));
  put(db, b, statement(months(3, (m) => [[`${m}-20`, 'PAYMENT - THANK YOU', 1_000_000]])));
  const f = forecast(db, '2026-04-01')!;
  assert.deepEqual(shown(f, 'card'), [['2026-04-05', 'Credit card payment, Kartu A', -3_000_000], ['2026-04-20', 'Credit card payment, Kartu B', -1_000_000]]);
  assert.equal(f.dailySpend, 105, 'only the Rp90 over 86 days: the payments are not daily spending as well');
});

test('forecast: several payments a month to cards that are not imported are added up', () => {
  const db = memory();
  put(db, addAccount(db, 'Bank'), statement([...months(3, (m) => [[`${m}-05`, 'PEMBAYARAN KARTU KREDIT', -3_000_000], [`${m}-20`, 'PEMBAYARAN KARTU KREDIT', -1_000_000]]), ['2026-03-31', 'X', -90]], 50_000_000, 37_999_910));
  assert.deepEqual(shown(forecast(db, '2026-04-01'), 'card'), [['2026-04-20', 'Credit card payment', -4_000_000]]);
});

test('forecast: a subscription that moved to a card is paid through the card only', () => {
  const db = memory();
  const bank = addAccount(db, 'Bank'), card = addAccount(db, 'Kartu A', 'credit');
  put(db, bank, statement([['2026-01-09', 'NETFLIX.COM', -186_000], ...['02', '03', '04', '05', '06'].map((m): Row => [`2026-${m}-20`, 'PEMBAYARAN KARTU KREDIT', -186_000]), ['2026-06-30', 'X', -90]], 10_000_000, 8_883_910));
  put(db, card, statement(['02', '03', '04', '05', '06'].flatMap((m): Row[] => [[`2026-${m}-09`, 'NETFLIX.COM', -186_000], [`2026-${m}-20`, 'PAYMENT - THANK YOU', 186_000]])));
  const f = forecast(db, '2026-07-01')!;
  assert.deepEqual(f.events.map((e) => [e.date, e.kind]), [['2026-07-20', 'card'], ['2026-08-20', 'card'], ['2026-09-20', 'card']]);
});

test('two subscriptions at one merchant are both found, and share the mark', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([...months(4, (m) => [[`${m}-05`, 'APPLE.COM/BILL', -59_000], [`${m}-18`, 'APPLE.COM/BILL', -169_000]]), ['2026-04-30', 'X', -90]], 10_000_000, 9_087_910));
  const apple = () => findRecurring(db).map((r) => [r.amount / 100, r.count, r.active, r.verdict]).sort((x, y) => Number(x[0]) - Number(y[0]));
  assert.deepEqual(apple(), [[59_000, 4, true, null], [169_000, 4, true, null]]);
  const f = forecast(db, '2026-05-01')!;
  assert.deepEqual(f.events.filter((e) => e.date < '2026-06-01').map((e) => e.amount / 100), [-59_000, -169_000]);
  run(db, "INSERT INTO recurring_marks VALUES (?, 'out', 'no')", findRecurring(db)[0]!.key);
  assert.deepEqual(apple().map((r) => r[3]), ['no', 'no']);
  assert.equal(forecast(db, '2026-05-01')!.events.length, 0);
});

test('the same subscription paid from two accounts is found for each', () => {
  for (const day of ['05', '20']) {
    const db = memory();
    const his = addAccount(db, 'His'), hers = addAccount(db, 'Hers');
    const price = (i: number) => (i < 3 ? -153_000 : -186_000);
    put(db, his, statement([...months(4, (m, i) => [[`${m}-05`, 'NETFLIX.COM', price(i)]]), ['2026-04-30', 'X', -90]], 10_000_000, 9_354_910));
    put(db, hers, statement([...months(4, (m, i) => [[`${m}-${day}`, 'NETFLIX.COM', price(i)]]), ['2026-04-30', 'X', -90]], 10_000_000, 9_354_910));
    const found = findRecurring(db).sort((x, y) => x.account_id - y.account_id);
    assert.deepEqual(found.map((r) => [r.account_id, r.cadence, r.amount / 100, r.count, r.change / 100]), [[his, 'monthly', 153_000, 4, 33_000], [hers, 'monthly', 153_000, 4, 33_000]]);
    assert.deepEqual(shown(forecast(db, '2026-05-01'), 'recurring'), []);
    assert.deepEqual(forecast(db, '2026-05-01')!.events.filter((e) => e.date < '2026-06-01').map((e) => e.date), ['2026-05-05', `2026-05-${day}`]);
  }
});

test('a few visits from two accounts that happen to be a month apart are not a subscription', () => {
  const db = memory();
  put(db, addAccount(db, 'A'), statement(months(3, (m) => [[`${m}-05`, 'TOKO REKAAN', -50_000]])));
  put(db, addAccount(db, 'B'), statement([['2026-01-20', 'TOKO REKAAN', -50_000], ['2026-02-11', 'TOKO REKAAN', -50_000], ['2026-03-28', 'TOKO REKAAN', -50_000]]));
  assert.deepEqual(findRecurring(db), []);
});

test('one more plan at the same merchant does not hide the one that two accounts share', () => {
  const db = memory();
  const his = addAccount(db, 'His'), hers = addAccount(db, 'Hers');
  put(db, his, statement(months(4, (m) => [[`${m}-05`, 'APPLE.COM/BILL', -59_000], [`${m}-18`, 'APPLE.COM/BILL', -169_000]])));
  put(db, hers, statement(months(4, (m) => [[`${m}-11`, 'APPLE.COM/BILL', -59_000]])));
  assert.deepEqual(findRecurring(db).map((r) => [r.account_id, r.amount / 100]).sort(), [[his, 169_000], [his, 59_000], [hers, 59_000]]);
});

test('a subscription that moved to another account stays one', () => {
  const db = memory();
  const a = addAccount(db, 'A'), b = addAccount(db, 'B');
  const all = months(6, (m) => [[`${m}-09`, 'NETFLIX.COM', -186_000]]);
  put(db, a, statement(all.slice(0, 3)));
  put(db, b, statement(all.slice(3)));
  assert.deepEqual(findRecurring(db).map((r) => [r.account_id, r.count, r.active]), [[b, 6, true]]);
});

test('forecast: one steady payment does not hide other spending at the same merchant', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([...months(3, (m) => [[`${m}-08`, 'TOKOPEDIA', -50_000]]), ['2026-01-12', 'TOKOPEDIA', -4_000_000], ['2026-01-29', 'TOKOPEDIA', -900_000], ['2026-02-21', 'TOKOPEDIA', -2_500_000], ['2026-03-31', 'TOKOPEDIA', -1_600_000]].sort() as Row[], 20_000_000, 10_850_000));
  const f = forecast(db, '2026-04-01')!;
  assert.deepEqual(shown(f, 'recurring'), [['2026-04-08', 'Tokopedia', -50_000]]);
  assert.deepEqual([f.dailySpend, f.basisDays], [108_433_73, 83]); // Rp9.000.000 over the days there is data for
});

test('forecast: money to own accounts that are not counted as cash leaves, money between counted ones stays', () => {
  const db = memory();
  const a = addAccount(db, 'A'), b = addAccount(db, 'B'), wallet = addAccount(db, 'Dompet', 'ewallet');
  put(db, a, statement([['2026-01-01', 'X', -90], ...months(3, (m) => [[`${m}-11`, 'TOP UP GOPAY', -900_000]]), ['2026-02-02', 'TRSF ANDI CONTOH', -5_000_000], ['2026-03-31', 'Y', -90]].sort() as Row[], 20_000_000, 12_299_820));
  put(db, b, statement([['2026-02-02', 'TRSF ANDI CONTOH', 5_000_000]], 0, 5_000_000, '2026-03-31'));
  const before = forecast(db, '2026-04-01')!.dailySpend;
  assert.equal(before, 30_002_00);
  // The wallet's own statement arrives, but without any balance.
  put(db, wallet, statement(months(3, (m) => [[`${m}-11`, 'ISI SALDO', 900_000]])));
  const f = forecast(db, '2026-04-01')!;
  assert.deepEqual([f.dailySpend, f.unknownAccounts], [before, ['Dompet']]);
  // Own transfers marked by the user leave too; what comes back from such an account offsets them.
  const own = (text: string, amount: number, date: string) => {
    put(db, a, statement([[date, text, amount]]));
    const { id } = get<{ id: number }>(db, 'SELECT MAX(id) id FROM transactions')!;
    run(db, 'DELETE FROM transfers WHERE out_id = ? OR in_id = ?', id, id);
    run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, ?, 'confirmed', 'own', '')", amount < 0 ? id : null, amount < 0 ? null : id);
  };
  own('KE REKENING LAIN', -6_300_000, '2026-03-15');
  assert.equal(forecast(db, '2026-04-01')!.dailySpend, 100_002_00);
  own('DARI REKENING LAIN', 6_300_000, '2026-03-16');
  assert.equal(forecast(db, '2026-04-01')!.dailySpend, 30_002_00);
});

test('instalments: a different first amount is one plan, two at the same time are two, an overdue one is dropped', () => {
  const plans = (rows: Row[]) => {
    const db = memory();
    put(db, addAccount(db, 'Kartu', 'credit'), statement(rows));
    return findInstalments(db).map((i) => [i.no, i.of, i.monthly / 100, i.remaining / 100]);
  };
  assert.deepEqual(plans([['2026-01-11', 'CICILAN LAPTOP 01/12', -350_000], ['2026-02-11', 'CICILAN LAPTOP 02/12', -333_000], ['2026-03-11', 'CICILAN LAPTOP 03/12', -333_000]]), [[3, 12, 333_000, 2_997_000]]);
  assert.deepEqual(plans([['2026-01-11', 'CICILAN TOKO 04/12', -200_000], ['2026-01-11', 'CICILAN TOKO 01/12', -100_000], ['2026-02-11', 'CICILAN TOKO 02/12', -100_000], ['2026-02-11', 'CICILAN TOKO 05/12', -200_000]]),
    [[5, 12, 200_000, 1_400_000], [2, 12, 100_000, 1_000_000]]);
  assert.deepEqual(plans([['2026-01-11', 'CICILAN TOKO 01/12', -100_000], ['2026-01-11', 'CICILAN TOKO 01/12', -100_000], ['2026-02-11', 'CICILAN TOKO 02/12', -100_000], ['2026-02-11', 'CICILAN TOKO 02/12', -100_000]]).length, 2);
  assert.deepEqual(plans([['2025-01-11', 'CICILAN LAPTOP 3/24', -350_000], ['2026-05-31', 'X', -1]]), []);
});

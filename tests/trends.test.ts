import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { monthEnd } from '../shared/dates.ts';
import { run } from '../server/db.ts';
import { trendOf, trends } from '../server/logic/trends.ts';
import { addAccount, memory, put, statement } from './helpers.ts';
import { call, cookieOf, PASSWORD, setCookie, stop } from './server.ts';

after(stop);
before(async () => setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } }))));

const ok = async (route: string) => {
  const a = await call(`/api/${route}`);
  assert.equal(a.status, 200, `${route}: ${a.json?.error}`);
  return a.json;
};

/** One shop purchase on the 1st of each month, all groceries, and a salary on the last day so the last month is whole. */
function shop(from: string, rupiah: number[], last: string) {
  const db = memory();
  const bank = addAccount(db, 'Rekening Contoh');
  const rows: [string, string, number][] = rupiah.map((r, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + i);
    return [d.toISOString().slice(0, 10), 'TOKO REKAAN', -r];
  });
  put(db, bank, statement([...rows, [last, 'GAJI PT CONTOH', 100]]));
  run(db, "UPDATE transactions SET own_category = 'groceries' WHERE amount < 0");
  return { db, bank };
}

test('one month of the trend is that month on the Spending tab, for all accounts and for one', async () => {
  const { accounts } = await ok('demo/state');
  const card = accounts.find((a: { type: string }) => a.type === 'credit').id;
  const totals: number[] = [];
  for (const only of ['', `&accounts=${card}`]) {
    const t = await ok(`demo/trends?${only}`);
    assert.ok(t.months.length >= 6 && t.categories.length > 3);
    t.months.forEach((_: unknown, i: number) => assert.ok(t.categories.some((c: { values: number[] }) => c.values[i]! > 0)));
    for (const [i, m] of t.months.entries()) {
      const s = await ok(`demo/spending?from=${m.month}&to=${monthEnd(m.month)}${only}`);
      const want = Object.fromEntries(s.categories.filter((c: { value: number }) => c.value).map((c: { id: string; value: number }) => [c.id, c.value]));
      const got = Object.fromEntries(t.categories.filter((c: { values: number[] }) => c.values[i]).map((c: { id: string; values: number[] }) => [c.id, c.values[i]]));
      assert.deepEqual(got, want, m.month);
      assert.deepEqual([t.all.values[i], t.budgeted[i]], [s.total, s.budgeted.spent], m.month);
    }
    totals.push(t.categories.reduce((n: number, c: { total: number }) => n + c.total, 0));
  }
  // Only the card counts the second time.
  assert.ok(totals[1]! > 0 && totals[1]! < totals[0]!);
  assert.equal((await call('/api/demo/trends?accounts=abc')).status, 400);
});

test('partial first and last months are marked and left out of the average and the trend', () => {
  const { db } = shop('2026-02-01', [1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000], '2026-07-31');
  const bank = addAccount(db, 'Tabungan Contoh');
  put(db, bank, statement([['2026-01-14', 'TOKO REKAAN', -9_000_000], ['2026-08-18', 'TOKO REKAAN', -50_000]]));
  run(db, "UPDATE transactions SET own_category = 'groceries' WHERE amount < 0");
  const t = trends(db, []);
  assert.deepEqual(t.months.map((m) => [m.month, m.partial]), [
    ['2026-01-01', true], ['2026-02-01', false], ['2026-03-01', false], ['2026-04-01', false],
    ['2026-05-01', false], ['2026-06-01', false], ['2026-07-01', false], ['2026-08-01', true],
  ]);
  assert.deepEqual([t.months[0]!.from, t.months.at(-1)!.to], ['2026-01-14', '2026-08-18']);
  assert.equal(t.full, 6);
  const [g] = t.categories;
  assert.deepEqual([g!.values[0], g!.values[7], g!.total], [9_000_000_00, 50_000_00, 15_050_000_00]);
  assert.equal(g!.average, 1_000_000_00);
  assert.equal(g!.trend!.word, 'steady');
  // A chosen account has its own span, so its statements stopping earlier is no drop to zero.
  const early = addAccount(db, 'Dompet Contoh', 'ewallet');
  put(db, early, statement([['2026-03-05', 'TOKO REKAAN', -70_000], ['2026-04-30', 'TOKO REKAAN', -30_000]]));
  run(db, "UPDATE transactions SET own_category = 'groceries' WHERE amount < 0");
  const own = trends(db, [early]);
  assert.deepEqual(own.months.map((m) => [m.month, m.partial]), [['2026-03-01', true], ['2026-04-01', false]]);
  assert.deepEqual(own.categories.map((c) => c.values), [[70_000_00, 30_000_00]]);
});

test('the year ends with the newest transaction, and months before the data are left out', () => {
  const long = shop('2025-01-01', Array(18).fill(500_000), '2026-06-30');
  const t = trends(long.db, []);
  assert.deepEqual([t.months[0]!.month, t.months.at(-1)!.month, t.months.length, t.full], ['2025-07-01', '2026-06-01', 12, 12]);
  assert.deepEqual(trends(memory(), []), { months: [], full: 0, categories: [], all: { values: [], average: null, trend: null }, income: { values: [], average: null, trend: null }, budgeted: [] });
});

test('fewer than 6 full months gives no trend', () => {
  const { db } = shop('2026-01-01', [1_000_000, 1_000_000, 1_000_000, 2_000_000, 2_000_000], '2026-05-31');
  const t = trends(db, []);
  assert.equal(t.full, 5);
  assert.equal(t.categories[0]!.trend, null);
  assert.equal(t.categories[0]!.average, 1_400_000_00);
});

test('a clear rise is rising, a clear fall falling, and a small or flat one steady', () => {
  const rise = trends(shop('2026-01-01', [1_000_000, 1_000_000, 1_000_000, 1_500_000, 1_500_000, 1_500_000], '2026-06-30').db, []);
  assert.deepEqual(rise.categories[0]!.trend, { word: 'rising', recent: 1_500_000_00, before: 1_000_000_00, change: 500_000_00 });
  const flat = trends(shop('2026-01-01', [1_000_000, 1_000_000, 1_000_000, 1_050_000, 1_050_000, 1_050_000], '2026-06-30').db, []);
  assert.equal(flat.categories[0]!.trend!.word, 'steady');
  const rp = (n: number) => [n * 100, n * 100, n * 100];
  assert.equal(trendOf(rp(1_500_000), rp(1_000_000)).word, 'falling');
  // 80% more is still steady when it is less than Rp 100.000 a month.
  assert.equal(trendOf(rp(100_000), rp(180_000)).word, 'steady');
  assert.equal(trendOf(rp(100_000), rp(200_000)).word, 'rising');
  // 14% of a large amount is not enough.
  assert.equal(trendOf(rp(10_000_000), rp(11_400_000)).word, 'steady');
  assert.equal(trendOf(rp(0), rp(0)).word, 'steady');
  // One holiday is not a trend, whichever half it falls in; two dear months out of three are.
  assert.equal(trendOf([0, 3_800_000_00, 0], [0, 0, 0]).word, 'once');
  assert.equal(trendOf([200_000_00, 200_000_00, 200_000_00], [200_000_00, 3_000_000_00, 200_000_00]).word, 'once');
  assert.equal(trendOf([200_000_00, 200_000_00, 200_000_00], [200_000_00, 900_000_00, 900_000_00]).word, 'rising');
});

test('categories come largest first, with 0 for a month without spending', () => {
  const { db } = shop('2026-01-01', [100_000, 100_000, 100_000], '2026-03-31');
  run(db, "UPDATE transactions SET own_category = 'transport' WHERE id = 2");
  const t = trends(db, []);
  assert.deepEqual(t.categories.map((c) => [c.id, c.values]), [['groceries', [100_000_00, 0, 100_000_00]], ['transport', [0, 100_000_00, 0]]]);
});

test('the Spending tab says what each budget has left, and what its merchants leave out', async () => {
  const { last } = await ok('demo/state');
  await call('/api/demo/budgets', { body: { category: 'taxes', monthly: 250_000_00 } }); // nothing is spent on it
  const s = await ok(`demo/spending?from=${last.slice(0, 7)}-01&to=${monthEnd(last)}`);
  const of = (id: string) => s.budgets.find((b: { id: string }) => b.id === id);
  assert.deepEqual(of('taxes'), { id: 'taxes', monthly: 250_000_00, spent: 0, left: 250_000_00 });
  assert.ok(of('shopping').left < 0);
  for (const b of s.budgets) assert.equal(b.left, b.monthly - (s.categories.find((c: { id: string }) => c.id === b.id)?.value ?? 0));
  assert.equal(s.budgeted.left, s.budgets.reduce((n: number, b: { left: number }) => n + b.left, 0));
  for (const c of s.categories) assert.equal(c.merchants.reduce((n: number, m: { value: number }) => n + m.value, c.rest), c.value);
});

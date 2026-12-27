// "What changed" on the Overview. All data is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, type Db } from '../server/db.ts';
import { monthReview } from '../server/logic/month.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const RP = 100;
type Entry = [date: string, text: string, rupiah: number];
/** February to May 2026 on one bank account. May ends whole, with a salary on its last day. */
function months(rows: Entry[]) {
  const db = memory();
  const bank = addAccount(db, 'Rekening Contoh');
  put(db, bank, statement([['2026-02-01', 'GAJI PT CONTOH', 9_000_000], ...rows, ['2026-05-31', 'GAJI PT CONTOH', 9_000_000]]));
  return { db, bank };
}
const every = (text: string, amounts: number[], day = '10'): Entry[] => amounts.map((r, i) => [`2026-0${i + 2}-${day}`, text, -r]);
const lines = (db: Db, accounts: number[] = []) => monthReview(db, accounts)!.changes.map((c) => [c.id, c.change / RP, c.over / RP]);

test('the latest full month is compared with the average of the three before it', () => {
  const { db } = months([...every('ALFAMART', [400_000, 500_000, 600_000, 900_000]), ...every('PERTAMINA SPBU', [500_000, 500_000, 500_000, 200_000], '11'), ...every('PLN TOKEN', [300_000, 300_000, 300_000, 350_000], '12')]);
  const r = monthReview(db, [])!;
  assert.deepEqual([r.month, r.before, r.spent / RP, r.usual / RP], ['2026-05-01', 3, 1_450_000, 1_300_000]);
  // Power went up by less than Rp100.000, so it is not mentioned.
  assert.deepEqual(lines(db), [['groceries', 400_000, 0], ['transport', -300_000, 0]]);
});

test('a budget that was passed comes first, also when the amount is as usual', () => {
  const { db } = months([...every('ALFAMART', [400_000, 400_000, 400_000, 900_000]), ...every('PERTAMINA SPBU', [500_000, 500_000, 500_000, 500_000], '11')]);
  run(db, "INSERT INTO budgets VALUES ('transport', ?), ('groceries', ?)", 450_000 * RP, 900_000 * RP);
  assert.deepEqual(lines(db), [['transport', 0, 50_000], ['groceries', 500_000, 0]]);
});

test('a month in which a statement is still missing never says that something cost less', () => {
  const { db, bank } = months(every('ALFAMART', [400_000, 400_000, 400_000, 900_000]));
  const card = addAccount(db, 'Kartu Contoh', 'credit');
  put(db, card, statement(every('PERTAMINA SPBU', [500_000, 500_000, 500_000]), null, null, '2026-05-20'));
  assert.deepEqual(monthReview(db, [])!.missing, [{ name: 'Kartu Contoh', until: '2026-05-20' }]);
  assert.deepEqual(lines(db), [['groceries', 500_000, 0]]);
  assert.deepEqual(monthReview(db, [bank])!.missing, []);
  // The statement arrives and holds no purchase: now it did cost less.
  put(db, card, statement([['2026-05-28', 'ALFAMART', -1_000]], null, null, '2026-05-31'));
  assert.deepEqual(monthReview(db, [])!.missing, []);
  assert.deepEqual(lines(db), [['groceries', 501_000, 0], ['transport', -500_000, 0]]);
});

test('a month counts as full when its statement does, also without a transaction on the last day', () => {
  const review = (last: string, periodEnd: string) => {
    const db = memory();
    put(db, addAccount(db, 'Rekening Contoh'), statement([['2026-02-01', 'GAJI PT CONTOH', 9_000_000], ...every('ALFAMART', [400_000, 400_000, 400_000, 900_000]), [last, 'PLN TOKEN', -20_000]], null, null, periodEnd));
    return monthReview(db, [])!;
  };
  assert.deepEqual([review('2026-05-20', '2026-05-31').month, review('2026-05-20', '2026-05-31').missing], ['2026-05-01', []]);
  assert.equal(review('2026-05-28', '2026-05-28').month, '2026-05-01');
  assert.equal(review('2026-05-20', '2026-05-20').month, '2026-04-01');
});

test('a new price is named in the month it starts, and only then', () => {
  const at = (amounts: number[]) => monthReview(months(every('NETFLIX.COM', amounts)).db, [])!.prices;
  assert.deepEqual(at([153_000, 153_000, 153_000, 186_000]), [{ name: 'Netflix', change: 33_000 * RP, cadence: 'monthly' }]);
  assert.deepEqual(at([153_000, 153_000, 186_000, 186_000]), []);
  assert.deepEqual(at([186_000, 186_000, 186_000, 153_000]), []);
  // A larger basket at the same supermarket is no new price, unless the user says it is a fixed payment.
  const { db } = months(every('ALFAMART', [300_000, 300_000, 300_000, 800_000]));
  assert.deepEqual(monthReview(db, [])!.prices, []);
  run(db, "INSERT INTO recurring_marks (merchant_key, direction, verdict) VALUES ('ALFAMART', 'out', 'yes')");
  assert.equal(monthReview(db, [])!.prices.length, 1);
});

test('with one full month there is nothing to compare', () => {
  assert.equal(monthReview(memory(), []), null);
  const db = memory();
  put(db, addAccount(db, 'Rekening Contoh'), statement([['2026-05-01', 'ALFAMART', -50_000], ['2026-05-31', 'ALFAMART', -50_000]]));
  assert.equal(monthReview(db, []), null);
});

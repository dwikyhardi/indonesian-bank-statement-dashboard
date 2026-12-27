// Savings goals. All data is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, type Db } from '../server/db.ts';
import { goals } from '../server/logic/goals.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const RP = 100;
const goal = (db: Db, account: number, target: number, due: string | null) => run(db, 'INSERT INTO goals VALUES (?, ?, ?, ?)', account, 'Dana Darurat Contoh', target * RP, due);
const only = (db: Db) => goals(db).goals[0]!;
/** Rp1.000.000 a month from January to June 2026, on top of Rp4.000.000. */
function saver(monthly = 1_000_000) {
  const db = memory(), id = addAccount(db, 'Tabungan Contoh', 'savings');
  const rows = [1, 2, 3, 4, 5, 6].map((m): [string, string, number] => [`2026-0${m}-10`, monthly > 0 ? 'SETORAN TUNAI' : 'TARIKAN ATM', monthly]);
  put(db, id, { ...statement(rows, 4_000_000 + (monthly < 0 ? -6 * monthly : 0), 4_000_000 + (monthly > 0 ? 6 * monthly : 0), '2026-06-30'), periodStart: '2026-01-01' });
  return { db, id };
}

test('the pace of the account decides whether a goal is reached in time', () => {
  const { db, id } = saver();
  goal(db, id, 16_000_000, '2026-12-31');
  assert.deepEqual([only(db).saved, only(db).left, only(db).pace, only(db).since, only(db).until, only(db).need, only(db).arrival, only(db).status],
    [10_000_000 * RP, 6_000_000 * RP, 1_000_000 * RP, '2025-12-31', '2026-06-30', 1_000_000 * RP, '2026-12-30', 'ontrack']);
  run(db, "UPDATE goals SET due = '2026-10-31'");
  assert.deepEqual([only(db).need, only(db).status], [1_500_000 * RP, 'behind']);
  run(db, 'UPDATE goals SET due = NULL');
  assert.deepEqual([only(db).need, only(db).arrival, only(db).status], [null, '2026-12-30', 'open']);
});

test('a goal that is reached, too late or going backwards says so', () => {
  const { db, id } = saver();
  goal(db, id, 9_000_000, '2026-12-31');
  assert.deepEqual([only(db).status, only(db).saved, only(db).left], ['reached', 9_000_000 * RP, 0]);
  run(db, "UPDATE goals SET target = ?, due = '2026-06-30'", 20_000_000 * RP);
  assert.deepEqual([only(db).status, only(db).need], ['late', null]);
  const down = saver(-500_000);
  goal(down.db, down.id, 20_000_000, '2026-12-31');
  assert.deepEqual([only(down.db).pace, only(down.db).arrival, only(down.db).status], [-500_000 * RP, null, 'behind']);
});

test('a pace is only given for months with a known balance', () => {
  const db = memory(), id = addAccount(db, 'Emas Contoh', 'asset');
  goal(db, id, 5_000_000, '2027-06-30');
  assert.deepEqual([only(db).status, only(db).pace], ['unknown', null]);
  run(db, 'INSERT INTO balances VALUES (?, ?, ?)', id, '2026-05-31', 2_000_000 * RP);
  assert.deepEqual([only(db).status, only(db).pace, only(db).saved], ['open', null, 2_000_000 * RP]);
  // Thirty days later there are two balances to go by.
  run(db, 'INSERT INTO balances VALUES (?, ?, ?)', id, '2026-06-30', 2_400_000 * RP);
  assert.deepEqual([Math.round(only(db).pace! / RP), only(db).since, only(db).status], [405_833, '2026-05-31', 'ontrack']);
});

test('entered balances are measured from day to day, never at month ends', () => {
  const gold = (list: [string, number][]) => {
    const db = memory(), id = addAccount(db, 'Emas Contoh', 'asset');
    for (const [day, rupiah] of list) run(db, 'INSERT INTO balances VALUES (?, ?, ?)', id, day, rupiah * RP);
    goal(db, id, 40_000_000, null);
    return [Math.round(only(db).pace! / RP), only(db).since, only(db).until];
  };
  // Eight months lie between these, not six.
  assert.deepEqual(gold([['2026-03-31', 9_800_000], ['2026-11-30', 11_350_000]]), [193_353, '2026-03-31', '2026-11-30']);
  // Both month ends before 27 December still show the balance of June, which would read as no growth.
  assert.deepEqual(gold([['2026-06-27', 9_000_000], ['2026-12-27', 11_000_000]]), [332_650, '2026-06-27', '2026-12-27']);
  // Older balances do not count once there is one from six months ago.
  assert.deepEqual(gold([['2025-01-01', 1_000_000], ['2026-06-27', 9_000_000], ['2026-10-01', 9_500_000], ['2026-12-27', 11_000_000]])[1], '2026-06-27');
});

test('money counts for one goal, and more than the target does not fill another', () => {
  const { db, id } = saver();
  goal(db, id, 9_000_000, null);
  assert.throws(() => goal(db, id, 1_000_000, null), /UNIQUE/);
  const other = addAccount(db, 'Tabungan Lain Contoh', 'savings');
  run(db, 'INSERT INTO balances VALUES (?, ?, ?)', other, '2026-06-30', 1_000_000 * RP);
  goal(db, other, 3_000_000, null);
  assert.deepEqual([goals(db).saved, goals(db).target], [10_000_000 * RP, 12_000_000 * RP]);
  run(db, 'DELETE FROM accounts WHERE id = ?', other);
  assert.equal(goals(db).goals.length, 1);
});

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, cookieOf, PASSWORD, setCookie, stop } from './server.ts';
import { database } from '../server/databases.ts';
import { all, get, run, type Db } from '../server/db.ts';
import { addAccount, put, statement } from './helpers.ts';

after(stop);
const ask = (route: string, body?: unknown) => call(`/api/${route}`, body === undefined ? {} : { body });
const ok = async (route: string, body?: unknown) => {
  const a = await ask(route.includes('demo/') ? route : `real/${route}`, body);
  assert.equal(a.status, 200, `${route}: ${a.json?.error}`);
  return a.json;
};

let db: Db, bank = 0, savings = 0, motor = 0;
const idOf = (text: string, date: string) => get<{ id: number }>(db, 'SELECT id FROM transactions WHERE description = ? AND date = ?', text, date)!.id;
const row = async (id: number) => (await ok('transactions')).rows.find((r: { id: number }) => r.id === id);
/** Everything a choice can touch. Ids of transfers may differ, because they are made again. */
const stand = () => ({
  own: all(db, 'SELECT id, own_category, loan_id FROM transactions ORDER BY id'),
  merchants: all(db, 'SELECT key, category_id, loan_id FROM merchants WHERE category_id IS NOT NULL ORDER BY key'),
  transfers: all(db, 'SELECT out_id, in_id, status, kind FROM transfers ORDER BY out_id, in_id'),
});
const TEMAN = 'TRANSFER KE TEMAN REKAAN', PAY = 'ANGSURAN KREDIT REKAAN';

before(async () => {
  setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } })));
  db = database('real');
  [bank, savings, motor] = [addAccount(db, 'Bank'), addAccount(db, 'Tabungan', 'savings'), addAccount(db, 'Motor', 'loan')];
  put(db, bank, statement([
    ['2026-01-05', PAY, -900_000], ['2026-01-06', TEMAN, -300_000], ['2026-01-20', TEMAN, -310_000], ['2026-02-06', TEMAN, -320_000], ['2026-02-09', 'WARUNG REKAAN', -50_000], ['2026-02-10', 'WARUNG REKAAN', -60_000],
    ['2026-02-12', 'TRANSFER KE SARI REKAAN', -700_000], ['2026-02-25', 'TRSF MASUK GAJI PT CONTOH', 5_000_000],
  ], 9_000_000, 11_360_000));
  put(db, savings, statement([['2026-02-12', 'TRANSFER DARI SARI REKAAN', 700_000]], 0, 700_000));
});

test('a category chosen in the list counts for the merchant or once, and undo brings back exactly what was there', async () => {
  const [one, two] = [idOf('WARUNG REKAAN', '2026-02-09'), idOf('WARUNG REKAAN', '2026-02-10')];
  await ok('transactions/category', { id: one, category: 'groceries', scope: 'merchant' });
  await ok('transactions/category', { id: two, category: 'family', scope: 'once' });
  const was = stand();
  const { undo } = await ok('choose', { id: two, to: 'category', category: 'food', scope: 'merchant' });
  assert.deepEqual([(await row(one)).category, (await row(two)).category], ['food', 'food']);
  await ok('choose/undo', { undo });
  assert.deepEqual(stand(), was);
  assert.equal((await ask('real/choose/undo', { undo })).status, 410, 'only once');
  const next = await ok('choose', { id: one, to: 'category', category: 'food', scope: 'once' });
  assert.deepEqual([(await row(one)).category, (await row(two)).category], ['food', 'family']);
  assert.equal((await ask('demo/choose/undo', { undo: next.undo })).status, 410, 'not from the demo');
  await ok('choose/undo', { undo: next.undo });
  assert.deepEqual(stand(), was);
});

test('undo brings the loan of a payment back', async () => {
  const id = idOf(PAY, '2026-01-05');
  await ok('transactions/category', { id, category: 'loan', scope: 'merchant', loan: motor });
  const { undo } = await ok('choose', { id, to: 'category', category: 'other', scope: 'merchant' });
  assert.equal((await row(id)).loan, null);
  await ok('choose/undo', { undo });
  assert.equal((await row(id)).loan, motor);
});

test('an own transfer takes one step, offers the others from that name, and can be taken back', async () => {
  const first = idOf(TEMAN, '2026-01-06'), refused = idOf(TEMAN, '2026-02-06');
  run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, NULL, 'rejected', 'own', 'x')", refused);
  const was = stand();
  const spent = async () => (await ok('transactions?direction=out')).moneyOut;
  const before = await spent();
  const one = await ok('choose', { id: first, to: 'own' });
  assert.equal(one.alike, 1, 'not the one the user refused');
  assert.equal(await spent(), before - 300_000_00);
  const more = await ok('choose', { id: first, to: 'alike' });
  assert.equal(await spent(), before - 610_000_00);
  await ok('choose/undo', { undo: more.undo });
  assert.equal(await spent(), before - 300_000_00);
  await ok('choose/undo', { undo: one.undo });
  assert.deepEqual(stand(), was);
});

test('one own transfer settles others between the same two names: their number is told, and undo takes all back', async () => {
  const [mine, other] = [addAccount(db, 'Bank dua'), addAccount(db, 'Bank tiga')];
  put(db, mine, statement([['2026-03-03', 'TRANSFER KE ANI CONTOH', -410_000], ['2026-03-23', 'TRANSFER KE ANI CONTOH', -420_000]], 1_000_000, 170_000));
  put(db, other, statement([['2026-03-03', 'TRANSFER DARI EKO REKAAN', 410_000], ['2026-03-23', 'TRANSFER DARI EKO REKAAN', 420_000]], 0, 830_000));
  const was = stand();
  const { undo, also } = await ok('choose', { id: idOf('TRANSFER KE ANI CONTOH', '2026-03-03'), to: 'own' });
  assert.equal(also, 3);
  await ok('choose/undo', { undo });
  assert.deepEqual(stand(), was);
});

test('a pair counts again on both sides, and undo joins it again', async () => {
  const [out, into] = [idOf('TRANSFER KE SARI REKAAN', '2026-02-12'), idOf('TRANSFER DARI SARI REKAAN', '2026-02-12')];
  const pair = () => get<{ status: string }>(db, 'SELECT status FROM transfers WHERE out_id = ? AND in_id = ?', out, into)?.status;
  assert.equal(pair(), 'auto');
  for (const status of ['auto', 'confirmed']) {
    if (status === 'confirmed') await ok('transfers/decide', { ids: [[out, into]], decision: 'confirmed' });
    const was = stand();
    const { undo, also } = await ok('choose', { id: into, to: 'counted' });
    assert.deepEqual([also, pair()], [1, 'rejected']);
    await ok('choose/undo', { undo });
    assert.deepEqual([pair(), stand()], [status, was]);
  }
  // Marked by hand it finds its other side, and undo still knows it.
  await ok('transfers/decide', { ids: [[out, into]], decision: 'rejected' });
  const was = stand();
  const { undo } = await ok('choose', { id: out, to: 'own' });
  await ok('choose/undo', { undo });
  assert.deepEqual(stand(), was);
});

test('cash from a withdrawal: not an own transfer, and undo moves it into cash again', async () => {
  put(db, bank, statement([['2026-03-03', 'TARIKAN ATM', -200_000]], 11_360_000, 11_160_000));
  const { id: cash } = await ok('cash/setup', { account: null, name: 'Tunai', start: 0, since: '2026-03-01', withdrawals: true });
  const mine = () => all<{ id: number }>(db, 'SELECT id FROM transactions WHERE account_id = ? AND cash_from IS NOT NULL', cash);
  for (const which of ['withdrawal', 'cash']) {
    const { undo } = await ok('choose', { id: which === 'cash' ? mine()[0]!.id : idOf('TARIKAN ATM', '2026-03-03'), to: 'counted' });
    assert.equal(mine().length, 0, which);
    await ok('choose/undo', { undo });
    assert.equal(mine().length, 1, which);
  }
});

test('a choice that is refused changes nothing', async () => {
  const id = idOf('WARUNG REKAAN', '2026-02-09'), was = stand();
  for (const bad of [{ to: 'x' }, { to: 'category', category: 'nothing', scope: 'once' }, { to: 'category', category: 'food' }, { to: 'category', category: 'food', scope: 'once', loan: motor }]) assert.equal((await ask('real/choose', { id, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await ask('real/choose', { id: 99_999, to: 'own' })).status, 404);
  assert.deepEqual(stand(), was);
});

test('money out, money in and own transfers are every transaction once', async () => {
  const { first, last } = (await ask('demo/state')).json;
  const list = async (more: string) => ok(`demo/transactions?from=${first}&to=${last}${more}`);
  const [every, out, into, own] = [await list(''), await list('&direction=out'), await list('&direction=in'), await list('&category=transfer')];
  assert.equal(out.total + into.total + own.total, every.total);
  assert.deepEqual([out.moneyIn, out.moneyOut, into.moneyIn, into.moneyOut], [0, every.moneyOut, every.moneyIn, 0]);
  assert.ok(out.rows.every((r: { amount: number }) => r.amount < 0) && into.rows.every((r: { amount: number }) => r.amount > 0));
  assert.equal((await ask('demo/transactions?direction=up')).status, 400);
  const { months, income } = await ok('demo/trends');
  const totals = await Promise.all(months.map(async (m: { month: string; to: string }) => (await ok(`demo/flow?from=${m.month}&to=${m.to}`)).totals.income));
  assert.deepEqual(income.values, totals);
});

test('the list is sorted by what each column shows, over all its pages', async () => {
  const { accounts, categories } = (await ask('demo/state')).json;
  const named = (list: { id: unknown; name: string }[], id: unknown) => list.find((x) => x.id === id)?.name;
  type Row = { id: number; date: string; amount: number; merchant: string; account_id: number; category: string | null; split: number; transfer_status: string | null };
  const low = (v: string | undefined) => (v ?? '').toLowerCase();
  const shown: Record<string, (r: Row) => string | number> = {
    date: (r) => r.date, amount: (r) => Math.abs(r.amount), merchant: (r) => low(r.merchant), account: (r) => low(named(accounts, r.account_id)),
    category: (r) => low(['auto', 'confirmed'].includes(r.transfer_status ?? '') ? 'Own transfer' : r.split ? 'Split' : named(categories, r.category)),
  };
  for (const [by, value] of Object.entries(shown)) for (const sort of [by, `-${by}`]) {
    const { rows, total } = await ok(`demo/transactions?sort=${sort}&limit=5000`);
    assert.equal(rows.length, total);
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [value(rows[i - 1]), value(rows[i])];
      assert.ok(sort === by ? a <= b : a >= b, `${sort}: ${i}`);
    }
    const parts = await Promise.all([0, 100, 200].map((offset) => ok(`demo/transactions?sort=${sort}&limit=100&offset=${offset}`)));
    assert.deepEqual(parts.flatMap((p) => p.rows.map((r: Row) => r.id)), rows.slice(0, 300).map((r: Row) => r.id));
  }
  assert.equal((await ask('demo/transactions?sort=balance')).status, 400);
});

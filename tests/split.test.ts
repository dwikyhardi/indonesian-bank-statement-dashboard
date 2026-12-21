import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, cookieOf, PASSWORD, setCookie, stop } from './server.ts';
import { all, get, run, type Db } from '../server/db.ts';
import { database } from '../server/databases.ts';
import { undoImport } from '../server/import/commit.ts';
import { buildFlow, imbalances } from '../server/logic/flow.ts';
import { forecast } from '../server/logic/forecast.ts';
import { findRecurring } from '../server/logic/recurring.ts';
import { splitRoutes } from '../server/routes/split.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

after(stop);
before(async () => setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } }))));

const MAY = { from: '2026-05-01', to: '2026-05-31' };
const route = (db: Db, name: string, b: Record<string, unknown>) => splitRoutes[name]!({ db, mode: 'real', q: new URLSearchParams(), b });
const link = (f: ReturnType<typeof buildFlow>, a: string, b: string) => f.links.find((l) => l.source === a && l.target === b)?.value ?? 0;
const idOf = (db: Db, text: string) => get<{ id: number }>(db, 'SELECT id FROM transactions WHERE description = ?', text)!.id;
const ledger = (db: Db, id: number) => ({ ...get<{ category: string | null; category_source: string; split: number }>(db, 'SELECT category, category_source, split FROM ledger WHERE id = ?', id)! });

/** An invented shop payment of Rp 450.000, and the salary it came from. */
function shop() {
  const db = memory();
  const bank = addAccount(db, 'Rekening Contoh');
  const { importId } = put(db, bank, statement([['2026-05-01', 'GAJI PT CONTOH', 1_000_000], ['2026-05-03', 'TOKO REKAAN', -450_000]]));
  return { db, bank, importId, id: idOf(db, 'TOKO REKAAN') };
}
const halves = [{ amount: -30_000_000, category: 'groceries', note: 'Belanja contoh' }, { amount: -15_000_000, category: 'housing' }];

test('parts that do not add up exactly, or have the wrong sign, are refused and nothing changes', () => {
  const { db, id } = shop();
  const before = ledger(db, id);
  const refused: [Record<string, unknown>, RegExp][] = [
    [{ id, parts: [{ amount: -30_000_000, category: 'groceries' }, { amount: -14_999_999, category: 'housing' }] }, /add up to Rp449\.999,99, but the transaction is Rp450\.000/],
    [{ id, parts: [{ amount: -50_000_000, category: 'groceries' }, { amount: 5_000_000, category: 'housing' }] }, /Part 1 is more than the whole/],
    [{ id, parts: [{ amount: 15_000_000, category: 'groceries' }, { amount: -60_000_000, category: 'housing' }] }, /Part 1: enter an amount of money out/],
    [{ id, parts: [{ amount: 0, category: 'groceries' }, { amount: -45_000_000, category: 'housing' }] }, /Part 1: enter an amount/],
    [{ id, parts: [{ amount: -30_000_000.5, category: 'groceries' }, { amount: -14_999_999.5, category: 'housing' }] }, /Part 1: the amount is not valid/],
    [{ id, parts: [{ amount: -45_000_000, category: 'groceries' }] }, /2 to 20 parts/],
    [{ id, parts: Array.from({ length: 21 }, () => ({ amount: -1, category: 'groceries' })) }, /2 to 20 parts/],
    [{ id, parts: [{ amount: -30_000_000, category: 'groceries' }, { amount: -15_000_000 }] }, /Part 2: choose a category/],
    [{ id, parts: [{ amount: -30_000_000, category: 'groceries' }, { amount: -15_000_000, category: 'tidak-ada' }] }, /category does not exist/],
    [{ id, parts: [{ amount: -30_000_000, category: 'groceries', note: 'x'.repeat(201) }, { amount: -15_000_000, category: 'housing' }] }, /Part 1: the note/],
  ];
  for (const [b, message] of refused) assert.throws(() => route(db, 'POST split', b), message);
  assert.throws(() => route(db, 'POST split', { id: 9999, parts: halves }), (e: { status: number }) => e.status === 404);
  assert.throws(() => route(db, 'POST split/remove', { id: 9999 }), (e: { status: number }) => e.status === 404);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM parts')!.n, 0);
  assert.deepEqual(ledger(db, id), before);
});

test('the flow and spending count each part in its own category, and stay balanced', () => {
  const { db, bank, id } = shop();
  route(db, 'POST split', { id, parts: halves });
  const f = buildFlow(db, MAY);
  assert.equal(link(f, `a:${bank}`, 'c:groceries'), 30_000_000);
  assert.equal(link(f, `a:${bank}`, 'c:housing'), 15_000_000);
  assert.equal(link(f, `a:${bank}`, 'c:shopping'), 0);
  assert.equal(f.totals.spending, 45_000_000);
  // A count is of transactions: the one payment reaches its merchant once.
  assert.deepEqual(f.links.filter((l) => l.target.startsWith('m:')).map((l) => l.count), [1, 1]);
  assert.deepEqual(imbalances(f), []);
  // Saving again replaces the parts.
  route(db, 'POST split', { id, parts: [{ amount: -40_000_000, category: 'groceries' }, { amount: -5_000_000, category: 'groceries', note: 'Contoh' }] });
  assert.equal(link(buildFlow(db, MAY), `a:${bank}`, 'c:groceries'), 45_000_000);
  assert.deepEqual(all(db, 'SELECT amount FROM parts ORDER BY id').map((p) => (p as { amount: number }).amount), [-40_000_000, -5_000_000]);
});

test('removing the split gives back the earlier category', () => {
  const { db, id } = shop();
  run(db, "UPDATE transactions SET own_category = 'care' WHERE id = ?", id);
  route(db, 'POST split', { id, parts: halves });
  assert.deepEqual(ledger(db, id), { category: null, category_source: 'split', split: 1 });
  route(db, 'POST split/remove', { id });
  assert.deepEqual(ledger(db, id), { category: 'care', category_source: 'once', split: 0 });
});

test('undoing the import deletes the parts', () => {
  const { db, id, importId } = shop();
  route(db, 'POST split', { id, parts: halves });
  undoImport(db, importId);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM parts')!.n, 0);
});

test('an applied transfer is not counted even when it has parts, and cannot be split', () => {
  const { db, bank, id } = shop();
  route(db, 'POST split', { id, parts: halves });
  run(db, "INSERT INTO transfers (out_id, status, kind, reason) VALUES (?, 'confirmed', 'own', 'Contoh')", id);
  const f = buildFlow(db, MAY);
  assert.equal(f.totals.spending, 0);
  assert.equal(link(f, `a:${bank}`, 'x:to-own'), 45_000_000);
  assert.deepEqual(imbalances(f), []);
  assert.throws(() => route(db, 'POST split', { id, parts: halves }), /own transfer/);
  route(db, 'POST split/remove', { id }); // taking parts away stays possible
});

test('a split refund lowers the forecast spending only by its spending parts', () => {
  const db = memory();
  const bank = addAccount(db, 'Rekening Contoh');
  put(db, bank, statement([['2026-05-01', 'TOKO REKAAN', -900, 9_100], ['2026-05-02', 'KIRIMAN REKAAN', 300, 9_400]], 10_000, 9_400));
  const id = idOf(db, 'KIRIMAN REKAAN');
  assert.equal(ledger(db, id).category, null);
  assert.equal(forecast(db, '2026-05-02')!.dailySpend, 45_000); // Rp 900 over 2 days
  route(db, 'POST split', { id, parts: [{ amount: 20_000, category: 'groceries' }, { amount: 10_000, category: 'other_income' }] });
  assert.equal(forecast(db, '2026-05-02')!.dailySpend, 35_000);
});

test('a split subscription is sorted by its largest part', () => {
  const db = memory();
  const bank = addAccount(db, 'Rekening Contoh');
  put(db, bank, statement([['2026-03-05', 'LANGGANAN REKAAN', -100_000], ['2026-04-05', 'LANGGANAN REKAAN', -100_000], ['2026-05-05', 'LANGGANAN REKAAN', -100_000]]));
  const last = get<{ id: number }>(db, "SELECT id FROM transactions WHERE date = '2026-05-05'")!.id;
  route(db, 'POST split', { id: last, parts: [{ amount: -3_000_000, category: 'phone' }, { amount: -7_000_000, category: 'subscriptions' }] });
  assert.equal(findRecurring(db)[0]!.category, 'subscriptions');
});

test('through the app: the category filter finds a split one by its part, counts only that part, and the CSV adds up', async () => {
  const db = database('real');
  const bank = addAccount(db, 'Rekening Contoh');
  put(db, bank, statement([['2026-05-03', 'TOKO REKAAN', -450_000], ['2026-05-04', 'PASAR REKAAN', -50_000], ['2026-05-05', 'BAYAR REKAAN', -20_000]]));
  run(db, "UPDATE transactions SET own_category = 'groceries' WHERE description = 'PASAR REKAAN'");
  run(db, "UPDATE transactions SET own_category = NULL, auto_category = NULL WHERE description = 'BAYAR REKAAN'");
  const id = idOf(db, 'TOKO REKAAN');
  const ok = async (path: string, body?: unknown) => {
    const a = await call(`/api/real/${path}`, body === undefined ? {} : { body });
    assert.equal(a.status, 200, `${path}: ${a.json?.error}`);
    return a.json;
  };
  await ok('split', { id, parts: halves });
  assert.deepEqual((await ok(`split?id=${id}`)).map((p: { amount: number }) => p.amount), [-30_000_000, -15_000_000]);

  const groceries = await ok('transactions?category=groceries');
  assert.equal(groceries.total, 2);
  assert.equal(groceries.moneyOut, 30_000_000 + 5_000_000);
  assert.deepEqual(groceries.rows.map((r: { id: number; amount: number; here: number | null; parts: number }) => [r.amount, r.here, r.parts]), [[-5_000_000, null, 0], [-45_000_000, -30_000_000, 2]]);
  // The rows behind a category on the overview show the part in it too.
  const behind = await ok(`flow/transactions?from=${MAY.from}&to=${MAY.to}&key=c:groceries`);
  assert.deepEqual(behind.rows.map((r: { amount: number; here: number | null }) => [r.amount, r.here]), [[-5_000_000, null], [-45_000_000, -30_000_000]]);
  const housing = await ok('transactions?category=housing');
  assert.deepEqual([housing.total, housing.moneyOut], [1, 15_000_000]);
  assert.equal((await ok('transactions?category=shopping')).total, 0);
  const none = await ok('transactions?category=none');
  assert.deepEqual(none.rows.map((r: { description: string }) => r.description), ['BAYAR REKAAN']);
  assert.equal((await ok('transactions')).moneyOut, 52_000_000);

  // Waiting for a category is only the one without; a split one has a category in each part.
  assert.deepEqual((await ok('needs')).flatMap((g: { keys: string[] }) => g.keys), [get<{ k: string }>(db, "SELECT merchant_key k FROM transactions WHERE description = 'BAYAR REKAAN'")!.k]);
  assert.equal((await ok('state')).needs, 1);
  const spending = await ok(`spending?from=${MAY.from}&to=${MAY.to}`);
  const value = (c: string) => spending.categories.find((x: { id: string }) => x.id === c)?.value ?? 0;
  assert.deepEqual([value('groceries'), value('housing'), value('shopping')], [35_000_000, 15_000_000, 0]);

  // Its own category waits under the split, so it cannot be changed unseen.
  assert.equal((await call('/api/real/transactions/category', { body: { id, category: 'food', scope: 'once' } })).status, 400);

  const csv = (await call('/api/real/export.csv')).raw.toString('utf8').split('\r\n');
  assert.ok(csv[0]!.endsWith(',note,part'));
  const lines = csv.filter((l) => l.includes('TOKO REKAAN'));
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.endsWith('"Belanja contoh",1 of 2') && lines[1]!.endsWith(',2 of 2'), lines.join('\n'));
  const sen = lines.map((l) => Number(l.split(',')[3]!.replace('.', '')));
  assert.deepEqual(sen, [-30_000_000, -15_000_000]);
  assert.equal(sen[0]! + sen[1]!, -45_000_000);
});

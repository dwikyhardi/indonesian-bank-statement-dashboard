import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { database } from '../server/databases.ts';
import { all, run, setSetting, openDb, type Db } from '../server/db.ts';
import { buildFlow, imbalances } from '../server/logic/flow.ts';
import { identify } from '../server/logic/merchants.ts';
import { matchTransfers } from '../server/logic/transfers.ts';
import { call, cookieOf, PASSWORD, setCookie, stop } from './server.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

after(stop);
const IN = 'Dana Masuk dari bluSaving | bluSaving Liburan Contoh', OUT = 'Transfer Dana ke bluSaving bluSaving Darurat';
const MAY = { from: '2026-05-01', to: '2026-05-31' };
const transfers = (db: Db) => all<{ status: string; o: string | null; i: string | null }>(db,
  'SELECT x.status, o.description o, i.description i FROM transfers x LEFT JOIN transactions o ON o.id = x.out_id LEFT JOIN transactions i ON i.id = x.in_id ORDER BY x.id').map((x) => [x.status, x.o, x.i]);

test('only the opening words of the bank make a pocket move, whatever the pocket is called', () => {
  for (const d of [IN, OUT, 'Transfer Dana ke bluSaving bluSaving Cicilan 03/12', 'Dana Masuk dari bluSaving | bluSaving Biaya Admin']) assert.deepEqual([identify(d, 1).hint, identify(d, 1).key], ['pocket', 'BLUSAVING'], d);
  assert.equal(identify('Transfer Dana ke SITI CONTOH | bluSaving', -1).hint, 'transfer');
  assert.equal(identify('Bunga dari bluSaving/bluGether Liburan', 1).category, 'interest');
});

test('a pocket move is no income or spending and is never paired with another account', () => {
  const db = memory(), blu = addAccount(db, 'blu'), two = addAccount(db, 'blu dua'), bank = addAccount(db, 'Bank');
  put(db, blu, statement([['2026-05-02', IN, 500], ['2026-05-02', 'Transfer Dana ke SITI CONTOH | BCA - 000', -500], ['2026-05-20', OUT, -80]]));
  put(db, two, statement([['2026-05-20', IN, 80]]));
  put(db, bank, statement([['2026-05-02', 'TRANSFER DARI SITI CONTOH', 500], ['2026-05-20', 'DANA MASUK DARI JOKO', 80]]));
  assert.deepEqual(transfers(db).filter(([, o, i]) => (o && i)), [['auto', 'Transfer Dana ke SITI CONTOH | BCA - 000', 'TRANSFER DARI SITI CONTOH']]);
  const f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.income, f.totals.spending, imbalances(f)], [8000, 0, []], 'only what came from someone else is income');
  assert.deepEqual(f.nodes.filter((n) => n.name === 'Pockets').map((n) => n.id).sort(), ['x:from-pocket', 'x:to-pocket']);
});

test('a pair confirmed before pockets were known comes apart, and the other side keeps the answer', () => {
  const db = memory(), blu = addAccount(db, 'blu'), bank = addAccount(db, 'Bank');
  put(db, blu, statement([['2026-05-02', IN, 500], ['2026-05-03', 'Transfer Dana ke SITI CONTOH', -500]]));
  put(db, bank, statement([['2026-05-02', 'TRANSFER KE JOKO', -500], ['2026-05-03', 'TRANSFER DARI SITI CONTOH', 500]]));
  run(db, 'DELETE FROM transfers');
  run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (3, 1, 'confirmed', 'own', 'contoh')");
  matchTransfers(db);
  const now = transfers(db);
  assert.deepEqual(now.map((x) => x.join(' ')).sort(), [['auto', 'Transfer Dana ke SITI CONTOH', 'TRANSFER DARI SITI CONTOH'], ['auto', null, IN], ['confirmed', 'TRANSFER KE JOKO', null]].map((x) => x.join(' ')).sort());
  run(db, "UPDATE transfers SET status = 'rejected' WHERE in_id = 1");
  matchTransfers(db);
  assert.equal(buildFlow(db, MAY).totals.income, 50000, 'the user can still count one');
});

test('the list leaves pocket moves out and says so, and shows them where they are asked for', async () => {
  setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } })));
  const db = database('real'), blu = addAccount(db, 'blu');
  const { importId } = put(db, blu, statement([['2026-05-02', IN, 500], ['2026-05-03', OUT, -80], ['2026-05-04', 'QRIS WARUNG CONTOH', -20]]));
  const list = async (q: string) => { const { json } = await call(`/api/real/transactions?${q}`); return [json.rows.length, json.total, json.pockets, json.movedIn]; };
  assert.deepEqual(await list(''), [1, 1, 2, 0]);
  assert.deepEqual(await list('category=transfer'), [2, 2, 0, 0]);
  assert.deepEqual(await list('q=liburan'), [1, 1, 0, 50000]);
  assert.deepEqual(await list(`import=${importId}`), [3, 3, 0, 0]);
  assert.equal((await call('/api/real/transfers')).json.length, 0);
});

test('an import gives a branch or a cut-off name the name of its shop', () => {
  const db = memory(), a = addAccount(db, 'A');
  const shown = () => Object.fromEntries(all<{ k: string; m: string }>(db, 'SELECT DISTINCT merchant_key k, merchant m FROM ledger').map((r) => [r.k, r.m]));
  put(db, a, statement([['2026-05-01', 'QRIS SAJIAN REKAAN MELATI', -10], ['2026-05-02', 'QRIS DAPUR RASA CONTOHNYA', -10], ['2026-05-02', 'QRIS TOKO', -10]]));
  run(db, "INSERT INTO merchants (key, name) VALUES ('SAJIAN REKAAN MELATI', 'Sajian Rekaan'), ('TOKO', 'Toko Saya')");
  put(db, a, statement([['2026-06-01', 'QRIS SAJIAN REKAAN MAWAR', -10], ['2026-06-02', 'QRIS DAPUR RASA CONTOHN', -10], ['2026-06-03', 'QRIS TOKO MAWAR', -10], ['2026-06-04', 'QRIS RS CONTOH -', -10], ['2026-06-05', 'TRANSFER KE SAJIAN REKAAN MAKMUR', -10]]));
  const s = shown();
  assert.equal(s['SAJIAN REKAAN MAWAR'], 'Sajian Rekaan');
  assert.equal(s['DAPUR RASA CONTOHN'], 'Dapur Rasa Contohnya');
  assert.equal(s['TOKO MAWAR'], 'Toko Mawar', 'one word is not a shop');
  assert.equal(s['RS CONTOH'], 'RS Contoh');
  assert.equal(s['SAJIAN REKAAN MAKMUR'], 'Sajian Rekaan Makmur', 'people keep their own');
});

test('a shortened name goes to the other branches at once, but not over a name the user gave', async () => {
  const db = database('real'), a = addAccount(db, 'Cabang');
  put(db, a, statement([['2026-07-01', 'QRIS SAJIAN REKAAN MELATI', -10], ['2026-07-02', 'QRIS SAJIAN REKAAN MAWAR', -10], ['2026-07-03', 'QRIS SAJIAN REKAAN KENANGA', -10]]));
  const rename = (key: string, name: string) => call('/api/real/merchants/rename', { body: { key, name } });
  assert.equal((await rename('SAJIAN REKAAN KENANGA', 'Kantin Kantor')).status, 200);
  assert.equal((await rename('SAJIAN REKAAN MELATI', 'Sajian Rekaan')).status, 200);
  assert.deepEqual(all<{ m: string }>(db, 'SELECT merchant m FROM ledger WHERE account_id = ? ORDER BY date', a).map((r) => r.m), ['Sajian Rekaan', 'Sajian Rekaan', 'Kantin Kantor']);
});

test('a cut-off name that fits two shops, or ends in a whole word, stays as it is', () => {
  const db = memory(), a = addAccount(db, 'A');
  put(db, a, statement([['2026-05-01', 'QRIS DAPUR RASA MEL', -10], ['2026-05-01', 'QRIS DAPUR RASA MELATI', -10], ['2026-05-01', 'QRIS DAPUR RASA MELON', -10],
    ['2026-05-02', 'QRIS KEDAI SARI BUDI', -10], ['2026-05-02', 'QRIS KEDAI SARI BUDIMAN', -10], ['2026-05-02', 'QRIS WARUNG BUDI JAYA', -10],
    ['2026-05-03', 'QRIS KIOS CONTOH 1A', -10], ['2026-05-03', 'QRIS KIOS CONTOH 1AB', -10]]));
  assert.equal(all(db, "SELECT 1 FROM ledger WHERE merchant IN ('Dapur Rasa Mel', 'Kedai Sari Budi', 'Kios Contoh 1a')").length, 3);
});

test('a database from before gets both when the rules are read again', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'money-pocket-')), 'x.db'), old = openDb(file);
  put(old, addAccount(old, 'blu'), statement([['2026-05-02', IN, 500]]));
  run(old, "UPDATE transactions SET hint = 'transfer', merchant_key = 'BLUSAVING BLUSAVING LIBURAN CONTOH'");
  run(old, 'DELETE FROM transfers');
  setSetting(old, 'rules', '2');
  old.close();
  const db = openDb(file);
  assert.deepEqual(transfers(db), [['auto', null, IN]]);
  db.close();
  fs.rmSync(path.dirname(file), { recursive: true });
});

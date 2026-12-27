import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, mock, test } from 'node:test';
import { call, cookieOf, data, dir, PASSWORD, setCookie, stop } from './server.ts';
import { openDb, run } from '../server/db.ts';
import { sampleCsv } from '../server/demo-files.ts';

after(stop);
before(async () => setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } }))));

const ok = async (route: string, body?: unknown) => {
  const a = await call(`/api/${route}`, body === undefined ? {} : { body });
  assert.equal(a.status, 200, `${route}: ${a.json?.error}`);
  return a.json;
};
const base64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64');
const csv = sampleCsv('2026-05');
const open = (bytes: Uint8Array | string) => ok('real/import/open', { data: base64(bytes) });

async function importCsv(bytes: Uint8Array | string, accountId: number | null, newAccount?: unknown) {
  const file = await open(bytes);
  const body = { id: file.id, mapping: file.mapping, accountId, newAccount };
  const shown = await ok('real/import/preview', body);
  return { file, shown, done: await ok('real/import/commit', body) };
}

let account = 0;

test('a statement is opened, shown, saved once and never doubled', async () => {
  assert.equal((await ok('real/state')).n, 0);
  const first = await importCsv(csv, null, { name: 'Rekening Contoh', type: 'bank' });
  account = first.done.accountId;
  assert.equal(first.shown.rows.length, 8);
  assert.equal(first.shown.reconciliation.status, 'ok');
  assert.equal((await ok('real/state')).n, 8);
  // The two identical coffees on one day are both real.
  assert.equal((await ok('real/transactions?q=WARUNG%20CONTOH%20SATU')).total, 2);
  const list = await ok('real/transactions');
  assert.equal(list.moneyIn, 2_750_000_00 + 3_412_37);
  assert.equal(list.moneyOut, (35_000 * 2 + 200_000 + 164_500 + 59_900 + 12_500) * 100);

  const again = await importCsv(csv, account);
  assert.ok(again.file.seenBefore);
  assert.equal(again.done.added, 0);
  assert.equal((await ok('real/state')).n, 8);
});

test('nothing is saved before it is confirmed', async () => {
  const n = (await ok('real/state')).n;
  const file = await open(sampleCsv('2026-06'));
  await ok('real/import/preview', { id: file.id, mapping: file.mapping, accountId: account });
  assert.equal((await ok('real/state')).n, n);
  // Demo mode cannot close a file that waits in the other mode.
  await ok('demo/import/close', { id: file.id });
  await ok('real/import/preview', { id: file.id, mapping: file.mapping, accountId: account });
  await ok('real/import/close', { id: file.id });
  assert.equal((await call('/api/real/import/commit', { body: { id: file.id, mapping: file.mapping, accountId: account } })).status, 410);
  assert.equal((await ok('real/state')).n, n);
});

test('demo and own data never mix, and demo mode refuses files', async () => {
  const demo = await ok('demo/state');
  assert.ok(demo.n > 100);
  assert.equal((await ok('real/state')).n, 8);
  assert.equal((await ok('demo/transactions?q=WARUNG%20CONTOH%20SATU&from=2026-05-01&to=2026-05-31')).total, 0);
  assert.equal((await call('/api/demo/import/open', { body: { data: base64(csv) } })).status, 403);
  const file = await open(sampleCsv('2026-06'));
  for (const step of ['preview', 'commit', 'describe']) assert.equal((await call(`/api/demo/import/${step}`, { body: { id: file.id, mapping: file.mapping, accountId: 1 } })).status, 410, step);
  assert.equal((await call('/api/real/demo/reset', { body: {} })).status, 400);
  await ok('demo/demo/reset', {});
  assert.equal((await ok('demo/state')).n, demo.n);
  assert.equal((await ok('real/state')).n, 8);
});

test('every page can be read in demo mode', async () => {
  const { first, last } = await ok('demo/state');
  const period = `from=${first}&to=${last}`;
  for (const r of ['months', 'transactions', 'needs', 'transfers', 'recurring', 'debts', 'forecast', 'networth', 'month', 'imports', `flow?${period}`, `spending?${period}`]) await ok(`demo/${r}`);
  assert.equal((await call(`/api/demo/flow?from=${last}&to=2026-02-30`)).status, 400);
  assert.equal((await call('/api/demo/nothing')).status, 404);
  assert.equal((await call('/api/other/state')).status, 404);
});

test('own transfers are counted apart from money in and out', async () => {
  const list = await ok('demo/transactions'), own = await ok('demo/transactions?category=transfer');
  assert.ok(list.movedIn > 0 && list.movedOut > 0);
  assert.deepEqual([own.moneyIn, own.moneyOut, own.movedIn, own.movedOut], [list.movedIn, list.movedOut, 0, 0]);
  // One statement adds up as the bank printed it, transfers included.
  const { imports } = await ok('demo/imports');
  const all = await Promise.all(imports.map((i: { id: number }) => ok(`demo/transactions?import=${i.id}`)));
  assert.equal(all.reduce((n, x) => n + x.moneyIn, 0) - all.reduce((n, x) => n + x.moneyOut, 0) + 0, list.moneyIn + list.movedIn - list.moneyOut - list.movedOut);
  assert.ok(all.every((x) => x.movedIn === 0 && x.movedOut === 0));
});

test('a list read page by page holds every row once, in the same order', async () => {
  const { first, last } = await ok('demo/state');
  const flow = await ok(`demo/flow?from=${first}&to=${last}`);
  const account = flow.nodes.find((n: { layer: string }) => n.layer === 'account').id;
  for (const p of [`transactions?from=${first}&to=${last}`, `flow/transactions?from=${first}&to=${last}&key=${encodeURIComponent(account)}`]) {
    const whole = await ok(`demo/${p}&limit=5000`);
    assert.equal(whole.rows.length, whole.total, p);
    assert.ok(whole.total > 70, p);
    const ids: number[] = [];
    while (ids.length < whole.total) {
      const { rows, total } = await ok(`demo/${p}&limit=70&offset=${ids.length}`);
      assert.ok(rows.length && total === whole.total, p);
      ids.push(...rows.map((r: { id: number }) => r.id));
    }
    assert.deepEqual(ids, whole.rows.map((r: { id: number }) => r.id), p);
  }
});

test('only the owner can read the data folder and its files', async () => {
  assert.equal(fs.statSync(data).mode & 0o777, 0o700);
  const names = fs.readdirSync(data);
  for (const n of ['auth.json', 'real.db', 'real.db-wal', 'real.db-shm', 'demo.db']) assert.ok(names.includes(n), n);
  for (const n of names) assert.equal(fs.statSync(path.join(data, n)).mode & 0o777, 0o600, n);
});

test('neither an import nor a failed one writes anything to the log', async () => {
  const said: unknown[][] = [];
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => mock.method(console, m, (...a: unknown[]) => void said.push(a)));
  const n = fs.readdirSync(data).length;
  const replies = [await call('/api/real/import/open', { body: { data: base64('RAHASIA tanpa kolom 1.234.567') } }), await call('/api/real/import/open', { body: { data: base64('%PDF-1.4\nRAHASIA 1.234.567'), password: 'SANDI-RAHASIA' } }), await call('/api/real/import/open', { body: { data: '' } })];
  await importCsv(csv, account);
  for (const s of spies) s.mock.restore();
  assert.deepEqual(said, []);
  for (const a of replies) assert.doesNotMatch(a.json?.error ?? '', /RAHASIA|1\.234/);
  assert.deepEqual(replies.slice(1).map((a) => a.status), [422, 422]);
  assert.equal(fs.readdirSync(data).length, n); // uploads stay in memory
});

test('the CSV export cannot run as a formula', async () => {
  const evil = ['Tanggal;Keterangan;Debet;Kredit;Saldo', '01/07/2026;"=HYPERLINK(""http://contoh"")";1.000,00;;9.000,00', '02/07/2026;@SUM(A1);1.000,00;;8.000,00', '03/07/2026;+62 contoh;1.000,00;;7.000,00', '04/07/2026;-1+1 contoh;1.000,00;;6.000,00'].join('\n');
  const { done } = await importCsv(evil, null, { name: '=1+1', type: 'bank' });
  assert.equal(done.added, 4);
  const a = await call('/api/real/export.csv');
  assert.match(String(a.headers['content-disposition']), /^attachment/);
  const text = a.raw.toString('utf8');
  for (const cell of [`"'=HYPERLINK(""http://contoh"")"`, `"'@SUM(A1)"`, `"'+62 contoh"`, `"'-1+1 contoh"`, `"'=1+1"`]) assert.ok(text.includes(cell), cell);
  assert.doesNotMatch(text, /(^|,)"?[=@+]/m);
  assert.match(text, /^2026-07-01,,"'=1\+1",-1000\.00,/m); // amounts stay plain numbers
});

test('deleted transactions cannot be read back from the database file', () => {
  const file = path.join(dir, 'deleted.db');
  const db = openDb(file);
  run(db, "INSERT INTO accounts (id, name, institution, type) VALUES (1, 'Contoh', '', 'bank')");
  for (let i = 0; i < 200; i++) run(db, `INSERT INTO settings VALUES (?, ?)`, `k${i}`, `RAHASIA CONTOH ${i}`);
  run(db, "DELETE FROM settings WHERE key LIKE 'k%'");
  db.close();
  assert.equal(fs.readFileSync(file).includes('RAHASIA CONTOH'), false);
});

test('a backup is a complete database and leaves no copy behind', async () => {
  const a = await call('/api/real/backup.db');
  assert.equal(a.status, 200);
  const file = path.join(dir, 'restored.db');
  fs.writeFileSync(file, a.raw, { mode: 0o600 });
  const db = openDb(file); // the way the app itself opens it after a restore
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  const json = JSON.parse((await call('/api/real/export.json')).raw.toString('utf8'));
  assert.equal(json.transactions.length, 12);
  for (const t of ['accounts', 'imports', 'import_rows', 'transactions', 'transfers']) assert.equal(count(t), json[t].length, t);
  db.close();
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('backup')), []);
});

test('taking an import back removes only what it alone added', async () => {
  const { imports } = await ok('real/imports');
  assert.equal(imports[0].file_hash, undefined);
  const may = imports.filter((i: { account_id: number }) => i.account_id === account);
  assert.equal(may.length, 3);
  const n = (await ok('real/state')).n;
  await ok('real/imports/undo', { id: may[0].id });
  assert.equal((await ok('real/state')).n, n); // two other imports still hold the same rows
  await ok('real/imports/undo', { id: may[1].id });
  await ok('real/imports/undo', { id: may[2].id });
  assert.equal((await ok('real/state')).n, n - 8);
});

test('erasing needs the word DELETE and removes the files', async () => {
  for (const confirm of [undefined, '', 'delete', true]) assert.equal((await call('/api/real/erase', { body: { confirm } })).status, 400);
  assert.ok((await ok('real/state')).n > 0);
  const file = await open(csv);
  const left = path.join(data, 'backup-0123456789abcdef.db'); // as after a crash during a backup
  fs.writeFileSync(left, 'x');
  await ok('real/erase', { confirm: 'DELETE' });
  assert.equal(fs.existsSync(left), false);
  assert.deepEqual(fs.readdirSync(data), ['auth.json']);
  assert.equal((await call('/api/real/import/describe', { body: { id: file.id } })).status, 410);
  const s = await ok('real/state');
  assert.deepEqual([s.n, s.accounts.length], [0, 0]);
});

test('a goal is saved, replaced and removed, and never sits on a loan', async () => {
  const account = (await ok('real/accounts', { name: 'Tabungan Contoh', type: 'savings' })).id;
  const goal = { account, name: 'Dana Contoh', target: 500_000_000, due: '2027-12-31' };
  await ok('real/goals', goal);
  await ok('real/goals', { ...goal, target: 600_000_000, due: '' });
  const { goals } = await ok('real/goals');
  assert.deepEqual(goals.map((g: { name: string; target: number; due: string | null }) => [g.name, g.target, g.due]), [['Dana Contoh', 600_000_000, null]]);
  assert.equal(JSON.parse((await call('/api/real/export.json')).raw.toString('utf8')).goals.length, 1);
  const loan = (await ok('real/accounts', { name: 'Pinjaman Contoh', type: 'loan' })).id;
  for (const bad of [{ account: loan }, { account: 999 }, { target: 0 }, { target: -5 }, { name: ' ' }, { due: '2027-02-30' }]) assert.equal((await call('/api/real/goals', { body: { ...goal, ...bad } })).status, 400, JSON.stringify(bad));
  await ok('real/goals/delete', { account });
  assert.equal((await ok('real/goals')).goals.length, 0);
});

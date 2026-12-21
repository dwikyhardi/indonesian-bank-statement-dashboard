// Encrypted backups and restoring them, over HTTP. Every refusal must leave the data and the data folder as they were.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { call, cookieOf, data, dir, PASSWORD, setCookie, stop } from './server.ts';
import { CATEGORIES } from '../shared/categories.ts';
import { APP_ID, openDb, run, setSetting, STEPS, VERSION } from '../server/db.ts';
import { seedDemo } from '../server/demo.ts';
import { RULES_VERSION } from '../server/logic/merchants.ts';

const KEY = 'kunci-cadangan-rekaan';
const said: string[] = [];
const quiet = { log: console.log, error: console.error, warn: console.warn, info: console.info, stderr: process.stderr.write };
before(async () => {
  // The server runs in this process, so everything it logs passes through here.
  for (const k of ['log', 'error', 'warn', 'info'] as const) console[k] = (...a: unknown[]) => void said.push(a.map(String).join(' '));
  process.stderr.write = ((chunk: unknown) => (said.push(String(chunk)), true)) as typeof process.stderr.write;
  setCookie(cookieOf(await call('/api/setup', { body: { password: PASSWORD } })));
});
after(() => {
  Object.assign(console, { log: quiet.log, error: quiet.error, warn: quiet.warn, info: quiet.info });
  process.stderr.write = quiet.stderr;
  stop();
});

const ok = async (route: string, body?: unknown) => {
  const a = await call(`/api/${route}`, body === undefined ? {} : { body });
  assert.equal(a.status, 200, `${route}: ${a.json?.error}`);
  return a.json;
};
const backup = async (mode = 'real') => {
  const a = await call(`/api/${mode}/backup`, { body: { password: KEY } });
  assert.equal(a.status, 200, a.json?.error);
  assert.equal(a.headers['content-type'], 'application/octet-stream');
  assert.match(String(a.headers['content-disposition']), new RegExp(`money-backup-${mode}-\\d{4}-\\d\\d-\\d\\d\\.mdbk`));
  return a.raw;
};
const restore = (file: Buffer, password?: string, confirm = 'RESTORE', mode = 'real') =>
  call(`/api/${mode}/backup/restore`, { body: { file: file.toString('base64'), password, confirm } });
const names = async () => (await ok('real/state')).accounts.map((a: { name: string }) => a.name).sort();
/** The safety copies, oldest first: one per restore, named by its time. */
const copies = () => fs.readdirSync(data).filter((f) => /^real-before-restore-\d{4}-\d\d-\d\d-\d{6}\.db$/.test(f)).sort().map((f) => path.join(data, f));
const accountsIn = (file: string) => {
  const copy = new DatabaseSync(file, { readOnly: true });
  const out = copy.prepare('SELECT name FROM accounts ORDER BY name').all().map((r) => r.name);
  copy.close();
  return out;
};
/** What a refused restore must not change. */
const now = async () => ({ files: fs.readdirSync(data).sort(), names: await names(), copies: copies().map((f) => fs.statSync(f).mtimeMs) });
async function refused(file: Buffer, message: RegExp, password?: string, confirm?: string, status = 400) {
  const was = await now();
  const a = await restore(file, password, confirm);
  assert.equal(a.status, status, a.json?.error);
  assert.match(a.json.error, message);
  assert.deepEqual(await now(), was);
}

let sample = 0;
/** A database file built by `make`, as bytes. */
function made(make: (file: string) => void) {
  const file = path.join(dir, `sample-${sample++}.db`);
  make(file);
  return fs.readFileSync(file);
}
const current = (more: (db: DatabaseSync) => void) => made((file) => {
  const db = openDb(file);
  more(db);
  db.close();
});

let raw: Buffer;

test('a backup is encrypted, and restoring it brings the data back and keeps a safety copy', async () => {
  await ok('real/accounts', { name: 'Rekening Contoh', type: 'bank' });
  raw = await backup();
  assert.equal(raw.subarray(0, 4).toString(), 'MDBK');
  assert.equal(raw.includes('SQLite format 3'), false);
  assert.equal(raw.includes('Rekening Contoh'), false);
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('backup')), []);

  await ok('real/accounts', { name: 'Dompet Rekaan', type: 'ewallet' });
  assert.deepEqual(await names(), ['Dompet Rekaan', 'Rekening Contoh']);
  const a = await restore(raw, KEY);
  assert.equal(a.status, 200, a.json?.error);
  assert.deepEqual(await names(), ['Rekening Contoh']); // and the session is still good

  // The data from before the restore, readable only by its owner.
  assert.equal(copies().length, 1);
  assert.equal(fs.statSync(copies()[0]!).mode & 0o777, 0o600);
  assert.deepEqual(accountsIn(copies()[0]!), ['Dompet Rekaan', 'Rekening Contoh']);
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('backup')), []);
  assert.equal(fs.statSync(path.join(data, 'real.db')).mode & 0o777, 0o600);
});

test('a wrong or missing password changes nothing', async () => {
  await ok('real/accounts', { name: 'Tabungan Contoh', type: 'savings' });
  await refused(raw, /password is not right.*Nothing was changed/, 'kunci-yang-salah');
  await refused(raw, /Type the password/);
  await refused(raw, /Type RESTORE/, KEY, 'restore');
  assert.equal((await call('/api/real/backup', { body: { password: 'pendek' } })).status, 400);
});

test('one changed byte anywhere in the file is refused', async () => {
  // Magic, format, scrypt N and r, salt, nonce, the encrypted body, the tag.
  for (const at of [0, 4, 5, 6, 8, 23, 24, 35, 36, raw.length - 17, raw.length - 16, raw.length - 1]) {
    const bad = Buffer.from(raw);
    bad[at]! ^= 1;
    await refused(bad, /Nothing was changed/, KEY);
  }
  await refused(raw.subarray(0, raw.length - 1), /Nothing was changed/, KEY);
});

test('a foreign file, a crafted one, demo data and a newer version are refused', async () => {
  await refused(Buffer.from('not a backup at all'), /not a backup made by this app/);
  await refused(made((file) => new DatabaseSync(file).exec('CREATE TABLE notes (text TEXT)')), /not a backup made by this app/);
  // Ours in every way but one thing more in its schema.
  await refused(current((db) => db.exec("CREATE TRIGGER sneaky AFTER INSERT ON transactions BEGIN UPDATE transactions SET amount = 1; END")), /not a backup made by this app/);
  await refused(current((db) => db.exec('CREATE VIEW extra AS SELECT 1')), /not a backup made by this app/);
  await refused(current((db) => db.exec(`PRAGMA user_version = ${VERSION + 1}`)), /newer version/);
  await refused(current((db) => seedDemo(db, '2026-12-21')), /demo data/);
  await refused(await backup('demo'), /demo data/, KEY);
  // A half-written file.
  const whole = current(() => {});
  await refused(whole.subarray(0, whole.length / 2), /damaged/);
  // Restoring is for your own data only.
  const was = await now();
  assert.equal((await restore(raw, KEY, 'RESTORE', 'demo')).status, 403);
  assert.deepEqual(await now(), was);
});

test('a plain backup from version 1 is restored and brought up to date', async () => {
  const old = made((file) => {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(STEPS[0]!);
    const add = db.prepare('INSERT INTO categories (id, name, kind, position) VALUES (?, ?, ?, ?)');
    CATEGORIES.forEach((c, i) => add.run(c.id, c.name, c.kind, i));
    db.exec(`PRAGMA user_version = 1; PRAGMA application_id = ${APP_ID}`);
    setSetting(db, 'rules', String(RULES_VERSION));
    // Plain SQL: the app's own code expects the newest version.
    run(db, "INSERT INTO accounts (id, name, type) VALUES (1, 'Rekening Lama Contoh', 'bank')");
    const tx = db.prepare("INSERT INTO transactions (account_id, date, description, canonical, amount, merchant_key, merchant) VALUES (1, ?, ?, ?, ?, ?, ?)");
    tx.run('2026-01-05', 'WARUNG CONTOH', 'WARUNG CONTOH', -25_000_00, 'WARUNG CONTOH', 'Warung Contoh');
    tx.run('2026-01-25', 'GAJI PT REKAAN', 'GAJI PT REKAAN', 5_000_000_00, 'PT REKAAN', 'PT Rekaan');
    db.close();
  });
  const was = await names();
  const a = await restore(old);
  assert.equal(a.status, 200, a.json?.error);
  assert.deepEqual(await names(), ['Rekening Lama Contoh']);
  assert.equal((await ok('real/state')).n, 2);
  const db = new DatabaseSync(path.join(data, 'real.db'), { readOnly: true });
  assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, VERSION);
  db.close();
  // A second restore keeps its own copy, next to the one from before the first.
  assert.equal(copies().length, 2);
  assert.deepEqual(accountsIn(copies()[0]!), ['Dompet Rekaan', 'Rekening Contoh']);
  assert.deepEqual(accountsIn(copies()[1]!), was);
  // Neither the file being checked nor its copy from before the update is left.
  assert.deepEqual(fs.readdirSync(data).filter((f) => f.startsWith('backup')), []);
});

test('the password is never logged or kept', async () => {
  const file = await backup();
  await restore(file, 'kunci-yang-salah');
  assert.equal((await restore(file, KEY)).status, 200);
  assert.equal(file.includes(KEY), false);
  assert.ok(said.every((s) => !s.includes(KEY)));
  for (const f of fs.readdirSync(data)) assert.equal(fs.readFileSync(path.join(data, f)).includes(KEY), false, f);
});

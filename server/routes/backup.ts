// Encrypted backups, and restoring one. The password lives only in the request: it is never stored or logged.
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { todayJakarta } from '../../shared/dates.ts';
import { Reply } from '../api.ts';
import { MIN_PASSWORD } from '../auth.ts';
import { closeDb, database, fileOf } from '../databases.ts';
import { all, APP_ID, beforeUpdate, get, openDb, STEPS, VERSION } from '../db.ts';
import { MAX_FILE_BYTES } from '../import/parse.ts';
import { UserError, type Routes } from '../input.ts';
import { dataDir } from '../paths.ts';

// A backup file: "MDBK", format, log2 N, r and p of scrypt, 16 bytes salt, 12 bytes nonce; then the gzipped
// database, encrypted with AES-256-GCM, which also authenticates these 36 bytes; then the 16-byte tag.
const MAGIC = Buffer.from('MDBK');
const SQLITE = Buffer.from('SQLite format 3\0');
const FORMAT = 1, HEADER = 36, TAG = 16;
// N = 2^17, r = 8 takes 128 MiB for about a third of a second, and only while a backup is made or opened.
const LOG_N = 17, R = 8, P = 1;
// A database packs to about a quarter of its size; this bounds what a crafted file could unpack to.
const MAX_DATABASE = 10 * MAX_FILE_BYTES;

const refuse = (why: string) => new UserError(`${why} Nothing was changed.`);
/** Named like the backups that `ensureDataDir` removes, so a crash leaves nothing behind. */
const tempFile = () => path.join(dataDir(), `backup-${randomBytes(8).toString('hex')}.db`);
const remove = (file: string) => {
  for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`, beforeUpdate(file)]) fs.rmSync(f, { force: true });
};

/** The key for the scrypt parameters and salt in this header. */
const keyOf = (password: string, header: Buffer) => new Promise<Buffer>((ok, fail) => {
  const N = 2 ** header[5]!, r = header[6]!;
  // Node refuses unless maxmem is above the 128·N·r bytes that scrypt needs.
  scrypt(password.normalize('NFKC'), header.subarray(8, 24), 32, { N, r, p: header[7]!, maxmem: 2 * 128 * N * r }, (e, key) => (e ? fail(e) : ok(key)));
});

async function decrypt(file: Buffer, password: unknown): Promise<Buffer> {
  if (file[4]! > FORMAT) throw refuse('This backup was made by a newer version of the app. Update the app first.');
  // At most 128 MiB for scrypt, so a crafted file cannot make it take all memory.
  if (file.length < HEADER + TAG || file[4] !== FORMAT || file[5]! < 14 || file[5]! > 17 || file[6] !== R || file[7] !== P) throw refuse('This backup is damaged.');
  if (typeof password !== 'string' || !password) throw new UserError('Type the password of this backup.');
  const header = file.subarray(0, HEADER);
  const key = await keyOf(password, header);
  try {
    const d = createDecipheriv('aes-256-gcm', key, header.subarray(24), { authTagLength: TAG }).setAAD(header).setAuthTag(file.subarray(-TAG));
    return gunzipSync(Buffer.concat([d.update(file.subarray(HEADER, -TAG)), d.final()]), { maxOutputLength: MAX_DATABASE });
  } catch {
    throw refuse('The password is not right, or the file is damaged.');
  } finally {
    key.fill(0);
  }
}

const shape = (db: DatabaseSync) => JSON.stringify(all(db, 'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name'));
/** Tables, views and indexes of a new database at this version, word for word, so a file cannot bring triggers or views of its own. */
function fresh(version: number) {
  const db = new DatabaseSync(':memory:');
  for (const step of STEPS.slice(0, version)) db.exec(step);
  const out = shape(db);
  db.close();
  return out;
}

/** Refuses anything but a whole, sound database of this app's own data, from this version or an older one. */
function check(file: string) {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file);
    db.enableDefensive(true);
    db.exec('PRAGMA trusted_schema = OFF');
    const pragma = (name: string) => all<Record<string, unknown>>(db!, `PRAGMA ${name}`);
    if (pragma('application_id')[0]?.application_id !== APP_ID) throw refuse('This file is not a backup made by this app.');
    const version = Number(pragma('user_version')[0]?.user_version);
    if (version > VERSION) throw refuse('This backup was made by a newer version of the app. Update the app first.');
    // The schema first: a crafted one could make the integrity check slow.
    if (version < 1 || shape(db) !== fresh(version)) throw refuse('This file is not a backup made by this app.');
    const sound = pragma('integrity_check');
    if (sound.length !== 1 || sound[0]!.integrity_check !== 'ok') throw refuse('This backup is damaged.');
    if (pragma('foreign_key_check').length) throw refuse('This backup is damaged.');
    if (get(db, "SELECT 1 FROM settings WHERE key = 'demo' AND value = '1'")) throw refuse('This is a backup of the demo data. It cannot replace your own data.');
  } catch (e) {
    throw e instanceof UserError ? e : refuse('This backup is damaged.');
  } finally {
    db?.close();
  }
}

export const backupRoutes: Routes = {
  'POST backup': async ({ mode, b }) => {
    if (typeof b.password !== 'string' || b.password.length < MIN_PASSWORD) throw new UserError(`Use a password of at least ${MIN_PASSWORD} characters.`);
    const header = Buffer.concat([MAGIC, Buffer.from([FORMAT, LOG_N, R, P]), randomBytes(16 + 12)]);
    const key = await keyOf(b.password, header);
    // The copy is made after the wait, so it is in memory for as short a time as possible.
    const temp = tempFile();
    let plain: Buffer;
    try {
      database(mode).prepare('VACUUM INTO ?').run(temp);
      plain = fs.readFileSync(temp);
    } finally {
      remove(temp);
    }
    const packed = gzipSync(plain);
    plain.fill(0);
    const cipher = createCipheriv('aes-256-gcm', key, header.subarray(24), { authTagLength: TAG }).setAAD(header);
    const file = Buffer.concat([header, cipher.update(packed), cipher.final(), cipher.getAuthTag()]);
    key.fill(0);
    packed.fill(0);
    // A file the app could not take back would fail only on the day it is needed.
    if (file.length > MAX_FILE_BYTES) throw new UserError('Your data is too large for an encrypted backup. Use the plain backup.', 413);
    return new Reply('application/octet-stream', `money-backup-${mode}-${todayJakarta()}.mdbk`, file);
  },

  'POST backup/restore': async ({ mode, b }) => {
    if (mode !== 'real') throw new UserError('Switch to your own data before restoring a backup.', 403);
    if (b.confirm !== 'RESTORE') throw new UserError('Type RESTORE to confirm.');
    if (typeof b.file !== 'string' || !b.file) throw new UserError('Choose a backup file.');
    if (b.file.length > MAX_FILE_BYTES * 1.4) throw new UserError('That file is too large. The limit is 20 MB.', 413);
    let data: Buffer = Buffer.from(b.file, 'base64');
    if (data.subarray(0, MAGIC.length).equals(MAGIC)) data = await decrypt(data, b.password);
    if (!data.subarray(0, SQLITE.length).equals(SQLITE)) throw refuse('This file is not a backup made by this app.');
    const temp = tempFile();
    try {
      fs.writeFileSync(temp, data, { mode: 0o600, flag: 'wx' });
      data.fill(0);
      check(temp);
      openDb(temp).close(); // brings it to this version
      // Nothing waits from here on, so no other request runs between the safety copy and the swap.
      // One copy per restore, named by Jakarta time, so a second restore cannot replace the data from before the first.
      const safety = path.join(dataDir(), `real-before-restore-${new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}.db`);
      fs.rmSync(safety, { force: true });
      database('real').prepare('VACUUM INTO ?').run(safety);
      fs.chmodSync(safety, 0o600);
      closeDb('real');
      for (const s of ['-wal', '-shm', '-journal']) fs.rmSync(fileOf('real') + s, { force: true });
      fs.renameSync(temp, fileOf('real'));
    } finally {
      remove(temp);
    }
    return {};
  },
};

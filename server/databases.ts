// The two databases, opened when first needed and kept open.
import path from 'node:path';
import { todayJakarta } from '../shared/dates.ts';
import { NewerVersion, openDb, type Db } from './db.ts';
import { isEmpty, seedDemo } from './demo.ts';
import { UserError, type Mode } from './input.ts';
import { dataDir } from './paths.ts';

const open = new Map<Mode, Db>();
/** Called when a database is closed so its file can be replaced or removed. */
export const onClose = new Set<(mode: Mode) => void>();

export const fileOf = (mode: Mode) => path.join(dataDir(), `${mode}.db`);

export function database(mode: Mode): Db {
  let db = open.get(mode);
  if (!db) {
    try {
      db = openDb(fileOf(mode));
    } catch (e) {
      if (e instanceof NewerVersion) throw new UserError('Your data was saved by a newer version of this app, so this version cannot open it. Start the newer version again; the README explains how to go back.', 409);
      throw e;
    }
    if (mode === 'demo' && isEmpty(db)) seedDemo(db, todayJakarta());
    open.set(mode, db);
  }
  return db;
}

/** Closes one database. The next request opens its file again. */
export function closeDb(mode: Mode) {
  open.get(mode)?.close();
  open.delete(mode);
  for (const fn of onClose) fn(mode);
}

export function closeAll() {
  for (const mode of [...open.keys()]) closeDb(mode);
}

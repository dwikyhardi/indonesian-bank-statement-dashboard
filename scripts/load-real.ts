// Loads every readable statement through the app's own importer. Prints counts only.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FORMATS } from '../server/import/formats.ts';
import { commitImport, plan } from '../server/import/commit.ts';
import { all, get, openDb, run, type Db } from '../server/db.ts';
import { ensureDataDir } from '../server/paths.ts';
import { readAll, type RealFile } from './check-real.ts';

export function accountFor(db: Db, f: RealFile): number {
  const format = FORMATS.find((x) => x.id === f.format)!;
  const last4 = f.statement && 'last4' in f.statement ? (f.statement.last4 as string | null) : null;
  const found = get<{ id: number }>(db, 'SELECT id FROM accounts WHERE institution = ? AND type = ? AND last4 IS ?', format.institution, format.accountType, last4);
  if (found) return found.id;
  const name = `${format.institution.replace(' by BCA Digital', '')}${format.accountType === 'credit' ? ' card' : ''}`;
  return Number(run(db, 'INSERT INTO accounts (name, institution, type, last4) VALUES (?, ?, ?, ?)', name, format.institution, format.accountType, last4).lastInsertRowid);
}

export function load(db: Db, files: RealFile[]) {
  const total = { files: 0, loadedBefore: 0, added: 0, known: 0, possible: 0, undecidedFiles: 0 };
  for (const f of files) {
    if (!f.statement?.rows.length) continue;
    const fileHash = createHash('sha256').update(fs.readFileSync(f.file)).digest('hex');
    if (get(db, 'SELECT 1 FROM imports WHERE file_hash = ?', fileHash)) {
      total.loadedBefore++;
      continue;
    }
    const accountId = accountFor(db, f);
    const possible = plan(db, accountId, f.statement).filter((r) => r.status === 'possible').length;
    total.possible += possible;
    if (possible) {
      total.undecidedFiles++;
      continue;
    }
    const r = commitImport(db, {
      accountId, layout: f.format!, kind: f.source!.kind, statement: f.statement, choices: {}, fileHash,
    });
    total.files++;
    total.added += r.added;
    total.known += r.known;
  }
  return total;
}

if (import.meta.main) {
  const file = path.join(ensureDataDir(), 'real.db');
  const db = openDb(file);
  if (all(db, 'SELECT 1 FROM imports LIMIT 1').length && !process.argv.includes('--again')) {
    console.log('The real database already has imports. Use --again to add files that are new since then.');
    process.exit(1);
  }
  console.log(load(db, await readAll()));
  db.close();
}

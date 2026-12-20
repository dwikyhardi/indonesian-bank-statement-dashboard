// Reads every file in RekKoran through the app's own importer and prints counts only.
// Never prints file names, descriptions, dates or amounts.
import fs from 'node:fs';
import path from 'node:path';
import { openFile, parseStatement, type SourceFile } from '../server/import/parse.ts';
import { ImportError, type Statement } from '../server/import/types.ts';

const ROOT = path.resolve(import.meta.dirname, '../RekKoran');
const pwFile = process.env.PDF_PASSWORD_FILE;
const password = pwFile ? fs.readFileSync(pwFile, 'utf8').replace(/\r?\n$/, '') : undefined;

export interface RealFile { file: string; format: string | null; statement: Statement | null; source: SourceFile | null; error: string | null }

export async function readAll(): Promise<RealFile[]> {
  const files = fs.readdirSync(ROOT, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('.'))
    .map((d) => path.join(d.parentPath, d.name)).sort();
  const out: RealFile[] = [];
  for (const file of files) {
    try {
      const source = await openFile(fs.readFileSync(file), password);
      const f = source.format;
      out.push({ file, source, format: f?.id ?? null, statement: f && parseStatement(source, f.mapping, f), error: null });
    } catch (e) {
      out.push({ file, source: null, format: null, statement: null, error: e instanceof ImportError ? e.code : (e as Error).name });
    }
  }
  return out;
}

export const canonical = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

if (import.meta.main) {
  const all = await readAll();
  const by = new Map<string, RealFile[]>();
  for (const f of all) by.set(f.format ?? (f.error ? `error: ${f.error}` : 'no transaction layout'), [...(by.get(f.format ?? (f.error ? `error: ${f.error}` : 'no transaction layout')) ?? []), f]);
  for (const [k, list] of by) {
    const r = list.filter((f) => f.statement).map((f) => f.statement!.reconciliation);
    const n = (s: string) => r.filter((x) => x.status === s).length;
    console.log(`${k}: ${list.length} files; rows ${list.reduce((t, f) => t + (f.statement?.rows.length ?? 0), 0)}; ok ${n('ok')}, mismatch ${n('mismatch')}, unknown ${n('unknown')}; `
      + `both totals ${r.filter((x) => x.opening !== null && x.closing !== null).length}; running balances checked ${r.reduce((t, x) => t + x.checkedBalances, 0)}, broken ${r.reduce((t, x) => t + x.brokenAt.length, 0)}; `
      + `notable skipped ${list.reduce((t, f) => t + (f.statement?.skipped.filter((s) => s.notable).length ?? 0), 0)}; no period ${list.filter((f) => f.statement && !f.statement.periodEnd).length}`);
  }
}

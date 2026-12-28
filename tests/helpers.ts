import { openDb, run, type Db } from '../server/db.ts';
import { commitImport, type CommitInput } from '../server/import/commit.ts';
import { reconcile } from '../server/import/statement.ts';
import type { Line, PdfItem, Statement, StatementRow } from '../server/import/types.ts';
import { toLines } from '../server/import/pdf.ts';

export const memory = () => openDb(':memory:');
export const addAccount = (db: Db, name: string, type = 'bank', institution = 'Bank Contoh') =>
  Number(run(db, 'INSERT INTO accounts (name, institution, type) VALUES (?, ?, ?)', name, institution, type).lastInsertRowid);

type Short = [date: string, description: string, rupiah: number, balance?: number | null];
export function statement(rows: Short[], opening: number | null = null, closing: number | null = null, periodEnd?: string): Statement {
  const list: StatementRow[] = rows.map(([date, description, rupiah, balance], i) => ({ date, time: null, description, amount: Math.round(rupiah * 100), balance: balance == null ? null : balance * 100, src: `line ${i + 1}` }));
  const dates = rows.map((r) => r[0]).sort();
  return {
    periodStart: dates[0] ?? null, periodEnd: periodEnd ?? dates.at(-1) ?? null, rows: list, skipped: [],
    reconciliation: reconcile(list, opening === null ? null : opening * 100, closing === null ? null : closing * 100),
  };
}
let n = 0;
export const put = (db: Db, accountId: number, s: Statement, choices: CommitInput['choices'] = {}, typed: CommitInput['typed'] = {}) =>
  commitImport(db, { accountId, layout: 'test', kind: 'csv', fileHash: `t${n++}`, statement: s, choices, typed });

/** Invented text at given positions: [y, [x, width, text]...]. */
export function page(p: number, rows: [number, ...[number, number, string][]][]): PdfItem[] {
  return rows.flatMap(([y, ...items]) => items.map(([x, w, s]) => ({ p, x, y, w, s })));
}
export const linesOf = (items: PdfItem[]): Line[] => toLines({ pages: [], items });

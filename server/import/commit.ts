import { addDays } from '../../shared/dates.ts';
import { sum } from '../../shared/money.ts';
import { all, get, getSetting, run, tx, type Db } from '../db.ts';
import { identify } from '../logic/merchants.ts';
import { shareNames } from '../logic/names.ts';
import { matchTransfers } from '../logic/transfers.ts';
import { coversFrom, typedEntries } from './typed.ts';
import { ImportError, type Statement, type StatementRow, type TypedChoice } from './types.ts';

export type RowStatus = 'new' | 'known' | 'possible';
export interface PlannedRow extends StatementRow {
  status: RowStatus;
  /** The stored transaction this row looks like. */
  match: { id: number; description: string } | null;
}

/** Letters and digits only, so line wraps and separators do not make the same entry look different. */
export const canonical = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface Existing { id: number; date: string; amount: number; canonical: string; balance: number | null; description: string }

/**
 * Compares a statement with what is stored, one stored transaction per row at most, so two
 * identical purchases on one day stay two. Typed entries are not compared here, see typed.ts.
 */
export function plan(db: Db, accountId: number | null, s: Statement): PlannedRow[] {
  if (accountId !== null && getSetting(db, 'cash_account') === String(accountId))
    throw new ImportError('cash-account', 'This is your cash account, so it takes no statements. Choose another account.');
  const dates = s.rows.map((r) => r.date).sort();
  if (accountId === null || !dates.length) return s.rows.map((r) => ({ ...r, status: 'new', match: null }));

  // A statement that starts exactly where another one ended cannot repeat its entries. Without
  // this, equal purchases on either side of a card's cut-off date would look like duplicates.
  // Equal balances alone prove nothing: an emptied wallet is at zero again and again. If the two
  // did overlap, the entries of the shared days would have to add up to nothing.
  const adjacent = all<{ id: number; first: string | null; period_end: string | null; opening: number | null; closing: number | null; shared: number }>(db,
    `SELECT i.id, i.period_end, i.opening, i.closing, MIN(t.date) AS first, SUM(CASE WHEN t.date >= ? THEN t.amount ELSE 0 END) AS shared
     FROM imports i LEFT JOIN import_rows r ON r.import_id = i.id LEFT JOIN transactions t ON t.id = r.transaction_id WHERE i.account_id = ? GROUP BY i.id`, dates[0]!, accountId)
    .filter((p) => {
      if (!p.first || !p.period_end || !s.periodEnd) return false;
      const { opening, closing } = s.reconciliation;
      const after = p.closing !== null && p.closing === opening && p.period_end < s.periodEnd && p.first < dates[0]! && p.shared !== 0;
      const before = p.opening !== null && p.opening === closing && p.period_end > s.periodEnd && p.first > dates[0]! && sum(s.rows.filter((r) => r.date >= p.first!).map((r) => r.amount)) !== 0;
      return after || before;
    }).map((p) => p.id);

  const existing = all<Existing>(db,
    `SELECT t.id, t.date, t.amount, t.canonical, t.balance, t.description FROM transactions t
     WHERE t.account_id = ? AND t.entered = 0 AND t.date BETWEEN ? AND ?
       AND NOT EXISTS (SELECT 1 FROM import_rows r WHERE r.transaction_id = t.id AND r.import_id IN (${adjacent.length ? adjacent.join(',') : 'NULL'}))
     ORDER BY t.id`, accountId, dates[0]!, dates.at(-1)!);
  const pool = new Map<string, Existing[]>();
  for (const e of existing) {
    const k = `${e.date}|${e.amount}`;
    pool.set(k, [...(pool.get(k) ?? []), e]);
  }
  const out: PlannedRow[] = s.rows.map((r) => ({ ...r, status: 'new', match: null }));
  const take = (status: RowStatus, fits: (r: PlannedRow, e: Existing) => boolean) => {
    for (const r of out) {
      if (r.match) continue;
      const list = pool.get(`${r.date}|${r.amount}`);
      const i = list?.findIndex((e) => fits(r, e)) ?? -1;
      if (i < 0) continue;
      const [e] = list!.splice(i, 1);
      r.status = status;
      r.match = { id: e!.id, description: e!.description };
    }
  };
  const sameText = (r: PlannedRow, e: Existing) => canonical(r.description) === e.canonical;
  const sameBalance = (r: PlannedRow, e: Existing) => r.balance !== null && r.balance === e.balance;
  const unknownBalance = (r: PlannedRow, e: Existing) => r.balance === null || e.balance === null;
  take('known', (r, e) => sameText(r, e) && sameBalance(r, e));
  take('known', sameBalance); // same day, amount and running balance: one event in two wordings
  take('known', (r, e) => sameText(r, e) && unknownBalance(r, e));
  take('possible', (r, e) => sameText(r, e) || unknownBalance(r, e));
  return out;
}

export interface CommitInput {
  accountId: number;
  layout: string;
  kind: 'csv' | 'pdf' | 'scan';
  fileHash: string;
  statement: Statement;
  /** Row index → what the user decided. Rows that may be duplicates must have an entry. */
  choices: Record<number, 'add' | 'skip'>;
  /** Typed entry → what the user decided. An entry without a clear row must have one. */
  typed?: Record<number, TypedChoice>;
}

export interface CommitResult { importId: number; added: number; known: number; leftOut: number }

export function commitImport(db: Db, input: CommitInput): CommitResult {
  const { statement: s } = input;
  return tx(db, () => {
    const account = get<{ type: string }>(db, 'SELECT type FROM accounts WHERE id = ?', input.accountId);
    if (!account) throw new ImportError('no-account', 'Choose an account for this statement.');
    const rows = plan(db, input.accountId, s);
    if (!rows.length) throw new ImportError('no-rows', 'No transactions were found, so there is nothing to import.');
    if (rows.some((r, i) => r.status === 'possible' && !input.choices[i]))
      throw new ImportError('undecided', 'Some rows may already be stored. Choose for each whether to add or skip it.');
    const replaces = new Map<number, { id: number; amount: number }>(); // row → typed entry
    for (const e of typedEntries(db, input.accountId, s, rows)) {
      const choice = input.typed?.[e.id] ?? e.row;
      if (choice === 'delete') removeTransactions(db, 'id = ?', e.id);
      else if (typeof choice === 'number' && rows[choice]?.status === 'new' && !replaces.has(choice)) replaces.set(choice, e);
      else if (choice !== 'wait' || !e.canWait) throw new ImportError('undecided', 'Entries you typed fall in the period of this statement. Choose for each which row it is.');
    }
    const rec = s.reconciliation;
    const importId = Number(run(db,
      `INSERT INTO imports (account_id, layout, kind, file_hash, period_start, period_end, opening, closing, movement, difference, status,
         balances_checked, balances_broken, rows_total, rows_new, rows_known, rows_left_out) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0)`,
      input.accountId, input.layout, input.kind, input.fileHash, coversFrom(db, input.accountId, s), s.periodEnd, rec.opening, rec.closing, rec.movement, rec.difference, rec.status,
      rec.checkedBalances, rec.brokenAt.length, rows.length).lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO transactions (account_id, date, time, description, canonical, amount, balance, merchant_key, merchant, auto_category, hint, instalment_no, instalment_of)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const replace = db.prepare(
      `UPDATE transactions SET account_id = ?, date = ?, time = ?, description = ?, canonical = ?, amount = ?, balance = ?, merchant_key = ?, merchant = ?, auto_category = ?, hint = ?,
         instalment_no = ?, instalment_of = ?, entered = 0 WHERE id = ?`);
    const link = db.prepare('INSERT OR IGNORE INTO import_rows VALUES (?, ?)');
    const out: CommitResult = { importId, added: 0, known: 0, leftOut: 0 };
    rows.forEach((r, i) => {
      const typed = replaces.get(i);
      const add = input.choices[i] ? input.choices[i] === 'add' : r.status === 'new';
      if (typed || add) {
        const who = identify(r.description, r.amount, account.type === 'credit', r.date);
        const values = [input.accountId, r.date, r.time, r.description, canonical(r.description), r.amount, r.balance, who.key, who.name, who.category, who.hint,
          who.instalment?.no ?? null, who.instalment?.of ?? null];
        if (typed) {
          // The same transaction goes on, so its category, note, split and transfer stay. Parts cannot add up to another amount.
          // A category (with its loan) said about the name the user typed goes along too, unless one is known for the merchant of the bank.
          if (!get(db, 'SELECT 1 FROM merchants WHERE key = ? AND category_id IS NOT NULL', who.key))
            run(db, 'UPDATE transactions SET (own_category, loan_id) = (SELECT category_id, loan_id FROM merchants WHERE key = merchant_key) WHERE id = ? AND own_category IS NULL', typed.id);
          if (typed.amount !== r.amount) run(db, 'DELETE FROM parts WHERE transaction_id = ?', typed.id);
          replace.run(...values, typed.id);
          link.run(importId, typed.id);
          out.known++;
        } else {
          link.run(importId, insert.run(...values).lastInsertRowid);
          out.added++;
        }
      } else if (r.match) {
        link.run(importId, r.match.id);
        out.known++;
      } else out.leftOut++;
    });
    run(db, 'UPDATE imports SET rows_new = ?, rows_known = ?, rows_left_out = ? WHERE id = ?', out.added, out.known, out.leftOut, importId);
    shareNames(db);
    matchTransfers(db);
    return out;
  });
}

/** Deletes transactions. What the user decided about a transfer stays with the side that is left. */
export function removeTransactions(db: Db, condition: string, ...args: number[]): number {
  const gone = JSON.stringify(all<{ id: number }>(db, `SELECT id FROM transactions WHERE ${condition}`, ...args).map((r) => r.id));
  for (const [lost, kept] of [['in_id', 'out_id'], ['out_id', 'in_id']])
    run(db, `UPDATE transfers SET ${lost} = NULL, reason = 'You decided this; the other side is no longer imported' WHERE status IN ('confirmed','rejected')
       AND ${lost} IN (SELECT value FROM json_each(?)) AND ${kept} NOT IN (SELECT value FROM json_each(?))`, gone, gone);
  return Number(run(db, 'DELETE FROM transactions WHERE id IN (SELECT value FROM json_each(?))', gone).changes);
}

/** Removes an import and the transactions no other import contains. */
export function undoImport(db: Db, importId: number): number {
  return tx(db, () => {
    const removed = removeTransactions(db,
      `id IN (SELECT transaction_id FROM import_rows WHERE import_id = ?)
         AND NOT EXISTS (SELECT 1 FROM import_rows r WHERE r.transaction_id = transactions.id AND r.import_id <> ?) AND entered = 0`, importId, importId);
    run(db, 'DELETE FROM imports WHERE id = ?', importId);
    matchTransfers(db);
    return removed;
  });
}

export interface Gap { accountId: number; after: string; before: string; difference: number }

/** Statements in a row should hand the balance over exactly; where they do not, one is missing. */
export function findGaps(db: Db): Gap[] {
  const rows = all<{ account_id: number; period_start: string | null; period_end: string; opening: number; closing: number }>(db,
    `SELECT account_id, period_start, period_end, opening, closing FROM imports
     WHERE period_end IS NOT NULL AND opening IS NOT NULL AND closing IS NOT NULL ORDER BY account_id, period_end, id`);
  const gaps: Gap[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1]!, b = rows[i]!;
    if (a.account_id !== b.account_id || a.period_end === b.period_end || a.closing === b.opening) continue;
    if (b.period_start && b.period_start <= a.period_end) continue; // overlapping exports
    gaps.push({ accountId: a.account_id, after: a.period_end, before: b.period_start ?? addDays(b.period_end, -30), difference: b.opening - a.closing });
  }
  return gaps;
}

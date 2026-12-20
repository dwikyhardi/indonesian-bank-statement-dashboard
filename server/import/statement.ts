import { diffDays, parseDate, type ISODate } from '../../shared/dates.ts';
import { markOf, parseAmount, sum, type Sen } from '../../shared/money.ts';
import type { Mapping, Reconciliation, Row, SkippedLine, StatementRow } from './types.ts';

const OPENING = /^(saldo awal|opening balance|beginning balance|previous balance|last balance)\b/i;

export interface ReadRows {
  rows: StatementRow[];
  skipped: SkippedLine[];
  /** From a dated "SALDO AWAL" row, when the table has one. */
  opening: Sen | null;
}

/** Turns table rows into transactions. `end` settles the year for dates printed without one. */
export function readRows(table: Row[], mapping: Mapping, end?: ISODate): ReadRows {
  const c = mapping.columns;
  const out: ReadRows = { rows: [], skipped: [], opening: null };
  for (const { cells, src, unsure } of table) {
    const cell = (i?: number) => (i === undefined ? '' : (cells[i] ?? '').trim());
    const text = cells.filter((x) => x.trim()).join(' | ');
    const skip = (notable: boolean, draft?: SkippedLine['draft']) => text && out.skipped.push({ src, text, notable, ...(draft ? { draft } : {}) });
    const date = parseDate(cell(c.date), mapping.dateOrder, end);
    const description = c.description.map(cell).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const balance = signed(cell(c.balance), mapping.decimal);
    if (OPENING.test(description)) {
      const v = balance ?? signed(cell(c.amount), mapping.decimal);
      if (v !== null) out.opening ??= v;
      skip(false);
      continue;
    }
    const amount = readAmount(cell, mapping);
    if (!date || amount === null) {
      skip(!!date || amount !== null, date ? { date: date.date, description } : undefined);
      continue;
    }
    if (amount === 0) {
      skip(false);
      continue;
    }
    const time = /(?:^|\s)(\d{2}:\d{2})(?::\d{2})?(?=\s|$)/.exec(date.rest)?.[1] ?? null;
    out.rows.push({ date: date.date, time, description: description || '(no description)', amount, balance, src, ...(unsure ? { unsure } : {}) });
  }
  return out;
}

function signed(text: string, decimal: '.' | ','): Sen | null {
  const a = text ? parseAmount(text, decimal) : null;
  return a ? (a.mark === 'out' ? -Math.abs(a.value) : a.value) : null;
}

function readAmount(cell: (i?: number) => string, m: Mapping): Sen | null {
  const c = m.columns;
  if (c.debit !== undefined || c.credit !== undefined) {
    const debit = cell(c.debit) ? parseAmount(cell(c.debit), m.decimal) : null;
    const credit = cell(c.credit) ? parseAmount(cell(c.credit), m.decimal) : null;
    // A cell that holds text we cannot read must not silently become zero.
    if ((/\d/.test(cell(c.debit)) && !debit) || (/\d/.test(cell(c.credit)) && !credit)) return null;
    if (!debit && !credit) return null;
    if (debit?.value && credit?.value) return null;
    return debit?.value ? -Math.abs(debit.value) : Math.abs(credit?.value ?? 0);
  }
  const a = parseAmount(cell(c.amount), m.decimal);
  if (!a) return null;
  const mark = a.mark ?? markOf(cell(c.type));
  if (mark) return mark === 'in' ? Math.abs(a.value) : -Math.abs(a.value);
  return m.unsigned === 'in' ? a.value : -a.value;
}

/** Checks opening + movement = closing, and every printed running balance along the way. */
export function reconcile(rows: StatementRow[], opening: Sen | null, closing: Sen | null): Reconciliation {
  const movement = sum(rows.map((r) => r.amount));
  const withBalance = rows.filter((r) => r.balance !== null).length;
  const follow = (list: StatementRow[]) => {
    const broken: string[] = [];
    let run = opening;
    let checked = 0;
    for (const r of list) {
      if (run !== null) run += r.amount;
      if (r.balance !== null) {
        if (run !== null) {
          checked++;
          if (run !== r.balance) broken.push(`${r.src}, ${r.date}`);
        }
        run = r.balance;
      }
    }
    return { broken, checked };
  };
  // Some exports list the newest first; take the direction that fits.
  const forward = follow(rows);
  const backward = forward.broken.length ? follow([...rows].reverse()) : forward;
  const best = backward.broken.length < forward.broken.length ? backward : forward;
  const difference = opening !== null && closing !== null ? closing - (opening + movement) : null;
  const status =
    difference !== null ? (difference === 0 ? 'ok' : 'mismatch')
    : withBalance > 1 ? (best.broken.length ? 'mismatch' : 'ok')
    : 'unknown';
  return { status, opening, closing, movement, difference, brokenAt: best.broken, checkedBalances: best.checked };
}

/**
 * The balance check cannot see a misread date, so dates that break the order of the statement or
 * fall outside its period are marked too.
 */
export function markOddDates(rows: StatementRow[], start: ISODate | null, end: ISODate | null): void {
  const newestFirst = rows.length > 1 && rows[0]!.date > rows.at(-1)!.date;
  const wrong = (a: StatementRow, b: StatementRow) => (newestFirst ? a.date < b.date : a.date > b.date);
  const odd = rows.filter((r, i) => (i > 0 && wrong(rows[i - 1]!, r)) || (i < rows.length - 1 && wrong(r, rows[i + 1]!)));
  // Card statements list by posting day, so there a broken order means nothing.
  if (odd.length * 5 <= rows.length || odd.length <= 2) for (const r of odd) r.unsure = true;
  for (const r of rows) if ((start && r.date < start) || (end && (r.date > end || diffDays(end, r.date) > 100))) r.unsure = true;
}

/** Whether rows read from a picture may be saved: only when every printed balance agrees with them. */
export function scanState(r: Reconciliation): { ready: boolean; reason: string | null } {
  const reason =
    r.opening === null || r.closing === null ? 'Type the opening and closing balance printed on the statement, so the rows can be checked against them.'
    : r.brokenAt.length ? `The running balance first stops matching at ${r.brokenAt[0]}. Compare that row and the one before it with the paper.`
    : r.difference !== 0 ? 'The rows do not add up to the closing balance. Compare each row with the paper.'
    : null;
  return { ready: reason === null, reason };
}

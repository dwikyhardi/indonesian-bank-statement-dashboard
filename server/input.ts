// Input checks and the parts of queries that more than one group of routes needs.
import type { FlowQuery } from './logic/flow.ts';
import { isISO } from '../shared/dates.ts';
import { get, provisional, run, tx, type Db } from './db.ts';
import { matchTransfers } from './logic/transfers.ts';

/** A message for the user, with the HTTP status that goes with it. */
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type Mode = 'real' | 'demo';
export type Body = Record<string, unknown>;
export interface Ctx { db: Db; mode: Mode; q: URLSearchParams; b: Body }
/** "GET name" or "POST name" → handler. What it returns is sent as JSON, or as a file when it is a Reply. */
export type Routes = Record<string, (c: Ctx) => unknown>;

// ---- input checks ----------------------------------------------------------------------------

export const int = (v: unknown, what: string): number => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new UserError(`${what} is not valid.`);
  return n;
};
export const amountOf = (v: unknown, what: string): number => {
  const n = int(v, what);
  if (Math.abs(n) > 1e15) throw new UserError(`${what} is too large.`);
  return n;
};
export const str = (v: unknown, what: string, max = 200): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new UserError(`${what} is not valid.`);
  return v.trim();
};
export const date = (v: unknown, what: string): string => {
  if (!isISO(v)) throw new UserError(`${what} is not a valid date.`);
  return v;
};
export const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => {
  if (!list.includes(v as T)) throw new UserError(`${what} is not valid.`);
  return v as T;
};
export const categoryOf = (db: Db, v: unknown): string | null => {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !get(db, 'SELECT 1 FROM categories WHERE id = ?', v)) throw new UserError('That category does not exist.');
  return v;
};
export const TYPES = ['bank', 'savings', 'ewallet', 'cash', 'credit', 'loan', 'investment', 'asset'] as const;

// ---- shared parts of queries ---------------------------------------------------------------

export const flowQuery = (q: URLSearchParams): FlowQuery => {
  const from = date(q.get('from'), 'Start date'), to = date(q.get('to'), 'End date');
  if (from > to) throw new UserError('The start date is after the end date.');
  const top = (name: string) => (q.has(name) ? Math.min(60, Math.max(1, int(q.get(name), 'Number shown'))) : undefined);
  return { from, to, accounts: accountList(q), maxCategories: top('categories'), maxMerchants: top('merchants') };
};
export const accountList = (q: URLSearchParams) => (q.get('accounts') ?? '').split(',').filter(Boolean).map((x) => int(x, 'Account'));

export const ROW = `l.id, l.account_id, l.date, l.time, l.description, l.amount, l.merchant, l.merchant_key, l.category, l.category_source, l.note, l.instalment_no, l.instalment_of, l.split, l.entered, l.cash_from, ${provisional('l')} AS provisional,
  x.id AS transfer_id, x.status AS transfer_status, x.kind AS transfer_kind, x.out_id AS transfer_out, x.in_id AS transfer_in`;
/** An entry can be one half of an applied transfer and also be offered in another pair: the applied one counts. */
export const LEDGER = `ledger l LEFT JOIN transfers x ON x.id = (SELECT y.id FROM transfers y WHERE (y.out_id = l.id OR y.in_id = l.id) AND y.status <> 'rejected' ORDER BY y.status = 'suggested', y.id LIMIT 1)`;
export const COUNTED = `NOT EXISTS (SELECT 1 FROM transfers y WHERE y.status IN ('auto','confirmed') AND (y.out_id = l.id OR y.in_id = l.id))`;
/** Waits for a category. Possible transfers are asked about under Transfers, not here as well. A split transaction has a category in each part. */
export const UNSORTED = `l.category IS NULL AND NOT l.split AND NOT EXISTS (SELECT 1 FROM transfers y WHERE y.status <> 'rejected' AND (y.out_id = l.id OR y.in_id = l.id))`;

export const changed = (db: Db, fn: () => unknown) => tx(db, () => (fn(), matchTransfers(db)));

/** Limit and offset of a list that loads while it is read. */
export const page = (q: URLSearchParams): [number, number] => [Math.min(5000, Math.max(1, int(q.get('limit') ?? 100, 'Limit'))), Math.max(0, int(q.get('offset') ?? 0, 'Offset'))];

/** Gives a merchant's every transaction this category, past and future. `null` takes the choice back. */
export function remember(db: Db, key: string, category: string | null) {
  run(db, 'INSERT INTO merchants (key, category_id) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET category_id = excluded.category_id', key, category);
}

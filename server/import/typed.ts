// Entries the user typed before their statement came, and the statement rows that take their place.
import { addDays, diffDays, type ISODate } from '../../shared/dates.ts';
import { all, get, type Db } from '../db.ts';
import { identify } from '../logic/merchants.ts';
import { canonical, type PlannedRow } from './commit.ts';
import type { Statement, TypedEntry } from './types.ts';

/** Banks post after the weekend, card companies up to days later. */
const POSTED_WITHIN = 3, POSTED_WITHIN_CARD = 5;

/**
 * The first day a statement answers for. Without a printed period its first row says too little: the quiet days
 * before it belong to it as well, back to the statement before, unless the balances show that one is missing.
 */
export function coversFrom(db: Db, accountId: number, s: Statement): ISODate | null {
  const start = s.periodStart ?? s.rows.map((r) => r.date).sort()[0] ?? null;
  const before = start && get<{ end: string; closing: number | null }>(db, 'SELECT period_end AS end, closing FROM imports WHERE account_id = ? AND period_end < ? ORDER BY period_end DESC, id DESC LIMIT 1', accountId, start);
  if (!before) return start;
  const { opening } = s.reconciliation;
  // With a balance unknown, a gap in which no monthly statement fits is only a quiet time.
  const follows = before.closing === null || opening === null ? diffDays(start, before.end) < 28 : before.closing === opening;
  return follows ? addDays(before.end, 1) : start;
}

interface Stored { id: number; date: string; description: string; canonical: string; amount: number; merchant_key: string; split: number }

/**
 * The typed entries this statement has an answer for: those with a row that is clearly the same payment, and
 * those it should have shown but did not. An entry of another period is left out, its own statement comes later.
 */
export function typedEntries(db: Db, accountId: number | null, s: Statement, planned: PlannedRow[]): TypedEntry[] {
  const dates = s.rows.map((r) => r.date).sort();
  if (accountId === null || !dates.length) return [];
  const card = get<{ type: string }>(db, 'SELECT type FROM accounts WHERE id = ?', accountId)?.type === 'credit';
  const days = card ? POSTED_WITHIN_CARD : POSTED_WITHIN;
  const start = [coversFrom(db, accountId, s)!, dates[0]!].sort()[0]!, end = [s.periodEnd ?? dates.at(-1)!, dates.at(-1)!].sort()[1]!;
  const entries = all<Stored>(db,
    `SELECT id, date, description, canonical, amount, merchant_key, EXISTS (SELECT 1 FROM parts p WHERE p.transaction_id = t.id) AS split
     FROM transactions t WHERE account_id = ? AND entered = 1 AND date <= ? ORDER BY date, id`, accountId, addDays(end, days));
  if (!entries.length) return [];

  const amounts = new Set(entries.map((e) => e.amount));
  const rows = planned.flatMap((r, i) => (r.status === 'new' && amounts.has(r.amount) ? [{ i, date: r.date, amount: r.amount, text: canonical(r.description), key: identify(r.description, r.amount, card, r.date).key }] : []));
  type Row = (typeof rows)[number];
  const rowOf = new Map<Stored, Row>(), taken = new Set<Row>();
  const near = entries.flatMap((e) => rows.map((r) => ({ e, r, apart: Math.abs(diffDays(r.date, e.date)) })).filter((p) => p.r.amount === e.amount && p.apart <= days)).sort((a, b) => a.apart - b.apart);
  type Pair = (typeof near)[number];
  const named = ({ e, r }: Pair) => r.key === e.merchant_key || (e.canonical.length > 2 && r.text.includes(e.canonical));
  // The best evidence goes first. A pair is clear when any other choice would mean the same: the same shop in every row, the same name in every entry.
  for (const fits of [(p: Pair) => named(p) && p.apart === 0, named, () => true]) {
    const pairs = near.filter(fits);
    for (const { e, r } of pairs) {
      const open = pairs.filter((p) => !rowOf.has(p.e) && !taken.has(p.r));
      const mine = open.filter((p) => p.e === e).map((p) => p.r);
      const rivals = open.filter((p) => mine.includes(p.r)).map((p) => p.e);
      if (!mine.includes(r) || new Set(mine.map((x) => x.key)).size > 1 || new Set(rivals.map((x) => x.canonical)).size > 1) continue;
      rowOf.set(e, r);
      taken.add(r);
    }
  }

  const imports = all<{ first: string; last: string }>(db,
    `SELECT COALESCE(period_start, date(period_end, '-30 day')) AS first, period_end AS last FROM imports WHERE account_id = ? AND period_end IS NOT NULL`, accountId);
  // When the statement after this one is stored already, nothing can still be on its way.
  const next = imports.some((i) => i.last > end && i.first <= addDays(end, days));
  return entries.flatMap((e) => {
    const row = rowOf.get(e)?.i ?? null;
    const inside = (e.date >= start && e.date <= end) || imports.some((i) => i.first <= e.date && e.date <= i.last);
    if (row === null && !inside && !near.some((p) => p.e === e && !taken.has(p.r))) return [];
    const canWait = s.reconciliation.status !== 'ok' || !inside || (!next && e.date > addDays(dates.at(-1)!, -days));
    return [{ id: e.id, date: e.date, description: e.description, amount: e.amount, split: !!e.split, row, canWait }];
  });
}

// Savings goals: what is in the account of each goal, and whether it grows fast enough.
import { addMonths, diffDays, monthEnd, monthStart, type ISODate } from '../../shared/dates.ts';
import type { Goal, GoalsReply } from '../../shared/api.ts';
import { mulDiv, sum } from '../../shared/money.ts';
import { all, type Db } from '../db.ts';
import { balancesAt, knownBalances, listAccounts } from './balances.ts';

/** The pace looks back at most this many months. */
const PACE_MONTHS = 6;
/** Beyond fifty years a date says nothing. */
const FAR = 600;

/** Whole months from one day to another. */
function monthsBetween(from: ISODate, to: ISODate): number {
  const n = (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7));
  return addMonths(from, n) <= to ? n : n - 1;
}

interface Pace { pace: number; since: ISODate; until: ISODate }

/** What the account gained a month. Null when too little is known to say. */
function paceOf(db: Db, id: number, asOf: ISODate, moves: boolean): Pace | null {
  if (!moves) {
    // Gold, property or a deposit: only the days with an entered or printed balance say anything. In between it is not known.
    const known = knownBalances(db).get(id)!, end = known.at(-1)!;
    const start = known.findLast((k) => k.date <= addMonths(end.date, -PACE_MONTHS)) ?? known[0]!;
    const days = diffDays(end.date, start.date);
    // A month is 487/16 days on average, in whole numbers.
    return days < 28 ? null : { pace: mulDiv(end.balance - start.balance, 487, days * 16), since: start.date, until: end.date };
  }
  const last = asOf === monthEnd(asOf) ? asOf : monthEnd(addMonths(monthStart(asOf), -1));
  const ends = Array.from({ length: PACE_MONTHS + 1 }, (_, i) => monthEnd(addMonths(monthStart(last), i - PACE_MONTHS)));
  const at = balancesAt(db, ends).get(id)!;
  // A balance carried back from a later day is not a balance of that day, and would read as no growth.
  const first = at.findIndex((b) => b && !b.carriedBack), months = PACE_MONTHS - first;
  return first < 0 || months < 1 ? null : { pace: mulDiv(at[PACE_MONTHS]!.balance - at[first]!.balance, 1, months), since: ends[first]!, until: last };
}

export function goals(db: Db): GoalsReply {
  const accounts = new Map(listAccounts(db).map((a) => [a.id, a]));
  const list = all<{ account_id: number; name: string; target: number; due: ISODate | null }>(db, 'SELECT account_id, name, target, due FROM goals ORDER BY due IS NULL, due, account_id').map((g): Goal => {
    const a = accounts.get(g.account_id)!;
    const base = { ...g, account: a.name, type: a.type, asOf: a.balanceDate, balance: a.balance };
    if (a.balance === null || !a.balanceDate) return { ...base, saved: 0, left: g.target, pace: null, since: null, until: null, need: null, arrival: null, status: 'unknown' };
    // Everything counts from the latest known balance and not from today, because statements arrive late.
    const saved = Math.min(g.target, Math.max(0, a.balance)), left = g.target - a.balance;
    const known = paceOf(db, g.account_id, a.balanceDate, a.transactions > 0), pace = known?.pace ?? null;
    const facts = { ...base, saved, left: Math.max(0, left), pace, since: known?.since ?? null, until: known?.until ?? null };
    if (left <= 0) return { ...facts, need: null, arrival: null, status: 'reached' };
    const months = pace !== null && pace > 0 ? Math.ceil(left / pace) : Infinity;
    const arrival = months <= FAR ? addMonths(a.balanceDate, months) : null;
    if (!g.due) return { ...facts, need: null, arrival, status: 'open' };
    const time = monthsBetween(a.balanceDate, g.due);
    if (g.due <= a.balanceDate) return { ...facts, need: null, arrival, status: 'late' };
    return { ...facts, need: Math.ceil(left / Math.max(1, time)), arrival, status: pace === null ? 'open' : months <= time ? 'ontrack' : 'behind' };
  });
  return { goals: list, saved: sum(list.map((g) => g.saved)), target: sum(list.map((g) => g.target)) };
}

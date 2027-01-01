import { addDays, addMonths, diffDays, type ISODate } from '../../shared/dates.ts';
import type { Recurring, RecurringGroup, RecurringReply } from '../../shared/api.ts';
import { SUBSCRIPTION } from '../../shared/categories.ts';
import { mulDiv, sum } from '../../shared/money.ts';
import { all, provisional, type Db } from '../db.ts';

const CADENCES = [
  { name: 'weekly', min: 6, max: 8, need: 4, perYear: 52 },
  { name: 'monthly', min: 26, max: 35, need: 3, perYear: 12 },
  { name: 'quarterly', min: 84, max: 98, need: 3, perYear: 4 },
  { name: 'yearly', min: 355, max: 375, need: 2, perYear: 1 },
] as const;
export const CADENCE_NAMES = CADENCES.map((c) => c.name);
/** Entries of the ledger `l` that can be a regular payment. Instalments end on their own, and the others belong to something else. */
export const REPEATS = "l.instalment_no IS NULL AND COALESCE(l.hint, '') NOT IN ('fee','interest','cash','card-payment','wallet','pocket')";

export const median = (list: number[]): number => {
  const s = [...list].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1] ?? 0;
};

export const step = (d: ISODate, cadence: Recurring['cadence'], day?: number): ISODate =>
  cadence === 'weekly' ? addDays(d, 7) : addMonths(d, cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12, day);

/** How late a monthly charge may be in the account's own data before it counts as ended. */
const late = (max: number) => Math.ceil(max * 0.35);

/** The last day each account has data for. */
const dataEnds = (db: Db) => new Map(all<{ account_id: number; d: string }>(db, `SELECT account_id, COALESCE(MAX(IIF(${provisional()}, NULL, date)), MAX(date)) d FROM transactions t GROUP BY account_id`).map((r) => [r.account_id, r.d]));

/** `ids` are the transactions it was found in. */
export interface FoundRecurring extends Recurring { ids: number[] }

/**
 * Payments that come back at a steady pace. Instalments are left out: they end on their own.
 * The search works per merchant and, when one merchant bills several things, per similar amount. What has no
 * pace then is searched per account.
 */
export function findRecurring(db: Db): FoundRecurring[] {
  // A split payment is sorted into subscriptions or bills by its largest part.
  const rows = all<{ id: number; key: string; name: string; category: string | null; account_id: number; date: string; amount: number }>(db,
    `SELECT l.id, l.merchant_key AS key, l.merchant AS name, COALESCE(l.category, (SELECT p.category_id FROM parts p WHERE p.transaction_id = l.id ORDER BY ABS(p.amount) DESC, p.id LIMIT 1)) AS category, l.account_id, l.date, l.amount FROM ledger l
     WHERE ${REPEATS}
       AND NOT EXISTS (SELECT 1 FROM transfers x WHERE x.status IN ('auto','confirmed') AND (x.out_id = l.id OR x.in_id = l.id))
     ORDER BY l.date`);
  const marks = new Map(all<{ merchant_key: string; direction: string; verdict: NonNullable<Recurring['verdict']> }>(db, 'SELECT * FROM recurring_marks').map((m) => [`${m.merchant_key}|${m.direction}`, m.verdict]));
  const dataEnd = dataEnds(db);
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.key}|${r.amount < 0 ? 'out' : 'in'}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: FoundRecurring[] = [];
  for (const [k, list] of groups) {
    const direction = k.endsWith('|in') ? 'in' : 'out';
    const found = search(list);
    // Two people can pay for the same thing, each from an account of their own. Together those charges have no pace.
    // Only what is left is searched again, so a payment that moved to another account stays one.
    // Fewer charges fall into a pace by chance more easily, so it takes one more than usual.
    const taken = new Set(found.flatMap((f) => f.list));
    const left = list.filter((r) => !taken.has(r));
    for (const own of Map.groupBy(left, (r) => r.account_id).values()) if (own.length < left.length) found.push(...search(own).filter((f) => f.list.length > f.cadence.need));
    // The user's mark counts for the merchant, so for every entry found there.
    const verdict = marks.get(k) ?? null;
    if (!found.length && verdict === 'yes') found.push({ list, cadence: CADENCES[1] });
    // The pace the user chose, for what does not come back at another one: a yearly plan next to a monthly one.
    const chosen = CADENCES.find((c) => c.name === verdict);
    if (chosen && !found.some((f) => f.cadence === chosen)) {
      const rest = list.filter((r) => !found.some((f) => f.list.includes(r)));
      if (!rest.length) found.length = 0;
      found.push({ list: rest.length ? rest : list, cadence: chosen });
    }
    for (const { list: used, cadence } of found) {
      const last = used.at(-1)!;
      const recent = used.slice(-3).map((r) => Math.abs(r.amount));
      const amount = median(recent);
      const typical = median(used.map((r) => Math.abs(r.amount)));
      // A fixed price repeats, so a step in it is a price change. A bill that differs every time has none.
      const fixed = new Set(used.map((r) => r.amount)).size <= (cadence.name === 'yearly' ? used.length : Math.ceil(used.length / 2));
      const steady = fixed || used.every((r) => Math.abs(Math.abs(r.amount) - typical) * 100 <= typical * 15);
      const before = fixed ? used.findLastIndex((r) => r.amount !== last.amount) : -1;
      // "Still running" is judged by the account's last statement, not by today's date.
      const end = dataEnd.get(last.account_id)!;
      const day = cadence.name === 'weekly' ? undefined : median(used.map((r) => Number(r.date.slice(8, 10))));
      let next = step(last.date, cadence.name, day);
      const active = diffDays(end, next) <= late(cadence.max);
      while (next <= end) next = step(next, cadence.name, day);
      out.push({
        key: last.key, name: last.name, direction, category: last.category, cadence: cadence.name, amount, yearly: amount * cadence.perYear, count: used.length,
        first: used[0]!.date, last: last.date, next, active, change: before < 0 ? 0 : Math.abs(last.amount) - Math.abs(used[before]!.amount), changed: before < 0 ? null : used[before + 1]!.date, verdict, steady,
        account_id: last.account_id, ids: used.map((r) => r.id),
      });
    }
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || b.yearly - a.yearly);
}

function pace<T extends { date: string; amount: number }>(list: T[]): { list: T[]; cadence: (typeof CADENCES)[number] } | null {
  if (list.length < 2) return null;
  const gaps = list.slice(1).map((r, i) => diffDays(r.date, list[i]!.date));
  for (const c of CADENCES) {
    if (list.length < c.need) continue;
    const fit = gaps.filter((g) => g >= c.min && g <= c.max).length;
    const amounts = list.map((r) => Math.abs(r.amount));
    const mid = median(amounts);
    const near = amounts.filter((a) => Math.abs(a - mid) * 100 <= mid * 35).length;
    if (fit * 100 >= gaps.length * 75 && near * 100 >= amounts.length * 70) return { list, cadence: c };
  }
  return null;
}

function search<T extends { date: string; amount: number }>(list: T[]) {
  const whole = pace(list);
  return whole ? [whole] : [...bySimilarAmount(list)].map(pace).filter((p) => p !== null);
}

function* bySimilarAmount<T extends { amount: number }>(list: T[]): Generator<T[]> {
  const left = [...list];
  while (left.length >= 3) {
    const a = Math.abs(left[0]!.amount);
    const same = left.filter((r) => Math.abs(Math.abs(r.amount) - a) * 100 <= a * 10);
    yield same;
    for (const r of same) left.splice(left.indexOf(r), 1);
  }
}

const monthOf = (d: ISODate) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));

/** Instalments still running, with what is left to pay. */
export function findInstalments(db: Db) {
  const rows = all<{ id: number; name: string; category: string | null; merchant_key: string; account_id: number; account: string; date: string; amount: number; no: number; of: number }>(db,
    `SELECT l.id, l.merchant AS name, l.category, l.merchant_key, l.account_id, a.name AS account, l.date, l.amount, l.instalment_no AS no, l.instalment_of AS of
     FROM ledger l JOIN accounts a ON a.id = l.account_id WHERE l.instalment_no IS NOT NULL AND l.amount < 0 ORDER BY l.date`);
  // The latest payment of each plan. A payment continues a plan when its number and the calendar moved
  // on together, also when the amount differs; otherwise a second plan runs at the same merchant.
  const plans = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.merchant_key}|${r.of}|${r.account_id}`;
    const open = plans.get(k) ?? [];
    const drift = (p: typeof r) => Math.abs(monthOf(r.date) - monthOf(p.date) - (r.no - p.no));
    const before = open.filter((p) => r.no > p.no && drift(p) <= 1).sort((a, b) => drift(a) - drift(b) || Math.abs(a.amount - r.amount) - Math.abs(b.amount - r.amount))[0];
    plans.set(k, [...open.filter((p) => p !== before), r]);
  }
  const dataEnd = dataEnds(db);
  return [...plans.values()].flat()
    .map((r) => ({ ...r, monthly: -r.amount, left: r.of - r.no, remaining: -r.amount * (r.of - r.no), next: addMonths(r.date, 1) }))
    // Overdue in the account's own statements: paid off early, or never an instalment.
    .filter((r) => r.left > 0 && diffDays(dataEnd.get(r.account_id)!, r.next) <= late(35))
    .sort((a, b) => b.remaining - a.remaining);
}

const groupOf = (r: Recurring): RecurringGroup =>
  r.verdict === 'no' ? 'refused' : !r.active ? 'stopped' : r.direction === 'in' ? 'income' : SUBSCRIPTION.has(r.category ?? '') ? 'subscriptions' : 'bills';

/** The dates in the window, from the next one on. An account with older statements has its next date before it. */
function dates(next: ISODate, cadence: Recurring['cadence'], { from, to }: RecurringReply['window'], times = Infinity): ISODate[] {
  const out: ISODate[] = [];
  const day = cadence === 'weekly' ? undefined : Number(next.slice(8, 10));
  for (let d = next; d <= to && times > 0; d = step(d, cadence, day), times--) if (d >= from) out.push(d);
  return out;
}

/** Everything the page Subscriptions shows. The 30 days start where the data ends, like the forecast. */
export function recurringPage(db: Db, today: ISODate): RecurringReply {
  const last = [...dataEnds(db).values()].sort().at(-1) ?? today;
  const from = diffDays(today, last) <= 7 ? today : addDays(last, 1);
  const window = { from, to: addDays(from, 29) };
  const list = findRecurring(db).map((r) => ({ ...r, group: groupOf(r), coming: r.active ? dates(r.next, r.cadence, window) : [] }));
  const instalments = findInstalments(db).map((i) => ({ ...i, coming: dates(i.next, 'monthly', window, i.left) }));
  const cost = (group: RecurringGroup) => {
    const year = sum(list.filter((r) => r.group === group).map((r) => r.yearly));
    return { month: mulDiv(year, 1, 12), year };
  };
  return {
    window, list, instalments,
    totals: { subscriptions: cost('subscriptions'), bills: cost('bills'), instalments: { month: sum(instalments.map((i) => i.monthly)), remaining: sum(instalments.map((i) => i.remaining)) } },
  };
}

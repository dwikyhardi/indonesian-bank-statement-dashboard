import { addDays, addMonths, diffDays, type ISODate } from '../../shared/dates.ts';
import { mulDiv, sum } from '../../shared/money.ts';
import type { Forecast, ForecastEvent, Planned } from '../../shared/api.ts';
import { all, get, provisional, type Db } from '../db.ts';
import { balancesAt, listAccounts } from './balances.ts';
import { findInstalments, findRecurring, median, step } from './recurring.ts';

const DAYS = 90;
const BASIS = 90;

/** Cash in bank, savings, wallet and cash accounts for the next 90 days. An estimate, not a promise. */
export function forecast(db: Db, today: ISODate): Forecast | null {
  const accounts = listAccounts(db).filter((a) => ['bank', 'savings', 'ewallet', 'cash'].includes(a.type));
  const liquid = accounts.filter((a) => a.balance !== null);
  if (!liquid.length) return null;
  const latest = get<{ d: string | null }>(db, `SELECT MAX(date) d FROM transactions t WHERE NOT ${provisional()} AND account_id IN (${liquid.map((a) => a.id).join(',')})`)?.d;
  const stated = liquid.map((a) => a.balanceDate!).sort().at(-1)!;
  // Start where the data ends. Pretending last month's balance is today's would be wrong.
  const start = [latest ?? stated, stated].sort().at(-1)!;
  const from = start < today && diffDays(today, start) <= 7 ? today : start;
  const end = addDays(from, DAYS);
  const ids = liquid.map((a) => a.id).join(',');

  // Typed after the last statement: known, so not a guess. Money between two of these accounts stays inside.
  const later = all<{ id: number; date: string; amount: number; name: string; category: string | null }>(db,
    `SELECT l.id, l.date, l.amount, l.merchant AS name, l.category FROM ledger l WHERE ${provisional('l')} AND l.account_id IN (${ids}) AND l.date > ? AND l.date <= ?
       AND NOT EXISTS (SELECT 1 FROM transfers x JOIN transactions o ON o.id = IIF(x.out_id = l.id, x.in_id, x.out_id)
         WHERE x.status IN ('auto','confirmed') AND l.id IN (x.out_id, x.in_id) AND o.account_id IN (${ids}))`, from, end);
  const events: ForecastEvent[] = later.map((t) => ({ date: t.date, name: t.name, amount: t.amount, kind: 'planned', category: t.category }));
  const recurring = findRecurring(db).filter((r) => r.active && r.verdict !== 'no');
  // Already in an event, or on its way through a card payment: not day-to-day spending as well.
  const skip = new Set(recurring.flatMap((r) => r.ids));
  for (const r of recurring) {
    if (!liquid.some((a) => a.id === r.account_id)) continue; // now charged to a card, so it arrives through the card payment
    const day = r.cadence === 'weekly' ? undefined : Number(r.next.slice(8, 10));
    for (let d = r.next; d <= end; d = step(d, r.cadence, day)) if (d > from) events.push({ date: d, name: r.name, amount: r.direction === 'in' ? r.amount : -r.amount, kind: 'recurring', category: r.category });
  }
  for (const p of all<Planned>(db, 'SELECT * FROM planned')) {
    const day = Number(p.next_date.slice(8, 10));
    for (let d = p.next_date; d <= end; d = p.cadence === 'weekly' ? addDays(d, 7) : addMonths(d, p.cadence === 'yearly' ? 12 : 1, day)) {
      const paid = later.some((t) => t.amount === p.amount && Math.abs(diffDays(t.date, d)) <= 3);
      if (d > from && !paid) events.push({ date: d, name: p.name, amount: p.amount, kind: 'planned', category: null });
      if (p.cadence === 'once') break;
    }
  }
  for (const i of findInstalments(db)) {
    if (!liquid.some((a) => a.id === i.account_id)) continue; // card instalments arrive through the card payment
    for (let n = 1, d = i.next; n <= i.left && d <= end; n++, d = addMonths(i.date, n)) if (d > from) events.push({ date: d, name: `${i.name} (${i.no + n}/${i.of})`, amount: -i.monthly, kind: 'instalment', category: i.category });
  }
  // Card bills: the middle of the last three months with a payment, per paying account and card.
  // Payments within one month are added up: one bill in parts, or several cards that are not imported.
  const paid = all<{ id: number; date: string; amount: number; card: string | null; k: string }>(db,
    `SELECT o.id, o.date, -o.amount AS amount, a.name AS card, o.account_id || '>' || COALESCE(i.account_id, '') AS k FROM transfers x
     JOIN transactions o ON o.id = x.out_id LEFT JOIN transactions i ON i.id = x.in_id LEFT JOIN accounts a ON a.id = i.account_id
     WHERE x.status IN ('auto','confirmed') AND x.kind = 'card' AND o.account_id IN (${ids}) ORDER BY o.date`);
  for (const list of Map.groupBy(paid, (p) => p.k).values()) {
    const months = [...Map.groupBy(list, (p) => p.date.slice(0, 7)).values()].slice(-3);
    const last = list.at(-1)!;
    if (months.length < 2 || diffDays(from, last.date) > 45) continue; // too irregular to plan, so it stays in day-to-day spending
    for (const p of list) skip.add(p.id);
    const day = median(months.map((m) => Number(m.at(-1)!.date.slice(8, 10))));
    const amount = median(months.map((m) => sum(m.map((p) => p.amount))));
    for (let d = addMonths(last.date, 1, day); d <= end; d = addMonths(d, 1, day)) if (d > from) events.push({ date: d, name: last.card ? `Credit card payment, ${last.card}` : 'Credit card payment', amount: -amount, kind: 'card', category: null });
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));

  // Day-to-day spending: everything else that left these accounts in the last 90 days of data. Only a
  // transfer between two of them stays inside; top-ups and money to other own accounts are cash leaving.
  const firstTx = get<{ d: string }>(db, `SELECT MIN(date) d FROM transactions WHERE account_id IN (${ids})`)?.d ?? start;
  const basisFrom = [addDays(start, -BASIS + 1), firstTx].sort().at(-1)!;
  const basisDays = diffDays(start, basisFrom) + 1;
  const usual = all<{ id: number; amount: number; moved: number }>(db,
    `SELECT l.id, l.amount, x.id IS NOT NULL AS moved FROM entries l
     LEFT JOIN transfers x ON x.status IN ('auto','confirmed') AND l.id IN (x.out_id, x.in_id)
     LEFT JOIN transactions o ON o.id = IIF(x.out_id = l.id, x.in_id, x.out_id)
     WHERE l.account_id IN (${ids}) AND l.date BETWEEN ? AND ? AND l.instalment_no IS NULL AND (o.id IS NULL OR o.account_id NOT IN (${ids}))
       AND (x.id IS NOT NULL OR l.amount < 0 OR l.category IN (SELECT id FROM categories WHERE kind = 'expense'))`, basisFrom, start).filter((u) => !skip.has(u.id));
  // Money that came back from own accounts offsets money sent there, never spending.
  const left = (moved: number) => Math.max(0, -sum(usual.filter((u) => u.moved === moved).map((u) => u.amount)));
  const dailySpend = mulDiv(left(0) + left(1), 1, basisDays);

  // In the days that have passed, what was typed stands for the usual spending. Only more than usual lowers the balance.
  const elapsed = Math.max(0, diffDays(today, from));
  const everyday = later.filter((t) => t.amount < 0 && !skip.has(t.id));
  const usualBy = (n: number, date: ISODate) => dailySpend * n - Math.min(dailySpend * Math.min(n, elapsed), -sum(everyday.filter((t) => t.date <= date).map((t) => t.amount)));

  const at = balancesAt(db, [from]);
  const startBalance = sum(liquid.map((a) => at.get(a.id)![0]!.balance));
  const days: Forecast['days'] = [{ date: from, known: startBalance, expected: startBalance }];
  let known = startBalance;
  for (let n = 1; n <= DAYS; n++) {
    const date = addDays(from, n);
    for (const e of events) if (e.date === date) known += e.amount;
    days.push({ date, known, expected: known - usualBy(n, date) });
  }
  const lowest = days.reduce((a, b) => (b.expected < a.expected ? b : a));
  return {
    start: from, startBalance, days, events, totals: { in: sum(events.filter((e) => e.amount > 0).map((e) => e.amount)), out: sum(events.filter((e) => e.amount < 0).map((e) => e.amount)), everyday: 0 - usualBy(DAYS, end) }, dailySpend, basisFrom, basisDays,
    lowest: { date: lowest.date, balance: lowest.expected }, below: days.find((d) => d.expected < 0)?.date ?? null,
    accounts: liquid.map((a) => a.name), unknownAccounts: accounts.filter((a) => a.balance === null).map((a) => a.name),
  };
}

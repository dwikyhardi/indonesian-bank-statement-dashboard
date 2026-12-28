// What was different in the latest full month: the page to look at after importing new statements.
import type { MonthChange, MonthReview, TrendMonth } from '../../shared/api.ts';
import { addDays, monthEnd } from '../../shared/dates.ts';
import { mulDiv, sum } from '../../shared/money.ts';
import { all, type Db } from '../db.ts';
import { buildFlow } from './flow.ts';
import { findRecurring } from './recurring.ts';
import { TREND_LEAST, TREND_SHARE, trends } from './trends.ts';

/** "Usual" is the average of at most this many full months before. */
const BEFORE = 3;
const SLACK_DAYS = 3;
/** Where a company sets the price. A monthly trip to the same shop keeps a pace too, but a larger basket is no new price. */
const PRICED = new Set(['subscriptions', 'phone', 'housing', 'insurance', 'education']);

/** Null until there are two full months, because one month has nothing to be compared with. */
export function monthReview(db: Db, accounts: number[]): MonthReview | null {
  const { months, categories } = trends(db, accounts);
  // How far the statements of each account go. Many end with their last transaction, so a few days less than the month is not a gap.
  const covered = all<{ id: number; name: string; until: string }>(db,
    `SELECT a.id, a.name, MAX(MAX(COALESCE(i.period_end, '')), COALESCE((SELECT MAX(date) FROM transactions WHERE account_id = a.id AND entered = 0), '')) AS until
     FROM accounts a JOIN imports i ON i.account_id = a.id WHERE EXISTS (SELECT 1 FROM transactions WHERE account_id = a.id) GROUP BY a.id ORDER BY a.name`)
    .filter((a) => !accounts.length || accounts.includes(a.id));
  const reaches = (until: string, month: string) => until >= addDays(monthEnd(month), -SLACK_DAYS);
  // The trend calls a month partial when nothing was bought on its last day; here the statement decides.
  const whole = (m: TrendMonth) => !m.partial || (m.from === m.month && covered.some((a) => reaches(a.until, m.month)));
  const full = months.flatMap((m, i) => (whole(m) ? [i] : []));
  const at = full.at(-1), before = full.slice(0, -1).slice(-BEFORE);
  if (at === undefined || !before.length) return null;
  const month = months[at]!.month, end = monthEnd(month);
  const usually = (values: number[]) => mulDiv(sum(before.map((i) => values[i]!)), 1, before.length);
  // An account that stops before the month does makes everything look cheaper than it was. One that stopped long ago is closed.
  const missing = covered.filter((a) => !reaches(a.until, month) && a.until >= months[before[0]!]!.month).map(({ name, until }) => ({ name, until }));

  const budgets = new Map(all<{ category_id: string; monthly: number }>(db, 'SELECT * FROM budgets').map((b) => [b.category_id, b.monthly]));
  const changes: MonthChange[] = [];
  // The same flow as the trends, so refunds, own transfers and split parts count the same way here.
  const spent = buildFlow(db, { from: month, to: end, accounts, maxCategories: 1000, maxMerchants: 100_000 });
  const topOf = (id: string) => {
    const [best] = spent.nodes.filter((n) => n.kind === 'merchant' && n.id.startsWith(`m:${id}:`)).sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
    return best ? { name: best.name, value: best.value } : null;
  };
  for (const c of categories) {
    if (c.kind === 'todo') continue; // it says how much is sorted, not what was bought
    const value = c.values[at]!, usual = usually(c.values), change = value - usual;
    const over = Math.max(0, value - (budgets.get(c.id) ?? Infinity));
    const moved = Math.abs(change) >= Math.max(mulDiv(usual, TREND_SHARE, 100), TREND_LEAST);
    if (over || (moved && (change > 0 || !missing.length))) changes.push({ id: c.id, name: c.name, value, usual, change, over, budget: budgets.get(c.id) ?? null, top: topOf(c.id) });
  }
  // Over a budget first, then what cost more, then what cost less; the largest of each first.
  const rank = (c: MonthChange) => (c.over ? 0 : c.change > 0 ? 1 : 2);
  changes.sort((a, b) => rank(a) - rank(b) || (a.over && b.over ? b.over - a.over : Math.abs(b.change) - Math.abs(a.change)));

  const prices = findRecurring(db)
    .filter((r) => r.direction === 'out' && (r.verdict === 'yes' || (r.verdict === null && PRICED.has(r.category ?? ''))) && r.change > 0 && r.changed! >= month && r.changed! <= end && (!accounts.length || accounts.includes(r.account_id)))
    .map((r) => ({ name: r.name, change: r.change, cadence: r.cadence }));
  return { month, before: before.length, spent: sum(categories.map((c) => c.values[at]!)), usual: usually(months.map((_, i) => sum(categories.map((c) => c.values[i]!)))), changes, prices, missing };
}

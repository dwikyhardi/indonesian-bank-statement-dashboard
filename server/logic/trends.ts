// Spending per category, month by month over the last 12 months, so a slow rise shows.
import { addMonths, monthEnd, monthStart, type ISODate } from '../../shared/dates.ts';
import type { CategoryTrend, Trend, TrendMonth, Trends } from '../../shared/api.ts';
import { mulDiv, sum } from '../../shared/money.ts';
import { all, get, provisional, type Db } from '../db.ts';
import { buildFlow } from './flow.ts';

export const TREND_MONTHS = 6;
/** A change counts when it is at least 15% of before and at least Rp 100.000 a month; smaller moves are noise. */
export const TREND_SHARE = 15;
export const TREND_LEAST = 100_000_00;
const NONE = { values: [], average: null, trend: null };
const SPENT = new Set(['expense', 'fees', 'todo']);

export function trends(db: Db, accounts: number[]): Trends {
  // The span of the chosen accounts: one whose statements stop earlier must not read as a drop to zero.
  const span = get<{ first: string | null; last: string | null }>(db,
    `SELECT MIN(date) first, MAX(date) last FROM transactions t WHERE NOT ${provisional()} AND (? = '[]' OR account_id IN (SELECT value FROM json_each(?)))`, JSON.stringify(accounts), JSON.stringify(accounts))!;
  if (!span.first || !span.last) return { months: [], full: 0, categories: [], all: NONE, income: NONE, budgeted: [] };
  const { first, last } = span as { first: ISODate; last: ISODate };
  // Statements arrive late, so the year ends with the newest transaction and not with today.
  const months: TrendMonth[] = Array.from({ length: 12 }, (_, i) => addMonths(monthStart(last), i - 11)).filter((m) => monthEnd(m) >= first).map((m) => {
    const [from, to] = [first > m ? first : m, last < monthEnd(m) ? last : monthEnd(m)];
    return { month: m, from, to, partial: from !== m || to !== monthEnd(m) };
  });

  const found = new Map<string, Omit<CategoryTrend, 'total' | 'average' | 'trend'>>();
  const income = months.map(() => 0);
  months.forEach((m, i) => {
    // The same flow and the same choice of nodes as GET spending, so one month here equals that month there.
    const { nodes, totals } = buildFlow(db, { from: m.month, to: monthEnd(m.month), accounts, maxCategories: 1000, maxMerchants: 100_000 });
    income[i] = totals.income;
    for (const n of nodes) {
      if (n.layer !== 'category' || !SPENT.has(n.kind)) continue;
      const id = n.id.slice(2);
      const c = found.get(id) ?? { id, name: n.name, kind: n.kind as CategoryTrend['kind'], values: months.map(() => 0) };
      c.values[i] = n.value;
      found.set(id, c);
    }
  });

  const full = months.flatMap((m, i) => (m.partial ? [] : [i]));
  const read = (values: number[]) => {
    const of = (list: number[]) => list.map((i) => values[i]!);
    return { values, average: full.length ? mulDiv(sum(of(full)), 1, full.length) : null, trend: full.length < TREND_MONTHS ? null : trendOf(of(full.slice(-6, -3)), of(full.slice(-3))) };
  };
  const categories = [...found.values()].map((c) => ({ ...c, total: sum(c.values), ...read(c.values) })).sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : 1));
  const together = (list: CategoryTrend[]) => months.map((_, i) => sum(list.map((c) => c.values[i]!)));
  const limited = new Set(all<{ id: string }>(db, 'SELECT category_id id FROM budgets').map((b) => b.id));
  return { months, full: full.length, categories, all: read(together(categories)), income: read(income), budgeted: together(categories.filter((c) => limited.has(c.id))) };
}

/** Three months against the three before them, compared as totals so no rounding decides the word. */
export function trendOf(earlier: number[], later: number[]): Trend {
  const [a, b] = [sum(earlier), sum(later)];
  const d = b - a;
  const bar = Math.max(mulDiv(a, TREND_SHARE, 100), 3 * TREND_LEAST);
  // One large month, such as a holiday, moves the total of three. A trend also shows in the middle month of each three.
  const middle = (list: number[]) => [...list].sort((x, y) => x - y)[1]!;
  const typical = 3 * (middle(later) - middle(earlier));
  const word = Math.abs(d) < bar ? 'steady' : typical * Math.sign(d) < bar ? 'once' : d > 0 ? 'rising' : 'falling';
  return { word, recent: mulDiv(b, 1, 3), before: mulDiv(a, 1, 3), change: mulDiv(d, 1, 3) };
}

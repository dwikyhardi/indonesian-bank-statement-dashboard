// Shapes that cross between server and browser.
import type { ISODate } from './dates.ts';

export type Layer = 'source' | 'account' | 'category' | 'merchant';
export type NodeKind = 'income' | 'refund' | 'own' | 'drawn' | 'account' | 'expense' | 'debt' | 'savings' | 'fees' | 'saved' | 'merchant' | 'other' | 'todo';
export interface FlowNode { id: string; name: string; layer: Layer; kind: NodeKind; value: number }
export interface FlowLink { source: string; target: string; value: number; count: number }
export interface FlowTotals {
  income: number; uncategorisedIncome: number; refunds: number;
  spending: number; uncategorised: number; fees: number; debt: number; invested: number;
  movedIn: number; movedOut: number;
  /** Spending with fees and interest. */
  spent: number;
  /** What remains of everything that came in: kept in an account or used to lower a card. Negative when more went out than came in. */
  left: number;
}
export interface Flow { nodes: FlowNode[]; links: FlowLink[]; totals: FlowTotals; balanced: boolean }

export interface Account {
  id: number; name: string; institution: string; type: string; last4: string | null;
  balance: number | null; balanceDate: ISODate | null; lastTransaction: ISODate | null; transactions: number; statements: number;
  /** Typed entries in the balance that no statement shows yet. They are not what `balanceDate` stands for. */
  typed: number;
}
export interface LedgerRow {
  id: number; account_id: number; date: ISODate; time: string | null; description: string; amount: number;
  merchant: string; merchant_key: string; category: string | null; category_source: 'split' | 'once' | 'remembered' | 'rule' | 'none'; note: string;
  instalment_no: number | null; instalment_of: number | null;
  /** 1 when the parts carry the categories; `category` is then null. */
  split: number;
  /** 1 when typed by the user, and `provisional` while a statement is still to take its place. `cash_from` is the withdrawal this cash came from. */
  entered: number; provisional: number; cash_from: number | null;
  /** The loan account this pays off. */
  loan: number | null;
  /** What the user said about payments like this one, and whether it can be a regular payment at all. */
  repeats: Recurring['verdict']; can_repeat: number;
  transfer_id: number | null; transfer_status: string | null; transfer_kind: string | null; transfer_out: number | null; transfer_in: number | null;
}

export interface Recurring {
  key: string; name: string; direction: 'in' | 'out'; category: string | null;
  cadence: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  amount: number; yearly: number; count: number; first: ISODate; last: ISODate; next: ISODate;
  active: boolean;
  /** Where the latest charge was paid. */
  account_id: number;
  /** Last price change, and the first charge at the new price. */
  change: number; changed: ISODate | null;
  /** What the user said: it comes back, it does not, or how often it does. */
  verdict: 'yes' | 'no' | Recurring['cadence'] | null; steady: boolean;
}

/** Which list of the page Subscriptions an entry belongs to. */
export type RecurringGroup = 'subscriptions' | 'bills' | 'income' | 'stopped' | 'refused';
export interface Instalment { id: number; name: string; category: string | null; account: string; no: number; of: number; left: number; monthly: number; remaining: number; next: ISODate }
/** `coming` holds the expected dates inside `window`, the 30 days that follow the latest statement. */
export interface RecurringReply {
  window: { from: ISODate; to: ISODate };
  list: (Recurring & { group: RecurringGroup; coming: ISODate[] })[];
  instalments: (Instalment & { coming: ISODate[] })[];
  totals: { subscriptions: { month: number; year: number }; bills: { month: number; year: number }; instalments: { month: number; remaining: number } };
}

export interface DebtInput { id: number; name: string; balance: number; rateBp: number; ratePeriod: 'month' | 'year'; minBp: number; minAmount: number }
export interface DebtPlan {
  strategy: 'minimum' | 'avalanche' | 'snowball';
  months: number | null; interest: number; paid: number;
  payoff: { id: number; month: number | null }[];
  /** Total still owed at the end of each month, starting with today. */
  series: number[];
}
export interface DebtsReply {
  /**
   * `minimum` is this month's smallest payment. `first` is the oldest balance the user typed for a loan, to show how far it came down.
   * `payments` are the transactions linked to a loan; `since` is what was paid after `balanceDate`, so not in `balance`.
   */
  debts: (DebtInput & { type: string; known: boolean; balanceDate: ISODate | null; ready: boolean; minimum: number; first: { date: ISODate; balance: number } | null; payments: { count: number; total: number; last: ISODate | null; since: number } })[];
  /** `saved` is the interest a plan saves against paying only the minimum; null when either never ends. */
  plans: (DebtPlan & { saved: number | null })[];
  /** The minimum payments of every debt in the plans. */
  minimums: number;
}

export interface Planned { id: number; name: string; amount: number; cadence: 'once' | 'weekly' | 'monthly' | 'yearly'; next_date: ISODate }
export interface ForecastEvent { date: ISODate; name: string; amount: number; kind: 'recurring' | 'planned' | 'instalment' | 'card'; category: string | null }
export interface Forecast {
  start: ISODate; startBalance: number;
  days: { date: ISODate; known: number; expected: number }[];
  events: ForecastEvent[];
  /** What the events bring in and take out, and the day-to-day spending of all days. The start plus these three is the last expected balance. */
  totals: { in: number; out: number; everyday: number };
  dailySpend: number; basisFrom: ISODate; basisDays: number;
  lowest: { date: ISODate; balance: number }; below: ISODate | null;
  accounts: string[]; unknownAccounts: string[];
}

/** What is owned and owed at the end of each month; `net` is both together, `change` its difference with the month before. */
export interface NetWorth {
  months: { date: ISODate; assets: number; debts: number; net: number; change: number | null }[];
  carriedBack: string[];
  unknown: string[];
}
export interface NetWorthReply extends NetWorth { manual: { account_id: number; date: ISODate; balance: number }[] }

/**
 * `asOf` is the day of the latest known balance; pace, need and arrival count from it. `pace` is what the account gained a
 * month from `since` to `until`, `need` what it takes a month to be in time.
 * open: no date, or no pace known yet. late: the date has passed. unknown: the account has no known balance.
 */
export interface Goal {
  account_id: number; name: string; target: number; due: ISODate | null; account: string; type: string; asOf: ISODate | null; balance: number | null;
  saved: number; left: number; pace: number | null; since: ISODate | null; until: ISODate | null; need: number | null; arrival: ISODate | null;
  status: 'reached' | 'ontrack' | 'behind' | 'late' | 'open' | 'unknown';
}
export interface GoalsReply { goals: Goal[]; saved: number; target: number }

/** Spending per category in one period, next to the period before it. `rest` is what the listed merchants do not cover. */
export interface SpentCategory {
  id: string; name: string; kind: 'expense' | 'fees' | 'todo'; value: number; before: number; budget: number | null;
  merchants: { key: string; name: string; value: number; count: number }[]; rest: number;
}
export interface BudgetUse { monthly: number; spent: number; /** Below zero when more was spent. */ left: number }
export interface Spent {
  categories: SpentCategory[]; total: number; before: { from: ISODate; to: ISODate; total: number };
  budgets: (BudgetUse & { id: string })[]; /** All budgets together. */ budgeted: BudgetUse;
}

/** Spending per category, month by month; see `server/logic/trends.ts`. */
export interface TrendMonth { month: ISODate; from: ISODate; to: ISODate; partial: boolean }
export interface Trend {
  /** `once`: only one month stands out, so it is not a trend. */
  word: 'rising' | 'falling' | 'steady' | 'once';
  /** Average a month of the last 3 full months, of the 3 full months before them, and the change between them. */
  recent: number; before: number; change: number;
}
export interface CategoryTrend {
  id: string; name: string; kind: 'expense' | 'fees' | 'todo';
  /** One per month in `months`, 0 for a month without spending. */
  values: number[]; total: number;
  /** Of the full months only; null when there is none. */
  average: number | null;
  /** Null with fewer than `TREND_MONTHS` full months. */
  trend: Trend | null;
}
export interface Trends {
  months: TrendMonth[]; full: number; categories: CategoryTrend[];
  /** All categories together. */
  all: Pick<CategoryTrend, 'values' | 'average' | 'trend'>;
  income: Pick<CategoryTrend, 'values' | 'average' | 'trend'>;
  /** Spending in the categories that have a budget now, per month. */
  budgeted: number[];
}

/** The latest full month against the months before it; see `server/logic/month.ts`. `usual` is their average. */
export interface MonthChange { id: string; name: string; value: number; usual: number; change: number; /** Above its budget by this much, or 0. */ over: number; budget: number | null; /** Where most of it was spent. */ top: { name: string; value: number } | null }
export interface MonthReview {
  month: ISODate;
  /** How many months `usual` is taken from: 1 to 3. */
  before: number;
  spent: number; usual: number;
  changes: MonthChange[];
  prices: { name: string; change: number; cadence: Recurring['cadence'] }[];
  /** Accounts whose statements stop before this month ends. What cost less is then not listed. */
  missing: { name: string; until: ISODate }[];
}

// Shapes that cross between server and browser.
import type { ISODate } from './dates.ts';

export type Layer = 'source' | 'account' | 'category' | 'merchant';
export type NodeKind = 'income' | 'refund' | 'own' | 'drawn' | 'account' | 'credit' | 'expense' | 'debt' | 'savings' | 'fees' | 'saved' | 'merchant' | 'other' | 'todo';
export interface FlowNode { id: string; name: string; layer: Layer; kind: NodeKind; value: number }
export interface FlowLink { source: string; target: string; value: number; count: number }
export interface FlowTotals {
  income: number; uncategorisedIncome: number; refunds: number;
  spending: number; uncategorised: number; fees: number; debt: number; invested: number;
  movedIn: number; movedOut: number; saved: number; drawn: number; paidDown: number;
}
export interface Flow { nodes: FlowNode[]; links: FlowLink[]; totals: FlowTotals; netted: number; balanced: boolean }

export interface Account {
  id: number; name: string; institution: string; type: string; last4: string | null;
  balance: number | null; balanceDate: ISODate | null; lastTransaction: ISODate | null; transactions: number; statements: number;
}
export interface LedgerRow {
  id: number; account_id: number; date: ISODate; time: string | null; description: string; amount: number;
  merchant: string; merchant_key: string; category: string | null; category_source: 'split' | 'once' | 'remembered' | 'rule' | 'none'; note: string;
  instalment_no: number | null; instalment_of: number | null;
  /** 1 when the parts carry the categories; `category` is then null. */
  split: number;
  /** 1 when typed by the user. `cash_from` is the withdrawal this cash came from. */
  entered: number; cash_from: number | null;
  transfer_id: number | null; transfer_status: string | null; transfer_kind: string | null; transfer_out: number | null; transfer_in: number | null;
}

export interface Recurring {
  key: string; name: string; direction: 'in' | 'out'; category: string | null;
  cadence: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  amount: number; yearly: number; count: number; first: ISODate; last: ISODate; next: ISODate;
  active: boolean;
  /** Last price change, and the first charge at the new price. */
  change: number; changed: ISODate | null;
  verdict: 'yes' | 'no' | null; steady: boolean;
}

export interface DebtInput { id: number; name: string; balance: number; rateBp: number; ratePeriod: 'month' | 'year'; minBp: number; minAmount: number }
export interface DebtPlan {
  strategy: 'minimum' | 'avalanche' | 'snowball';
  months: number | null; interest: number; paid: number;
  payoff: { id: number; month: number | null }[];
  /** Total still owed at the end of each month, starting with today. */
  series: number[];
}

export interface Planned { id: number; name: string; amount: number; cadence: 'once' | 'weekly' | 'monthly' | 'yearly'; next_date: ISODate }
export interface ForecastEvent { date: ISODate; name: string; amount: number; kind: 'recurring' | 'planned' | 'instalment' | 'card' }
export interface Forecast {
  start: ISODate; startBalance: number;
  days: { date: ISODate; known: number; expected: number }[];
  events: ForecastEvent[];
  dailySpend: number; basisFrom: ISODate; basisDays: number;
  lowest: { date: ISODate; balance: number }; below: ISODate | null;
  accounts: string[]; unknownAccounts: string[];
}


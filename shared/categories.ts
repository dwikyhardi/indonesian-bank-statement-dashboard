export type CategoryKind = 'income' | 'expense' | 'debt' | 'savings' | 'fees';
export interface Category { id: string; name: string; kind: CategoryKind }
/** A category as stored: the user can rename any, add own ones and hide them from the lists to choose from. */
export interface StoredCategory extends Category { own: boolean; hidden: boolean }

export const CATEGORIES: Category[] = [
  { id: 'salary', name: 'Salary', kind: 'income' },
  { id: 'other_income', name: 'Other income', kind: 'income' },
  { id: 'interest', name: 'Interest & cashback', kind: 'income' },
  { id: 'groceries', name: 'Groceries', kind: 'expense' },
  { id: 'food', name: 'Food & drink', kind: 'expense' },
  { id: 'transport', name: 'Transport & fuel', kind: 'expense' },
  { id: 'shopping', name: 'Shopping', kind: 'expense' },
  { id: 'housing', name: 'Home & rent', kind: 'expense' },
  { id: 'utilities', name: 'Electricity & water', kind: 'expense' },
  { id: 'phone', name: 'Phone & internet', kind: 'expense' },
  { id: 'health', name: 'Health', kind: 'expense' },
  { id: 'care', name: 'Personal care', kind: 'expense' },
  { id: 'education', name: 'Education', kind: 'expense' },
  { id: 'entertainment', name: 'Entertainment', kind: 'expense' },
  { id: 'subscriptions', name: 'Digital subscriptions', kind: 'expense' },
  { id: 'travel', name: 'Travel', kind: 'expense' },
  { id: 'family', name: 'Family & giving', kind: 'expense' },
  { id: 'insurance', name: 'Insurance', kind: 'expense' },
  { id: 'taxes', name: 'Taxes & government', kind: 'expense' },
  { id: 'cash', name: 'Cash withdrawals', kind: 'expense' },
  { id: 'other', name: 'Other spending', kind: 'expense' },
  { id: 'loan', name: 'Loan payments', kind: 'debt' },
  { id: 'investing', name: 'Savings & investments', kind: 'savings' },
  { id: 'bank_fees', name: 'Bank & card fees', kind: 'fees' },
  { id: 'card_interest', name: 'Interest & late charges', kind: 'fees' },
];
/** The built-in ones, as the rules in `server/logic/merchants.ts` know them. Names shown come from the database. */
export const CATEGORY = new Map(CATEGORIES.map((c) => [c.id, c]));

/** A regular payment in one of these is listed as a subscription, any other as a bill. */
export const SUBSCRIPTION: ReadonlySet<string> = new Set(['subscriptions', 'entertainment', 'care', 'shopping']);

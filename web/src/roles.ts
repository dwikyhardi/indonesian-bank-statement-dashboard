// Account types, and what each column of an unknown statement means (which survives moving borders).
import type { Mapping } from '../../server/import/types.ts';

export const ACCOUNT_TYPES = [['bank', 'Bank account'], ['savings', 'Savings'], ['ewallet', 'E-wallet'], ['cash', 'Cash'], ['credit', 'Credit card'], ['loan', 'Loan'], ['investment', 'Investment'], ['asset', 'Other asset']] as const;

export const ROLES = [
  ['skip', 'Not used'], ['date', 'Date'], ['description', 'Description'], ['amount', 'Amount'], ['debit', 'Money out'], ['credit', 'Money in'], ['type', 'DB/CR mark'], ['balance', 'Balance'],
] as const;
export type Role = (typeof ROLES)[number][0];

export function rolesOf(c: Mapping['columns'], count: number): Role[] {
  return Array.from({ length: count }, (_, i) =>
    c.date === i ? 'date' : c.description.includes(i) ? 'description' : (['amount', 'debit', 'credit', 'type', 'balance'] as const).find((r) => c[r] === i) ?? 'skip');
}

/** The date is -1 while no column has that role; see `complete`. */
export function columnsOf(roles: Role[]): Mapping['columns'] {
  const at = (r: Role) => (roles.includes(r) ? roles.indexOf(r) : undefined);
  return { date: at('date') ?? -1, description: roles.flatMap((r, i) => (r === 'description' ? [i] : [])), amount: at('amount'), debit: at('debit'), credit: at('credit'), type: at('type'), balance: at('balance') };
}
export const complete = (c: Mapping['columns']) => c.date >= 0 && c.description.length > 0 && (c.amount !== undefined || c.debit !== undefined || c.credit !== undefined);

/** Every role but the description fits one column; one amount column and a debit/credit pair exclude each other. */
export function setRole(roles: Role[], i: number, role: Role): Role[] {
  const gone: Role[] = role === 'skip' || role === 'description' ? [] : role === 'amount' ? ['amount', 'debit', 'credit'] : role === 'debit' || role === 'credit' ? [role, 'amount', 'type'] : [role];
  return roles.map((r, k) => (k === i ? role : gone.includes(r) ? 'skip' : r));
}

export interface Cut { edges: number[]; roles: Role[] }
/** A new border at x. The left part keeps the role of the column it cuts. */
export function addEdge({ edges, roles }: Cut, x: number): Cut {
  const k = edges.findIndex((e, i) => x > e && x < (edges[i + 1] ?? 0));
  if (k < 0 || x - edges[k]! < 4 || edges[k + 1]! - x < 4) return { edges, roles };
  return { edges: edges.toSpliced(k + 1, 0, x), roles: roles.toSpliced(k + 1, 0, 'skip') };
}
/** Joins the columns on both sides of border k. */
export function removeEdge({ edges, roles }: Cut, k: number): Cut {
  if (k <= 0 || k >= edges.length - 1 || edges.length <= 3) return { edges, roles };
  const kept = roles[k - 1] === 'skip' ? roles[k]! : roles[k - 1]!;
  return { edges: edges.toSpliced(k, 1), roles: roles.toSpliced(k - 1, 2, kept) };
}
/** Moves border k, never past its neighbours. */
export const moveEdge = (edges: number[], k: number, x: number) => edges.with(k, Math.round(Math.min(edges[k + 1]! - 4, Math.max(edges[k - 1]! + 4, x))));

import { addDays, addMonths, monthEnd, type ISODate } from '../../shared/dates.ts';
import type { Account, NetWorth } from '../../shared/api.ts';
import { all, COVERS_TO, provisional, WAITING, type Db } from '../db.ts';

/** `stated`: printed by a statement, not typed by the user. */
interface Known { date: ISODate; balance: number; stated: boolean }

/** Balances we know for certain: what statements printed and what the user typed. */
export function knownBalances(db: Db): Map<number, Known[]> {
  const rows = all<{ account_id: number; date: string; balance: number; rank: number }>(db,
    `SELECT account_id, ${COVERS_TO} AS date, closing AS balance, 1 AS rank FROM imports i WHERE closing IS NOT NULL AND period_end IS NOT NULL
     UNION ALL SELECT account_id, date(period_start, '-1 day'), opening, 0 FROM imports WHERE opening IS NOT NULL AND period_start IS NOT NULL
     UNION ALL SELECT account_id, date, balance, 2 FROM balances ORDER BY account_id, date, rank`);
  const out = new Map<number, Known[]>();
  for (const r of rows) {
    const list = out.get(r.account_id) ?? [];
    if (list.at(-1)?.date === r.date) list.pop();
    list.push({ date: r.date, balance: r.balance, stated: r.rank < 2 });
    out.set(r.account_id, list);
  }
  return out;
}

/** `typed` counts the entries in the balance that no statement shows yet. */
export interface BalanceAt { balance: number; carriedBack: boolean; typed: number }

/** Balance of each account at the end of `dates`, from the nearest known balance before it. */
export function balancesAt(db: Db, dates: ISODate[]): Map<number, (BalanceAt | null)[]> {
  const known = knownBalances(db);
  const out = new Map<number, (BalanceAt | null)[]>();
  // An entry that waits for the next statement is spent already, but not in the balance the last one printed.
  const move = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS s, COALESCE(SUM(${provisional()}), 0) AS typed FROM transactions t WHERE account_id = ? AND date <= ? AND (date > ? OR (? AND ${WAITING}))`);
  for (const { id } of all<{ id: number }>(db, 'SELECT id FROM accounts')) {
    const list = known.get(id) ?? [];
    out.set(id, dates.map((d) => {
      const before = list.findLast((k) => k.date <= d);
      if (before) {
        const { s, typed } = move.get(id, d, before.date, before.stated ? 1 : 0) as { s: number; typed: number };
        return { balance: before.balance + s, carriedBack: false, typed };
      }
      return list[0] ? { balance: list[0].balance, carriedBack: true, typed: 0 } : null;
    }));
  }
  return out;
}

export function listAccounts(db: Db): Account[] {
  const far = '2099-12-31';
  const now = balancesAt(db, [far]);
  const known = knownBalances(db);
  return all<Omit<Account, 'balance' | 'balanceDate' | 'typed'> & { settled: string | null }>(db,
    `SELECT a.id, a.name, a.institution, a.type, a.last4, (SELECT MAX(date) FROM transactions WHERE account_id = a.id) AS lastTransaction,
       (SELECT MAX(date) FROM transactions t WHERE account_id = a.id AND NOT ${provisional()}) AS settled,
       (SELECT COUNT(*) FROM transactions WHERE account_id = a.id) AS transactions, (SELECT COUNT(*) FROM imports WHERE account_id = a.id) AS statements
     FROM accounts a ORDER BY CASE a.type WHEN 'bank' THEN 0 WHEN 'savings' THEN 1 WHEN 'ewallet' THEN 2 WHEN 'cash' THEN 3 WHEN 'credit' THEN 4 WHEN 'loan' THEN 5 ELSE 6 END, a.name`)
    .map(({ settled, ...a }) => {
      const stated = known.get(a.id)?.at(-1)?.date ?? null;
      const balanceDate = stated && settled && settled > stated ? settled : stated;
      const at = now.get(a.id)?.[0];
      return { ...a, balance: at?.balance ?? null, balanceDate, typed: at?.typed ?? 0 };
    });
}

export function netWorth(db: Db, until: ISODate, count = 12): NetWorth {
  const accounts = listAccounts(db);
  const first = [...knownBalances(db).values()].map((l) => l[0]!.date).sort()[0];
  let dates = Array.from({ length: count }, (_, i) => monthEnd(addMonths(`${until.slice(0, 7)}-01`, i - count + 1)));
  // The newest month may still be running, so it ends with the data.
  dates = dates.map((d) => (d > until ? until : d)).filter((d) => !first || d >= first);
  const at = balancesAt(db, dates);
  let last: number | null = null;
  const months = dates.map((date, i) => {
    let assets = 0, debts = 0;
    for (const a of accounts) {
      const b = at.get(a.id)?.[i]?.balance ?? 0;
      if (b >= 0) assets += b;
      else debts += b;
    }
    const net = assets + debts, change = last === null ? null : net - last;
    last = net;
    return { date, assets, debts, net, change };
  });
  return {
    months,
    carriedBack: accounts.filter((a) => at.get(a.id)?.some((b) => b?.carriedBack)).map((a) => a.name),
    unknown: accounts.filter((a) => a.balance === null).map((a) => a.name),
  };
}

export const dayBefore = (d: ISODate) => addDays(d, -1);

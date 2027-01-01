import { mulDiv } from '../../shared/money.ts';
import type { DebtInput, DebtPlan, DebtsReply } from '../../shared/api.ts';

const LIMIT = 600;
export const minimum = (d: DebtInput) => Math.max(mulDiv(d.balance, d.minBp, 10_000), d.minAmount);

/**
 * Month by month: interest is added, every debt gets its minimum, and what is left of the monthly
 * budget goes to one debt first. The budget stays level, so a paid-off debt's minimum rolls on.
 * With "minimum" there is no budget: each month pays what the bank asks for the balance of that month.
 */
export function simulate(debts: DebtInput[], extra: number, strategy: DebtPlan['strategy']): DebtPlan {
  const left = debts.filter((d) => d.balance > 0).map((d) => ({ ...d, left: d.balance }));
  const interestOf = (d: DebtInput, balance: number) => mulDiv(balance, d.rateBp, d.ratePeriod === 'year' ? 120_000 : 10_000);
  const budget = left.reduce((t, d) => t + minimum(d), 0) + extra;
  const monthlyRate = (d: DebtInput) => (d.ratePeriod === 'year' ? d.rateBp : d.rateBp * 12);
  const order = [...left].sort((a, b) => (strategy === 'snowball' ? a.balance - b.balance || monthlyRate(b) - monthlyRate(a) : monthlyRate(b) - monthlyRate(a) || a.balance - b.balance));
  const payoff = new Map<number, number>();
  const series = [left.reduce((t, d) => t + d.left, 0)];
  let interest = 0, paid = 0, month = 0;
  while (month < LIMIT && left.some((d) => d.left > 0)) {
    month++;
    const due = left.map((d) => minimum(strategy === 'minimum' ? { ...d, balance: d.left } : d));
    for (const d of left) {
      const i = interestOf(d, d.left);
      d.left += i;
      interest += i;
    }
    let money = strategy === 'minimum' ? due.reduce((t, m) => t + m, 0) : budget;
    const pay = (d: (typeof left)[number], amount: number) => {
      const p = Math.min(d.left, amount, money);
      d.left -= p;
      money -= p;
      paid += p;
      if (d.left === 0 && !payoff.has(d.id)) payoff.set(d.id, month);
    };
    left.forEach((d, i) => pay(d, due[i]!));
    if (strategy !== 'minimum') for (const d of order) pay(d, money);
    series.push(left.reduce((t, d) => t + d.left, 0));
    // Payments that never outrun the interest would go on for ever.
    if (series.at(-1)! >= series.at(-2)! && month > 1) break;
  }
  const cleared = left.every((d) => d.left === 0);
  return { strategy, months: cleared ? month : null, interest, paid, payoff: debts.map((d) => ({ id: d.id, month: payoff.get(d.id) ?? (d.balance > 0 ? null : 0) })), series };
}

/** The three plans side by side. */
export function comparePlans(debts: DebtInput[], extra: number): DebtsReply['plans'] {
  const least = simulate(debts, extra, 'minimum');
  return [least, simulate(debts, extra, 'avalanche'), simulate(debts, extra, 'snowball')]
    .map((p) => ({ ...p, saved: p.months === null || least.months === null ? null : least.interest - p.interest }));
}

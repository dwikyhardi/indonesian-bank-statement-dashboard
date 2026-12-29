// The pages Income and Expenses: what came in or went out, and every transaction behind it.
import type { CSSProperties, ReactNode } from 'react';
import type { Flow, LedgerRow, Trends } from '../../../shared/api.ts';
import { formatDate } from '../../../shared/dates.ts';
import { formatIDR } from '../money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { AddEntry } from '../entry.tsx';
import { Ledger, type Sums } from '../ledger.tsx';
import { usually } from '../lines.tsx';
import { Filters, Notice, PageHead, periodName } from '../ui.tsx';
import './in-out.css';

const many = (n: number, one: string) => `${n.toLocaleString('id-ID')} ${one}${n === 1 ? '' : 's'}`;

export default function InOut({ direction }: { direction: 'in' | 'out' }) {
  const { state } = useApp();
  if (!state.n) return <Welcome><AddEntry direction={direction} /></Welcome>;
  return (
    <>
      <PageHead title={direction === 'in' ? 'Income' : 'Expenses'} help={HELP}><AddEntry direction={direction} /></PageHead>
      <Filters />
      {direction === 'in' ? <Earned /> : <Paid />}
      <Ledger direction={direction} />
    </>
  );
}

const HELP = (
  <>
    <h3>What is listed</h3>
    <p>Expenses has all money that went out, and Income all money that came in. Transfers between your own accounts are on neither page. They are under Transactions.</p>
    <h3>Why the list and the amounts above it can differ</h3>
    <p>A refund is money in, so it is listed under Income. It is not income: it is taken off the spending it belongs to. Loan payments and money you set aside are listed under Expenses, but they are not spending.</p>
    <h3>Sorting a transaction</h3>
    <p>Choose a category in its row. It counts for every transaction of that merchant, past and future, unless you choose Only this one in the message that follows.</p>
    <p>The button with two arrows says that it is your own transfer. On a narrow screen, Own transfer is the first choice in the list of categories. The transaction then leaves this page. Undo is in the message, and later under Transactions.</p>
    <h3>Average a month</h3>
    <p>It is taken from the full months of the last 12, the same as under Trends. A month your statements cover only in part is left out.</p>
  </>
);

function Tile({ name, value, about, note }: { name: string; value: string | null; /** Shorter text next to the name. */ about?: string; note?: ReactNode }) {
  return <section className="card tile" aria-label={name}><span>{name}{about && <small>{about}</small>}</span><b style={{ '--n': value?.length ?? 1 } as CSSProperties}>{value ?? '–'}</b><small>{note}</small></section>;
}
const useAverage = () => {
  const { accounts } = useApp();
  return useDb<Trends>(`trends?${accounts.length ? `accounts=${accounts.join(',')}` : ''}`);
};
const Average = ({ trends, of }: { trends: Trends | null; of: 'all' | 'income' }) => {
  const v = trends?.[of].average ?? null;
  return <Tile name="Average a month" value={v === null ? null : usually(v)} note={trends && (trends.full ? many(trends.full, 'full month') : 'No full month yet')} />;
};
const Fault = ({ of }: { of: { error: string | null }[] }) => of.find((x) => x.error) ? <Notice tone="bad">{of.find((x) => x.error)!.error}</Notice> : null;

function Paid() {
  const { filter, period } = useApp();
  const paid = useDb<Sums & { rows: LedgerRow[]; total: number }>(`transactions?${filter}&direction=out&limit=1`), flow = useDb<Flow>(`flow?${filter}`), trends = useAverage();
  const t = flow.data?.totals;
  const apart = t && [t.debt > 0 && `${formatIDR(t.debt)} loan payments`, t.invested > 0 && `${formatIDR(t.invested)} set aside`].filter(Boolean).join(' and ');
  return (
    <>
      <Fault of={[paid, flow, trends]} />
      <div className="io-tiles">
        <Tile name="Total paid" about={periodName(period)} value={paid.data && formatIDR(paid.data.moneyOut)} note={paid.data && many(paid.data.total, 'transaction')} />
        <Tile name="Your spending" value={t ? formatIDR(t.spent) : null} note={t && (apart ? `After refunds, without ${apart}` : 'After refunds')} />
        <Average trends={trends.data} of="all" />
      </div>
    </>
  );
}

function Earned() {
  const { filter, period, state, accounts } = useApp();
  const last = state.last!, start = `${last.slice(0, 4)}-01-01`;
  const flow = useDb<Flow>(`flow?${filter}`), trends = useAverage(), year = useDb<Flow>(`flow?from=${start}&to=${last}${accounts.length ? `&accounts=${accounts.join(',')}` : ''}`);
  const t = flow.data?.totals;
  return (
    <>
      <Fault of={[flow, trends, year]} />
      <div className="io-tiles">
        <Tile name="Earned" about={periodName(period)} value={t ? formatIDR(t.income) : null} note="Without refunds and own transfers" />
        <Average trends={trends.data} of="income" />
        <Tile name={`In ${last.slice(0, 4)}`} value={year.data && formatIDR(year.data.totals.income)} note={`${formatDate(state.first! > start ? state.first! : start)} to ${formatDate(last)}`} />
      </div>
    </>
  );
}

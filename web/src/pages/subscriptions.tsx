import type { ReactNode } from 'react';
import type { Recurring } from '../../../shared/api.ts';
import { formatDate } from '../../../shared/dates.ts';
import { formatIDR, mulDiv, sum } from '../../../shared/money.ts';
import { go, useApp, useDb, Welcome } from '../app.tsx';
import { Count, ListEnd, useShown } from '../list.tsx';
import { Button, Card, Empty, Money, Notice, PageHead, Spinner, Stale, Stat, Tabs } from '../ui.tsx';
import './plans.css';

interface Instalment { id: number; name: string; account: string; no: number; of: number; left: number; monthly: number; remaining: number; next: string }

const SUBSCRIPTION = new Set(['subscriptions', 'entertainment', 'care', 'shopping']);
const EVERY = { weekly: 'every week', monthly: 'every month', quarterly: 'every 3 months', yearly: 'every year' };
const PER = { weekly: 'a week', monthly: 'a month', quarterly: 'per 3 months', yearly: 'a year' };
const perMonth = (list: Recurring[]) => mulDiv(sum(list.map((r) => r.yearly)), 1, 12);

export default function Subscriptions() {
  const { state } = useApp();
  const { data, error, loading } = useDb<{ list: Recurring[]; instalments: Instalment[] }>('recurring');
  if (!state.n) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const kept = data.list.filter((r) => r.verdict !== 'no');
  const out = kept.filter((r) => r.direction === 'out');
  const running = out.filter((r) => r.active);
  const subscriptions = running.filter((r) => SUBSCRIPTION.has(r.category ?? ''));
  const bills = running.filter((r) => !SUBSCRIPTION.has(r.category ?? ''));
  const stopped = out.filter((r) => !r.active);
  const income = kept.filter((r) => r.direction === 'in' && r.active);
  const refused = data.list.filter((r) => r.verdict === 'no');
  const raisedBills = bills.filter((r) => r.change > 0).length;
  return (
    <Stale when={loading}>
      <div className="page-stack">
        <PageHead title="Subscriptions" sub="Payments that come back at a steady pace, found by rules on this computer." help={(
          <>
            <h3>How these are found</h3>
            <ul>
              <li>The same merchant at a pace of about a week, a month, three months or a year: at least four weekly, three monthly or quarterly, or two yearly charges.</li>
              <li>Most charges must be close to each other in amount. Groceries and rides come back too, but not at a steady pace, so they are left out.</li>
              <li>The category decides the list: subscriptions, entertainment, shopping and personal care are shown as subscriptions, the rest as bills. Change the category of a payment under Transactions to move it.</li>
              <li>“Stopped” means the next charge is overdue in that account’s latest statement. The next date is an estimate from past charges.</li>
              <li>What you mark here is remembered, also for future imports. It counts for everything from that merchant.</li>
            </ul>
          </>
        )} />
        <Tabs label="Kinds of payments" tabs={[
          { id: 'subscriptions', name: 'Subscriptions', count: subscriptions.length }, { id: 'bills', name: 'Bills', count: bills.length }, { id: 'instalments', name: 'Instalments', count: data.instalments.length },
          { id: 'income', name: 'Income', count: income.length }, { id: 'stopped', name: 'Stopped', count: stopped.length },
          { id: 'refused', name: 'Not recurring', count: refused.length },
        ]}>
          {(tab) => tab === 'subscriptions' ? (
            <>
              {raisedBills > 0 && <Notice tone="warn" action={<Button onClick={() => go('subscriptions?tab=bills')}>Show</Button>}>{raisedBills === 1 ? 'One regular bill' : `${raisedBills} regular bills`} went up.</Notice>}
              <Running items={subscriptions} label="Subscriptions a month" sub="Services you can cancel." empty="No running subscriptions found." />
            </>
          )
            : tab === 'bills' ? <Running items={bills} label="Regular bills a month" sub="Rent, loans, utilities, savings plans and other payments with a steady pace." empty="No regular bills found." />
            : tab === 'instalments' ? (
              <>
                {data.instalments.length > 0 && <Card><div className="stats"><Stat big label="Instalments a month" value={formatIDR(sum(data.instalments.map((i) => i.monthly)))} note={`${formatIDR(sum(data.instalments.map((i) => i.remaining)))} still to pay`} /></div></Card>}
                <List items={data.instalments} one="instalment" sub="These end on their own, so they are not subscriptions." empty="No running instalments found.">
                  {(i) => (
                    <li key={i.id}>
                      <span className="what"><b>{i.name}</b><small>{i.account} · {i.no} of {i.of} paid · next around {formatDate(i.next)}</small></span>
                      <span className="cost"><Money value={i.monthly} strong /><small>{i.left} left, {formatIDR(i.remaining)}</small></span>
                    </li>
                  )}
                </List>
              </>
            )
            : tab === 'income' ? <List items={income} sub="Used by the forecast." empty="No regular income found.">{payment}</List>
            : tab === 'stopped' ? <List items={stopped} sub="The next charge is overdue in the account’s latest statement." empty="No stopped payments found.">{payment}</List>
            : <List items={refused} sub="Marked by you." empty="You have not marked any payment as not recurring.">{payment}</List>}
        </Tabs>
      </div>
    </Stale>
  );
}

/** Payments that go on until someone cancels them: what they cost, the largest price rises, and the list. */
function Running({ items, label, sub, empty }: { items: Recurring[]; label: string; sub: string; empty: string }) {
  const raised = items.filter((r) => r.change > 0).map((r) => ({ r, more: mulDiv(r.yearly, r.change, r.amount) })).sort((a, b) => b.more - a.more);
  return (
    <>
      {items.length > 0 && <Card><div className="stats"><Stat big label={label} value={formatIDR(perMonth(items))} note={`${formatIDR(sum(items.map((r) => r.yearly)))} a year`} /></div></Card>}
      {raised.slice(0, 3).map(({ r, more }) => <Notice key={`${r.key}${r.first}${r.amount}`} tone="warn">{r.name} went up by {formatIDR(r.change)} {PER[r.cadence]}. That is {formatIDR(more)} more a year.</Notice>)}
      {raised.length > 3 && <Notice tone="warn">{raised.length - 3} more went up. They are marked in the list.</Notice>}
      <List items={items} sub={sub} empty={empty}>{payment}</List>
    </>
  );
}

function List<T>({ items, sub, one = 'payment', empty, children }: { items: T[]; sub: string; one?: string; empty: string; children: (item: T) => ReactNode }) {
  const { rows, end } = useShown(items);
  if (!items.length) return <Card><Empty>{empty}</Empty></Card>;
  return <Card sub={sub} aside={<Count shown={rows.length} total={items.length} one={one} />}><ul className="lined">{rows.map(children)}</ul><ListEnd {...end} /></Card>;
}

const payment = (r: Recurring) => <Payment key={`${r.key}${r.direction}${r.first}${r.amount}`} r={r} />;
function Payment({ r }: { r: Recurring }) {
  const { send, toast } = useApp();
  const mark = (verdict: 'yes' | 'no' | null, text: string) => send('recurring/mark', { key: r.key, direction: r.direction, verdict }).then(() => toast(text), () => {});
  return (
    <li>
      <span className="what">
        <b>{r.name}</b>
        <small>{r.active ? `${EVERY[r.cadence]}${r.steady ? '' : ', amount varies'}, next around ${formatDate(r.next)}` : `last charge ${formatDate(r.last)}, ${r.count} in all`}</small>
        {r.change !== 0 && r.changed && <span className={r.change > 0 && r.direction === 'out' ? 'tag warn' : 'tag'}>{r.change > 0 ? 'Went up' : 'Went down'} by {formatIDR(Math.abs(r.change))} on {formatDate(r.changed)}</span>}
      </span>
      <span className="cost"><Money value={r.amount} strong />{r.cadence !== 'yearly' && <small>{formatIDR(r.yearly)} a year</small>}</span>
      <span className="acts">
        {r.verdict === null ? (
          <>
            <Button kind="ghost" small icon="check" onClick={() => mark('yes', `${r.name} confirmed`)}>Confirm</Button>
            <Button kind="ghost" small icon="close" onClick={() => mark('no', `${r.name} will not be listed again`)}>Not recurring</Button>
          </>
        ) : (
          <><span className="tag good">{r.verdict === 'yes' ? 'Confirmed by you' : 'Not recurring'}</span><Button kind="ghost" small onClick={() => mark(null, 'Undone')}>Undo</Button></>
        )}
      </span>
    </li>
  );
}

import type { Recurring } from '../../../shared/api.ts';
import { formatDate } from '../../../shared/dates.ts';
import { formatIDR, mulDiv, sum } from '../../../shared/money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { Button, Card, Empty, Money, Notice, PageHead, Spinner, Stale, Stat } from '../ui.tsx';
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
  const raised = running.filter((r) => r.change > 0);
  return (
    <Stale when={loading}>
      <div className="page-stack">
        <PageHead title="Subscriptions" sub="Payments that come back at a steady pace, found by rules on this computer." />
        <Card>
          <div className="stats">
            <Stat big label="Subscriptions a month" value={formatIDR(perMonth(subscriptions))} note={`${formatIDR(sum(subscriptions.map((r) => r.yearly)))} a year`} />
            <Stat label="Regular bills a month" value={formatIDR(perMonth(bills))} note={`${formatIDR(sum(bills.map((r) => r.yearly)))} a year`} />
            <Stat label="Instalments a month" value={formatIDR(sum(data.instalments.map((i) => i.monthly)))} note={`${formatIDR(sum(data.instalments.map((i) => i.remaining)))} still to pay`} />
          </div>
        </Card>
        {raised.map((r) => <Notice key={`${r.key}${r.first}${r.amount}`} tone="warn">{r.name} went up by {formatIDR(r.change)} {PER[r.cadence]}. That is {formatIDR(mulDiv(r.yearly, r.change, r.amount))} more a year.</Notice>)}
        <div className="grid-2">
          <div className="page-stack">
            <Card title="Subscriptions" sub="Services you can cancel.">
              {subscriptions.length ? <List items={subscriptions} /> : <Empty>No running subscriptions found.</Empty>}
              {stopped.length > 0 && <details className="quiet-list"><summary>Stopped ({stopped.length})</summary><List items={stopped} /></details>}
              {refused.length > 0 && <details className="quiet-list"><summary>Marked as not recurring ({refused.length})</summary><List items={refused} /></details>}
            </Card>
            {data.instalments.length > 0 && (
              <Card title="Instalments" sub="These end on their own, so they are not subscriptions.">
                <ul className="lined">
                  {data.instalments.map((i) => (
                    <li key={i.id}>
                      <span className="what"><b>{i.name}</b><small>{i.account} · {i.no} of {i.of} paid · next around {formatDate(i.next)}</small></span>
                      <span className="cost"><Money value={i.monthly} strong /><small>{i.left} left, {formatIDR(i.remaining)}</small></span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {income.length > 0 && <Card title="Regular income" sub="Used by the forecast."><List items={income} /></Card>}
          </div>
          <Card title="Regular bills" sub="Rent, loans, utilities, savings plans and other payments with a steady pace.">
            {bills.length ? <List items={bills} /> : <Empty>No regular bills found.</Empty>}
          </Card>
        </div>
        <Card title="How these are found" className="assume">
          <ul>
            <li>The same merchant at a pace of about a week, a month, three months or a year: at least four weekly, three monthly or quarterly, or two yearly charges.</li>
            <li>Most charges must be close to each other in amount. Groceries and rides come back too, but not at a steady pace, so they are left out.</li>
            <li>The category decides the list: subscriptions, entertainment, shopping and personal care are shown as subscriptions, the rest as bills. Change the category of a payment under Transactions to move it.</li>
            <li>“Stopped” means the next charge is overdue in that account’s latest statement. The next date is an estimate from past charges.</li>
            <li>What you mark here is remembered, also for future imports. It counts for everything from that merchant.</li>
          </ul>
        </Card>
      </div>
    </Stale>
  );
}

function List({ items }: { items: Recurring[] }) {
  const { send, toast } = useApp();
  const mark = (r: Recurring, verdict: 'yes' | 'no' | null, text: string) => send('recurring/mark', { key: r.key, direction: r.direction, verdict }).then(() => toast(text), () => {});
  return (
    <ul className="lined">
      {items.map((r) => (
        <li key={`${r.key}${r.direction}${r.first}${r.amount}`}>
          <span className="what">
            <b>{r.name}</b>
            <small>{r.active ? `${EVERY[r.cadence]}${r.steady ? '' : ', amount varies'}, next around ${formatDate(r.next)}` : `last charge ${formatDate(r.last)}, ${r.count} in all`}</small>
            {r.change !== 0 && r.changed && <span className={r.change > 0 && r.direction === 'out' ? 'tag warn' : 'tag'}>{r.change > 0 ? 'Went up' : 'Went down'} by {formatIDR(Math.abs(r.change))} on {formatDate(r.changed)}</span>}
          </span>
          <span className="cost"><Money value={r.amount} strong />{r.cadence !== 'yearly' && <small>{formatIDR(r.yearly)} a year</small>}</span>
          <span className="acts">
            {r.verdict === null ? (
              <>
                <Button kind="ghost" icon="check" onClick={() => mark(r, 'yes', `${r.name} confirmed`)}>Confirm</Button>
                <Button kind="ghost" icon="close" onClick={() => mark(r, 'no', `${r.name} will not be listed again`)}>Not recurring</Button>
              </>
            ) : (
              <><span className="tag good">{r.verdict === 'yes' ? 'Confirmed by you' : 'Not recurring'}</span><Button kind="ghost" onClick={() => mark(r, null, 'Undone')}>Undo</Button></>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

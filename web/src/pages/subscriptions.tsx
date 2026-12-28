import { useState, type ReactNode } from 'react';
import type { RecurringReply } from '../../../shared/api.ts';
import { addDays, diffDays, formatDate } from '../../../shared/dates.ts';
import { mulDiv } from '../../../shared/money.ts';
import { go, useApp, useDb, Welcome } from '../app.tsx';
import { Count, ListEnd, useShown } from '../list.tsx';
import { Mark } from '../marks.tsx';
import { formatIDR } from '../money.ts';
import { Bar, BigMoney, Button, Card, Empty, IconButton, Money, Notice, PageHead, Spinner, Stale, Tabs } from '../ui.tsx';
import './plans.css';

type Payment = RecurringReply['list'][number];
type Instalment = RecurringReply['instalments'][number];
interface Charge { name: string; category: string | null; amount: number; coming: string[] }

const EVERY = { weekly: 'every week', monthly: 'every month', quarterly: 'every 3 months', yearly: 'every year' };
const PER = { weekly: 'a week', monthly: 'a month', quarterly: 'per 3 months', yearly: 'a year' };

export default function Subscriptions() {
  const { state } = useApp();
  const { data, error, loading } = useDb<RecurringReply>('recurring');
  if (!state.n) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const { totals, window, instalments } = data;
  const of = (group: Payment['group']) => data.list.filter((r) => r.group === group);
  const [subscriptions, bills, income, stopped, refused] = [of('subscriptions'), of('bills'), of('income'), of('stopped'), of('refused')];
  const raisedBills = bills.filter((r) => r.change > 0).length;
  return (
    <Stale when={loading}>
      <div className="pl-stack">
        <PageHead title="Subscriptions" help={(
          <>
            <h3>How these are found</h3>
            <ul>
              <li>Rules on this computer look for payments that come back at a steady pace.</li>
              <li>The same merchant at a pace of about a week, a month, three months or a year: at least four weekly, three monthly or quarterly, or two yearly charges.</li>
              <li>When two accounts pay for the same thing, such as one subscription each, both are listed with their account. That takes one charge more than usual.</li>
              <li>Most charges must be close to each other in amount. Groceries and rides come back too, but not at a steady pace, so they are left out.</li>
              <li>The category decides the list: subscriptions, entertainment, shopping and personal care are shown as subscriptions, the rest as bills: rent, loans, utilities, savings plans and more. Change the category of a payment under Transactions to move it.</li>
              <li>“Stopped” means the next charge is overdue in that account’s latest statement. The next date is an estimate from past charges.</li>
              <li>The 30 days start today. When the latest statement is more than a week old, they start the day after it, because what was charged since then is not known yet.</li>
              <li>Instalments end on their own, so they are not subscriptions. Regular income is used by the forecast.</li>
              <li>A payment that is missing here, such as a new or yearly one: open it under Transactions and choose how often it repeats.</li>
              <li>What you mark here is remembered, also for future imports. It counts for everything from that merchant.</li>
            </ul>
          </>
        )} />
        <Tabs label="Kinds of payments" tabs={[
          { id: 'subscriptions', name: 'Subscriptions', count: subscriptions.length }, { id: 'bills', name: 'Bills', count: bills.length }, { id: 'instalments', name: 'Instalments', count: instalments.length },
          { id: 'income', name: 'Income', count: income.length }, { id: 'stopped', name: 'Stopped', count: stopped.length },
          { id: 'refused', name: 'Not recurring', count: refused.length },
        ]}>
          {(tab) => tab === 'subscriptions' ? (
            <>
              {subscriptions.length > 0 && <Cost label="Subscriptions a month" value={totals.subscriptions.month} note={<><b>{formatIDR(totals.subscriptions.year)}</b> a year</>} charges={subscriptions} window={window} />}
              <Raised items={subscriptions} />
              {raisedBills > 0 && <Notice tone="warn" action={<Button onClick={() => go('subscriptions?tab=bills')}>Show</Button>}>{raisedBills === 1 ? 'One regular bill' : `${raisedBills} regular bills`} went up.</Notice>}
              <List title="Services you can cancel" items={subscriptions} empty="No running subscriptions found.">{row}</List>
            </>
          )
            : tab === 'bills' ? (
              <>
                {bills.length > 0 && <Cost label="Regular bills a month" value={totals.bills.month} note={<><b>{formatIDR(totals.bills.year)}</b> a year</>} charges={bills} window={window} />}
                <Raised items={bills} />
                <List title="Regular bills" items={bills} empty="No regular bills found.">{row}</List>
              </>
            )
            : tab === 'instalments' ? (
              <>
                {instalments.length > 0 && <Cost label="Instalments a month" value={totals.instalments.month} note={<><b>{formatIDR(totals.instalments.remaining)}</b> still to pay</>} charges={instalments.map((i) => ({ ...i, amount: i.monthly }))} window={window} />}
                <List title="Running instalments" one="instalment" items={instalments} empty="No running instalments found.">{(i) => <InstalmentRow key={i.id} i={i} />}</List>
              </>
            )
            : tab === 'income' ? <List title="Regular income" items={income} empty="No regular income found.">{row}</List>
            : tab === 'stopped' ? <List title="Next charge is overdue" items={stopped} empty="No stopped payments found.">{row}</List>
            : <List title="Marked by you" items={refused} empty="You have not marked any payment as not recurring.">{row}</List>}
        </Tabs>
      </div>
    </Stale>
  );
}

/** What it costs, over the 30 days in which it is charged. Pointing at a day names its charges; otherwise it is the next one. */
function Cost({ label, value, note, charges, window }: { label: string; value: number; note: ReactNode; charges: Charge[]; window: RecurringReply['window'] }) {
  const { state } = useApp();
  const [hot, setHot] = useState<string | null>(null);
  const days = Array.from({ length: diffDays(window.to, window.from) + 1 }, (_, i) => {
    const date = addDays(window.from, i);
    return { date, on: charges.filter((c) => c.coming.includes(date)) };
  });
  const busy = days.filter((d) => d.on.length);
  const shown = busy.find((d) => d.date === hot) ?? busy.find((d) => d.date >= state.today) ?? busy[0];
  return (
    <section className="hero pl-hero" aria-label={label}>
      <div className="pl-cost-top">
        <div>
          <p>{label}</p>
          <BigMoney value={value} />
          <p className="pl-note">{note}</p>
        </div>
        {shown && (
          <div className="pl-next">
            <p>Around {formatDate(shown.date)}</p>
            <ul>{shown.on.slice(0, 3).map((c, i) => <li key={i}><Mark small name={c.name} category={c.category} /><b>{c.name}</b><span>{formatIDR(c.amount)}</span></li>)}</ul>
            {shown.on.length > 3 && <small>and {shown.on.length - 3} more</small>}
          </div>
        )}
      </div>
      <div className="pl-days">
        <p>{window.from === state.today ? 'Next 30 days' : `30 days after your latest statement, ${formatDate(window.from).slice(0, -5)} – ${formatDate(window.to)}`}{!busy.length && '. Nothing is expected in them.'}</p>
        <ol onPointerLeave={() => setHot(null)}>
          {days.map(({ date, on }, i) => {
            const [day, month] = formatDate(date).split(' ');
            return (
              <li key={date} className={`${on.length ? 'on' : ''}${on.length && date === shown?.date ? ' shown' : ''}${date === state.today ? ' today' : ''}`} tabIndex={on.length ? 0 : undefined} aria-label={on.length ? `Around ${formatDate(date)}: ${on.map((c) => `${c.name} ${formatIDR(c.amount)}`).join(', ')}` : undefined}
                onPointerEnter={() => setHot(date)} onClick={() => setHot(date)} onFocus={() => setHot(date)} onBlur={() => setHot(null)}>
                <span>{on.slice(0, on.length > 2 ? 1 : 2).map((c, n) => <Mark key={n} small name={c.name} category={c.category} />)}{on.length > 2 && <i>+{on.length - 1}</i>}</span>
                <small>{date === state.today ? 'Today' : day}{(i === 0 || day === '1') && <em>{month}</em>}</small>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/** The largest price rises. */
function Raised({ items }: { items: Payment[] }) {
  const raised = items.filter((r) => r.change > 0).map((r) => ({ r, more: mulDiv(r.yearly, r.change, r.amount) })).sort((a, b) => b.more - a.more);
  if (!raised.length) return null;
  return (
    <Notice tone="warn">
      {raised.slice(0, 3).map(({ r, more }) => <p key={`${r.key}${r.first}${r.amount}|${r.account_id}`}><b>{r.name}</b> went up by {formatIDR(r.change)} {PER[r.cadence]}. That is {formatIDR(more)} more a year.</p>)}
      {raised.length > 3 && <p>{raised.length - 3} more went up. They are marked in the list.</p>}
    </Notice>
  );
}

function List<T>({ title, items, one = 'payment', empty, children }: { title: string; items: T[]; one?: string; empty: string; children: (item: T) => ReactNode }) {
  const { rows, end } = useShown(items);
  if (!items.length) return <Card><Empty>{empty}</Empty></Card>;
  return <Card title={title} aside={<Count shown={rows.length} total={items.length} one={one} />}><ul className="pl-rows pl-payments">{rows.map(children)}</ul><ListEnd {...end} /></Card>;
}

/** Statements arrive late, so a date can be over while nobody knows yet if it was charged. */
const expected = (date: string, left: number) => `${left < 0 ? 'Expected' : 'Next'} around ${formatDate(date)}`;
const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

const row = (r: Payment) => <PaymentRow key={`${r.key}${r.direction}${r.first}${r.amount}|${r.account_id}`} r={r} />;
function PaymentRow({ r }: { r: Payment }) {
  const { state, send, toast } = useApp();
  const mark = (verdict: 'yes' | 'no' | null, text: string) => send('recurring/mark', { key: r.key, direction: r.direction, verdict }).then(() => toast(text), () => {});
  const left = diffDays(r.next, state.today);
  const yes = r.verdict !== null && r.verdict !== 'no';
  return (
    <li>
      <Mark name={r.name} category={r.category} />
      <span className="pl-what"><b>{r.name}</b><small>{state.categories.find((c) => c.id === r.category)?.name ?? 'Needs a category'}{state.accounts.length > 1 && ` · ${state.accounts.find((a) => a.id === r.account_id)?.name}`}</small></span>
      <span className="pl-when">
        <span>{r.active ? expected(r.next, left) : `Last charge ${formatDate(r.last)}`}</span>
        <small>{r.active ? [EVERY[r.cadence], !r.steady && 'amount varies', left >= 0 && inDays(left)].filter(Boolean).join(', ') : `${r.count} in all`}</small>
      </span>
      <span className="pl-price">{r.change !== 0 && r.changed && <span className={r.change > 0 && r.direction === 'out' ? 'tag warn' : 'tag'}>{r.change > 0 ? 'Up' : 'Down'} {formatIDR(Math.abs(r.change))} on {formatDate(r.changed)}</span>}</span>
      <span className="pl-cost"><Money value={r.amount} sign={r.direction === 'in'} strong />{r.cadence !== 'yearly' && <small>{formatIDR(r.yearly)} a year</small>}</span>
      <span className="pl-acts">
        {r.verdict === 'no' ? <Button kind="ghost" small onClick={() => mark(null, 'Undone')}>Undo</Button> : (
          <>
            <IconButton icon="check" label={yes ? `${r.name}: confirmed by you. Undo` : `Confirm ${r.name}`} aria-pressed={yes} onClick={() => (yes ? mark(null, 'Undone') : mark('yes', `${r.name} confirmed`))} />
            <IconButton icon="close" label={`${r.name} is not recurring`} onClick={() => mark('no', `${r.name} will not be listed again`)} />
          </>
        )}
      </span>
    </li>
  );
}

function InstalmentRow({ i }: { i: Instalment }) {
  const { state } = useApp();
  const left = diffDays(i.next, state.today);
  return (
    <li>
      <Mark name={i.name} category={i.category} />
      <span className="pl-what"><b>{i.name}</b><small>{i.account}</small></span>
      <span className="pl-when"><span>{expected(i.next, left)}</span><small>every month{left >= 0 && `, ${inDays(left)}`}</small></span>
      <span className="pl-price pl-part"><small>{i.no} of {i.of} paid</small><Bar value={i.no / i.of} /></span>
      <span className="pl-cost"><Money value={i.monthly} strong /><small>{i.left} left, {formatIDR(i.remaining)}</small></span>
    </li>
  );
}

import { useState, type FormEvent } from 'react';
import type { Forecast as ForecastData, ForecastEvent, Planned } from '../../../shared/api.ts';
import { addDays, diffDays, formatDate, formatMonth, monthStart } from '../../../shared/dates.ts';
import { mulDiv, parseInput } from '../../../shared/money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { about, Lines, usually } from '../lines.tsx';
import { Count, ListEnd, useShown } from '../list.tsx';
import { AccountMark, Mark } from '../marks.tsx';
import { formatIDR } from '../money.ts';
import { Bar, BigMoney, Button, Card, Dialog, Empty, Field, Icon, IconButton, Input, Money, MoneyInput, Notice, PageHead, Select, Spinner, Stale, Tabs } from '../ui.tsx';
import './plans.css';

const KIND = { planned: 'Added by you', instalment: 'Instalment', card: 'Middle of your last card payments' };
const CADENCE = { once: 'once', weekly: 'every week', monthly: 'every month', yearly: 'every year' };
const short = (date: string) => formatDate(date).slice(0, -5);

export default function Forecast() {
  const { state } = useApp();
  const { data, error, loading } = useDb<{ forecast: ForecastData | null; planned: Planned[] }>('forecast');
  const [adding, setAdding] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  if (!state.accounts.length) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const f = data.forecast;
  if (!f) return <><PageHead title="Forecast" /><Card><Empty>A forecast needs at least one bank, savings, wallet or cash account with a known balance. Import a statement that prints its closing balance, or enter a balance under Net worth.</Empty></Card></>;
  const behind = diffDays(state.today, f.start);
  const end = f.days.at(-1)!;
  const shown = f.days[at ?? -1] ?? end;
  // A plan is for the future, also when the statements are old; but it has to fall inside the forecast.
  const soon = state.today > f.start && state.today <= end.date ? state.today : addDays(f.start, 14);
  return (
    <Stale when={loading}>
      <div className="pl-stack">
        <PageHead title="Forecast" sub={`Cash in your accounts, ${formatDate(f.start)} to ${formatDate(end.date)}. An estimate, not financial advice.`} help={
          <>
            <h3>Assumptions</h3>
            <ul>
              <li>Accounts counted: {f.accounts.join(', ')}. Cards, loans and investments are not cash, so they are left out.</li>
              {f.unknownAccounts.length > 0 && <li>Not counted, because no balance is known: {f.unknownAccounts.join(', ')}.</li>}
              <li>Regular income and bills are taken from the Subscriptions page and repeat at their usual amount. Mark one as “Not recurring” there to drop it.</li>
              <li>Each card’s payments repeat at the middle of its last three months. New card spending beyond that is not predicted.</li>
              <li>Day-to-day spending is the average of everything else that left these accounts in {f.basisDays} days, {formatDate(f.basisFrom)} to {formatDate(addDays(f.basisFrom, f.basisDays - 1))}, including wallet top-ups, card payments without a steady pace, and money moved to accounts not counted here. One-off large payments in that time raise it.</li>
              <li>Irregular income is not counted. This is an estimate, not financial advice.</li>
            </ul>
          </>
        }><Button icon="plus" kind="primary" onClick={() => setAdding(true)}>Plan something</Button></PageHead>
        <Tabs label="Forecast" tabs={[{ id: 'balance', name: 'Balance' }, { id: 'coming', name: 'What is coming', count: f.events.length }, { id: 'planned', name: 'Planned by you', count: data.planned.length }]}>
          {(tab) => tab === 'coming' ? <Coming f={f} /> : tab === 'planned' ? <PlannedByYou planned={data.planned} from={f.start} to={end.date} /> : (
            <>
              {f.below ? <Notice tone="bad">With your usual spending, your cash would run out around {formatDate(f.below)}.</Notice> : null}
              {behind > 7 && <Notice tone="warn">It starts at your latest statement, {formatDate(f.start)}, which is {behind} days ago. Import newer statements to look ahead from today.</Notice>}
              {f.unknownAccounts.length > 0 && <Notice tone="warn">Not counted, because no balance is known: {f.unknownAccounts.join(', ')}. Enter one under Net worth.</Notice>}
              <div className="pl-split">
                <section className="hero pl-hero" aria-label="Expected cash">
                  <header><p>Expected cash <span>on {formatDate(shown.date)}</span></p></header>
                  <BigMoney value={mulDiv(shown.expected, 1, 100) * 100} />
                  <p className="pl-note">Lowest point <b>{about(f.lowest.balance)}</b> around {formatDate(f.lowest.date)}</p>
                  <Lines caption="Expected cash for each of the next 90 days." head="Day" format={about} labels={f.days.map((d) => formatDate(d.date))} axis={f.days.map((d) => short(d.date))} onAt={setAt}
                    marks={[...(behind > 0 && behind < f.days.length ? [{ at: behind, text: 'Today', quiet: true }] : []), { at: diffDays(f.lowest.date, f.start), text: `Lowest, ${short(f.lowest.date)}` }]}
                    series={[{ name: 'With usual day-to-day spending', color: 'var(--hero-in)', values: f.days.map((d) => d.expected) }, { name: 'Known income and bills only', color: 'var(--hero-2)', values: f.days.map((d) => d.known) }]} />
                </section>
                <HowItGetsThere f={f} />
              </div>
            </>
          )}
        </Tabs>
        {adding && <AddPlanned start={soon} onClose={() => setAdding(false)} />}
      </div>
    </Stale>
  );
}

/** The sum behind the last day. */
function HowItGetsThere({ f }: { f: ForecastData }) {
  const parts: [string, number, string, string?][] = [
    ['Known income', f.totals.in, 'var(--in)'], ['Known bills', f.totals.out, 'var(--out)'], ['Day-to-day spending', f.totals.everyday, 'var(--c-yellow)', `Usually ${usually(f.dailySpend)} a day, on top of known bills`],
  ];
  const top = Math.max(1, ...parts.map(([, v]) => Math.abs(v)));
  return (
    <Card title="How it gets there">
      <dl className="pl-sum">
        <div><dt>Cash on {formatDate(f.start)}</dt><dd><Money value={f.startBalance} strong /></dd></div>
        {parts.map(([name, v, color, note]) => <div key={name}><dt>{name}</dt><dd className="money strong">{v > 0 && '+'}{about(v)}</dd><Bar value={Math.abs(v) / top} color={color} />{note && <small>{note}</small>}</div>)}
        <div className="total"><dt>Expected on {formatDate(f.days.at(-1)!.date)}</dt><dd className="money strong">{about(f.days.at(-1)!.expected)}</dd></div>
      </dl>
    </Card>
  );
}

const EventMark = ({ e }: { e: ForecastEvent }) => e.kind === 'card' ? <AccountMark type="credit" /> : e.kind === 'planned' ? <PlanMark /> : <Mark name={e.name.replace(/ \(\d+\/\d+\)$/, '')} category={e.category} />;
const PlanMark = () => <span className="mark plain" aria-hidden="true"><Icon name="date" size={20} /></span>;

/** One line a payment. The cash left is that of the whole day, so it stands once, at the last payment of the day. */
function Coming({ f }: { f: ForecastData }) {
  const { rows, end } = useShown(f.events);
  const left = new Map(f.days.map((d) => [d.date, d.expected]));
  if (!rows.length) return <Card><Empty>No regular income or bills found yet. Add what you know is coming with “Plan something”.</Empty></Card>;
  return (
    <Card title="Known income and bills" sub={<><b>{formatIDR(f.totals.in)}</b> in and <b>{formatIDR(-f.totals.out)}</b> out. “Left” is your expected cash at the end of that day, with usual spending.</>} aside={<Count shown={rows.length} total={f.events.length} one="item" />}>
      <ul className="pl-rows pl-coming">
        {rows.map((e, i) => {
          const [day, month] = formatDate(e.date).split(' ');
          const first = rows[i - 1]?.date !== e.date;
          return [
            monthStart(rows[i - 1]?.date ?? '1990-01-01') !== monthStart(e.date) && <li key={e.date.slice(0, 7)} className="pl-month"><h3>{formatMonth(e.date)}</h3></li>,
            <li key={i}>
              {first ? <time dateTime={e.date}><b>{day}</b>{month}</time> : <span className="sr">{formatDate(e.date)}</span>}
              <EventMark e={e} />
              <span className="pl-what"><b>{e.name}</b>{e.kind !== 'recurring' && <small>{KIND[e.kind]}</small>}</span>
              <span className="pl-cost"><Money value={e.amount} sign strong /></span>
              <small className="pl-left">{f.events[i + 1]?.date !== e.date && `${about(left.get(e.date)!)} left`}</small>
            </li>,
          ];
        })}
      </ul>
      <ListEnd {...end} />
    </Card>
  );
}

/** `from` and `to` are the days of the forecast. */
function PlannedByYou({ planned, from, to }: { planned: Planned[]; from: string; to: string }) {
  const { send, toast } = useApp();
  const { rows, end } = useShown(planned);
  if (!planned.length) return <Card><Empty>Nothing planned yet. Add what your statements cannot know: a tax bill, a holiday, a bonus.</Empty></Card>;
  return (
    <Card title="What your statements cannot know" sub="A tax bill, a holiday, a bonus." aside={<Count shown={rows.length} total={planned.length} one="item" />}>
      <ul className="pl-rows pl-planned">
        {rows.map((p) => (
          <li key={p.id}>
            <PlanMark />
            <span className="pl-what"><b>{p.name}</b><small>{p.cadence === 'once' ? formatDate(p.next_date) : `${CADENCE[p.cadence]} from ${formatDate(p.next_date)}`}{p.cadence === 'once' && (p.next_date <= from || p.next_date > to) ? ' · outside these 90 days' : ''}</small></span>
            <span className="pl-cost"><Money value={p.amount} sign strong /></span>
            <span className="pl-acts"><IconButton icon="trash" label={`Remove ${p.name}`} onClick={() => send('planned/delete', { id: p.id }).then(() => toast(`${p.name} removed`), () => {})} /></span>
          </li>
        ))}
      </ul>
      <ListEnd {...end} />
    </Card>
  );
}

function AddPlanned({ start, onClose }: { start: string; onClose: () => void }) {
  const { send, toast } = useApp();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [sign, setSign] = useState<'out' | 'in'>('out');
  const [cadence, setCadence] = useState<Planned['cadence']>('once');
  const [date, setDate] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function add(e: FormEvent) {
    e.preventDefault();
    const value = parseInput(amount);
    if (!value || value < 0) return setError('Type an amount like 1.500.000.');
    setError(null);
    setBusy(true);
    await send('planned', { name, amount: sign === 'out' ? -value : value, cadence, next_date: date }).then(() => (toast(`${name.trim()} added`), onClose()), () => setBusy(false));
  }
  return (
    <Dialog title="Plan something" sub="Money your statements cannot know about yet." onClose={onClose}>
      <form className="form" onSubmit={add}>
        <div className="form-row">
          <Field wide label="What"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
          <Field label="Direction"><Select value={sign} onChange={setSign} options={[['out', 'Money out'], ['in', 'Money in']]} /></Field>
          <Field label="Amount"><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
          <Field label="How often"><Select value={cadence} onChange={setCadence} options={[['once', 'Once'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['yearly', 'Every year']]} /></Field>
          <Field label={cadence === 'once' ? 'Date' : 'First date'}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Add</Button></div>
      </form>
    </Dialog>
  );
}

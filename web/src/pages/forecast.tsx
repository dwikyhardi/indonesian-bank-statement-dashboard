import { useState, type FormEvent } from 'react';
import type { Forecast as ForecastData, Planned } from '../../../shared/api.ts';
import { addDays, diffDays, formatDate, formatMonth, monthStart } from '../../../shared/dates.ts';
import { formatIDR, parseInput, sum } from '../../../shared/money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { about, Lines } from '../lines.tsx';
import { Button, Card, Empty, Field, Money, Notice, PageHead, Spinner, Stale, Stat } from '../ui.tsx';
import './plans.css';

const KIND = { planned: 'Added by you', instalment: 'Instalment', card: 'Middle of your last card payments' };
const CADENCE = { once: 'once', weekly: 'every week', monthly: 'every month', yearly: 'every year' };

export default function Forecast() {
  const { state, send, toast } = useApp();
  const { data, error, loading } = useDb<{ forecast: ForecastData | null; planned: Planned[] }>('forecast');
  if (!state.accounts.length) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const f = data.forecast;
  if (!f) return <><PageHead title="Forecast" /><Card><Empty>A forecast needs at least one bank, savings, wallet or cash account with a known balance. Import a statement that prints its closing balance, or enter a balance under Net worth.</Empty></Card></>;
  const behind = diffDays(state.today, f.start);
  const end = f.days.at(-1)!;
  // A plan is for the future, also when the statements are old; but it has to fall inside the forecast.
  const soon = state.today > f.start && state.today <= end.date ? state.today : addDays(f.start, 14);
  const coming = (sign: 1 | -1) => sum(f.events.filter((e) => Math.sign(e.amount) === sign).map((e) => e.amount));
  return (
    <Stale when={loading}>
      <div className="page-stack">
        <PageHead title="Forecast" sub={`Cash in your accounts over 90 days, ${formatDate(f.start)} to ${formatDate(end.date)}. An estimate, not financial advice.`} />
        {behind > 7 && <Notice tone="warn">It starts at your latest statement, {formatDate(f.start)}, which is {behind} days ago. Import newer statements to look ahead from today.</Notice>}
        {f.below ? <Notice tone="bad">With your usual spending, your cash would run out around {formatDate(f.below)}.</Notice> : null}
        <Card>
          <div className="stats">
            <Stat big label={`Expected on ${formatDate(end.date)}`} value={about(end.expected)} note={`from ${formatIDR(f.startBalance)} at the start`} />
            <Stat label="Lowest point" value={about(f.lowest.balance)} note={`around ${formatDate(f.lowest.date)}`} />
            <Stat label="Usual day-to-day spending" value={about(f.dailySpend)} note="a day, on top of known bills" />
          </div>
        </Card>
        <Card title="Cash over the next 90 days">
          <Lines caption="Expected cash for each of the next 90 days." head="Day" format={about} labels={f.days.map((d) => formatDate(d.date))} axis={f.days.map((d) => formatDate(d.date).slice(0, -5))}
            series={[{ name: 'Known income and bills only', color: 'var(--c-blue)', values: f.days.map((d) => d.known) }, { name: 'With usual day-to-day spending', color: 'var(--c-orange)', values: f.days.map((d) => d.expected) }]} />
        </Card>
        <div className="grid-2">
          <Card title="What is coming" sub={`${formatIDR(coming(1))} in and ${formatIDR(-coming(-1))} out that the app knows about.`}>
            {f.events.length ? (
              <div className="coming">
                {[...new Set(f.events.map((e) => monthStart(e.date)))].map((m) => (
                  <section key={m}>
                    <h3>{formatMonth(m)}</h3>
                    <ul>
                      {f.events.filter((e) => monthStart(e.date) === m).map((e, i) => (
                        <li key={i}><span className="muted">{formatDate(e.date).slice(0, -5)}</span><span className="what"><b>{e.name}</b>{e.kind !== 'recurring' && <small>{KIND[e.kind]}</small>}</span><Money value={e.amount} sign /></li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : <Empty>No regular income or bills found yet. Add what you know is coming.</Empty>}
          </Card>
          <div className="page-stack">
            <Card title="Planned by you" sub="Things your statements cannot know: a tax bill, a holiday, a bonus.">
              {data.planned.length > 0 && (
                <ul className="lined" style={{ marginBottom: 18 }}>
                  {data.planned.map((p) => (
                    <li key={p.id}>
                      <span className="what"><b>{p.name}</b><small>{p.cadence === 'once' ? formatDate(p.next_date) : `${CADENCE[p.cadence]} from ${formatDate(p.next_date)}`}{p.cadence === 'once' && (p.next_date <= f.start || p.next_date > end.date) ? ' · outside these 90 days' : ''}</small></span>
                      <span className="row"><Money value={p.amount} sign /><Button kind="ghost" icon="trash" aria-label={`Remove ${p.name}`} onClick={() => send('planned/delete', { id: p.id }).then(() => toast(`${p.name} removed`), () => {})} /></span>
                    </li>
                  ))}
                </ul>
              )}
              <AddPlanned start={soon} />
            </Card>
            <Card title="Assumptions" className="assume">
              <ul>
                <li>Accounts counted: {f.accounts.join(', ')}. Cards, loans and investments are not cash, so they are left out.</li>
                {f.unknownAccounts.length > 0 && <li>Not counted, because no balance is known: {f.unknownAccounts.join(', ')}.</li>}
                <li>Regular income and bills are taken from the Subscriptions page and repeat at their usual amount. Mark one as “Not recurring” there to drop it.</li>
                <li>Each card’s payments repeat at the middle of its last three months. New card spending beyond that is not predicted.</li>
                <li>Day-to-day spending is the average of everything else that left these accounts in {f.basisDays} days, {formatDate(f.basisFrom)} to {formatDate(addDays(f.basisFrom, f.basisDays - 1))}, including wallet top-ups, card payments without a steady pace, and money moved to accounts not counted here. One-off large payments in that time raise it.</li>
                <li>Irregular income is not counted. This is an estimate, not financial advice.</li>
              </ul>
            </Card>
          </div>
        </div>
      </div>
    </Stale>
  );
}

function AddPlanned({ start }: { start: string }) {
  const { send, toast } = useApp();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [sign, setSign] = useState<'out' | 'in'>('out');
  const [cadence, setCadence] = useState<Planned['cadence']>('once');
  const [date, setDate] = useState(start);
  const [error, setError] = useState<string | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    const value = parseInput(amount);
    if (!value || value < 0) return setError('Type an amount like 1.500.000.');
    setError(null);
    await send('planned', { name, amount: sign === 'out' ? -value : value, cadence, next_date: date }).then(() => (toast(`${name.trim()} added`), setName(''), setAmount('')), () => {});
  }
  return (
    <form onSubmit={add} style={{ display: 'grid', gap: 12 }}>
      <div className="form-row">
        <div className="field wide"><Field label="What"><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required /></Field></div>
        <Field label="Direction"><select value={sign} onChange={(e) => setSign(e.target.value as 'in' | 'out')}><option value="out">Money out</option><option value="in">Money in</option></select></Field>
        <Field label="Amount, Rp"><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
        <Field label="How often"><select value={cadence} onChange={(e) => setCadence(e.target.value as Planned['cadence'])}><option value="once">Once</option><option value="weekly">Every week</option><option value="monthly">Every month</option><option value="yearly">Every year</option></select></Field>
        <Field label={cadence === 'once' ? 'Date' : 'First date'}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="row"><Button type="submit" icon="plus">Add</Button></div>
    </form>
  );
}

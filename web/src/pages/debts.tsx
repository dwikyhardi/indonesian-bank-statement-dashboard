import { useState, type FormEvent } from 'react';
import type { DebtInput, DebtPlan } from '../../../shared/api.ts';
import { addMonths, formatDate, formatMonth } from '../../../shared/dates.ts';
import { formatIDR, mulDiv, parseInput, sum } from '../../../shared/money.ts';
import { go, useApp, useDb, Welcome } from '../app.tsx';
import { about, Lines } from '../lines.tsx';
import { Button, Card, Empty, Field, Money, Notice, PageHead, Spinner, Stale, Stat } from '../ui.tsx';
import './plans.css';

type Debt = DebtInput & { type: string; known: boolean; balanceDate: string | null; ready: boolean };
const PLANS: Record<DebtPlan['strategy'], { name: string; about: string; color: string }> = {
  avalanche: { name: 'Highest rate first', about: 'Extra money goes to the debt that costs most. Least interest.', color: 'var(--c-blue)' },
  snowball: { name: 'Smallest debt first', about: 'Extra money clears the smallest balance first. Quicker first result.', color: 'var(--c-orange)' },
  minimum: { name: 'Minimum only', about: 'No extra money. A paid-off debt’s payment is not moved on.', color: 'var(--c-aqua)' },
};
/** Basis points as people write a rate: 175 → "1,75". */
const percent = (bp: number) => `${Math.floor(bp / 100)}${bp % 100 ? `,${String(bp % 100).padStart(2, '0').replace(/0$/, '')}` : ''}`;
const typed = (sen: number) => (sen ? formatIDR(sen, { symbol: false }) : '');
const minimum = (d: DebtInput) => Math.max(mulDiv(d.balance, d.minBp, 10_000), d.minAmount);
const length = (months: number) => [months >= 12 ? `${Math.floor(months / 12)} yr` : '', months % 12 || !months ? `${months % 12} mo` : ''].filter(Boolean).join(' ');

export default function Debts() {
  const { state } = useApp();
  const [text, setText] = useState('500.000');
  const extra = text.trim() ? parseInput(text) : 0;
  const bad = extra === null || extra < 0;
  const { data, error, loading } = useDb<{ debts: Debt[]; plans: DebtPlan[] }>(`debts?extra=${bad ? 0 : extra}`);
  if (!state.accounts.length) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const owed = data.debts.filter((d) => d.balance > 0);
  const ready = owed.filter((d) => d.ready);
  const plans = (['avalanche', 'snowball', 'minimum'] as const).map((s) => data.plans.find((p) => p.strategy === s)).filter((p) => p !== undefined);
  const when = (n: number) => formatMonth(addMonths(state.today, n));
  const longest = Math.max(0, ...plans.map((p) => p.series.length));
  const labels = Array.from({ length: longest }, (_, i) => (i ? when(i) : 'Now'));
  const base = plans.find((p) => p.strategy === 'minimum');
  const best = plans.find((p) => p.strategy === 'avalanche');
  // Equal lines would hide each other in the chart, so they are drawn as one.
  const same = best !== undefined && best.series.join() === plans.find((p) => p.strategy === 'snowball')?.series.join();
  return (
    <div className="page-stack">
      <PageHead title="Debt payoff" sub="How long your debts would take, and what paying a little more changes. An estimate, not financial advice." />
      <Card title="What you owe" aside={<Button icon="plus" onClick={() => go('networth')}>Add a loan</Button>}>
        {data.debts.length ? <ul className="lined">{data.debts.map((d) => <DebtRow key={d.id} debt={d} />)}</ul> : <Empty>No credit card or loan accounts yet. Import a card statement, or add a loan with its balance under Net worth.</Empty>}
      </Card>
      {ready.length > 0 && (
        <Stale when={loading}>
          <div className="page-stack">
            {ready.length < owed.length && <Notice tone="warn">{owed.length - ready.length === 1 ? 'One debt is' : `${owed.length - ready.length} debts are`} left out of this plan until you enter the rate and minimum payment.</Notice>}
            <Card title="Extra payment each month" sub={`On top of the ${formatIDR(sum(ready.map(minimum)))} in minimum payments.`}>
              <div className="extra">
                <input type="range" aria-label="Extra payment each month" min={0} max={Math.max(5_000_000_00, extra ?? 0)} step={100_000_00} value={extra ?? 0} aria-valuetext={formatIDR(extra ?? 0)} onChange={(e) => setText(formatIDR(Number(e.target.value), { symbol: false }))} />
                <input inputMode="decimal" aria-label="Extra payment in rupiah" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={bad} />
              </div>
              {bad && <p className="muted">Type an amount like 500.000.</p>}
            </Card>
            <Card title="Compare the plans">
              {base && best && best.months !== null && (
                <div className="stats" style={{ marginBottom: 18 }}>
                  <Stat big label="Debt-free with the first plan" value={when(best.months)} note={`in ${length(best.months)}`} />
                  {base.months !== null && <Stat label="Interest saved against minimum only" value={about(base.interest - best.interest)} note={base.months > best.months ? `${length(base.months - best.months)} sooner` : 'Same end date'} />}
                </div>
              )}
              <div className="scroll">
                <table className="plans">
                  <thead><tr><th>Plan</th><th className="num">Debt-free</th><th className="num">Interest</th></tr></thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr key={p.strategy}>
                        <td><b><i className="swatch" style={{ background: PLANS[p.strategy].color }} />{PLANS[p.strategy].name}</b><small>{PLANS[p.strategy].about}</small></td>
                        <td className="num">{p.months === null ? 'Never' : <>{when(p.months)}<br /><small className="muted">{length(p.months)}</small></>}</td>
                        <td className="num">{p.months === null ? '–' : about(p.interest)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {plans.some((p) => p.months === null) && <Notice tone="bad">“Never” means these payments do not clear the debt: the interest added each month is as large as the payment, or it would take more than 50 years. Raise the extra payment to see an end date.</Notice>}
              {same && ready.length > 1 && best?.months != null && <p className="muted" style={{ marginTop: 12 }}>With these debts, highest rate first and smallest debt first give the same result.</p>}
            </Card>
            <Card title="What you owe over time">
              <Lines caption="Total debt at the end of each month for each plan." head="Month" format={about} labels={labels} series={plans.filter((p) => !(same && p.strategy === 'snowball')).map((p) => ({ name: same && p === best ? 'Highest rate or smallest debt first' : PLANS[p.strategy].name, color: PLANS[p.strategy].color, values: labels.map((_, i) => p.series[i] ?? null) }))} />
            </Card>
            {ready.length > 1 && (
              <Card title="When each debt ends">
                <div className="scroll">
                  <table className="plans">
                    <thead><tr><th>Debt</th>{plans.map((p) => <th key={p.strategy} className="num">{PLANS[p.strategy].name}</th>)}</tr></thead>
                    <tbody>
                      {[...ready].sort((a, b) => (month(best, a.id) ?? 1e6) - (month(best, b.id) ?? 1e6)).map((d) => <tr key={d.id}><td>{d.name}</td>{plans.map((p) => { const m = month(p, d.id); return <td key={p.strategy} className="num">{m === null ? 'Never' : when(m)}</td>; })}</tr>)}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>
        </Stale>
      )}
      {ready.length > 0 && (
        <Card title="Assumptions" className="assume">
          <ul>
            <li>It starts from the latest known balance of each debt{` (${ready.map((d) => `${d.name}: ${d.balanceDate ? formatDate(d.balanceDate) : 'no date'}`).join(', ')})`}, with the first payment a month from today.</li>
            <li>The rate you entered stays the same. Interest is added once a month on what is left.</li>
            <li>Nothing new is bought on the cards, and no late or annual fees are charged.</li>
            <li>The minimum stays at today’s amount. Real card minimums shrink as the balance falls, which makes “minimum only” slower than shown.</li>
            <li>With the first two plans, the payment of a cleared debt moves on to the next one.</li>
            <li>This is an estimate to compare options, not financial advice. Your bank’s own figures decide.</li>
          </ul>
        </Card>
      )}
    </div>
  );
}

const month = (p: DebtPlan | undefined, id: number) => p?.payoff.find((x) => x.id === id)?.month ?? null;

function DebtRow({ debt: d }: { debt: Debt }) {
  const [open, setOpen] = useState(d.known && d.balance > 0 && !d.ready);
  return (
    <li>
      <span className="what">
        <b>{d.name}</b>
        <small>{d.ready ? `${percent(d.rateBp)}% a ${d.ratePeriod} · minimum ${formatIDR(minimum(d))} a month` : 'Rate and minimum payment not entered yet'}</small>
      </span>
      <span className="cost">{d.known ? <Money value={d.balance} strong /> : <span className="tag todo">Balance unknown</span>}<small>{d.balanceDate ? `on ${formatDate(d.balanceDate)}` : ''}</small></span>
      <span className="acts">
        {!open && <Button kind="ghost" onClick={() => setOpen(true)}>{d.ready ? 'Change rate and minimum' : 'Enter rate and minimum'}</Button>}
        {!d.known && <Button kind="ghost" onClick={() => go('networth')}>Enter the balance</Button>}
      </span>
      {open && <Terms debt={d} close={() => setOpen(false)} />}
    </li>
  );
}

function Terms({ debt: d, close }: { debt: Debt; close: () => void }) {
  const { send, toast } = useApp();
  const [rate, setRate] = useState(d.ready ? percent(d.rateBp) : '');
  const [period, setPeriod] = useState(d.ratePeriod);
  const [min, setMin] = useState(d.minBp ? percent(d.minBp) : '');
  const [floor, setFloor] = useState(typed(d.minAmount));
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    // "1,75" read as an amount with two decimals is exactly 175 basis points.
    const [rateBp, minBp, minAmount] = [parseInput(rate), min.trim() ? parseInput(min) : 0, floor.trim() ? parseInput(floor) : 0];
    if (rateBp === null || minBp === null) return setError('Type a percentage with a comma, like 1,75.');
    if (minAmount === null) return setError('Type the smallest payment like 50.000.');
    await send('debts/terms', { id: d.id, rateBp, ratePeriod: period, minBp, minAmount }).then(() => (toast(`${d.name} saved`), close()), () => {});
  }
  return (
    <form className="terms" onSubmit={save}>
      <div className="form-row">
        <Field label="Interest rate, %"><span className="with-unit"><input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="1,75" required /><select aria-label="Rate period" value={period} onChange={(e) => setPeriod(e.target.value as 'month' | 'year')}><option value="month">a month</option><option value="year">a year</option></select></span></Field>
        <Field label="Minimum, % of balance"><input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="5" /></Field>
        <Field label="But at least, Rp"><input inputMode="decimal" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="50.000" /></Field>
      </div>
      <p>Both are on your statement or contract. For a loan with a fixed instalment, fill in only the amount. Enter 0 as the rate for an interest-free instalment. For a Syariah card, enter its monthly fee as a percentage of what you owe.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="row end"><Button onClick={close}>Cancel</Button><Button kind="primary" type="submit">Save</Button></div>
    </form>
  );
}

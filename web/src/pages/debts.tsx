import { useState, type FormEvent } from 'react';
import type { DebtInput, DebtPlan } from '../../../shared/api.ts';
import { addMonths, formatDate, formatMonth } from '../../../shared/dates.ts';
import { formatIDR, mulDiv, parseInput, sum } from '../../../shared/money.ts';
import { go, useApp, useDb, Welcome } from '../app.tsx';
import { about, Lines } from '../lines.tsx';
import { Button, Card, Empty, Field, Input, Money, MoneyInput, Notice, PageHead, Select, Slider, Spinner, Stale, Stat, Tabs } from '../ui.tsx';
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
  const none = 'No credit card or loan accounts yet. Import a card statement, or add a loan with its balance under Net worth.';
  // Without a balance the server cannot say whether something is owed, so those debts are missing from the plan too.
  const left = data.debts.filter((d) => !d.known || (d.balance > 0 && !d.ready));
  const missing = [left.some((d) => !d.known) && 'balance', left.some((d) => !d.ready) && 'rate and minimum payment'].filter(Boolean).join(', ');
  const enter = <Button onClick={() => go('debts?tab=owe')}>Enter them</Button>;
  return (
    <div className="page-stack">
      <PageHead title="Debt payoff" sub="How long your debts would take, and what paying a little more changes. An estimate, not financial advice." help={(
        <>
          <h3>Assumptions</h3>
          <ul>
            <li>It starts from the latest known balance of each debt{ready.length > 0 && ` (${ready.map((d) => `${d.name}: ${d.balanceDate ? formatDate(d.balanceDate) : 'no date'}`).join(', ')})`}, with the first payment a month from today.</li>
            <li>The rate you entered stays the same. Interest is added once a month on what is left.</li>
            <li>Nothing new is bought on the cards, and no late or annual fees are charged.</li>
            <li>The minimum stays at today’s amount. Real card minimums shrink as the balance falls, which makes “minimum only” slower than shown.</li>
            <li>With “highest rate first” and “smallest debt first”, the payment of a cleared debt moves on to the next one.</li>
            <li>This is an estimate to compare options, not financial advice. Your bank’s own figures decide.</li>
          </ul>
        </>
      )} />
      <Tabs label="Debt payoff" tabs={[{ id: 'plan', name: 'Payoff plan' }, ...(ready.length > 1 ? [{ id: 'ends' as const, name: 'When each debt ends' }] : []), { id: 'owe', name: 'What you owe', count: data.debts.length }]}>
        {(tab) => tab === 'owe' ? (
          <Card title="Cards and loans" aside={<Button icon="plus" onClick={() => go('networth')}>Add a loan</Button>}>
            {data.debts.length ? <ul className="lined">{data.debts.map((d) => <DebtRow key={d.id} debt={d} />)}</ul> : <Empty>{none}</Empty>}
          </Card>
        ) : tab === 'ends' ? (
          <Stale when={loading}>
            <Card title="Last payment of each debt" sub={`Highest rate first and smallest debt first include ${formatIDR(bad ? 0 : extra)} extra each month.`}>
              <div className="scroll">
                <table className="plans">
                  <thead><tr><th>Debt</th>{plans.map((p) => <th key={p.strategy} className="num">{PLANS[p.strategy].name}</th>)}</tr></thead>
                  <tbody>
                    {[...ready].sort((a, b) => (month(best, a.id) ?? 1e6) - (month(best, b.id) ?? 1e6)).map((d) => <tr key={d.id}><td>{d.name}</td>{plans.map((p) => { const m = month(p, d.id); return <td key={p.strategy} className="num">{m === null ? 'Never' : when(m)}</td>; })}</tr>)}
                  </tbody>
                </table>
              </div>
            </Card>
          </Stale>
        ) : !ready.length ? (
          <Card>
            <Empty>{!data.debts.length ? none : left.length ? `A plan needs the ${missing} of at least one debt.` : 'Nothing is owed on your cards and loans, so there is nothing to plan.'}</Empty>
            {left.length > 0 && <div className="row">{enter}</div>}
          </Card>
        ) : (
          <Stale when={loading}>
            <div className="page-stack">
              {left.length > 0 && <Notice tone="warn" action={enter}>{left.length === 1 ? 'One debt is' : `${left.length} debts are`} left out of this plan until you enter the {missing}.</Notice>}
              <Card title="Extra payment each month" sub={`On top of the ${formatIDR(sum(ready.map(minimum)))} in minimum payments.`}>
                <div className="extra">
                  <Slider aria-label="Extra payment each month" max={Math.max(5_000_000_00, extra ?? 0)} step={100_000_00} value={extra ?? 0} aria-valuetext={formatIDR(extra ?? 0)} onChange={(e) => setText(formatIDR(Number(e.target.value), { symbol: false }))} />
                  <MoneyInput aria-label="Extra payment in rupiah" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={bad} />
                </div>
                {bad && <Notice tone="bad">Type an amount like 500.000.</Notice>}
              </Card>
              {base && best && best.months !== null && (
                <Card>
                  <div className="stats">
                    <Stat big label="Debt-free with highest rate first" value={when(best.months)} note={`in ${length(best.months)}`} />
                    {base.months !== null && <Stat label="Interest saved against minimum only" value={about(base.interest - best.interest)} note={base.months > best.months ? `${length(base.months - best.months)} sooner` : 'Same end date'} />}
                  </div>
                </Card>
              )}
              <Card title="What you owe over time">
                <Lines caption="Total debt at the end of each month for each plan." head="Month" format={about} labels={labels} series={plans.filter((p) => !(same && p.strategy === 'snowball')).map((p) => ({ name: same && p === best ? 'Highest rate or smallest debt first' : PLANS[p.strategy].name, color: PLANS[p.strategy].color, values: labels.map((_, i) => p.series[i] ?? null) }))} />
              </Card>
              {plans.some((p) => p.months === null) && <Notice tone="bad">“Never” means these payments do not clear the debt: the interest added each month is as large as the payment, or it would take more than 50 years. Raise the extra payment to see an end date.</Notice>}
              <Card title="Compare the plans" sub={same && ready.length > 1 && best.months !== null && 'With these debts, highest rate first and smallest debt first give the same result.'}>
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
              </Card>
            </div>
          </Stale>
        )}
      </Tabs>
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
        {!open && <Button kind="ghost" small onClick={() => setOpen(true)}>{d.ready ? 'Change rate and minimum' : 'Enter rate and minimum'}</Button>}
        {!d.known && <Button kind="ghost" small onClick={() => go('networth?tab=owe')}>Enter the balance</Button>}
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
    <form className="form terms" onSubmit={save}>
      <div className="form-row">
        <Field label="Interest rate"><span className="with-unit"><Input after="%" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="1,75" required /><Select aria-label="Rate period" value={period} onChange={setPeriod} options={[['month', 'a month'], ['year', 'a year']]} /></span></Field>
        <Field label="Minimum of balance"><Input after="%" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="5" /></Field>
        <Field label="But at least"><MoneyInput value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="50.000" /></Field>
      </div>
      <p>Both are on your statement or contract. For a loan with a fixed instalment, fill in only the amount. Enter 0 as the rate for an interest-free instalment. For a Syariah card, enter its monthly fee as a percentage of what you owe.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="row end"><Button onClick={close}>Cancel</Button><Button kind="primary" type="submit">Save</Button></div>
    </form>
  );
}

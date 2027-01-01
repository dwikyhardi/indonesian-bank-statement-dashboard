import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { DebtPlan, DebtsReply } from '../../../shared/api.ts';
import { addMonths, formatDate, formatMonth } from '../../../shared/dates.ts';
import { parseInput } from '../../../shared/money.ts';
import { go, useApp, useDb, Welcome } from '../app.tsx';
import { about, Lines } from '../lines.tsx';
import { AccountMark } from '../marks.tsx';
import { formatIDR } from '../money.ts';
import { Bar, Button, Card, Empty, Field, Input, Money, MoneyInput, Notice, PageHead, Select, Slider, Spinner, Tabs } from '../ui.tsx';
import './plans.css';

type Debt = DebtsReply['debts'][number];
type Strategy = DebtPlan['strategy'];
const PLANS: Record<Strategy, { name: string; about: string; color: string }> = {
  avalanche: { name: 'Highest rate first', about: 'Extra money goes to the debt that costs most. Least interest.', color: 'var(--hero-in)' },
  snowball: { name: 'Smallest debt first', about: 'Extra money clears the smallest balance first. Quicker first result.', color: 'var(--hero-ink)' },
  minimum: { name: 'Minimum only', about: 'Only what the bank asks each month. On a card, that shrinks with the balance.', color: 'var(--hero-out)' },
};
/** Basis points as people write a rate: 175 → "1,75". */
const percent = (bp: number) => `${Math.floor(bp / 100)}${bp % 100 ? `,${String(bp % 100).padStart(2, '0').replace(/0$/, '')}` : ''}`;
const typed = (sen: number) => (sen ? formatIDR(sen, { symbol: false }) : '');
const length = (months: number) => [months >= 12 ? `${Math.floor(months / 12)} yr` : '', months % 12 || !months ? `${months % 12} mo` : ''].filter(Boolean).join(' ');

export default function Debts() {
  const { state } = useApp();
  const [text, setText] = useState('500.000');
  const [chosen, setChosen] = useState<Strategy>('avalanche');
  const extra = text.trim() ? parseInput(text) : 0;
  const bad = extra === null || extra < 0;
  const { data, error, loading } = useDb<DebtsReply>(`debts?extra=${bad ? 0 : extra}`);
  if (!state.accounts.length) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const ready = data.debts.filter((d) => d.balance > 0 && d.ready);
  const bare = ready.filter((d) => d.minBp > 0 && !d.minAmount);
  const plan = (s: Strategy) => data.plans.find((p) => p.strategy === s);
  const plans = [plan('avalanche'), plan('snowball'), plan('minimum')].filter((p) => p !== undefined);
  const none = 'No credit card or loan accounts yet. Import a card statement, or add a loan with its balance under Net worth.';
  // Without a balance the server cannot say whether something is owed, so those debts are missing from the plan too.
  const left = data.debts.filter((d) => !d.known || (d.balance > 0 && !d.ready));
  const missing = [left.some((d) => !d.known) && 'balance', left.some((d) => !d.ready) && 'rate and minimum payment'].filter(Boolean).join(', ');
  const enter = <Button onClick={() => go('debts?tab=owe')}>Enter them</Button>;
  // Paying only the minimum has no extra payment, so moving it goes back to a plan that has.
  const pay = (value: string) => (setText(value), chosen === 'minimum' && setChosen('avalanche'));
  return (
    <div className="pl-stack">
      <PageHead title="Debt payoff" sub="An estimate, not financial advice." help={(
        <>
          <h3>Assumptions</h3>
          <ul>
            <li>It starts from the latest known balance of each debt{ready.length > 0 && ` (${ready.map((d) => `${d.name}: ${d.balanceDate ? formatDate(d.balanceDate) : 'no date'}`).join(', ')})`}, with the first payment a month from today.</li>
            <li>The rate you entered stays the same. Interest is added once a month on what is left.</li>
            <li>Payments you link to a loan do not lower its balance by themselves, because part of each is interest. Enter the new balance from your lender now and then.</li>
            <li>Nothing new is bought on the cards, and no late or annual fees are charged.</li>
            <li>With “minimum only”, you pay the minimum of each month. A percentage of the balance shrinks as the balance falls.</li>
            <li>With “highest rate first” and “smallest debt first”, you keep paying today’s minimums plus the extra payment. The payment of a cleared debt moves on to the next one.</li>
            <li>This is an estimate to compare options, not financial advice. Your bank’s own figures decide.</li>
          </ul>
        </>
      )} />
      <Tabs label="Debt payoff" tabs={[{ id: 'plan', name: 'Payoff plan' }, { id: 'owe', name: 'What you owe', count: data.debts.length }]}>
        {(tab) => tab === 'owe' ? (
          <Card title="Cards and loans" aside={<Button icon="plus" onClick={() => go('networth?add=loan')}>Add a loan</Button>}>
            {data.debts.length ? <ul className="pl-rows pl-debts">{data.debts.map((d) => <DebtRow key={d.id} debt={d} />)}</ul> : <Empty>{none}</Empty>}
          </Card>
        ) : !ready.length ? (
          <Card>
            <Empty>{!data.debts.length ? none : left.length ? `A plan needs the ${missing} of at least one debt.` : 'Nothing is owed on your cards and loans, so there is nothing to plan.'}</Empty>
            {left.length > 0 && <div className="row">{enter}</div>}
          </Card>
        ) : (
          <>
            {error && <Notice tone="bad">{error}</Notice>}
            {left.length > 0 && <Notice tone="warn" action={enter}>{left.length === 1 ? 'One debt is' : `${left.length} debts are`} left out of this plan until you enter the {missing}.</Notice>}
            <Answer plans={plans} chosen={plan(chosen)!} busy={loading}>
              <div className="pl-extra">
                <span className="label">Extra payment each month</span>
                <Slider aria-label="Extra payment each month" max={Math.max(5_000_000_00, extra ?? 0)} step={100_000_00} value={bad ? 0 : extra} aria-valuetext={formatIDR(extra ?? 0)} onChange={(e) => pay(formatIDR(Number(e.target.value), { symbol: false }))} />
                <MoneyInput aria-label="Extra payment in rupiah" value={text} onChange={(e) => pay(e.target.value)} aria-invalid={bad} />
                <small>On top of the {formatIDR(data.minimums)} in minimum payments{chosen === 'minimum' && '. Not used by “Minimum only”'}.</small>
              </div>
              {bad && <Notice tone="bad">Type an amount like 500.000.</Notice>}
            </Answer>
            {plans.some((p) => p.months === null) && <Notice tone="bad">“Never” means these payments do not clear the debt: the interest added each month is as large as the payment, or it would take more than 50 years. {bare.length > 0 ? `A percentage alone never gets to zero, so enter the smallest payment, “But at least”, of ${bare.map((d) => d.name).join(', ')}.` : 'Raise the extra payment to see an end date.'}</Notice>}
            <Compare plans={plans} chosen={chosen} onChoose={setChosen} several={ready.length > 1} />
            {ready.length > 1 && <Ends plans={plans} chosen={chosen} debts={ready} extra={bad ? 0 : extra} />}
          </>
        )}
      </Tabs>
    </div>
  );
}

const useWhen = () => {
  const { today } = useApp().state;
  return (months: number | null) => (months === null ? 'Never' : formatMonth(addMonths(today, months)));
};
/** Equal lines would hide each other in the chart, so they are drawn as one. */
const isSame = (plans: DebtPlan[]) => plans[0]!.series.join() === plans[1]!.series.join();

/** The end date of the chosen plan, the control that moves it, and the way there. */
function Answer({ plans, chosen, busy, children }: { plans: DebtsReply['plans']; chosen: DebtsReply['plans'][number]; busy: boolean; children: ReactNode }) {
  const when = useWhen();
  const base = plans.find((p) => p.strategy === 'minimum')!;
  const same = isSame(plans);
  const lines = [chosen, ...plans.filter((p) => p !== chosen)].filter((p, _, all) => !(same && p.strategy === (all[0]!.strategy === 'snowball' ? 'avalanche' : 'snowball')));
  // A plan that never ends can run for 50 years, which would leave no room for the others.
  const ending = plans.filter((p) => p.months !== null);
  const labels = Array.from({ length: Math.max(...(ending.length ? ending : plans).map((p) => p.series.length)) }, (_, i) => (i ? when(i) : 'Now'));
  return (
    <section className="hero pl-hero" aria-label="Debt-free date" aria-busy={busy}>
      <div className="pl-answer">
        <div aria-live="polite">
          <p>Debt-free with {PLANS[chosen.strategy].name.toLowerCase()}</p>
          <span className="big-money">{when(chosen.months)}</span>
          {chosen.months !== null && <p className="pl-note">in <b>{length(chosen.months)}</b>{chosen !== base && base.months !== null && (base.months > chosen.months ? <>, <b className="up">{length(base.months - chosen.months)} sooner</b> than minimum only</> : ', the same end date as minimum only')}</p>}
          {chosen !== base && chosen.saved !== null && <p className="pl-note"><b className="up">{about(chosen.saved)}</b> interest saved against minimum only</p>}
        </div>
        {children}
      </div>
      <Lines caption="Total debt at the end of each month for each plan." head="Month" format={about} labels={labels}
        series={lines.map((p) => ({ name: same && p.strategy !== 'minimum' ? 'Highest rate or smallest debt first' : PLANS[p.strategy].name, color: PLANS[p.strategy].color, values: labels.map((_, i) => p.series[i] ?? null) }))} />
    </section>
  );
}

function Compare({ plans, chosen, onChoose, several }: { plans: DebtPlan[]; chosen: Strategy; onChoose: (s: Strategy) => void; several: boolean }) {
  const when = useWhen();
  const top = Math.max(1, ...plans.filter((p) => p.months !== null).map((p) => p.interest));
  return (
    <section aria-label="Compare the plans" className="pl-compare">
      <div className="pl-plans">
        {plans.map((p) => (
          <Button key={p.strategy} className="pl-plan" aria-pressed={p.strategy === chosen} onClick={() => onChoose(p.strategy)}>
            <span>{PLANS[p.strategy].name}</span>
            <b>{when(p.months)}</b>
            <small>{p.months === null ? 'Interest –' : <>{length(p.months)}, {about(p.interest)} interest</>}</small>
            <Bar value={p.months === null ? 1 : p.interest / top} color={p.months === null ? 'var(--bad)' : 'var(--out)'} />
            <small>{PLANS[p.strategy].about}</small>
          </Button>
        ))}
      </div>
      {isSame(plans) && several && plans[0]!.months !== null && <p className="muted">With these debts, highest rate first and smallest debt first give the same result.</p>}
    </section>
  );
}

const month = (p: DebtPlan, id: number) => p.payoff.find((x) => x.id === id)?.month ?? null;
function Ends({ plans, chosen, debts, extra }: { plans: DebtPlan[]; chosen: Strategy; debts: Debt[]; extra: number }) {
  const when = useWhen();
  const now = plans.find((p) => p.strategy === chosen)!;
  return (
    <Card title="Last payment of each debt" sub={`Highest rate first and smallest debt first include ${formatIDR(extra)} extra each month.`}>
      <div className="scroll">
        <table className="pl-ends">
          <thead><tr><th scope="col">Debt</th>{plans.map((p) => <th key={p.strategy} scope="col" className={p === now ? 'num now' : 'num'}>{PLANS[p.strategy].name}</th>)}</tr></thead>
          <tbody>
            {[...debts].sort((a, b) => (month(now, a.id) ?? 1e6) - (month(now, b.id) ?? 1e6)).map((d) => <tr key={d.id}><td><span><AccountMark small type={d.type} />{d.name}</span></td>{plans.map((p) => <td key={p.strategy} className={p === now ? 'num now' : 'num'}>{when(month(p, d.id))}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DebtRow({ debt: d }: { debt: Debt }) {
  const [open, setOpen] = useState<boolean | 'asked'>(d.known && d.balance > 0 && !d.ready);
  const row = useRef<HTMLLIElement>(null);
  const { payments: paid } = d;
  const share = d.first && d.known && d.first.balance > d.balance ? 1 - d.balance / d.first.balance : null;
  const close = () => {
    flushSync(() => setOpen(false));
    row.current?.querySelector<HTMLElement>('.pl-acts > :last-child')?.focus();
  };
  return (
    <li ref={row}>
      <AccountMark type={d.type} />
      <span className="pl-what">
        <b>{d.name}</b>
        <small>{d.ready ? `${percent(d.rateBp)}% a ${d.ratePeriod} · minimum ${formatIDR(d.minimum)} a month` : 'Rate and minimum payment not entered yet'}</small>
        {paid.count > 0 ? <small><Button kind="text" onClick={() => go(`transactions?loan=${d.id}`)}>{paid.count} {paid.count === 1 ? 'payment' : 'payments'}, {formatIDR(paid.total)}</Button></small>
          : d.type === 'loan' && <small>No payments linked. Open one under Transactions and choose It is a loan payment.</small>}
        {paid.since > 0 && <small>{formatIDR(paid.since)} was paid after this balance. <Button kind="text" onClick={() => go('networth?tab=owe')}>Enter the new balance</Button></small>}
      </span>
      <span className="pl-share">{share !== null && <><Bar value={share} color="var(--in)" /><small>{Math.floor(share * 100)}% paid since {formatDate(d.first!.date)}</small></>}</span>
      <span className="pl-cost">{d.known ? <Money value={d.balance} strong /> : <span className="tag todo">Balance unknown</span>}{d.balanceDate && <small>on {formatDate(d.balanceDate)}</small>}</span>
      <span className="pl-acts">
        {!d.known && <Button small onClick={() => go('networth?tab=owe')}>Enter the balance</Button>}
        {!open && <Button kind={d.ready ? 'ghost' : 'plain'} small aria-label={`${d.ready ? 'Change' : 'Enter'} rate and minimum of ${d.name}`} onClick={() => setOpen('asked')}>{d.ready ? 'Change' : 'Enter rate and minimum'}</Button>}
      </span>
      {open && <Terms debt={d} focus={open === 'asked'} close={close} />}
    </li>
  );
}

function Terms({ debt: d, focus, close }: { debt: Debt; focus: boolean; close: () => void }) {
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
    <form className="form pl-open pl-terms" onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="form-row">
        <Field label="Interest rate"><span className="pl-unit"><Input autoFocus={focus} after="%" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="1,75" required /><Select aria-label="Rate period" value={period} onChange={setPeriod} options={[['month', 'a month'], ['year', 'a year']]} /></span></Field>
        <Field label="Minimum of balance"><Input after="%" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="5" /></Field>
        <Field label="But at least"><MoneyInput value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="50.000" /></Field>
      </div>
      <p>Both are on your statement or contract. Without a smallest amount, paying only a percentage never clears the debt. For a loan with a fixed instalment, fill in only the amount. Enter 0 as the rate for an interest-free instalment. For a Syariah card, enter its monthly fee as a percentage of what you owe.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="row end"><Button onClick={close}>Cancel</Button><Button kind="primary" type="submit">Save</Button></div>
    </form>
  );
}

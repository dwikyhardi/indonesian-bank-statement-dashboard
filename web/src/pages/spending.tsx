import { useEffect, useState, type FormEvent } from 'react';
import { addMonths, formatDate, formatMonth, monthEnd, monthStart } from '../../../shared/dates.ts';
import { formatIDR, formatShort, parseInput, sum } from '../../../shared/money.ts';
import { chosenMerchant, useApp, useDb, Welcome } from '../app.tsx';
import { AsTable, Button, Card, Dialog, Empty, Field, Filters, Icon, Money, MoneyInput, Notice, PageHead, Select, Spinner, Stale, Stat, Stepper, Tabs } from '../ui.tsx';
import { Trends } from './trends.tsx';
import './spending.css';

interface Category { id: string; name: string; kind: 'expense' | 'fees' | 'todo'; value: number; before: number; budget: number | null; merchants: { key: string; name: string; value: number; count: number }[] }
interface Spent { categories: Category[]; total: number; before: { from: string; to: string; total: number }; budgets: { id: string; monthly: number }[] }

export default function Spending() {
  const { state } = useApp();
  if (!state.n) return <Welcome />;
  return (
    <>
      <PageHead title="Spending & budgets" help={(
        <>
          <h3>Trends</h3>
          <ul>
            <li>The last 12 months, up to the month of your newest transaction and not up to today, because statements arrive late. The amounts of a month are the same as on the Categories tab for that month.</li>
            <li>A month is partial when your statements start after its first day or end before its last day. It is drawn lighter and marked as partial, and it is left out of the average and the trend, so a short month never reads as a drop.</li>
            <li>The trend compares the last 3 full months with the 3 full months before them. It says rising or falling when the change is at least 15% and at least Rp100.000 a month; anything smaller is steady. With fewer than 6 full months there is no trend yet.</li>
            <li>Each row has its own scale, so it shows the shape of one category. Compare categories by their average a month.</li>
          </ul>
        </>
      )} />
      <Tabs label="Spending and budgets" tabs={[{ id: 'categories', name: 'Categories' }, { id: 'budgets', name: 'Budgets' }, { id: 'trends', name: 'Trends' }]}>
        {(tab) => tab === 'trends' ? <Trends /> : <><Filters />{tab === 'budgets' ? <Budgets /> : <Categories />}</>}
      </Tabs>
    </>
  );
}

function Categories() {
  const { state, filter, period } = useApp();
  const { data, error, loading } = useDb<Spent>(`spending?${filter}`);
  // Comparing with months that have no statements would say spending went up when it did not.
  const compare = !!data && data.before.from >= monthStart(state.first!);
  return (
    <>
      {error && <Notice tone="bad">{error}</Notice>}
      {!data ? !error && <Spinner /> : (
        <Stale when={loading}>
          <div className="spending">
            <Card>
              <div className="stats">
                <Stat big label="Spending, with fees and interest" value={formatIDR(data.total)} note={compare && change(data.total, data.before.total)} />
                {compare && <Stat label="The period before" value={formatIDR(data.before.total)} note={`${formatDate(data.before.from)} to ${formatDate(data.before.to)}`} />}
              </div>
              {!compare && <p className="muted spending-note">Your statements start on {formatDate(state.first!)}, so there is no full period before this one to compare with. Try a shorter period.</p>}
              {period.to > monthEnd(state.last!) && <p className="muted spending-note">Your statements end on {formatDate(state.last!)}, so this period is not complete.</p>}
            </Card>
            <ByCategory data={data} compare={compare} />
          </div>
        </Stale>
      )}
    </>
  );
}

/** The change in words, so it never depends on colour. */
function change(now: number, before: number): string {
  if (now === before) return now ? 'Same as before' : 'Nothing spent';
  if (!before) return 'Nothing before';
  if (!now) return `Nothing now, ${formatShort(before)} before`;
  const share = Math.round((Math.abs(now - before) * 100) / before);
  return `${formatShort(Math.abs(now - before))} ${now > before ? 'more' : 'less'}${share > 0 && share < 1000 ? ` (${share}%)` : ''}`;
}

function ByCategory({ data, compare }: { data: Spent; compare: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const top = Math.max(1, ...data.categories.map((c) => c.value));
  if (!data.categories.length) return <Card title="By category"><Empty>No spending in this period.</Empty></Card>;
  return (
    <Card title="By category" sub={compare ? 'Open a category to see where it went. The change is against the period before.' : 'Open a category to see where it went.'}
      aside={<AsTable title="Spending by category"><CategoryTable data={data} compare={compare} /></AsTable>}>
      <ul className="cats">
        {data.categories.map((c) => {
          const merchants = c.merchants.filter((m) => m.key.startsWith('m:'));
          const rest = c.value - sum(merchants.map((m) => m.value));
          return (
            <li key={c.id}>
              <button className="cat" aria-expanded={open === c.id} aria-controls={`cat-${c.id}`} onClick={() => setOpen(open === c.id ? null : c.id)}>
                <span className="cat-name"><Icon name="right" size={14} />{c.name}</span>
                <span className="cat-bar"><i style={{ width: `calc((100% - 130px) * ${c.value / top})` }} /><b className="money">{formatIDR(c.value)}</b></span>
                {compare && <small>{change(c.value, c.before)}</small>}
              </button>
              {open === c.id && (
                <div className="cat-more" id={`cat-${c.id}`}>
                  <a href={c.id === 'none' ? '#/transactions?tab=needs' : `#/transactions?category=${c.id}`}>{c.id === 'none' ? 'Give these a category' : `All ${c.name} transactions`}</a>
                  {merchants.length > 0 && (
                    <ul>
                      {merchants.map((m) => (
                        <li key={m.key}><a href={`#/transactions?category=${c.id}&merchant=chosen`} onClick={() => chosenMerchant.set(m.key.slice(2))}>{m.name}</a><small className="muted">{m.count} {m.count === 1 ? 'transaction' : 'transactions'}</small><Money value={m.value} /></li>
                      ))}
                      {rest > 0 && <li><span>Everyone else</span><small /><Money value={rest} /></li>}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function CategoryTable({ data, compare }: { data: Spent; compare: boolean }) {
  return (
    <div className="scroll cat-table">
      <table>
        <thead><tr><th scope="col">Category</th><th scope="col" className="num">Spent</th><th scope="col" className="num">Share</th>{compare && <><th scope="col" className="num">Before</th><th scope="col" className="num">Change</th></>}</tr></thead>
        <tbody>
          {[...data.categories, { id: 'total', name: 'Total', value: data.total, before: data.before.total }].map((c) => (
            <tr key={c.id}>
              <th scope="row">{c.name}</th><td className="num">{formatIDR(c.value)}</td><td className="num">{data.total ? Math.round((c.value * 100) / data.total) : 0}%</td>
              {compare && <><td className="num">{formatIDR(c.before)}</td><td className="num">{formatIDR(c.value - c.before, { sign: true })}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Budgets() {
  const { state, period, accounts } = useApp();
  const last = monthStart(state.last!);
  const natural = period.to > last ? last : monthStart(period.to);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(null), [period.from, period.to]);
  const month = chosen ?? natural;
  const { data, error, loading } = useDb<Spent>(`spending?from=${month}&to=${monthEnd(month)}${accounts.length ? `&accounts=${accounts.join(',')}` : ''}`);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const name = (id: string) => state.categories.find((c) => c.id === id)?.name ?? id;
  const rows = (data?.budgets ?? []).map((b) => ({ ...b, spent: data!.categories.find((c) => c.id === b.id)?.value ?? 0 })).sort((a, b) => b.spent / b.monthly - a.spent / a.monthly);
  const free = state.categories.filter((c) => c.kind === 'expense' && !c.hidden && !rows.some((r) => r.id === c.id));
  const longer = period.from < month || period.to > monthEnd(month);
  return (
    <Card title="Monthly budgets"
      sub={<>{longer && `A budget is for one month, so this shows ${formatMonth(month)} and not the whole period.`}{accounts.length > 0 && ' Only the chosen accounts count.'}</>}
      aside={
        <div className="row">
          <Stepper unit="month" first={month <= monthStart(state.first!)} last={month >= last} onStep={(n) => setChosen(addMonths(month, n))}>{formatMonth(month)}</Stepper>
          {data && free.length > 0 && <Button icon="plus" onClick={() => setAdding(true)}>Add a budget</Button>}
        </div>
      }>
      {error && <Notice tone="bad">{error}</Notice>}
      {!data ? !error && <Spinner /> : (
        <Stale when={loading}>
          {!rows.length && <Empty>No budgets yet. Add one to say how much a category may cost a month.</Empty>}
          {rows.length > 0 && <p className="budget-total"><b>{formatIDR(sum(rows.map((r) => r.spent)))}</b> spent of {formatIDR(sum(rows.map((r) => r.monthly)))} budgeted</p>}
          <ul className="budgets">
            {rows.map((r) => {
              const left = r.monthly - r.spent;
              const tone = left < 0 ? 'bad' : r.spent >= r.monthly * 0.85 ? 'warn' : '';
              return (
                <li key={r.id}>
                  <div className="budget-head">
                    <b>{name(r.id)}</b>
                    <span className={`tag ${tone}`}>{tone && <Icon name="warn" size={13} />}{left < 0 ? `${formatIDR(-left)} over` : left === 0 ? 'All used' : `${formatIDR(left)} left`}</span>
                  </div>
                  <div className={`budget-meter ${tone}`} role="meter" aria-label={`${name(r.id)} budget used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((r.spent * 100) / r.monthly))} aria-valuetext={`${formatIDR(r.spent)} of ${formatIDR(r.monthly)}`}><i style={{ width: `${Math.min(100, (r.spent * 100) / r.monthly)}%` }} /></div>
                  <div className="budget-foot">
                    <small className="muted">{formatIDR(r.spent)} of {formatIDR(r.monthly)}</small>
                    <Button kind="link" small aria-label={`Change the ${name(r.id)} budget`} aria-expanded={editing === r.id} onClick={() => setEditing(editing === r.id ? null : r.id)}>Change</Button>
                  </div>
                  {editing === r.id && <BudgetForm id={r.id} monthly={r.monthly} onDone={() => setEditing(null)} />}
                </li>
              );
            })}
          </ul>
        </Stale>
      )}
      {adding && <Dialog title="Add a budget" onClose={() => setAdding(false)}><BudgetForm choices={free} onDone={() => setAdding(false)} /></Dialog>}
    </Card>
  );
}

function BudgetForm({ id, monthly, choices, onDone }: { id?: string; monthly?: number; choices?: { id: string; name: string }[]; onDone: () => void }) {
  const { send, toast } = useApp();
  const [category, setCategory] = useState(id ?? '');
  const [text, setText] = useState(monthly ? formatIDR(monthly, { symbol: false }) : '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: number | null, said: string) => {
    setBusy(true);
    try {
      await send('budgets', { category, monthly: value });
      toast(said);
      onDone();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = parseInput(text);
    if (!category) return setProblem('Choose a category.');
    if (!value || value < 0) return setProblem('Enter an amount like 1.500.000.');
    setProblem('');
    void save(value, 'Budget saved');
  };
  return (
    <form className="form-row budget-form" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onDone()}>
      {choices && (
        <Field label="Category">
          <Select value={category} aria-invalid={!!problem && !category} aria-describedby={problem ? 'budget-new' : undefined} onChange={(c) => (setCategory(c), setProblem(''))} options={[['', 'Choose a category'], ...choices.map((c) => [c.id, c.name] as const)]} />
        </Field>
      )}
      <Field label="Amount a month"><MoneyInput autoFocus={!!id} value={text} placeholder="1.500.000" aria-invalid={!!problem && !!category} aria-describedby={problem ? `budget-${id ?? 'new'}` : undefined} onChange={(e) => (setText(e.target.value), setProblem(''))} /></Field>
      <div className="row">
        <Button type="submit" kind="primary" busy={busy}>{id ? 'Save' : 'Set budget'}</Button>
        {id && <><Button onClick={onDone}>Cancel</Button><Button kind="ghost" icon="trash" disabled={busy} onClick={() => save(null, 'Budget removed')}>Remove</Button></>}
      </div>
      {problem && <div className="problem" id={`budget-${id ?? 'new'}`}><Notice tone="bad">{problem}</Notice></div>}
    </form>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { addMonths, formatDate, formatMonth, monthEnd, monthStart } from '../../../shared/dates.ts';
import { formatIDR, formatShort, parseInput, sum } from '../../../shared/money.ts';
import { chosenMerchant, useApp, useDb, Welcome } from '../app.tsx';
import { Button, Card, Empty, Field, Filters, Icon, Money, Notice, PageHead, Spinner, Stale, Stat } from '../ui.tsx';
import './spending.css';

interface Category { id: string; name: string; kind: 'expense' | 'fees' | 'todo'; value: number; before: number; budget: number | null; merchants: { key: string; name: string; value: number; count: number }[] }
interface Spent { categories: Category[]; total: number; before: { from: string; to: string; total: number }; budgets: { id: string; monthly: number }[] }

export default function Spending() {
  const { state, filter, period } = useApp();
  const { data, error, loading } = useDb<Spent>(state.n ? `spending?${filter}` : null);
  if (!state.n) return <Welcome />;
  // Comparing with months that have no statements would say spending went up when it did not.
  const compare = !!data && data.before.from >= monthStart(state.first!);
  return (
    <>
      <PageHead title="Spending & budgets" />
      <Filters />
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
            <Categories data={data} compare={compare} />
          </div>
        </Stale>
      )}
      <Budgets />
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

function Categories({ data, compare }: { data: Spent; compare: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const top = Math.max(1, ...data.categories.map((c) => c.value));
  if (!data.categories.length) return <Card title="By category"><Empty>No spending in this period.</Empty></Card>;
  return (
    <Card title="By category" sub={compare ? 'Open a category to see where it went. The change is against the period before.' : 'Open a category to see where it went.'}>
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
                  {merchants.length > 0 && (
                    <ul>
                      {merchants.map((m) => (
                        <li key={m.key}><a href={`#/transactions?category=${c.id}&merchant=chosen`} onClick={() => chosenMerchant.set(m.key.slice(2))}>{m.name}</a><small className="muted">{m.count} {m.count === 1 ? 'transaction' : 'transactions'}</small><Money value={m.value} /></li>
                      ))}
                      {rest > 0 && <li><span>Everyone else</span><small /><Money value={rest} /></li>}
                    </ul>
                  )}
                  <a href={c.id === 'none' ? '#/transactions?tab=needs' : `#/transactions?category=${c.id}`}>{c.id === 'none' ? 'Give these a category' : `All ${c.name} transactions`}</a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <details className="as-table">
        <summary>Show as a table</summary>
        <div className="scroll">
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
      </details>
    </Card>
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
  const name = (id: string) => state.categories.find((c) => c.id === id)?.name ?? id;
  const rows = (data?.budgets ?? []).map((b) => ({ ...b, spent: data!.categories.find((c) => c.id === b.id)?.value ?? 0 })).sort((a, b) => b.spent / b.monthly - a.spent / a.monthly);
  const free = state.categories.filter((c) => c.kind === 'expense' && !rows.some((r) => r.id === c.id));
  const longer = period.from < month || period.to > monthEnd(month);
  return (
    <Card id="budgets" title="Monthly budgets"
      sub={<>{longer && `A budget is for one month, so this shows ${formatMonth(month)} and not the whole period.`}{accounts.length > 0 && ' Only the chosen accounts count.'}</>}
      aside={<span className="stepper"><Button kind="ghost" icon="left" aria-label="Previous month" disabled={month <= monthStart(state.first!)} onClick={() => setChosen(addMonths(month, -1))} /><b aria-live="polite">{formatMonth(month)}</b><Button kind="ghost" icon="right" aria-label="Next month" disabled={month >= last} onClick={() => setChosen(addMonths(month, 1))} /></span>}>
      {error && <Notice tone="bad">{error}</Notice>}
      {!data ? !error && <Spinner /> : (
        <Stale when={loading}>
          {!rows.length && <Empty>No budgets yet. Pick a category below and say how much it may cost a month.</Empty>}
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
                    <Button kind="ghost" aria-label={`Change the ${name(r.id)} budget`} aria-expanded={editing === r.id} onClick={() => setEditing(editing === r.id ? null : r.id)}>Change</Button>
                  </div>
                  {editing === r.id && <BudgetForm id={r.id} monthly={r.monthly} onDone={() => setEditing(null)} />}
                </li>
              );
            })}
          </ul>
          {free.length > 0 && <BudgetForm choices={free} />}
        </Stale>
      )}
    </Card>
  );
}

function BudgetForm({ id, monthly, choices, onDone }: { id?: string; monthly?: number; choices?: { id: string; name: string }[]; onDone?: () => void }) {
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
      if (onDone) onDone();
      else (setCategory(''), setText(''));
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
    <form className={id ? 'budget-form' : 'budget-form new'} onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onDone?.()}>
      {choices && (
        <Field label="Add a budget for">
          <select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Choose a category</option>{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </Field>
      )}
      <Field label="Amount a month (Rp)"><input inputMode="decimal" autoFocus={!!id} value={text} placeholder="1.500.000" aria-invalid={!!problem} aria-describedby={problem ? `budget-${id ?? 'new'}` : undefined} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="row">
        <Button type="submit" kind="primary" busy={busy}>{id ? 'Save' : 'Set budget'}</Button>
        {id && <><Button onClick={onDone}>Cancel</Button><Button kind="ghost" icon="trash" disabled={busy} onClick={() => save(null, 'Budget removed')}>Remove</Button></>}
      </div>
      {problem && <p className="problem" role="alert" id={`budget-${id ?? 'new'}`}>{problem}</p>}
    </form>
  );
}

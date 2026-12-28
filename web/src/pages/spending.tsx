import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import type { Spent, SpentCategory, Trends as TrendsReply } from '../../../shared/api.ts';
import { addMonths, diffDays, formatDate, formatMonth, monthEnd, monthStart } from '../../../shared/dates.ts';
import { formatIDR, formatShort } from '../money.ts';
import { parseInput } from '../../../shared/money.ts';
import { chosenMerchant, useApp, useDb, useRoute, Welcome } from '../app.tsx';
import { useWidth } from '../charts.tsx';
import { usually } from '../lines.tsx';
import { CategoryMark, hueOf, Mark } from '../marks.tsx';
import { shareOf } from '../sankey.tsx';
import { AccountPicker, AsTable, Bar, BigMoney, Button, Card, Chip, Dialog, Empty, Field, Filters, Icon, LinkButton, Money, MoneyInput, Notice, PageHead, periodName, Select, Spinner, Stale, Stepper, Tabs } from '../ui.tsx';
import { MonthBars, Trends } from './trends.tsx';
import './spending.css';

export default function Spending() {
  const { state, accounts, setAccounts } = useApp();
  const [, params] = useRoute();
  if (!state.n) return <Welcome />;
  return (
    <>
      <PageHead title="Spending & budgets" help={(
        <>
          <h3>Budgets</h3>
          <ul>
            <li>A budget is for one calendar month. Earlier months are measured against the budgets you have now.</li>
            <li>While your statements stop before the month ends, a line on each bar shows how far the month is. A bar beyond that line is spent faster than the month goes.</li>
          </ul>
          <h3>Trends</h3>
          <ul>
            <li>The last 12 months, up to the month of your newest transaction and not up to today, because statements arrive late. The amounts of a month are the same as on the Categories tab for that month.</li>
            <li>A month is partial when your statements start after its first day or end before its last day. It is drawn lighter and marked as partial, and it is left out of the average and the trend, so a short month never reads as a drop.</li>
            <li>The trend compares the last 3 full months with the 3 full months before them. It says rising or falling when the change is at least 15% and at least Rp100.000 a month; anything smaller is steady. When only one month makes the difference, such as a holiday, it says that one month stands out. With fewer than 6 full months there is no trend yet.</li>
            <li>Each category has its own scale, so it shows the shape of one category. Compare categories by their average a month.</li>
          </ul>
        </>
      )}>
        <div className="sp-head">{['budgets', 'trends'].includes(params.get('tab') ?? '') ? <div className="filters"><AccountPicker accounts={state.accounts.filter((a) => a.transactions > 0)} chosen={accounts} onChange={setAccounts} /></div> : <Filters />}</div>
      </PageHead>
      <Tabs label="Spending and budgets" tabs={[{ id: 'categories', name: 'Categories' }, { id: 'budgets', name: 'Budgets' }, { id: 'trends', name: 'Trends' }]}>
        {(tab) => tab === 'trends' ? <Trends /> : tab === 'budgets' ? <Budgets /> : <Categories />}
      </Tabs>
    </>
  );
}

function Categories() {
  const { state, filter } = useApp();
  const { data, error, loading } = useDb<Spent>(`spending?${filter}`);
  // The category under the pointer or the keyboard, and the one that is open. The hero follows them.
  const [hot, setHot] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Spinner rows={9} />;
  // Comparing with months that have no statements would say spending went up when it did not.
  const compare = data.before.from >= monthStart(state.first!);
  const toggle = (id: string) => setOpen(open === id ? null : id);
  return (
    <Stale when={loading}>
      <div className="sp">
        <Hero data={data} compare={compare} shown={data.categories.find((c) => c.id === (hot ?? open))} onHot={setHot} onPick={(id) => {
          setOpen(id);
          if (matchMedia('(hover: hover)').matches) document.getElementById(`sp-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }} />
        <Card>
          {!data.categories.length ? <Empty>No spending in this period.</Empty> : (
            <ul className="sp-list" onPointerLeave={() => setHot(null)}>
              {data.categories.map((c) => <Row key={c.id} c={c} data={data} compare={compare} open={open === c.id} lit={hot === c.id} onToggle={() => toggle(c.id)} onHot={setHot} />)}
            </ul>
          )}
        </Card>
      </div>
    </Stale>
  );
}

/** The total and what it is made of. Pointing at a part, or at its row below, shows that category instead. */
function Hero({ data, compare, shown, onHot, onPick }: { data: Spent; compare: boolean; shown?: SpentCategory; onHot: (id: string | null) => void; onPick: (id: string) => void }) {
  const { state, period } = useApp();
  const [box, width] = useWidth<HTMLDivElement>();
  const top = Math.max(data.total, compare ? data.before.total : 0, 1);
  const part = (value: number, c: SpentCategory) => ({ '--c': hueOf(c.id), flexGrow: value } as CSSProperties);
  const room = (c: SpentCategory) => (c.value / data.total) * width;
  const [now, before] = shown ? [shown.value, shown.before] : [data.total, data.before.total];
  return (
    <section className="hero sp-hero" aria-label="Spending">
      <header>
        <p>{shown ? shown.name : 'Spending, with fees and interest'} <span>{periodName(period)}</span></p>
        {data.categories.length > 0 && <AsTable title="Spending by category"><CategoryTable data={data} compare={compare} /></AsTable>}
      </header>
      <BigMoney value={now} />
      <p className="sp-said">{[shown && `${shareOf(now, data.total)} of spending`, compare && (now === before ? change(now, before) : `${change(now, before)}${now && before ? ' than the period before' : ''}`)].filter(Boolean).join(' · ') || `${data.categories.filter((c) => c.value > 0).length} categories`}</p>
      {data.total > 0 && (
        // The rows below do the same for a keyboard and a screen reader.
        <div ref={box} className="sp-strip" data-focus={!!shown || undefined} aria-hidden="true" onPointerLeave={() => onHot(null)} style={{ width: `${(data.total / top) * 100}%` }}>
          {data.categories.filter((c) => c.value > 0).map((c) => (
            <button key={c.id} className="cat sp-part" tabIndex={-1} data-lit={shown?.id === c.id || undefined} style={part(c.value, c)} title={c.name}
              onPointerEnter={(e) => e.pointerType !== 'touch' && onHot(c.id)} onClick={() => onPick(c.id)}>
              {room(c) > c.name.length * 7.4 + 20 && <b>{c.name}</b>}{room(c) > 44 && <span>{shareOf(c.value, data.total)}</span>}
            </button>
          ))}
        </div>
      )}
      {compare && data.before.total > 0 && (
        <div className="sp-before">
          <div className="sp-strip" data-focus={!!shown || undefined} aria-hidden="true" style={{ width: `${(data.before.total / top) * 100}%` }}>{data.categories.filter((c) => c.before > 0).map((c) => <i key={c.id} data-lit={shown?.id === c.id || undefined} style={part(c.before, c)} />)}</div>
          <p>The period before: <b>{formatIDR(before)}</b>, {formatDate(data.before.from)} to {formatDate(data.before.to)}</p>
        </div>
      )}
      {!compare && <p className="sp-note">Your statements start on {formatDate(state.first!)}, so there is no full period before this one to compare with. Try a shorter period.</p>}
      {period.to > monthEnd(state.last!) && <p className="sp-note">Your transactions end on {formatDate(state.last!)}, so this period is not complete.</p>}
    </section>
  );
}

/** The change in words, so it never depends on colour. */
function change(now: number, before: number): string {
  if (now === before) return now ? 'Same as before' : 'Nothing spent';
  if (!before) return 'Nothing before';
  if (!now) return `Nothing now, ${formatShort(before)} before`;
  const share = Math.round((Math.abs(now - before) * 100) / before);
  return `${formatShort(Math.abs(now - before))}${share > 0 && share < 1000 ? ` (${share}%)` : ''} ${now > before ? 'more' : 'less'}`;
}
/** Colour only for a move of 15% or more, the same bar as a trend. */
const tone = (now: number, before: number) => (Math.abs(now - before) * 100 < before * 15 ? '' : now > before ? 'up' : 'down');

function Row({ c, data, compare, open, lit, onToggle, onHot }: { c: SpentCategory; data: Spent; compare: boolean; open: boolean; lit: boolean; onToggle: () => void; onHot: (id: string | null) => void }) {
  const top = Math.max(1, data.categories[0]!.value);
  return (
    <li id={`sp-${c.id}`}>
      <button className="cat sp-row" data-compare={compare || undefined} data-lit={lit || undefined} aria-expanded={open} aria-controls={`sp-more-${c.id}`} onClick={onToggle}
        onPointerEnter={(e) => e.pointerType !== 'touch' && onHot(c.id)} onFocus={(e) => e.target.matches(':focus-visible') && onHot(c.id)} onBlur={() => onHot(null)}>
        <CategoryMark id={c.id} />
        <b>{c.name}</b>
        {c.value > 0 ? <Bar value={c.value / top} color={hueOf(c.id)} /> : <span className="bar-track" />}
        <span className="sp-share">{shareOf(c.value, data.total)}</span>
        <Money value={c.value} strong />
        {compare && <small className={`sp-change ${tone(c.value, c.before)}`}>{change(c.value, c.before)}</small>}
        <Icon name="right" size={15} />
      </button>
      {open && (
        <div className="sp-more" id={`sp-more-${c.id}`}>
          <LinkButton small href={c.id === 'none' ? '#/transactions?tab=needs' : `#/transactions?category=${c.id}`}>{c.id === 'none' ? 'Give these a category' : `All ${c.name} transactions`}</LinkButton>
          {c.merchants.length > 0 && (
            <ul>
              {c.merchants.map((m) => (
                <li key={m.key}><a href={`#/transactions?category=${c.id}&merchant=chosen`} onClick={() => chosenMerchant.set(m.key)}>
                  <Mark small name={m.name} category={c.id} /><span>{m.name}</span><small>{m.count} {m.count === 1 ? 'transaction' : 'transactions'}</small><Money value={m.value} />
                </a></li>
              ))}
              {c.rest > 0 && <li><div><span className="mark small plain"><Icon name="more" size={15} /></span><span>Everyone else</span><small /><Money value={c.rest} /></div></li>}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function CategoryTable({ data, compare }: { data: Spent; compare: boolean }) {
  return (
    <div className="scroll sp-table">
      <table>
        <thead><tr><th scope="col">Category</th><th scope="col" className="num">Spent</th><th scope="col" className="num">Share</th>{compare && <><th scope="col" className="num">Before</th><th scope="col" className="num">Change</th></>}</tr></thead>
        <tbody>
          {[...data.categories, { id: 'total', name: 'Total', value: data.total, before: data.before.total }].map((c) => (
            <tr key={c.id}>
              <th scope="row">{c.name}</th><td className="num">{formatIDR(c.value)}</td><td className="num">{shareOf(c.value, data.total)}</td>
              {compare && <><td className="num">{formatIDR(c.before)}</td><td className="num">{formatIDR(c.value - c.before, { sign: true })}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What a category usually costs a month, for the ones without a budget. */
interface Offer { id: string; name: string; usual: number | null }

function Budgets() {
  const { state, period, accounts } = useApp();
  const last = monthStart(state.last!);
  const natural = period.to > last ? last : monthStart(period.to);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(null), [period.from, period.to]);
  const month = chosen ?? natural;
  const only = accounts.length ? `accounts=${accounts.join(',')}` : '';
  const { data, error, loading } = useDb<Spent>(`spending?from=${month}&to=${monthEnd(month)}&${only}`);
  const history = useDb<TrendsReply>(`trends?${only}`);
  // A budget counts every account, so what is usual does too.
  const usual = useDb<TrendsReply>('trends?');
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<Offer | true | null>(null);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Spinner rows={8} />;
  const name = (id: string) => state.categories.find((c) => c.id === id)?.name ?? id;
  const rows = [...data.budgets].sort((a, b) => b.spent / b.monthly - a.spent / a.monthly);
  const free: Offer[] = state.categories.filter((c) => c.kind === 'expense' && !c.hidden && !rows.some((r) => r.id === c.id))
    .map((c) => ({ id: c.id, name: c.name, usual: usual.data?.categories.find((t) => t.id === c.id)?.average || null })).sort((a, b) => (b.usual ?? 0) - (a.usual ?? 0));
  // How far the statements are into the month, or null when they cover all of it.
  const days = diffDays(monthEnd(month), month) + 1;
  const gone = month === last && state.last! < monthEnd(month) ? diffDays(state.last!, month) + 1 : null;
  const all = data.budgeted, over = rows.filter((r) => r.left < 0).length;
  return (
    <Stale when={loading}>
      <div className="sp">
        {rows.length > 0 && (
          <section className="hero" aria-label="Budgets together">
            <header>
              <p>{all.left < 0 ? 'Over your budgets' : 'Left of your budgets'}{accounts.length > 0 && <span>Only the chosen accounts count</span>}</p>
              <Stepper unit="month" first={month <= monthStart(state.first!)} last={month >= last} onStep={(n) => setChosen(addMonths(month, n))}>{formatMonth(month)}</Stepper>
            </header>
            <BigMoney value={Math.abs(all.left)} />
            <p className="sp-said">
              {formatIDR(all.spent)} spent of {formatIDR(all.monthly)}, {shareOf(all.spent, all.monthly)}
              {gone && <> · your transactions reach {formatDate(state.last!)}, {shareOf(gone, days)} of the month</>}
              {over > 0 && <span className="bud-over"><Icon name="warn" size={13} />{over} over budget</span>}
            </p>
            {history.data && <MonthBars months={history.data.months} values={history.data.budgeted} limit={all.monthly} limitName="Budget" chosen={month} onChoose={setChosen} label="Spending in these categories by month" />}
          </section>
        )}
        <Card title="Monthly budgets" aside={free.length > 0 && <Button icon="plus" onClick={() => setAdding(true)}>Add a budget</Button>}>
          {!rows.length && <Empty>No budgets yet. Add one to say how much a category may cost a month.</Empty>}
          {free.some((o) => o.usual) && (
            <div className="bud-offers" role="group" aria-label="Categories without a budget">
              <span>No budget yet</span>
              {free.filter((o) => o.usual).slice(0, 4).map((o) => <Chip key={o.id} aria-label={`Set a budget for ${o.name}, usually ${usually(o.usual!)} a month`} onClick={() => setAdding(o)}><i style={{ background: hueOf(o.id) }} />{o.name}<small>usually {formatShort(o.usual!)}</small></Chip>)}
            </div>
          )}
          <ul className="bud-list">
            {rows.map((r) => {
              const tone = r.left < 0 ? 'bad' : r.spent >= r.monthly * 0.85 ? 'warn' : '';
              const scale = Math.max(r.spent, r.monthly), part = (v: number) => `${(v / scale) * 100}%`;
              return (
                <li key={r.id}>
                  <CategoryMark id={r.id} />
                  <span className="bud-name"><b>{name(r.id)}</b><small>{formatIDR(r.spent)} of {formatIDR(r.monthly)}</small><Button id={`change-${r.id}`} kind="ghost" small aria-label={`Change the ${name(r.id)} budget`} aria-expanded={editing === r.id} onClick={() => setEditing(editing === r.id ? null : r.id)}>Change</Button></span>
                  <span className={`bud-left ${tone}`}>{tone && <Icon name="warn" size={14} />}{r.left < 0 ? `${formatIDR(-r.left)} over` : r.left === 0 ? 'All used' : `${formatIDR(r.left)} left`}</span>
                  <div className="bud-bar" role="meter" aria-label={`${name(r.id)} budget used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((r.spent * 100) / r.monthly))} aria-valuetext={`${formatIDR(r.spent)} of ${formatIDR(r.monthly)}`} style={{ '--c': hueOf(r.id) } as CSSProperties}>
                    <i style={{ width: part(Math.min(r.spent, r.monthly)) }} />{r.left < 0 && <em style={{ left: part(r.monthly) }} />}
                    {gone && <b style={{ left: part((r.monthly * gone) / days) }} title={`${shareOf(gone, days)} of the month`} />}
                  </div>
                  {editing === r.id && <BudgetForm id={r.id} monthly={r.monthly} onDone={() => (setEditing(null), document.getElementById(`change-${r.id}`)?.focus())} />}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      {adding && <Dialog title="Add a budget" onClose={() => setAdding(null)}><BudgetForm offers={free} offer={adding === true ? undefined : adding} onDone={() => setAdding(null)} /></Dialog>}
    </Stale>
  );
}

/** A usual amount as a budget to start from: up to the next Rp10.000. */
const round = (usual: number | null | undefined) => (usual ? formatIDR(Math.ceil(usual / 10_000_00) * 10_000_00, { symbol: false }) : '');

/** With `id` it changes that budget, with `offers` it makes a new one, starting from `offer` when one was chosen. */
function BudgetForm({ id, monthly, offers, offer, onDone }: { id?: string; monthly?: number; offers?: Offer[]; offer?: Offer; onDone: () => void }) {
  const { send, toast } = useApp();
  const [category, setCategory] = useState(id ?? offer?.id ?? '');
  const [text, setText] = useState(monthly ? formatIDR(monthly, { symbol: false }) : round(offer?.usual));
  const [typed, setTyped] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const usual = offers?.find((o) => o.id === category)?.usual;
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
    <form className={offers ? 'form' : 'form-row bud-form'} onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onDone()}>
      {offers && (
        <Field label="Category">
          <Select autoFocus={!offer} value={category} aria-invalid={!!problem && !category} aria-describedby={problem ? 'budget-new' : undefined} options={[['', 'Choose a category'], ...offers.map((o) => [o.id, o.name] as const)]} onChange={(c) => {
            setCategory(c);
            setProblem('');
            if (!typed) setText(round(offers.find((o) => o.id === c)?.usual));
          }} />
        </Field>
      )}
      <Field label="Amount a month" hint={usual ? `Usually ${usually(usual)} a month, the average of your full months` : undefined}><MoneyInput autoFocus={!!(id || offer)} value={text} placeholder="1.500.000" aria-invalid={!!problem && !!category} aria-describedby={problem ? `budget-${id ?? 'new'}` : undefined} onChange={(e) => (setText(e.target.value), setTyped(true), setProblem(''))} /></Field>
      {problem && offers && <div id="budget-new"><Notice tone="bad">{problem}</Notice></div>}
      <div className={offers ? 'row end' : 'row'}>
        <Button type="submit" kind="primary" busy={busy}>{id ? 'Save' : 'Set budget'}</Button>
        {id && <><Button onClick={onDone}>Cancel</Button><Button kind="ghost" icon="trash" disabled={busy} onClick={() => save(null, 'Budget removed')}>Remove</Button></>}
      </div>
      {problem && !offers && <div className="problem" id={`budget-${id}`}><Notice tone="bad">{problem}</Notice></div>}
    </form>
  );
}

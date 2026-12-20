import { useEffect, useRef, useState } from 'react';
import type { LedgerRow } from '../../../shared/api.ts';
import { CATEGORY } from '../../../shared/categories.ts';
import { formatDate } from '../../../shared/dates.ts';
import { formatIDR } from '../../../shared/money.ts';
import { chosenMerchant, go, useApp, useDb, useParams, Welcome } from '../app.tsx';
import { TxList } from '../tx.tsx';
import { Button, Card, CategorySelect, Empty, Filters, Icon, Money, Notice, PageHead, Spinner, Stale } from '../ui.tsx';
import './transactions.css';

const TABS = ['all', 'needs', 'transfers'] as const;

export default function Transactions() {
  const { state } = useApp();
  const params = useParams();
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'all';
  const bar = useRef<HTMLDivElement>(null);
  if (!state.n) return <Welcome />;
  const open = (t: (typeof TABS)[number]) => go(t === 'all' ? 'transactions' : `transactions?tab=${t}`);
  const names = { all: 'All', needs: 'Needs a category', transfers: 'Transfers' };
  const counts = { all: 0, needs: state.needs, transfers: state.suggested };
  return (
    <>
      <PageHead title="Transactions" />
      <div className="tabbar" role="tablist" aria-label="Transactions" ref={bar} onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        const next = (TABS.indexOf(tab) + step + TABS.length) % TABS.length;
        open(TABS[next]!);
        (bar.current?.children[next] as HTMLElement).focus();
      }}>
        {TABS.map((t) => (
          <button key={t} role="tab" id={`tab-${t}`} aria-selected={t === tab} aria-controls="tab-panel" tabIndex={t === tab ? 0 : -1} onClick={() => open(t)}>
            {names[t]}{counts[t] > 0 && <b className="badge">{counts[t]}</b>}
          </button>
        ))}
      </div>
      <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="tx-panel">
        {tab === 'all' ? <All key={params.toString()} params={params} /> : tab === 'needs' ? <Needs /> : <Transfers />}
      </div>
    </>
  );
}

const PAGE = 100;

function All({ params }: { params: URLSearchParams }) {
  const { state, filter } = useApp();
  const [text, setText] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(text);
  const [category, setCategory] = useState(params.get('category') ?? '');
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => setLimit(PAGE), [q, category, filter]);
  const merchant = params.has('merchant') ? chosenMerchant.get() : null, statement = params.get('import');
  const extra = new URLSearchParams({ limit: String(limit), ...(q && { q }), ...(category && { category }), ...(merchant && { merchant }), ...(statement && { import: statement }) });
  // A statement shows whole, whatever period is chosen for the rest of the app.
  const { data, error, loading } = useDb<{ rows: LedgerRow[]; total: number; moneyIn: number; moneyOut: number }>(`transactions?${statement ? '' : `${filter}&`}${extra}`);
  const kinds = [['income', 'Income'], ['expense', 'Spending'], ['debt', 'Debt'], ['savings', 'Savings'], ['fees', 'Fees & interest']] as const;
  return (
    <>
      {!statement && <Filters />}
      <div className="filters">
        <label className="search"><span className="sr">Search</span><Icon name="search" size={16} /><input type="search" placeholder="Search name, text or amount" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          <option value="none">Needs a category</option>
          <option value="transfer">Own transfers</option>
          {kinds.map(([k, name]) => <optgroup key={k} label={name}>{state.categories.filter((c) => c.kind === k).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
        </select>
        {(merchant || statement) && <Button icon="close" onClick={() => go('transactions')}>{merchant ? `Only ${data?.rows[0]?.merchant ?? 'one merchant'}` : 'Only one statement'}</Button>}
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {data ? (
        <Card>
          <Stale when={loading}>
            <p className="tx-total" role="status"><b>{data.total} {data.total === 1 ? 'transaction' : 'transactions'}</b><span>In <Money value={data.moneyIn} /></span><span>Out <Money value={data.moneyOut} /></span>{!category && <span className="muted">own transfers included</span>}</p>
            <TxList rows={data.rows} empty="Nothing matches. Try a longer period or fewer filters." />
            {data.rows.length < data.total && <Button className="more" onClick={() => setLimit(limit + PAGE * 2)} busy={loading}>Show more ({data.total - data.rows.length} left)</Button>}
          </Stale>
        </Card>
      ) : !error && <Spinner />}
    </>
  );
}

interface Group { keys: string[]; names: string[]; name: string; count: number; spent: number; received: number; last: string; sample: string; person: boolean }
/** `own` holds the marked transactions as [out, in] pairs, which is what undoing them needs. */
type Choice = { category: string } | { own: [number | null, number | null][] };

const QUICK = {
  shop: ['food', 'groceries', 'shopping', 'transport', 'other'],
  person: ['family', 'housing', 'food', 'other'],
  income: ['salary', 'other_income', 'family'],
};
const SHORT: Record<string, string> = { food: 'Food', groceries: 'Groceries', transport: 'Transport', family: 'Family', other: 'Other', other_income: 'Other income' };

function Needs() {
  const { send, state } = useApp();
  const { data, error } = useDb<Group[]>('needs');
  const all = useDb<{ totals: { spending: number; uncategorised: number } }>(`flow?from=${state.first}&to=${state.last}`);
  // The list keeps its order while it is being worked through, so nothing moves under the pointer.
  const [list, setList] = useState<Group[] | null>(null);
  const [done, setDone] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (data) setList((old) => (old ? [...old, ...data.filter((g) => !old.some((o) => o.keys.some((k) => g.keys.includes(k))))] : data));
  }, [data]);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!list) return <Spinner />;
  const id = (g: Group) => g.keys[0]!;
  // Buttons stay enabled while saving, because a disabled button loses the keyboard focus.
  const settle = async (g: Group, work: () => Promise<Choice | null>) => {
    if (busy) return;
    setBusy(id(g));
    try {
      const choice = await work();
      setDone(({ [id(g)]: _, ...rest }) => (choice ? { ...rest, [id(g)]: choice } : rest));
    } catch { /* already shown */ } finally {
      setBusy(null);
    }
  };
  const choose = (g: Group, category: string | null) => settle(g, async () => {
    await clearOwn(g);
    await send('merchants/category', { keys: g.keys, category });
    return category ? { category } : null;
  });
  const clearOwn = async (g: Group) => {
    const c = done[id(g)];
    if (c && 'own' in c) await send('transfers/decide', { ids: c.own, decision: 'undecided' });
  };
  const t = all.data?.totals;
  const share = t && t.spending > 0 ? Math.floor(((t.spending - t.uncategorised) * 100) / t.spending) : null;
  const finished = Object.keys(done).length;
  return (
    <Card title="Give these a category" sub="One choice covers every past and future transaction with that name. Largest amounts come first."
      aside={finished > 0 && <Button onClick={() => (setList(data), setDone({}))}>Hide {finished} finished</Button>}>
      {share !== null && (
        <div className="needs-progress">
          <div className="meter" role="meter" aria-label="Spending with a category" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><i style={{ width: `${share}%` }} /></div>
          <span>{share}% of spending has a category</span>
        </div>
      )}
      {state.suggested > 0 && <Notice action={<Button onClick={() => go('transactions?tab=transfers')}>Review</Button>}>{state.suggested} possible transfers between your own accounts are waiting under Transfers. They count as spending without a category until you decide.</Notice>}
      {!list.length && <Empty>Everything has a category. New names will show up here after the next import.</Empty>}
      <ul className="needs">
        {list.map((g) => {
          const choice = done[id(g)];
          const picked = choice && 'category' in choice ? choice.category : null;
          const income = g.received > g.spent;
          const quick = income ? QUICK.income : g.person ? QUICK.person : QUICK.shop;
          return (
            <li key={id(g)} className={choice ? 'done' : undefined} aria-busy={busy === id(g)}>
              <div className="needs-who">
                <b>{g.name}</b>
                <small>
                  {g.count} {g.count === 1 ? 'transaction' : 'transactions'}, last {formatDate(g.last)}
                  {g.names.length > 1 && ` · ${g.names.length} similar names`}
                </small>
                <details><summary>Details</summary>{g.names.length > 1 && <p>{g.names.join(', ')}</p>}<p className="raw">{g.sample}</p></details>
              </div>
              <div className="needs-sum">
                {g.spent > 0 && <span>{formatIDR(g.spent)} out</span>}
                {g.received > 0 && <span className="money in">{formatIDR(g.received)} in</span>}
              </div>
              <div className="needs-pick" role="group" aria-label={`Category for ${g.name}`}>
                {quick.map((c) => <button key={c} className="chip" aria-pressed={picked === c} onClick={() => choose(g, picked === c ? null : c)}>{SHORT[c] ?? CATEGORY.get(c)!.name}</button>)}
                {g.person && <button className="chip" aria-pressed={!!choice && 'own' in choice} onClick={() => settle(g, async () => {
                  if (choice && 'own' in choice) return clearOwn(g).then(() => null);
                  if (picked) await send('merchants/category', { keys: g.keys, category: null });
                  return { own: (await send<{ transfers: [number | null, number | null][] }>('transfers/mark', { key: g.keys[0] })).transfers };
                })}><Icon name="swap" size={14} /> My own transfer</button>}
                <CategorySelect value={picked && !quick.includes(picked) ? picked : null} none="More…" label={`Other category for ${g.name}`} onChange={(c) => c && choose(g, c)} />
                <span className="needs-state" role="status">{choice && <><Icon name="check" size={15} /> {picked ? CATEGORY.get(picked)!.name : 'Own transfer'} <button onClick={(e) => {
                  e.currentTarget.closest('li')!.querySelector<HTMLElement>('.chip')!.focus(); // this button is about to go away
                  void settle(g, async () => (picked ? await send('merchants/category', { keys: g.keys, category: null }) : await clearOwn(g), null));
                }}>Undo</button></>}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

interface Transfer {
  id: number; status: 'auto' | 'confirmed' | 'suggested' | 'rejected'; kind: 'own' | 'card' | 'wallet'; reason: string;
  out_id: number | null; out_account: number | null; out_date: string | null; out_text: string | null; out_amount: number | null;
  in_id: number | null; in_account: number | null; in_date: string | null; in_text: string | null; in_amount: number | null;
}
type Decision = 'confirmed' | 'rejected' | 'undecided';
const ABSENT = { wallet: 'That wallet is not imported.', card: 'The other side of this card payment is not imported.', own: 'No matching transaction in an imported account.' };

function Transfers() {
  const { send, toast } = useApp();
  const { data, error, loading } = useDb<Transfer[]>('transfers');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(25);
  const spot = useRef<{ list: Element; at: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const locked = busy || loading;
  // A decided pair leaves the list, so the keyboard moves on to the pair that takes its place.
  useEffect(() => {
    if (!spot.current) return;
    const { list, at } = spot.current;
    const row = list.isConnected ? (list.children[at] ?? list.lastElementChild) : panel.current?.querySelector('.pair');
    if (document.activeElement === document.body) row?.querySelector('button')?.focus({ preventScroll: true });
    spot.current = null;
  }, [data]);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Spinner />;
  const decide = async (list: Transfer[], decision: Decision, said: string) => {
    const row = document.activeElement?.closest('.pair');
    if (row) spot.current = { list: row.parentElement!, at: [...row.parentElement!.children].indexOf(row) };
    setBusy(true);
    try {
      await send('transfers/decide', { ids: list.map((x) => [x.out_id, x.in_id]), decision });
      toast(said);
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  const suggested = Map.groupBy(data.filter((x) => x.status === 'suggested'), (x) => x.reason);
  const applied = data.filter((x) => x.status === 'auto' || x.status === 'confirmed');
  const rejected = data.filter((x) => x.status === 'rejected');
  return (
    <div className="tx-panel" ref={panel}>
      <Card title="To review" sub={suggested.size > 0 && 'These look like money moving between your own accounts. They still count as income and spending until you confirm them.'}>
        {!suggested.size && <p className="muted">Nothing to review.</p>}
        {[...suggested].map(([reason, list]) => (
          <section key={reason} className="pairs">
            <header><h3>{reason}</h3>{list.length > 1 && <Button disabled={locked} icon="check" onClick={() => decide(list, 'confirmed', `${list.length} transfers confirmed`)}>Confirm all {list.length}</Button>}</header>
            <ul>{list.map((x) => (
              <Pair key={x.id} x={x}>
                <Button kind="primary" disabled={locked} onClick={() => decide([x], 'confirmed', 'Transfer confirmed')}>Confirm</Button>
                <Button disabled={locked} onClick={() => decide([x], 'rejected', 'Counted as income or spending')}>Not a transfer</Button>
              </Pair>
            ))}</ul>
          </section>
        ))}
      </Card>
      <Card title={`Applied (${applied.length})`} sub="Left out of income and spending, so nothing is counted twice.">
        {!applied.length && <Empty>No transfers yet. They appear once two of your accounts are imported.</Empty>}
        <ul className="pairs">{applied.slice(0, shown).map((x) => (
          <Pair key={x.id} x={x} note={`${x.reason}.`}>
            {x.status === 'confirmed' && <Button disabled={locked} onClick={() => decide([x], 'undecided', 'Your confirmation was removed')}>Undo</Button>}
            <Button disabled={locked} onClick={() => decide([x], 'rejected', 'Counted as income or spending')}>Not a transfer</Button>
          </Pair>
        ))}</ul>
        {applied.length > shown && <Button className="more" onClick={() => setShown(shown + 100)}>Show more ({applied.length - shown} left)</Button>}
      </Card>
      {rejected.length > 0 && (
        <details className="card rejected">
          <summary>Not transfers ({rejected.length})</summary>
          <p className="muted">You said these are not your own transfers. They count as income and spending.</p>
          <ul className="pairs">{rejected.map((x) => <Pair key={x.id} x={x}><Button disabled={locked} onClick={() => decide([x], 'undecided', 'Checked again')}>Check again</Button></Pair>)}</ul>
        </details>
      )}
    </div>
  );
}

function Pair({ x, note, children }: { x: Transfer; note?: string; children: React.ReactNode }) {
  const { state } = useApp();
  const name = (id: number | null) => state.accounts.find((a) => a.id === id)?.name ?? '';
  const leg = (side: 'From' | 'To', account: number | null, date: string | null, text: string | null, amount: number | null) => (
    <div className={date ? 'leg' : 'leg absent'}>
      <span className="muted">{side}</span>
      {date ? <><b>{name(account)}</b><Money value={amount!} sign /><small>{formatDate(date)} · {text}</small></> : <small>{ABSENT[x.kind]}</small>}
    </div>
  );
  return (
    <li className="pair">
      <div className="legs">{leg('From', x.out_account, x.out_date, x.out_text, x.out_amount)}{leg('To', x.in_account, x.in_date, x.in_text, x.in_amount)}</div>
      <div className="row">
        {note && <small className="muted">{x.status === 'confirmed' && !x.reason.startsWith('You ') ? 'Confirmed by you. ' : ''}{note}</small>}
        {children}
      </div>
    </li>
  );
}

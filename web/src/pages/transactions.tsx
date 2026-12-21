import { useEffect, useRef, useState } from 'react';
import type { LedgerRow } from '../../../shared/api.ts';
import { CATEGORY } from '../../../shared/categories.ts';
import { formatDate } from '../../../shared/dates.ts';
import { formatIDR } from '../../../shared/money.ts';
import { chosenMerchant, go, useApp, useDb, useParams, Welcome } from '../app.tsx';
import { Count, ListEnd, useRows, useShown } from '../list.tsx';
import { AddEntry } from '../entry.tsx';
import { TxList } from '../tx.tsx';
import { Button, Card, CategorySelect, Chip, Empty, Filters, Fold, Icon, Input, Money, Notice, PageHead, Spinner, Stale, Tabs, Views } from '../ui.tsx';
import './transactions.css';

export default function Transactions() {
  const { state } = useApp();
  const params = useParams();
  // Cash can be the first thing anyone adds, so the button is there before any statement is.
  if (!state.n) return <><PageHead title="Transactions"><AddEntry /></PageHead><Welcome /></>;
  return (
    <>
      <PageHead title="Transactions" help={HELP}><AddEntry /></PageHead>
      <Tabs label="Transactions" tabs={[{ id: 'all', name: 'All' }, { id: 'needs', name: 'Needs a category', count: state.needs, todo: true }, { id: 'transfers', name: 'Transfers', count: state.suggested, todo: true }]}>
        {(tab) => tab === 'all' ? <All key={params.toString()} params={params} /> : tab === 'needs' ? <Needs /> : <Transfers />}
      </Tabs>
    </>
  );
}

const HELP = (
  <>
    <h3>Entries you add</h3>
    <p>Add entry is for money no statement shows, such as cash. Entries go only into accounts without statements, so they never mix with what a statement says.</p>
    <p>Once a cash account is set up, ATM withdrawals from its start day move into it and stop counting as spending. What you add there counts instead. Count my cash adds the difference between what you have and what the app expects.</p>
    <p>To count a withdrawal as spending after all, open it and choose Not my own transfer.</p>
    <h3>Splitting a transaction</h3>
    <p>Open a transaction and choose Split to spread it over several categories, for example one supermarket bill for groceries and household things. The parts must add up to the whole amount.</p>
  </>
);

function All({ params }: { params: URLSearchParams }) {
  const { filter } = useApp();
  const [text, setText] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(text);
  const [category, setCategory] = useState(params.get('category') ?? '');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const merchant = params.has('merchant') ? chosenMerchant.get() : null, statement = params.get('import');
  const extra = new URLSearchParams({ ...(q && { q }), ...(category && { category }), ...(merchant && { merchant }), ...(statement && { import: statement }) });
  // A statement shows whole, whatever period is chosen for the rest of the app.
  const { list, error, loading, reload, end } = useRows<LedgerRow, { moneyIn: number; moneyOut: number }>(`transactions?${statement ? '' : `${filter}&`}${extra}`);
  return (
    <>
      {!statement && <Filters />}
      <div className="filters">
        <Input className="search" type="search" aria-label="Search" before={<Icon name="search" size={16} />} placeholder="Search name, text or amount" value={text} onChange={(e) => setText(e.target.value)} />
        <CategorySelect hidden value={category} onChange={(id) => setCategory(id ?? '')} none="All categories" options={[['none', 'Needs a category'], ['transfer', 'Own transfers']]} />
        {(merchant || statement) && <Button icon="close" onClick={() => go('transactions')}>{merchant ? `Only ${list?.rows[0]?.merchant ?? 'one merchant'}` : 'Only one statement'}</Button>}
      </div>
      {error && <Notice tone="bad" action={<Button onClick={reload}>Try again</Button>}>{error}</Notice>}
      {list ? (
        <Card>
          <Stale when={loading}>
            <p className="tx-total" role="status"><Count shown={list.rows.length} total={list.total} one="transaction" /><span>In <Money value={list.moneyIn} /></span><span>Out <Money value={list.moneyOut} /></span>{!category && <span className="muted">own transfers included</span>}</p>
            <TxList rows={list.rows} empty="Nothing matches. Try a longer period or fewer filters." />
            <ListEnd {...end} />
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
  const name = (c: string) => state.categories.find((x) => x.id === c)?.name ?? c;
  const { data, error } = useDb<Group[]>('needs');
  const all = useDb<{ totals: { spending: number; uncategorised: number } }>(`flow?from=${state.first}&to=${state.last}`);
  // The list keeps its order while it is being worked through, so nothing moves under the pointer.
  const [list, setList] = useState<Group[] | null>(null);
  const [done, setDone] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const { rows, end } = useShown(list ?? []);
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
      {list.length ? <p className="tx-count"><Count shown={rows.length} total={list.length} one="name" /></p> : <Empty>Everything has a category. New names will show up here after the next import.</Empty>}
      <ul className="needs">
        {rows.map((g) => {
          const choice = done[id(g)];
          const picked = choice && 'category' in choice ? choice.category : null;
          const income = g.received > g.spent;
          const quick = (income ? QUICK.income : g.person ? QUICK.person : QUICK.shop).filter((c) => !state.categories.find((x) => x.id === c)?.hidden);
          return (
            <li key={id(g)} className={choice ? 'done' : undefined} aria-busy={busy === id(g)}>
              <div className="needs-who">
                <b>{g.name}</b>
                <small>
                  {g.count} {g.count === 1 ? 'transaction' : 'transactions'}, last {formatDate(g.last)}
                  {g.names.length > 1 && ` · ${g.names.length} similar names`}
                </small>
                <Fold title="Details">{g.names.length > 1 && <p>{g.names.join(', ')}</p>}<p className="raw">{g.sample}</p></Fold>
              </div>
              <div className="needs-sum">
                {g.spent > 0 && <span>{formatIDR(g.spent)} out</span>}
                {g.received > 0 && <span className="money in">{formatIDR(g.received)} in</span>}
              </div>
              <div className="needs-pick" role="group" aria-label={`Category for ${g.name}`}>
                {quick.map((c) => <Chip key={c} aria-pressed={picked === c} onClick={() => choose(g, picked === c ? null : c)}>{SHORT[c] && name(c) === CATEGORY.get(c)?.name ? SHORT[c] : name(c)}</Chip>)}
                {g.person && <Chip icon="swap" aria-pressed={!!choice && 'own' in choice} onClick={() => settle(g, async () => {
                  if (choice && 'own' in choice) return clearOwn(g).then(() => null);
                  if (picked) await send('merchants/category', { keys: g.keys, category: null });
                  return { own: (await send<{ transfers: [number | null, number | null][] }>('transfers/mark', { key: g.keys[0] })).transfers };
                })}>My own transfer</Chip>}
                <CategorySelect value={picked && !quick.includes(picked) ? picked : null} none="More…" label={`Other category for ${g.name}`} onChange={(c) => c && choose(g, c)} />
                <span className="needs-state" role="status">{choice && <><Icon name="check" size={15} /> {picked ? name(picked) : 'Own transfer'} <Button kind="link" small onClick={(e) => {
                  e.currentTarget.closest('li')!.querySelector<HTMLElement>('.chip')!.focus(); // this button is about to go away
                  void settle(g, async () => (picked ? await send('merchants/category', { keys: g.keys, category: null }) : await clearOwn(g), null));
                }}>Undo</Button></>}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <ListEnd {...end} />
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
  const { send, state, toast } = useApp();
  const { data, error, loading } = useDb<Transfer[]>('transfers');
  // Only the start follows the data: deciding the last pair does not move the reader to another list.
  const [view, setView] = useState<'review' | 'applied' | 'rejected'>(state.suggested ? 'review' : 'applied');
  const [busy, setBusy] = useState(false);
  const spot = useRef<{ list: Element; at: number } | null>(null);
  const locked = busy || loading;
  // A decided pair leaves the list, so the keyboard moves on to the pair that takes its place, or to the chosen view after the last one.
  useEffect(() => {
    if (!spot.current) return;
    const { list, at } = spot.current;
    const row = list.isConnected ? (list.children[at] ?? list.lastElementChild) : document.querySelector('.pair');
    if (document.activeElement === document.body) (row?.querySelector('button') ?? document.querySelector<HTMLElement>('#tab-panel .chip[aria-pressed="true"]'))?.focus({ preventScroll: true });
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
  // Sorted by reason, so a group keeps its place while its pairs are decided and a new batch only adds pairs at the end.
  const review = data.filter((x) => x.status === 'suggested').sort((a, b) => a.reason.localeCompare(b.reason));
  const applied = data.filter((x) => x.status === 'auto' || x.status === 'confirmed');
  const rejected = data.filter((x) => x.status === 'rejected');
  return (
    <>
      <Views label="Transfers" value={view} onChange={setView} options={[['review', 'To review', review.length], ['applied', 'Applied', applied.length], ['rejected', 'Not transfers', rejected.length]]} />
      {view === 'review' && (
        <Card sub={review.length > 0 && 'These look like money moving between your own accounts. They still count as income and spending until you confirm them.'}>
          {!review.length && <p className="muted">Nothing to review.</p>}
          <Batches pairs={review}>{(rows) => [...Map.groupBy(rows, (x) => x.reason)].map(([reason, some]) => {
            const group = review.filter((x) => x.reason === reason); // all of it, also the part that is not on screen yet
            return (
              <section key={reason} className="pairs">
                <header><h3>{reason}</h3>{group.length > 1 && <Button disabled={locked} icon="check" onClick={() => decide(group, 'confirmed', `${group.length} transfers confirmed`)}>Confirm all {group.length}</Button>}</header>
                <ul>{some.map((x) => (
                  <Pair key={x.id} x={x}>
                    <Button kind="primary" disabled={locked} onClick={() => decide([x], 'confirmed', 'Transfer confirmed')}>Confirm</Button>
                    <Button disabled={locked} onClick={() => decide([x], 'rejected', 'Counted as income or spending')}>Not a transfer</Button>
                  </Pair>
                ))}</ul>
              </section>
            );
          })}</Batches>
        </Card>
      )}
      {view === 'applied' && (
        <Card sub="Left out of income and spending, so nothing is counted twice.">
          {!applied.length && <Empty>No transfers yet. They appear once two of your accounts are imported.</Empty>}
          <Batches pairs={applied}>{(rows) => <ul className="pairs">{rows.map((x) => (
            <Pair key={x.id} x={x} note={`${x.reason}.`}>
              {x.status === 'confirmed' && <Button disabled={locked} onClick={() => decide([x], 'undecided', 'Your confirmation was removed')}>Undo</Button>}
              <Button disabled={locked} onClick={() => decide([x], 'rejected', 'Counted as income or spending')}>Not a transfer</Button>
            </Pair>
          ))}</ul>}</Batches>
        </Card>
      )}
      {view === 'rejected' && (
        <Card sub={rejected.length > 0 && 'You said these are not your own transfers. They count as income and spending.'}>
          {!rejected.length && <p className="muted">No pairs here.</p>}
          <Batches pairs={rejected}>{(rows) => <ul className="pairs">{rows.map((x) => <Pair key={x.id} x={x}><Button disabled={locked} onClick={() => decide([x], 'undecided', 'Checked again')}>Check again</Button></Pair>)}</ul>}</Batches>
        </Card>
      )}
    </>
  );
}

/** A component of its own, so every view starts with its first batch. */
function Batches({ pairs, children }: { pairs: Transfer[]; children: (rows: Transfer[]) => React.ReactNode }) {
  const { rows, end } = useShown(pairs);
  if (!pairs.length) return null;
  return <><p className="tx-count"><Count shown={rows.length} total={pairs.length} one="pair" /></p>{children(rows)}<ListEnd {...end} /></>;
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

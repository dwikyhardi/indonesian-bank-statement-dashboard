import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { LedgerRow } from '../../../shared/api.ts';
import { CATEGORY } from '../../../shared/categories.ts';
import { formatDate } from '../../../shared/dates.ts';
import { formatIDR } from '../money.ts';
import { AccountMark, CategoryMark, hueOf, Mark } from '../marks.tsx';
import { chosenMerchant, go, useApp, useDb, useParams, Welcome } from '../app.tsx';
import { Count, ListEnd, useRows, useShown } from '../list.tsx';
import { AddEntry } from '../entry.tsx';
import { TxList } from '../tx.tsx';
import { Bar, Button, Card, CategorySelect, Chip, Empty, Filters, Fold, Icon, Input, Money, Notice, PageHead, Spinner, Stale, Tabs, Views } from '../ui.tsx';
import './transactions.css';

export default function Transactions() {
  const { state } = useApp();
  const params = useParams();
  // Cash can be the first thing anyone adds, so the button is there before any statement is.
  if (!state.n) return <Welcome><AddEntry /></Welcome>;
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
    <p>Add entry is for cash, and for a payment no statement shows yet. In an account with statements it counts until the next statement comes. Then the statement row takes its place and keeps its category and note, and the import asks about entries it cannot find.</p>
    <p>Once a cash account is set up, ATM withdrawals from its start day move into it and stop counting as spending. What you add there counts instead.</p>
    <p>Check balance compares the balance you see with the one the app expects. In an account without statements, such as cash, it can add the difference as one entry.</p>
    <p>To count a withdrawal as spending after all, open it and choose Not my own transfer.</p>
    <h3>Transfers between two people</h3>
    <p>Money between your account and that of your partner carries two different names, so the first transfer waits under Transfers. Once you confirm it, later ones between the same two accounts and names are left out of income and spending by themselves. If one of them is something else, choose Not a transfer.</p>
    <h3>In and out</h3>
    <p>These add up the rows below, without transfers between your own accounts. A refund counts as money in here, while the Overview takes it off your spending, so the two can differ.</p>
    <h3>Loan payments and subscriptions</h3>
    <p>Open a payment and choose It is a loan payment to say which loan it pays off. It keeps counting as a debt payment, and Debt payoff lists it with that loan. What you owe does not change by itself, because part of a payment is interest.</p>
    <p>Repeats says how often a payment comes back, also when it was charged only once so far. It is then listed on the page Subscriptions and used by the forecast.</p>
    <h3>Splitting a transaction</h3>
    <p>Open a transaction and choose Split to spread it over several categories, for example one supermarket bill for groceries and household things. The parts must add up to the whole amount.</p>
  </>
);

function All({ params }: { params: URLSearchParams }) {
  const { filter, state } = useApp();
  const [text, setText] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(text);
  const [category, setCategory] = useState(params.get('category') ?? '');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const merchant = params.has('merchant') ? chosenMerchant.get() : null, statement = params.get('import'), loan = params.get('loan');
  // These show whole, whatever period is chosen for the rest of the app.
  const whole = statement || loan;
  const extra = new URLSearchParams({ ...(q && { q }), ...(category && { category }), ...(merchant && { merchant }), ...(statement && { import: statement }), ...(loan && { loan }) });
  const { list, error, loading, reload, end } = useRows<LedgerRow, { moneyIn: number; moneyOut: number; movedIn: number; movedOut: number }>(`transactions?${whole ? '' : `${filter}&`}${extra}`);
  const tools = (
    <>
      <CategorySelect hidden value={category} onChange={(id) => setCategory(id ?? '')} none="All categories" options={[['none', 'Needs a category'], ['transfer', 'Own transfers']]} />
      <Input className="txs-search" type="search" aria-label="Search" before={<Icon name="search" size={16} />} placeholder="Name or amount" value={text} onChange={(e) => setText(e.target.value)} />
      {(merchant || whole) && <Button icon="close" onClick={() => go('transactions')}>{merchant ? `Only ${list?.rows[0]?.merchant ?? 'one merchant'}` : loan ? `Only payments of ${state.accounts.find((a) => String(a.id) === loan)?.name ?? 'one loan'}` : 'Only one statement'}</Button>}
    </>
  );
  return (
    <>
      {whole ? <div className="filters">{tools}</div> : <Filters>{tools}</Filters>}
      {error && <Notice tone="bad" action={<Button onClick={reload}>Try again</Button>}>{error}</Notice>}
      {list ? (
        <Card>
          <Stale when={loading}>
            <div className="txs-sum" role="status">
              <p><Count shown={list.rows.length} total={list.total} one="transaction" />{list.movedIn + list.movedOut > 0 && <span className="muted">Own transfers not counted: {formatIDR(list.movedIn)} in, {formatIDR(list.movedOut)} out</span>}</p>
              <dl>
                <div className="txs-in"><dt>In</dt><dd><Money value={list.moneyIn} /></dd></div>
                <div className="txs-out"><dt>Out</dt><dd><Money value={list.moneyOut} /></dd></div>
              </dl>
              {list.moneyIn + list.moneyOut > 0 && <div className="txs-bar" aria-hidden="true">{([['in', list.moneyIn], ['out', list.moneyOut]] as const).map(([way, v]) => v > 0 && <i key={way} className={`txs-${way}`} style={{ '--v': v } as CSSProperties} />)}</div>}
            </div>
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
  const row = (g: Group) => document.getElementById(`sort-${list.indexOf(g)}`);
  /** The first choice of the next name that is still open, or of the one `step` rows away. */
  const focus = (g: Group, step?: number) => {
    const next = step ? rows[rows.indexOf(g) + step] : rows.find((x, i) => i > rows.indexOf(g) && !done[id(x)]);
    if (!next) return;
    row(next)?.querySelector<HTMLElement>('.chip')!.focus({ preventScroll: true });
    row(next)?.scrollIntoView({ block: 'nearest' });
  };
  // Buttons stay enabled while saving, because a disabled button loses the keyboard focus.
  const settle = async (g: Group, work: () => Promise<Choice | null>) => {
    if (busy) return;
    setBusy(id(g));
    try {
      const choice = await work();
      setDone(({ [id(g)]: _, ...rest }) => (choice ? { ...rest, [id(g)]: choice } : rest));
      return true;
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
        <div className="sort-share">
          <span><b>{share}%</b>of spending has a category</span>
          {t!.uncategorised > 0 && <span className="muted">{formatIDR(t!.uncategorised)} without one</span>}
          <Bar value={share / 100} label={`${share}% of spending has a category`} />
        </div>
      )}
      {state.suggested > 0 && <Notice action={<Button onClick={() => go('transactions?tab=transfers')}>Review</Button>}>{state.suggested} possible {state.suggested === 1 ? 'transfer' : 'transfers'} between your own accounts {state.suggested === 1 ? 'is' : 'are'} waiting under Transfers. They count as spending without a category until you decide.</Notice>}
      {list.length ? <p className="txs-count"><Count shown={rows.length} total={list.length} one="name" /><span className="sort-hint"><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> choose in a row, <kbd>↑</kbd> <kbd>↓</kbd> move</span></p> : <Empty>Everything has a category. New names will show up here after the next import.</Empty>}
      <ul className="sort">
        {rows.map((g) => {
          const choice = done[id(g)];
          const own = !!choice && 'own' in choice;
          const picked = choice && 'category' in choice ? choice.category : null;
          const income = g.received > g.spent;
          const quick = (income ? QUICK.income : g.person ? QUICK.person : QUICK.shop).filter((c) => !state.categories.find((x) => x.id === c)?.hidden);
          const picks = quick.map((c) => ({ id: c, on: picked === c, name: SHORT[c] && name(c) === CATEGORY.get(c)?.name ? SHORT[c] : name(c), act: () => choose(g, picked === c ? null : c) }));
          if (g.person) picks.push({ id: 'own', on: own, name: 'Own transfer', act: () => settle(g, async () => {
            if (own) return clearOwn(g).then(() => null);
            if (picked) await send('merchants/category', { keys: g.keys, category: null });
            return { own: (await send<{ transfers: [number | null, number | null][] }>('transfers/mark', { key: g.keys[0] })).transfers };
          }) });
          const onKeyDown = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).tagName === 'SELECT') return;
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], pick = picks[Number(e.key) - 1];
            if (step) return e.preventDefault(), focus(g, step);
            if (pick && !e.repeat) void pick.act().then((saved) => saved && !pick.on && focus(g));
          };
          return (
            <li key={id(g)} id={`sort-${list.indexOf(g)}`} className={choice ? 'done' : undefined} aria-busy={busy === id(g)} onKeyDown={onKeyDown}>
              <Mark name={g.name} category={picked} moved={own} />
              <div className="sort-who">
                <b>{g.name}</b>
                <Fold title={`${g.count} ${g.count === 1 ? 'transaction' : 'transactions'}, last ${formatDate(g.last)}${g.names.length > 1 ? ` · ${g.names.length} similar names` : ''}`}>{g.names.length > 1 && <p>{g.names.join(', ')}</p>}<p className="raw">{g.sample}</p></Fold>
              </div>
              <div className="sort-pick" role="group" aria-label={`Category for ${g.name}`}>
                {picks.map((p, i) => <Chip key={p.id} aria-pressed={p.on} aria-keyshortcuts={String(i + 1)} onClick={p.act}><i className={p.id === 'own' ? 'sort-key moved' : 'sort-key'} data-key={i + 1} style={{ '--c': p.id === 'own' ? 'currentColor' : hueOf(p.id) } as CSSProperties} aria-hidden="true" />{p.name}</Chip>)}
                <CategorySelect value={picked && !quick.includes(picked) ? picked : null} none="More…" label={`Other category for ${g.name}`} onChange={(c) => c && choose(g, c)} />
              </div>
              <div className="sort-sum">
                {g.spent > 0 && <span className="money">{formatIDR(g.spent)} out</span>}
                {g.received > 0 && <span className="money in">{formatIDR(g.received)} in</span>}
                <span className="sort-state" role="status">{choice && <><Icon name="check" size={14} /><span className="sr">{picked ? name(picked) : 'Own transfer'}</span> Saved <Button kind="text" aria-label={`Undo ${g.name}`} onClick={(e) => {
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
    const row = list.isConnected ? (list.children[at] ?? list.lastElementChild) : document.querySelector('.move');
    if (document.activeElement === document.body) (row?.querySelector('button') ?? document.querySelector<HTMLElement>('#tab-panel .chip[aria-pressed="true"]'))?.focus({ preventScroll: true });
    spot.current = null;
  }, [data]);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Spinner />;
  const decide = async (list: Transfer[], decision: Decision, said: string) => {
    const row = document.activeElement?.closest('.move');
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
              <section key={reason} className="moves">
                <header><h3>{reason}</h3>{group.length > 1 && <Button disabled={locked} icon="check" onClick={() => decide(group, 'confirmed', `${group.length} transfers confirmed`)}>Confirm all {group.length}</Button>}</header>
                <ul>{some.map((x) => (
                  <Pair key={x.id} x={x}>
                    <Button small kind="primary" disabled={locked} onClick={() => decide([x], 'confirmed', 'Transfer confirmed')}>Confirm</Button>
                    <Button small disabled={locked} onClick={() => decide([x], 'rejected', 'Counted as income or spending')}>Not a transfer</Button>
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
          <Batches pairs={applied}>{(rows) => <ul className="moves">{rows.map((x) => (
            <Pair key={x.id} x={x} why quiet>
              {x.status === 'confirmed' && <Button small disabled={locked} onClick={() => decide([x], 'undecided', 'Your confirmation was removed')}>Undo</Button>}
              <Button small disabled={locked} onClick={() => decide([x], 'rejected', 'Counted as income or spending')}>Not a transfer</Button>
            </Pair>
          ))}</ul>}</Batches>
        </Card>
      )}
      {view === 'rejected' && (
        <Card sub={rejected.length > 0 && 'You said these are not your own transfers. They count as income and spending.'}>
          {!rejected.length && <p className="muted">No pairs here.</p>}
          <Batches pairs={rejected}>{(rows) => <ul className="moves">{rows.map((x) => <Pair key={x.id} x={x} quiet><Button small disabled={locked} onClick={() => decide([x], 'undecided', 'Checked again')}>Check again</Button></Pair>)}</ul>}</Batches>
        </Card>
      )}
    </>
  );
}

/** A component of its own, so every view starts with its first batch. */
function Batches({ pairs, children }: { pairs: Transfer[]; children: (rows: Transfer[]) => ReactNode }) {
  const { rows, end } = useShown(pairs);
  if (!pairs.length) return null;
  return <><p className="txs-count"><Count shown={rows.length} total={pairs.length} one="pair" /></p>{children(rows)}<ListEnd {...end} /></>;
}

/** `why` adds the reason, where no heading gives it. `quiet` keeps the buttons back until the row is pointed at. */
function Pair({ x, why, quiet, children }: { x: Transfer; why?: boolean; quiet?: boolean; children: ReactNode }) {
  const { state } = useApp();
  const side = (way: 'from' | 'to', id: number | null, date: string | null, text: string | null) => {
    const account = state.accounts.find((a) => a.id === id);
    return (
      <div className={`move-side ${way}${date ? '' : ' absent'}`}>
        <span className="sr">{way === 'from' ? 'From' : 'To'}</span>
        {date ? <AccountMark type={account?.type ?? ''} /> : <CategoryMark id={null} />}
        <span>{date ? <><b>{account?.name}</b><small>{formatDate(date)} · {text}</small></> : <small>{ABSENT[x.kind]}</small>}</span>
      </div>
    );
  };
  const [sent, got] = [x.out_amount === null ? null : -x.out_amount, x.in_amount];
  return (
    <li className="move">
      {side('from', x.out_account, x.out_date, x.out_text)}
      <div className="move-sent"><Money value={sent ?? got!} /><i className="move-arrow" aria-hidden="true" />{sent !== null && got !== null && sent !== got && <small>{formatIDR(got)} arrived</small>}</div>
      {why && <small className="move-why">{x.reason}{x.status === 'confirmed' && !x.reason.startsWith('You ') && '. Confirmed by you'}</small>}
      {side('to', x.in_account, x.in_date, x.in_text)}
      <div className={quiet ? 'move-acts quiet' : 'move-acts'}>{children}</div>
    </li>
  );
}

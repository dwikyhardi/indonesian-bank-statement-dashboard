import { useState, type FormEvent } from 'react';
import type { Account, NetWorthReply } from '../../../shared/api.ts';
import { formatDate, formatMonth, monthEnd } from '../../../shared/dates.ts';
import { parseInput } from '../../../shared/money.ts';
import { go, useApp, useDb, useParams, Welcome } from '../app.tsx';
import { Lines } from '../lines.tsx';
import { Count, ListEnd, useShown } from '../list.tsx';
import { AccountMark } from '../marks.tsx';
import { formatIDR, formatShort } from '../money.ts';
import { shareOf } from '../sankey.tsx';
import { Bar, BigMoney, Button, Card, Dialog, Empty, Field, Icon, IconButton, Input, Money, MoneyInput, Notice, PageHead, Select, Spinner, Stale, Tabs } from '../ui.tsx';
import './plans.css';

const TYPE: Record<string, string> = { bank: 'Bank account', savings: 'Savings', ewallet: 'E-wallet', cash: 'Cash', credit: 'Credit card', loan: 'Loan', investment: 'Investment', asset: 'Property, gold or other' };
const owes = (type: string) => type === 'credit' || type === 'loan';

export default function NetWorth() {
  const loan = useParams().get('add') === 'loan';
  const { state } = useApp();
  const { data, error, loading } = useDb<NetWorthReply>('networth');
  const [edit, setEdit] = useState<Account | 'new' | null>(loan ? 'new' : null);
  const [at, setAt] = useState<number | null>(null);
  if (!state.accounts.length && edit === null) return <Welcome><Button icon="plus" onClick={() => setEdit('new')}>Add asset or debt</Button></Welcome>;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const now = data.months.at(-1);
  const shown = data.months[at ?? -1] ?? now;
  const own = state.accounts.filter((a) => !owes(a.type));
  const owe = state.accounts.filter((a) => owes(a.type));
  // An overdrawn account is owed and an overpaid card is owned, so the sign says which total a balance is part of.
  const list = (accounts: Account[], title: string, none: string) => (
    <Card title={accounts.length > 0 && title}>
      {accounts.length ? (
        <ul className="pl-rows pl-accounts">
          {accounts.map((a) => {
            const total = now && a.balance !== null ? (a.balance < 0 ? now.debts : now.assets) : 0;
            return (
              <li key={a.id}>
                <AccountMark type={a.type} />
                <span className="pl-what"><b>{a.name}</b><small>{TYPE[a.type]}{a.balanceDate ? ` · on ${formatDate(a.balanceDate)}` : ''}{a.typed > 0 && ` · with ${a.typed} ${a.typed === 1 ? 'entry' : 'entries'} you typed since`}</small></span>
                <span className="pl-share">{!!a.balance && !!total && <><Bar value={a.balance / total} color={a.balance < 0 ? 'var(--out)' : 'var(--in)'} /><small>{shareOf(Math.abs(a.balance), Math.abs(total))} of what you {a.balance < 0 ? 'owe' : 'own'}</small></>}</span>
                <span className="pl-cost">{a.balance === null ? <span className="tag todo">Balance unknown</span> : <Money value={a.balance} strong />}</span>
                <span className="pl-acts">{a.balance === null ? <Button small onClick={() => setEdit(a)}>Enter a balance</Button> : (!a.statements || data.manual.some((m) => m.account_id === a.id)) && <Button kind="ghost" small aria-label={`Update the balance of ${a.name}`} onClick={() => setEdit(a)}>Update</Button>}</span>
              </li>
            );
          })}
        </ul>
      ) : <Empty>{none}</Empty>}
    </Card>
  );
  const top = now ? Math.max(1, now.assets, -now.debts) : 1;
  return (
    <Stale when={loading}>
      <div className="pl-stack">
        <PageHead title="Net worth" help={(
          <ul>
            <li>What you own minus what you owe, from the latest known balance of each account.</li>
            <li>Things without statements, such as gold, property, a deposit or a loan, count with the balance you enter.</li>
            <li>The chart shows the end of each month. Debts are below zero.</li>
          </ul>
        )}><Button icon="plus" kind="primary" onClick={() => setEdit('new')}>Add asset or debt</Button></PageHead>
        <Tabs label="Net worth" tabs={[{ id: 'total', name: 'Net worth' }, { id: 'own', name: 'What you own', count: own.length }, { id: 'owe', name: 'What you owe', count: owe.length }]}>
          {(tab) => tab === 'own' ? list(own, 'What you own', 'Nothing you own is known yet.') : tab === 'owe' ? list(owe, 'What you owe', 'Nothing you owe is known yet.') : (
            <>
              {data.unknown.length > 0 && <Notice tone="warn" action={<Button onClick={() => go(`networth?tab=${own.some((a) => a.balance === null) ? 'own' : 'owe'}`)}>Enter a balance</Button>}>No balance is known for {data.unknown.join(', ')}, so {data.unknown.length === 1 ? 'it is' : 'they are'} not counted. Enter a balance, or import a statement that prints one.</Notice>}
              {now && shown && (
                <div className="pl-split">
                  <section className="hero pl-hero" aria-label="Net worth">
                    <header><p>Net worth <span>{shown.date === monthEnd(shown.date) ? `at the end of ${formatMonth(shown.date)}` : `on ${formatDate(shown.date)}`}</span></p></header>
                    <BigMoney value={shown.net} />
                    <p className="pl-note">{shown.change === null ? 'Where this chart starts' : <><b className={shown.change < 0 ? 'down' : 'up'}>{formatIDR(shown.change, { sign: true })}</b> in {formatMonth(shown.date)}</>}</p>
                    {data.months.length > 1 ? (
                      <Lines caption="Net worth, what you own and what you owe at the end of each month." head="End of" onAt={setAt} labels={data.months.map((m) => formatMonth(m.date))}
                        series={[{ name: 'Net worth', color: 'var(--hero-in)', values: data.months.map((m) => m.net) }, { name: 'Own', color: 'var(--hero-2)', values: data.months.map((m) => m.assets) }, { name: 'Owe', color: 'var(--hero-out)', values: data.months.map((m) => m.debts) }]} />
                    ) : <p>The line appears once balances from more than one month are known.</p>}
                    {data.carriedBack.length > 0 && <small>Earlier balances are not known for {data.carriedBack.join(', ')}. The first known balance is used for the months before it.</small>}
                  </section>
                  <div className="pl-sides">
                    <Side name="You own" to="own" value={now.assets} part={now.assets / top} color="var(--in)" accounts={own} />
                    <Side name="You owe" to="owe" value={-now.debts} part={-now.debts / top} color="var(--out)" accounts={owe} note={now.assets > 0 && now.debts < 0 ? `${shareOf(-now.debts, now.assets)} of what you own` : undefined} />
                  </div>
                </div>
              )}
            </>
          )}
        </Tabs>
        {edit && <Balance loan={loan} account={edit === 'new' ? null : edit} history={edit === 'new' ? [] : data.manual.filter((m) => m.account_id === edit.id)} onClose={() => setEdit(null)} />}
      </div>
    </Stale>
  );
}

/** One side of the sum. Both bars have the same scale, so own and owe can be compared. */
const Side = ({ name, to, value, part, color, accounts, note }: { name: string; to: string; value: number; part: number; color: string; accounts: Account[]; note?: string }) => (
  <a className="card tile pl-side" href={`#/networth?tab=${to}`}>
    <span>{name} <Icon name="right" size={14} /></span>
    <b>{formatIDR(value)}</b>
    <Bar value={part} color={color} />
    <small>{note ?? `${accounts.length} account${accounts.length === 1 ? '' : 's'}`}</small>
    <span className="pl-parts">
      {[...accounts].sort((a, b) => Math.abs(b.balance ?? 0) - Math.abs(a.balance ?? 0)).slice(0, 5).map((a) => <span key={a.id}><AccountMark small type={a.type} /><em>{a.name}</em><b>{a.balance === null ? 'Unknown' : formatShort(owes(a.type) ? -a.balance : a.balance)}</b></span>)}
      {accounts.length > 5 && <small>and {accounts.length - 5} more</small>}
    </span>
  </a>
);

function Balance({ loan, account, history, onClose }: { loan: boolean; account: Account | null; history: NetWorthReply['manual']; onClose: () => void }) {
  const { state, send, toast } = useApp();
  const [name, setName] = useState('');
  const [type, setType] = useState(account?.type ?? (loan ? 'loan' : 'asset'));
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(state.today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { rows, end } = useShown(history);
  async function save(e: FormEvent) {
    e.preventDefault();
    const value = parseInput(amount);
    if (value === null || (owes(type) && value < 0)) return setError('Type an amount like 12.500.000.');
    setBusy(true);
    try {
      const id = account?.id ?? (await send<{ id: number }>('accounts', { name, type })).id;
      await send('accounts/balance', { id, date, balance: owes(type) ? -value : value });
      toast('Saved');
      onClose();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={account ? account.name : 'Add asset or debt'} sub={account ? TYPE[account.type] : 'For things without statements, such as gold, property, a deposit or a loan.'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        {!account && (
          <div className="form-row">
            <Field wide label="Name"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
            <Field wide label="Kind"><Select value={type} onChange={setType} options={['asset', 'investment', 'savings', 'bank', 'ewallet', 'cash', 'loan', 'credit'].map((t) => [t, TYPE[t]!] as const)} /></Field>
          </div>
        )}
        <div className="form-row">
          <Field label={owes(type) ? 'What you still owe' : 'Worth'}><MoneyInput autoFocus={!!account} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="12.500.000" required /></Field>
          <Field label="On this day"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
      {history.length > 0 && (
        <section>
          <h3><Count shown={rows.length} total={history.length} one="balance you entered" many="balances you entered" /></h3>
          <ul className="pl-rows pl-history">
            {rows.map((h) => (
              <li key={h.date}><span>{formatDate(h.date)}</span><Money value={h.balance} strong /><IconButton icon="trash" label={`Remove the balance of ${formatDate(h.date)}`} onClick={() => send('accounts/balance', { id: h.account_id, date: h.date, balance: null }).catch(() => {})} /></li>
            ))}
          </ul>
          <ListEnd {...end} />
        </section>
      )}
    </Dialog>
  );
}

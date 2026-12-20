import { useState, type FormEvent } from 'react';
import type { Account } from '../../../shared/api.ts';
import { formatDate, formatMonth } from '../../../shared/dates.ts';
import { formatIDR, parseInput, sum } from '../../../shared/money.ts';
import { go, useApp, useDb, Welcome } from '../app.tsx';
import { Lines } from '../lines.tsx';
import { Count, ListEnd, useShown } from '../list.tsx';
import { Button, Card, Dialog, Empty, Field, Input, Money, MoneyInput, Notice, PageHead, Select, Spinner, Stale, Stat, Tabs } from '../ui.tsx';
import './plans.css';

interface Data { months: { date: string; assets: number; debts: number; net: number }[]; carriedBack: string[]; unknown: string[]; manual: { account_id: number; date: string; balance: number }[] }
const TYPE: Record<string, string> = { bank: 'Bank account', savings: 'Savings', ewallet: 'E-wallet', cash: 'Cash', credit: 'Credit card', loan: 'Loan', investment: 'Investment', asset: 'Property, gold or other' };
const owes = (type: string) => type === 'credit' || type === 'loan';

export default function NetWorth() {
  const { state } = useApp();
  const { data, error, loading } = useDb<Data>('networth');
  const [edit, setEdit] = useState<Account | 'new' | null>(null);
  if (!state.accounts.length && edit === null) return <><Welcome /><div className="row"><Button icon="plus" onClick={() => setEdit('new')}>Or add something you own or owe</Button></div></>;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const known = state.accounts.filter((a) => a.balance !== null);
  const assets = sum(known.filter((a) => a.balance! >= 0).map((a) => a.balance!));
  const debts = sum(known.filter((a) => a.balance! < 0).map((a) => a.balance!));
  const own = state.accounts.filter((a) => !owes(a.type));
  const owe = state.accounts.filter((a) => owes(a.type));
  const list = (accounts: Account[], none: string) => accounts.length ? (
    <ul className="lined">
      {accounts.map((a) => (
        <li key={a.id}>
          <span className="what"><b>{a.name}</b><small>{TYPE[a.type]}{a.balanceDate ? ` · on ${formatDate(a.balanceDate)}` : ''}</small></span>
          {a.balance === null ? <span className="tag todo">Balance unknown</span> : <Money value={a.balance} strong />}
          {(!a.statements || a.balance === null || data.manual.some((m) => m.account_id === a.id)) && <span className="acts"><Button kind="ghost" small onClick={() => setEdit(a)}>{a.balance === null ? 'Enter a balance' : 'Update the balance'}</Button></span>}
        </li>
      ))}
    </ul>
  ) : <Empty>{none}</Empty>;
  return (
    <Stale when={loading}>
      <div className="page-stack">
        <PageHead title="Net worth" sub="What you own minus what you owe, from the latest known balance of each account."><Button icon="plus" onClick={() => setEdit('new')}>Add something you own or owe</Button></PageHead>
        <Tabs label="Net worth" tabs={[{ id: 'total', name: 'Net worth' }, { id: 'own', name: 'What you own', count: own.length }, { id: 'owe', name: 'What you owe', count: owe.length }]}>
          {(tab) => tab === 'own' ? <Card>{list(own, 'Nothing you own is known yet.')}</Card> : tab === 'owe' ? <Card>{list(owe, 'Nothing you owe is known yet.')}</Card> : (
            <>
              <Card>
                <div className="stats">
                  <Stat big label="Net worth" value={formatIDR(assets + debts)} />
                  <Stat label="Own" value={formatIDR(assets)} />
                  <Stat label="Owe" value={formatIDR(-debts)} />
                </div>
              </Card>
              {data.unknown.length > 0 && <Notice tone="warn" action={<Button onClick={() => go(`networth?tab=${own.some((a) => a.balance === null) ? 'own' : 'owe'}`)}>Enter a balance</Button>}>No balance is known for {data.unknown.join(', ')}, so {data.unknown.length === 1 ? 'it is' : 'they are'} not counted. Enter a balance, or import a statement that prints one.</Notice>}
              <Card title="Over time" sub="At the end of each month. Debts are below zero.">
                {data.months.length > 1 ? (
                  <Lines caption="Net worth, what you own and what you owe at the end of each month." head="End of" labels={data.months.map((m) => formatMonth(m.date))}
                    series={[{ name: 'Net worth', color: 'var(--c-blue)', values: data.months.map((m) => m.net) }, { name: 'Own', color: 'var(--c-aqua)', values: data.months.map((m) => m.assets) }, { name: 'Owe', color: 'var(--c-orange)', values: data.months.map((m) => m.debts) }]} />
                ) : <Empty>The line appears once balances from more than one month are known.</Empty>}
                {data.carriedBack.length > 0 && <p className="muted" style={{ marginTop: 10, fontSize: 14 }}>Earlier balances are not known for {data.carriedBack.join(', ')}. The first known balance is used for the months before it.</p>}
              </Card>
            </>
          )}
        </Tabs>
        {edit && <Balance account={edit === 'new' ? null : edit} history={edit === 'new' ? [] : data.manual.filter((m) => m.account_id === edit.id)} onClose={() => setEdit(null)} />}
      </div>
    </Stale>
  );
}

function Balance({ account, history, onClose }: { account: Account | null; history: Data['manual']; onClose: () => void }) {
  const { state, send, toast } = useApp();
  const [name, setName] = useState('');
  const [type, setType] = useState(account?.type ?? 'asset');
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
    <Dialog title={account ? account.name : 'Add something you own or owe'} sub={account ? TYPE[account.type] : 'For things without statements, such as gold, property, a deposit or a loan.'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        {!account && (
          <div className="form-row">
            <Field wide label="Name"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
            <Field wide label="Kind"><Select value={type} onChange={setType} options={['asset', 'investment', 'savings', 'bank', 'ewallet', 'cash', 'loan', 'credit'].map((t) => [t, TYPE[t]!] as const)} /></Field>
          </div>
        )}
        <div className="form-row">
          <Field label={owes(type) ? 'What you still owe' : 'Worth'}><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="12.500.000" required /></Field>
          <Field label="On this day"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
      {history.length > 0 && (
        <section>
          <h3><Count shown={rows.length} total={history.length} one="balance you entered" many="balances you entered" /></h3>
          <ul className="lined">
            {rows.map((h) => (
              <li key={h.date}><span className="what"><small>{formatDate(h.date)}</small></span><span className="row"><Money value={h.balance} /><Button kind="ghost" small icon="trash" aria-label={`Remove the balance of ${formatDate(h.date)}`} onClick={() => send('accounts/balance', { id: h.account_id, date: h.date, balance: null }).catch(() => {})} /></span></li>
            ))}
          </ul>
          <ListEnd {...end} />
        </section>
      )}
    </Dialog>
  );
}

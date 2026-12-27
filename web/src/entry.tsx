// Cash and other entries typed by hand.
import { useState, type FormEvent } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { formatDate } from '../../shared/dates.ts';
import { formatIDR } from './money.ts';
import { parseInput } from '../../shared/money.ts';
import { useApp, useDb } from './app.tsx';
import { Button, CategorySelect, Check, Dialog, Field, Fold, Input, MoneyInput, Notice, Segmented, Select } from './ui.tsx';
import './entry.css';

/** Where ATM withdrawals go, and the accounts without statements, which are the only ones that take entries. */
interface Cash { account: number | null; since: string | null; start: number | null; accounts: number[] }
/** The form alone, for the Add menu at the top of every page. */
export function NewEntry({ onClose }: { onClose: () => void }) {
  const { data, error } = useDb<Cash>('cash');
  if (error) return <Dialog title="Add entry" onClose={onClose}><Notice tone="bad">{error}</Notice></Dialog>;
  return data && <EntryForm cash={data} onClose={onClose} />;
}
const plain = (sen: number) => formatIDR(sen, { symbol: false });

/** The buttons in the heading of Transactions that add an entry and count the cash. */
export function AddEntry() {
  const { data } = useDb<Cash>('cash');
  const [open, setOpen] = useState<'entry' | 'count' | null>(null);
  if (!data) return null;
  const close = () => setOpen(null);
  return (
    <>
      {data.account !== null && <Button onClick={() => setOpen('count')}>Count my cash</Button>}
      <Button icon="plus" onClick={() => setOpen('entry')}>Add entry</Button>
      {open === 'entry' && <EntryForm cash={data} onClose={close} />}
      {open === 'count' && <CountCash cash={data} onClose={close} />}
    </>
  );
}

/** Extra actions in the dialog of one transaction: for an entry typed by hand, or cash from a withdrawal. */
export function EntryActions({ row, onClose }: { row: LedgerRow; onClose: () => void }) {
  const { send, toast } = useApp();
  const { data } = useDb<Cash>(row.entered ? 'cash' : null);
  const [edit, setEdit] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  if (row.cash_from) return <p className="muted">This cash came from a withdrawal, so the withdrawal is not spending. To count it as spending after all, choose Not my own transfer.</p>;
  if (!row.entered) return null;
  const remove = async () => {
    if (!sure) return setSure(true);
    setBusy(true);
    try {
      await send('cash/delete', { id: row.id });
      toast('Entry deleted');
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <div className="row">
      <Button small disabled={!data} onClick={() => setEdit(true)}>Change entry</Button>
      <Button small kind={sure ? 'danger' : 'plain'} icon="trash" busy={busy} onClick={remove}>{sure ? 'Yes, delete it' : 'Delete entry'}</Button>
      {edit && data && <EntryForm cash={data} row={row} onClose={() => setEdit(false)} onSaved={onClose} />}
    </div>
  );
}

/** Adds an entry, or changes `row`. While no account takes the withdrawals, it can make a cash account that does. */
function EntryForm({ cash, row, onClose, onSaved = onClose }: { cash: Cash; row?: LedgerRow; onClose: () => void; onSaved?: () => void }) {
  const { state, send, toast } = useApp();
  const open = state.accounts.filter((a) => cash.accounts.includes(a.id));
  const [account, setAccount] = useState(String(row?.account_id ?? cash.account ?? open.find((a) => a.type === 'cash')?.id ?? 'new'));
  const [way, setWay] = useState<'out' | 'in'>(row && row.amount > 0 ? 'in' : 'out');
  const [amount, setAmount] = useState(row ? plain(Math.abs(row.amount)) : '');
  const [on, setOn] = useState(row?.date ?? state.today);
  const [name, setName] = useState(row?.description ?? '');
  const [category, setCategory] = useState(row?.category ?? null);
  const [note, setNote] = useState(row?.note ?? '');
  const [cashName, setCashName] = useState('Cash');
  const [start, setStart] = useState('');
  const [since, setSince] = useState(state.today);
  const [moves, setMoves] = useState<boolean | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = account === 'new';
  const offer = !row && cash.account === null && (isNew || open.find((a) => String(a.id) === account)?.type === 'cash');
  const moving = offer && (moves ?? isNew);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const value = parseInput(amount), begin = parseInput(start);
    if (!value || value < 0) return setProblem('Enter an amount like 25.000.');
    if ((isNew || moving) && (begin === null || begin < 0)) return setProblem('Enter the cash you had, like 200.000.');
    setBusy(true);
    try {
      let id = Number(account);
      if (isNew || moving) {
        id = (await send<{ id: number }>('cash/setup', { account: isNew ? null : id, name: cashName, start: begin, since, withdrawals: moving })).id;
        setAccount(String(id)); // trying again must not make a second account
      }
      await send('cash/entry', { id: row?.id, account: id, date: on, amount: way === 'out' ? -value : value, name, category, note });
      toast(row ? 'Saved' : 'Entry added');
      onSaved();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={row ? 'Change entry' : 'Add entry'} sub="For money no statement shows, such as cash." onClose={onClose}>
      <form className="form" onSubmit={save}>
        <div className="entry-top">
          <Segmented label="Money out or in" value={way} onChange={setWay} options={[['out', 'Spending'], ['in', 'Income']]} />
          <MoneyInput className="entry-amount" autoFocus aria-label="Amount" value={amount} placeholder="25.000" onChange={(e) => (setAmount(e.target.value), setProblem(''))} required />
        </div>
        <Field label="Name"><Input value={name} maxLength={200} placeholder="Nasi goreng" onChange={(e) => setName(e.target.value)} required /></Field>
        <div className="form-row">
          <Field wide label="Category"><CategorySelect value={category} onChange={setCategory} /></Field>
          <Field label="Date"><Input type="date" value={on} onChange={(e) => setOn(e.target.value)} required /></Field>
        </div>
        <Field label="Account">
          <Select value={account} onChange={(v) => (setAccount(v), setProblem(''))} options={[...open.map((a) => [String(a.id), a.name] as const), ...(row || cash.account !== null ? [] : [['new', 'New cash account'] as const])]} />
        </Field>
        {isNew && <Field label="Name of the cash account"><Input value={cashName} maxLength={60} onChange={(e) => setCashName(e.target.value)} required /></Field>}
        {offer && <Check checked={moving} onChange={(e) => setMoves(e.target.checked)}>My ATM withdrawals go here</Check>}
        {(isNew || moving) && (
          <div className="form-row">
            <Field label="Cash you had">
              <MoneyInput value={start} placeholder="200.000" onChange={(e) => (setStart(e.target.value), setProblem(''))} required />
            </Field>
            <Field label="At the start of"><Input type="date" value={since} onChange={(e) => setSince(e.target.value)} required /></Field>
          </div>
        )}
        {moving && <p className="muted">From this day on, cash you take out moves here and is not spending. What you buy with it is.</p>}
        <Field label="Note"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
        {problem && <Notice tone="bad">{problem}</Notice>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>{row ? 'Save' : 'Add'}</Button></div>
      </form>
    </Dialog>
  );
}

/** The difference between the cash counted and the cash expected goes in as one entry. The settings are folded below. */
function CountCash({ cash, onClose }: { cash: Cash; onClose: () => void }) {
  const { state, send, toast } = useApp();
  const account = state.accounts.find((a) => a.id === cash.account);
  const [on, setOn] = useState(state.today);
  const [amount, setAmount] = useState('');
  const [since, setSince] = useState(cash.since ?? state.today);
  const [start, setStart] = useState(cash.start === null ? '' : plain(cash.start));
  const [problem, setProblem] = useState<{ count?: string; setup?: string }>({});
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await work());
      onClose();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  const count = (e: FormEvent) => {
    e.preventDefault();
    const value = parseInput(amount);
    if (value === null || value < 0) return setProblem({ count: 'Enter the cash you have, like 150.000.' });
    void act(async () => {
      const { difference } = await send<{ difference: number }>('cash/count', { date: on, amount: value });
      return !difference ? 'Your cash matches' : difference < 0 ? `${formatIDR(-difference)} added as spent without a note` : `${formatIDR(difference)} more than expected added`;
    });
  };
  const change = (e: FormEvent) => {
    e.preventDefault();
    const value = parseInput(start);
    if (value === null || value < 0) return setProblem({ setup: 'Enter the cash you had, like 200.000.' });
    void act(async () => (await send('cash/setup', { account: cash.account, start: value, since }), 'Saved'));
  };
  return (
    <Dialog title="Count my cash" sub={account && `${account.name} · ${formatIDR(account.balance ?? 0)} expected now`} onClose={onClose}>
      <form className="form" onSubmit={count}>
        <Field label="Cash you have">
          <MoneyInput className="entry-amount" autoFocus value={amount} placeholder="150.000" onChange={(e) => (setAmount(e.target.value), setProblem({}))} required />
        </Field>
        <div className="form-row">
          <Field label="On"><Input type="date" value={on} min={cash.since ?? undefined} onChange={(e) => setOn(e.target.value)} required /></Field>
        </div>
        <p className="muted">Any difference is added as one entry, so your cash stays right.</p>
        {problem.count && <Notice tone="bad">{problem.count}</Notice>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
      <Fold title="Cash settings">
        <form className="form" onSubmit={change}>
          {cash.since && <p className="muted">ATM withdrawals from {formatDate(cash.since)} on go into {account?.name}.</p>}
          <div className="form-row">
            <Field label="Cash you had"><MoneyInput value={start} onChange={(e) => (setStart(e.target.value), setProblem({}))} required /></Field>
            <Field label="At the start of"><Input type="date" value={since} onChange={(e) => setSince(e.target.value)} required /></Field>
          </div>
          {problem.setup && <Notice tone="bad">{problem.setup}</Notice>}
          <div className="row end">
            <Button kind="danger" disabled={busy} onClick={() => act(async () => (await send('cash/setup', { off: true }), 'Withdrawals count as spending again'))}>Stop moving withdrawals</Button>
            <Button type="submit" busy={busy}>Save settings</Button>
          </div>
        </form>
      </Fold>
    </Dialog>
  );
}

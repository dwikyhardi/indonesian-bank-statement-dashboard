// Cash and other entries typed by hand.
import { useState, type FormEvent } from 'react';
import type { Account, LedgerRow } from '../../shared/api.ts';
import { addDays, formatDate } from '../../shared/dates.ts';
import { formatIDR } from './money.ts';
import { parseInput } from '../../shared/money.ts';
import { useApp, useDb } from './app.tsx';
import { Button, CategorySelect, Check, Dialog, Field, Fold, Input, MoneyInput, Notice, Segmented, Select, Stat } from './ui.tsx';
import './entry.css';

/** Where ATM withdrawals go, and how far the statements of each account go: entries are for the days after. */
interface Cash { account: number | null; since: string | null; start: number | null; accounts: { id: number; covered: string | null }[] }
/** The form alone, for the Add menu at the top of every page. */
export function NewEntry({ onClose }: { onClose: () => void }) {
  const { data, error } = useDb<Cash>('cash');
  if (error) return <Dialog title="Add entry" onClose={onClose}><Notice tone="bad">{error}</Notice></Dialog>;
  return data && <EntryForm cash={data} onClose={onClose} />;
}
const plain = (sen: number) => formatIDR(sen, { symbol: false });

/** The buttons in the heading of Transactions that add an entry and check a balance. With `direction`, only the first, for an expense or income. */
export function AddEntry({ direction }: { direction?: 'in' | 'out' }) {
  const { data } = useDb<Cash>('cash');
  const [open, setOpen] = useState<'entry' | 'check' | null>(null);
  const { state } = useApp();
  if (!data) return null;
  const close = () => setOpen(null);
  return (
    <>
      {!direction && state.accounts.some(checked) && <Button onClick={() => setOpen('check')}>Check balance</Button>}
      <Button icon="plus" onClick={() => setOpen('entry')}>{direction ? direction === 'in' ? 'Add income' : 'Add expense' : 'Add entry'}</Button>
      {open === 'entry' && <EntryForm cash={data} first={direction && { way: direction }} onClose={close} />}
      {open === 'check' && <CheckBalance cash={data} onClose={close} />}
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
function EntryForm({ cash, row, first, onClose, onSaved = onClose }: { cash: Cash; row?: LedgerRow; first?: { account?: string; way: 'out' | 'in' }; onClose: () => void; onSaved?: () => void }) {
  const { state, send, toast } = useApp();
  const [account, setAccount] = useState(first?.account ?? String(row?.account_id ?? cash.account ?? state.accounts.find((a) => a.type === 'cash' && !a.statements)?.id ?? 'new'));
  const [way, setWay] = useState<'out' | 'in'>(first?.way ?? (row && row.amount > 0 ? 'in' : 'out'));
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
  const covered = cash.accounts.find((a) => String(a.id) === account)?.covered ?? null;
  const offer = !row && cash.account === null && (isNew || (!covered && state.accounts.find((a) => String(a.id) === account)?.type === 'cash'));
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
    <Dialog title={row ? 'Change entry' : 'Add entry'} sub="For cash, and for payments no statement shows yet." onClose={onClose}>
      <form className="form" onSubmit={save}>
        <div className="entry-top">
          <Segmented label="Money out or in" value={way} onChange={setWay} options={[['out', 'Spending'], ['in', 'Income']]} />
          <MoneyInput className="entry-amount" autoFocus aria-label="Amount" value={amount} placeholder="25.000" onChange={(e) => (setAmount(e.target.value), setProblem(''))} required />
        </div>
        <Field label="Name"><Input value={name} maxLength={200} placeholder="Nasi goreng" onChange={(e) => setName(e.target.value)} required /></Field>
        <div className="form-row">
          <Field wide label="Category"><CategorySelect value={category} onChange={setCategory} /></Field>
          <Field label="Date"><Input type="date" value={on} min={covered && !(row && String(row.account_id) === account && row.date <= covered) ? addDays(covered, 1) : undefined} onChange={(e) => setOn(e.target.value)} required /></Field>
        </div>
        <Field label="Account" hint={covered ? `Its statements go up to ${formatDate(covered)}. The next one takes the place of this entry and keeps its category and note.` : undefined}>
          <Select value={account} onChange={(v) => (setAccount(v), setProblem(''))} options={[...state.accounts.map((a) => [String(a.id), a.name] as const), ...(row || cash.account !== null ? [] : [['new', 'New cash account'] as const])]} />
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

/** Accounts where money moves in payments. The others get a new balance under Net worth. */
const checked = (a: Account) => ['bank', 'savings', 'ewallet', 'cash', 'credit'].includes(a.type) && a.balance !== null;
interface Compared { expected: number; difference: number; /** Entries in the expected balance that no statement shows yet. */ typed: number; canAdd: boolean }

/** The balance the user sees, next to the one this app expects. The settings of the cash account are folded below. */
function CheckBalance({ cash, onClose }: { cash: Cash; onClose: () => void }) {
  const { state, send, toast } = useApp();
  const [account, setAccount] = useState(String(state.accounts.find((a) => a.id === cash.account && checked(a))?.id ?? state.accounts.find(checked)!.id));
  const [on, setOn] = useState(state.today);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const { type, name } = state.accounts.find((a) => String(a.id) === account)!;
  const owed = type === 'credit';
  const typed = parseInput(text);
  const amount = typed === null ? null : owed ? 0 - typed : typed;
  const { data, error, loading } = useDb<Compared>(amount === null || !on ? null : `cash/check?account=${account}&date=${on}&amount=${amount}`);
  const now = amount === null || !on || loading ? null : data;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!now?.canAdd || !now.difference || error) return;
    setBusy(true);
    try {
      const { difference } = await send<{ difference: number }>('cash/count', { account: Number(account), date: on, amount });
      toast(`${formatIDR(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} than expected, added as one entry`);
      onClose();
    } catch {
      setBusy(false);
    }
  };
  if (adding && now) return <EntryForm cash={cash} first={{ account, way: now.difference < 0 ? 'out' : 'in' }} onClose={() => setAdding(false)} onSaved={onClose} />;
  return (
    <Dialog title="Check balance" sub="Compare what you see in your bank app, wallet or purse with this app." onClose={onClose}>
      <form className="form" onSubmit={add}>
        <div className="form-row">
          <Field wide label="Account"><Select value={account} onChange={setAccount} options={state.accounts.filter(checked).map((a) => [String(a.id), a.name] as const)} /></Field>
          <Field label="On"><Input type="date" value={on} onChange={(e) => setOn(e.target.value)} required /></Field>
        </div>
        <Field label={owed ? 'What you owe' : type === 'cash' ? 'Cash you have' : 'Balance you see'}>
          <MoneyInput className="entry-amount" autoFocus value={text} placeholder="150.000" aria-invalid={!!text.trim() && typed === null} onChange={(e) => setText(e.target.value)} required />
        </Field>
        <div role="status">
          {error && amount !== null ? <Notice tone="bad">{error}</Notice> : now && (now.difference === 0 ? <Notice tone="good">It matches. {name} is right on {formatDate(on)}.</Notice> : (
            <div className="entry-check">
              <Stat label="This app expects" value={formatIDR(owed ? 0 - now.expected : now.expected)} />
              <Stat label="Difference" value={formatIDR(owed ? 0 - now.difference : now.difference, { sign: true })} />
              <p className="muted">
                {now.canAdd ? 'If you know which payments are missing, add them. Otherwise add the difference as one entry.'
                  : <>{now.difference < 0 ? 'Money out may be missing here' : 'Money in may be missing here'}{now.typed > 0 && `, or ${now.typed === 1 ? 'the entry' : `one of the ${now.typed} entries`} you typed since the last statement is wrong`}. Add what is missing, or import the next statement: that settles it.</>}
              </p>
            </div>
          ))}
        </div>
        <div className="row end">
          <Button onClick={onClose}>{now?.difference === 0 ? 'Close' : 'Cancel'}</Button>
          {!!now?.difference && !error && <Button kind={now.canAdd ? 'plain' : 'primary'} onClick={() => setAdding(true)}>Add entry</Button>}
          {!!now?.difference && !error && now.canAdd && <Button kind="primary" type="submit" busy={busy}>Add the difference</Button>}
        </div>
      </form>
      {Number(account) === cash.account && <CashSettings cash={cash} name={name} onClose={onClose} />}
    </Dialog>
  );
}

function CashSettings({ cash, name, onClose }: { cash: Cash; name: string; onClose: () => void }) {
  const { state, send, toast } = useApp();
  const [since, setSince] = useState(cash.since ?? state.today);
  const [start, setStart] = useState(cash.start === null ? '' : plain(cash.start));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (body: object, done: string) => {
    setBusy(true);
    try {
      await send('cash/setup', body);
      toast(done);
      onClose();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  const change = (e: FormEvent) => {
    e.preventDefault();
    const value = parseInput(start);
    if (value === null || value < 0) return setProblem('Enter the cash you had, like 200.000.');
    void act({ account: cash.account, start: value, since }, 'Saved');
  };
  return (
    <Fold title="Cash settings">
      <form className="form" onSubmit={change}>
        {cash.since && <p className="muted">ATM withdrawals from {formatDate(cash.since)} on go into {name}.</p>}
        <div className="form-row">
          <Field label="Cash you had"><MoneyInput value={start} onChange={(e) => (setStart(e.target.value), setProblem(''))} required /></Field>
          <Field label="At the start of"><Input type="date" value={since} onChange={(e) => setSince(e.target.value)} required /></Field>
        </div>
        {problem && <Notice tone="bad">{problem}</Notice>}
        <div className="row end">
          <Button kind="danger" disabled={busy} onClick={() => act({ off: true }, 'Withdrawals count as spending again')}>Stop moving withdrawals</Button>
          <Button type="submit" busy={busy}>Save settings</Button>
        </div>
      </form>
    </Fold>
  );
}

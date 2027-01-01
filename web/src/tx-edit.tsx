// The side panel with one transaction: what it is, and everything that can be corrected about it.
import { useState } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { SUBSCRIPTION } from '../../shared/categories.ts';
import { formatDate } from '../../shared/dates.ts';
import { go, useApp } from './app.tsx';
import { EntryActions } from './entry.tsx';
import { AccountMark, Mark } from './marks.tsx';
import { SplitEditor, SplitParts, type Part } from './split.tsx';
import { Button, CategorySelect, Choice, Drawer, Field, Input, Money, Select } from './ui.tsx';
import './tx-edit.css';

type Repeats = NonNullable<LedgerRow['repeats']>;
const REPEATS: [Repeats | '', string][] = [['', 'Found by its pace'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year'], ['no', 'Does not repeat']];

export function EditTx({ row, onClose }: { row: LedgerRow; onClose: () => void }) {
  const { send, state, toast } = useApp();
  const [category, setCategory] = useState(row.category);
  const [scope, setScope] = useState<'merchant' | 'once'>(row.category_source === 'once' ? 'once' : 'merchant');
  const [loan, setLoan] = useState(row.loan);
  const [repeats, setRepeats] = useState<Repeats | ''>(row.repeats ?? '');
  const [note, setNote] = useState(row.note);
  const [name, setName] = useState(row.merchant);
  const [busy, setBusy] = useState(false);
  const [splitting, setSplitting] = useState<Part[] | null>(null);
  const moved = row.transfer_status === 'auto' || row.transfer_status === 'confirmed';
  const account = state.accounts.find((a) => a.id === row.account_id);
  const loans = state.accounts.filter((a) => a.type === 'loan');
  const debt = (id: string | null) => state.categories.some((c) => c.id === id && c.kind === 'debt');
  // Also for a payment that was sent back, once it belongs to a loan.
  const pays = debt(category) && (row.amount < 0 || row.loan !== null);
  const choose = (id: string | null) => {
    setCategory(id);
    if (debt(id) && !debt(category) && loan === null && loans.length === 1) setLoan(loans[0]!.id);
  };
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      onClose();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  const save = () => act(async () => {
    if (name.trim() && name.trim() !== row.merchant) await send('merchants/rename', { key: row.merchant_key, name });
    if (note !== row.note) await send('transactions/note', { id: row.id, note });
    if (!moved && !row.split && (category !== row.category || (pays && loan !== row.loan) || (scope === 'once') !== (row.category_source === 'once'))) await send('transactions/category', { id: row.id, category, scope, ...(pays && { loan }) });
    if (repeats !== (row.repeats ?? '')) await send('recurring/mark', { key: row.merchant_key, direction: row.amount < 0 ? 'out' : 'in', verdict: repeats || null });
  }, 'Saved');
  if (splitting) return <SplitEditor row={row} parts={splitting} onClose={onClose} />;
  return (
    <Drawer title={<span className="txe-head"><Mark name={row.merchant} category={category} moved={moved} split={!!row.split} /><span>{row.merchant}</span></span>} onClose={onClose}>
      <p className="txe-amount"><Money value={row.amount} sign /></p>
      {moved ? <p className="muted">This is a transfer between your own accounts, so it does not count as income or spending.</p>
        : row.split ? <SplitParts row={row} onEdit={setSplitting} /> : (
          <div className="txe-category">
            <Field label="Category"><CategorySelect value={category} onChange={choose} /></Field>
            {pays && (loans.length
              ? <Field label="Pays off" hint="Its payments are listed under Debt payoff."><Select value={String(loan ?? '')} onChange={(id) => setLoan(id ? Number(id) : null)} options={[['', 'No loan chosen'], ...loans.map((a) => [String(a.id), a.name] as const)]} /></Field>
              : <p className="muted">To link it to a loan, add the loan first. <Button kind="link" small onClick={() => go('networth?add=loan')}>Add a loan</Button></p>)}
            <Choice legend="Apply to" quiet value={scope} onChange={setScope} options={[['merchant', `Every ${row.merchant} transaction, past and future`], ['once', 'Only this one']]} />
          </div>
        )}
      <div className="row">
        {!moved && !row.split && <Button onClick={() => setSplitting([])}>Split</Button>}
        {!moved && !row.split && row.amount < 0 && !debt(category) && <Button onClick={() => choose('loan')}>It is a loan payment</Button>}
        {moved ? <Button icon="swap" disabled={busy} onClick={() => act(() => send('transfers/decide', { ids: [[row.transfer_out, row.transfer_in]], decision: 'rejected' }), 'Now counted as income or spending')}>Not my own transfer</Button>
          : <Button icon="swap" disabled={busy} onClick={() => act(() => send('transfers/mark', { id: row.id }), 'Marked as your own transfer')}>It is my own transfer</Button>}
      </div>
      {!moved && !!row.can_repeat && (
        <Field label="Repeats" hint={`Counts for every ${row.merchant} payment.${repeats && repeats !== 'no' ? ` Listed on the page Subscriptions, under ${row.amount > 0 ? 'Income' : SUBSCRIPTION.has(category ?? '') ? 'Subscriptions' : 'Bills. With the category Subscriptions it moves there'}.` : ''}`}>
          <Select value={repeats} onChange={setRepeats} options={row.repeats === 'yes' ? [['yes', 'Yes, at the pace found'], ...REPEATS] : REPEATS} />
        </Field>
      )}
      <dl className="txe-facts">
        <div><dt>Date</dt><dd>{formatDate(row.date)}{row.time && `, ${row.time}`}</dd></div>
        <div><dt>Account</dt><dd>{account && <AccountMark small type={account.type} />}{account?.name}</dd></div>
        {!!row.split && row.loan !== null && <div><dt>Pays off</dt><dd><AccountMark small type="loan" />{loans.find((a) => a.id === row.loan)?.name}</dd></div>}
        {row.instalment_of && <div><dt>Instalment</dt><dd>{row.instalment_no} of {row.instalment_of}</dd></div>}
        <div className="txe-raw"><dt>{row.entered ? 'As you entered it' : 'On the statement'}</dt><dd className="raw">{row.description}</dd></div>
      </dl>
      <EntryActions row={row} onClose={onClose} />
      <Field label="Merchant" hint="Renames every transaction of this merchant. A shorter name of two words or more also goes to its other branches."><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Note"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      <footer className="row end txe-foot"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={save}>Save</Button></footer>
    </Drawer>
  );
}

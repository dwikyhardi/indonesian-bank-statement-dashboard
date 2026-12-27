// The side panel with one transaction: what it is, and everything that can be corrected about it.
import { useState } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { formatDate } from '../../shared/dates.ts';
import { useApp } from './app.tsx';
import { EntryActions } from './entry.tsx';
import { AccountMark, Mark } from './marks.tsx';
import { SplitEditor, SplitParts, type Part } from './split.tsx';
import { Button, CategorySelect, Choice, Drawer, Field, Input, Money } from './ui.tsx';
import './tx-edit.css';

export function EditTx({ row, onClose }: { row: LedgerRow; onClose: () => void }) {
  const { send, state, toast } = useApp();
  const [category, setCategory] = useState(row.category);
  const [scope, setScope] = useState<'merchant' | 'once'>(row.category_source === 'once' ? 'once' : 'merchant');
  const [note, setNote] = useState(row.note);
  const [name, setName] = useState(row.merchant);
  const [busy, setBusy] = useState(false);
  const [splitting, setSplitting] = useState<Part[] | null>(null);
  const moved = row.transfer_status === 'auto' || row.transfer_status === 'confirmed';
  const account = state.accounts.find((a) => a.id === row.account_id);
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
    if (!moved && (category !== row.category || (scope === 'once') !== (row.category_source === 'once'))) await send('transactions/category', { id: row.id, category, scope });
  }, 'Saved');
  if (splitting) return <SplitEditor row={row} parts={splitting} onClose={onClose} />;
  return (
    <Drawer title={<span className="txe-head"><Mark name={row.merchant} category={category} moved={moved} split={!!row.split} /><span>{row.merchant}</span></span>} onClose={onClose}>
      <p className="txe-amount"><Money value={row.amount} sign /></p>
      {moved ? <p className="muted">This is a transfer between your own accounts, so it does not count as income or spending.</p>
        : row.split ? <SplitParts row={row} onEdit={setSplitting} /> : (
          <div className="txe-category">
            <Field label="Category"><CategorySelect value={category} onChange={setCategory} /></Field>
            <Choice legend="Apply to" quiet value={scope} onChange={setScope} options={[['merchant', `Every ${row.merchant} transaction, past and future`], ['once', 'Only this one']]} />
          </div>
        )}
      <div className="row">
        {!moved && !row.split && <Button onClick={() => setSplitting([])}>Split</Button>}
        {moved ? <Button icon="swap" disabled={busy} onClick={() => act(() => send('transfers/decide', { ids: [[row.transfer_out, row.transfer_in]], decision: 'rejected' }), 'Now counted as income or spending')}>Not my own transfer</Button>
          : <Button icon="swap" disabled={busy} onClick={() => act(() => send('transfers/mark', { id: row.id }), 'Marked as your own transfer')}>It is my own transfer</Button>}
      </div>
      <dl className="txe-facts">
        <div><dt>Date</dt><dd>{formatDate(row.date)}{row.time && `, ${row.time}`}</dd></div>
        <div><dt>Account</dt><dd>{account && <AccountMark small type={account.type} />}{account?.name}</dd></div>
        {row.instalment_of && <div><dt>Instalment</dt><dd>{row.instalment_no} of {row.instalment_of}</dd></div>}
        <div className="txe-raw"><dt>{row.entered ? 'As you entered it' : 'On the statement'}</dt><dd className="raw">{row.description}</dd></div>
      </dl>
      <EntryActions row={row} onClose={onClose} />
      <Field label="Merchant" hint="Renames every transaction of this merchant."><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Note"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      <footer className="row end txe-foot"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={save}>Save</Button></footer>
    </Drawer>
  );
}

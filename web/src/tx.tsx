import { useState } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { formatDate } from '../../shared/dates.ts';
import { useApp } from './app.tsx';
import { Button, CategorySelect, Dialog, Empty, Field, Icon, Money } from './ui.tsx';

/** A list of transactions with everything needed to correct one. Used wherever transactions show. */
export function TxList({ rows, empty = 'No transactions here.' }: { rows: LedgerRow[]; empty?: string }) {
  const { state } = useApp();
  const [edit, setEdit] = useState<LedgerRow | null>(null);
  const account = new Map(state.accounts.map((a) => [a.id, a.name]));
  const category = new Map(state.categories.map((c) => [c.id, c.name]));
  if (!rows.length) return <Empty>{empty}</Empty>;
  let day = '';
  return (
    <>
      <ul className="tx-list">
        {rows.map((r) => {
          const head = r.date !== day ? formatDate((day = r.date)) : null;
          const moved = r.transfer_status === 'auto' || r.transfer_status === 'confirmed';
          return (
            <li key={r.id}>
              {head && <h3>{head}</h3>}
              <button className="tx" onClick={() => setEdit(r)}>
                <span className="tx-main"><b>{r.merchant}</b><small>{account.get(r.account_id)}{r.time ? ` · ${r.time}` : ''}{r.instalment_of ? ` · instalment ${r.instalment_no} of ${r.instalment_of}` : ''}{r.note ? ` · ${r.note}` : ''}</small></span>
                <span className={`tag${!r.category && !moved ? ' todo' : ''}`}>{moved ? <><Icon name="swap" size={13} /> Own transfer</> : r.category ? category.get(r.category) : 'Needs a category'}</span>
                <Money value={r.amount} sign />
              </button>
            </li>
          );
        })}
      </ul>
      {edit && <EditTx row={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function EditTx({ row, onClose }: { row: LedgerRow; onClose: () => void }) {
  const { send, state, toast } = useApp();
  const [category, setCategory] = useState(row.category);
  const [scope, setScope] = useState<'merchant' | 'once'>(row.category_source === 'once' ? 'once' : 'merchant');
  const [note, setNote] = useState(row.note);
  const [name, setName] = useState(row.merchant);
  const [busy, setBusy] = useState(false);
  const moved = row.transfer_status === 'auto' || row.transfer_status === 'confirmed';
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
  return (
    <Dialog title={<Money value={row.amount} sign />} sub={`${formatDate(row.date)}${row.time ? `, ${row.time}` : ''} · ${state.accounts.find((a) => a.id === row.account_id)?.name ?? ''}`} onClose={onClose}>
      <p className="raw">{row.description}</p>
      <Field label="Merchant" hint="Renames every transaction of this merchant."><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
      {moved ? (
        <p className="muted">This is a transfer between your own accounts, so it does not count as income or spending.</p>
      ) : (
        <>
          <Field label="Category"><CategorySelect value={category} onChange={setCategory} /></Field>
          <fieldset className="choice">
            <legend>Apply to</legend>
            <label><input type="radio" checked={scope === 'merchant'} onChange={() => setScope('merchant')} />Every {row.merchant} transaction, past and future</label>
            <label><input type="radio" checked={scope === 'once'} onChange={() => setScope('once')} />Only this one</label>
          </fieldset>
        </>
      )}
      <Field label="Note"><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      <footer className="row end">
        {moved ? <Button icon="swap" disabled={busy} onClick={() => act(() => send('transfers/decide', { ids: [[row.transfer_out, row.transfer_in]], decision: 'rejected' }), 'Now counted as income or spending')}>Not my own transfer</Button>
          : <Button icon="swap" disabled={busy} onClick={() => act(() => send('transfers/mark', { id: row.id }), 'Marked as your own transfer')}>It is my own transfer</Button>}
        <Button kind="primary" busy={busy} onClick={save}>Save</Button>
      </footer>
    </Dialog>
  );
}

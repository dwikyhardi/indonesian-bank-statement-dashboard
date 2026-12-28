import { useState } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { formatDate } from '../../shared/dates.ts';
import { formatIDR } from './money.ts';
import { useApp } from './app.tsx';
import { CategoryName, Mark } from './marks.tsx';
import { EditTx } from './tx-edit.tsx';
import { Empty, Money } from './ui.tsx';

const dayName = (d: string) => `${new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}, ${formatDate(d)}`;

/** `parts`: how many parts a split transaction has. `here`: with a category chosen, what its parts in that category add up to. */
type Row = LedgerRow & { parts?: number; here?: number | null };

/** A list of transactions with everything needed to correct one. Used wherever transactions show. */
export function TxList({ rows, empty = 'No transactions here.' }: { rows: Row[]; empty?: string }) {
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
          const head = r.date !== day ? dayName((day = r.date)) : null;
          const moved = r.transfer_status === 'auto' || r.transfer_status === 'confirmed';
          const more = [r.provisional && 'not on a statement yet', r.time, r.instalment_of && `instalment ${r.instalment_no} of ${r.instalment_of}`, !moved && r.loan && `pays off ${account.get(r.loan)}`, r.note].filter(Boolean).join(' · ');
          return (
            <li key={r.id}>
              {head && <h3>{head}</h3>}
              <button className="tx" onClick={() => setEdit(r)}>
                <Mark name={r.merchant} category={r.category} moved={moved} split={!!r.split} />
                <span className="tx-main"><b>{r.merchant}</b><small><span className="tx-in">{account.get(r.account_id)}{more && ' · '}</span>{more}</small></span>
                <span className="tx-account">{account.get(r.account_id)}</span>
                <span className="tx-cat">{moved ? <span className="muted">Own transfer</span>
                  : r.split ? <span>Split{r.here != null ? ` · ${formatIDR(Math.abs(r.here))} here` : r.parts ? ` · ${r.parts} parts` : ''}</span>
                  : r.category ? <CategoryName id={r.category} name={category.get(r.category) ?? r.category} /> : <span className="tag todo">Needs a category</span>}</span>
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

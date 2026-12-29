import { useState } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { formatDate } from '../../shared/dates.ts';
import { formatIDR } from './money.ts';
import { useApp } from './app.tsx';
import { useChoose } from './choose.tsx';
import { hueOf, Mark } from './marks.tsx';
import { EditTx } from './tx-edit.tsx';
import { CategorySelect, Empty, Icon, IconButton, Money, Select } from './ui.tsx';

/** `parts`: how many parts a split transaction has. `here`: with a category chosen, what its parts in that category add up to. */
type Row = LedgerRow & { parts?: number; here?: number | null };

/** The columns, and how each is sorted when its heading is selected first. "-" is from high to low. */
const COLUMNS = [['Date', '-date'], ['Merchant', 'merchant'], ['Category', 'category'], ['Account', 'account'], ['Amount', '-amount']] as const;
/** The same for a narrow screen, which has no headings. */
const ORDERS = [['-date', 'Newest first'], ['date', 'Oldest first'], ['-amount', 'Largest first'], ['amount', 'Smallest first'], ['merchant', 'Merchant, A to Z'], ['-merchant', 'Merchant, Z to A'], ['category', 'Category, A to Z'], ['-category', 'Category, Z to A'], ['account', 'Account, A to Z'], ['-account', 'Account, Z to A']] as const;
const turned = (sort: string) => (sort.startsWith('-') ? sort.slice(1) : `-${sort}`);

/** A table of transactions. The category and "own transfer" are chosen in the row; the row opens the rest. Used wherever transactions show. With `sort`, the headings sort it; the server does the sorting. */
export function TxList({ rows, empty = 'No transactions here.', sort, onSort }: { rows: Row[]; empty?: string; sort?: string; onSort?: (sort: string) => void }) {
  const { state } = useApp();
  const choose = useChoose();
  const [edit, setEdit] = useState<LedgerRow | null>(null);
  const account = new Map(state.accounts.map((a) => [a.id, a.name]));
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="tx-box">
      {onSort && <Select className="tx-order" aria-label="Sort" value={sort} onChange={onSort} options={ORDERS} />}
      <table className="tx-table">
        <thead><tr>{COLUMNS.map(([name, first]) => {
          const on = sort === first || sort === turned(first);
          return (
            <th key={name} scope="col" className={name === 'Amount' ? 'num' : undefined} aria-sort={on ? (sort!.startsWith('-') ? 'descending' : 'ascending') : undefined}>
              {onSort ? <button className="tx-sort" onClick={() => onSort(on ? turned(sort!) : first)}>{name}<Icon name="open" size={14} /></button> : name}
            </th>
          );
        })}<th scope="col"><span className="sr">Own transfer</span></th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const moved = r.transfer_status === 'auto' || r.transfer_status === 'confirmed';
            const more = [r.provisional && 'not on a statement yet', r.time, r.instalment_of && `instalment ${r.instalment_no} of ${r.instalment_of}`, !moved && r.loan && `pays off ${account.get(r.loan)}`, r.note].filter(Boolean).join(' · ');
            return (
              // The name is the button for a keyboard; a click anywhere else in the row does the same.
              <tr key={r.id} className="tx" onClick={() => setEdit(r)}>
                <td className="tx-date">{formatDate(r.date)}</td>
                <td className="tx-who">
                  <div>
                    <Mark small name={r.merchant} category={r.category} moved={moved} split={!!r.split} />
                    <span className="tx-main"><button className="tx-name" title={r.merchant}>{r.merchant}</button><small><span className="tx-in">{formatDate(r.date)} · {account.get(r.account_id)}{more && ' · '}</span>{more}</small></span>
                  </div>
                </td>
                <td className="tx-cat">
                  {moved ? <span className="muted">Own transfer</span>
                    : r.split ? <span>Split{r.here != null ? ` · ${formatIDR(Math.abs(r.here))} here` : r.parts ? ` · ${r.parts} parts` : ''}</span>
                    : (
                      <span className={r.category ? 'tx-pick' : 'tx-pick todo'} onClick={(e) => e.stopPropagation()}>
                        <i style={{ background: r.category ? hueOf(r.category) : 'var(--warn)' }} />
                        <CategorySelect value={r.category} label={`Category of ${r.merchant}`} options={[['own', 'Own transfer']]}
                          onChange={(id) => void choose(r, id === 'own' ? { to: 'own' } : { to: 'category', category: id, scope: r.category_source === 'once' ? 'once' : 'merchant' })} />
                      </span>
                    )}
                </td>
                <td className="tx-account">{account.get(r.account_id)}</td>
                <td className="tx-sum"><Money value={r.amount} sign /></td>
                <td className="tx-acts" onClick={(e) => e.stopPropagation()}>
                  <IconButton icon="swap" label={moved ? 'Not my own transfer' : 'It is my own transfer'} aria-pressed={moved} onClick={() => void choose(r, { to: moved ? 'counted' : 'own' })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {edit && <EditTx row={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

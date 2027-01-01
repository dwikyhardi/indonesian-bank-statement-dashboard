// The list of transactions with its search, category and totals: all of them, or only money out or in.
import { useEffect, useState, type CSSProperties } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { chosenMerchant, go, useApp } from './app.tsx';
import { Count, ListEnd, useRows } from './list.tsx';
import { formatIDR } from './money.ts';
import { TxList } from './tx.tsx';
import { Button, Card, CategorySelect, Icon, Input, Money, Notice, Spinner, Stale } from './ui.tsx';
import './ledger.css';

export interface Sums { moneyIn: number; moneyOut: number; movedIn: number; movedOut: number; pockets: number }

/** `params` choose one merchant, statement or loan. These two last show whole, whatever period is chosen for the rest of the app. */
export function Ledger({ direction, params = new URLSearchParams() }: { direction?: 'in' | 'out'; params?: URLSearchParams }) {
  const { filter, state } = useApp();
  const [text, setText] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(text);
  const [category, setCategory] = useState(params.get('category') ?? '');
  const [sort, setSort] = useState('-date');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const merchant = params.has('merchant') ? chosenMerchant.get() : null, statement = params.get('import'), loan = params.get('loan');
  const whole = statement || loan;
  const extra = new URLSearchParams({ sort, ...(direction && { direction }), ...(q && { q }), ...(category && { category }), ...(merchant && { merchant }), ...(statement && { import: statement }), ...(loan && { loan }) });
  const { list, error, loading, reload, end } = useRows<LedgerRow, Sums>(`transactions?${whole ? '' : `${filter}&`}${extra}`);
  const total = list && (direction === 'in' ? list.moneyIn : list.moneyOut);
  return (
    <>
      {error && <Notice tone="bad" action={<Button onClick={reload}>Try again</Button>}>{error}</Notice>}
      <Card>
        <div className="led-head">
          <p role="status">{list && <><Count shown={list.rows.length} total={list.total} one="transaction" />{direction && <Money value={total!} strong />}{list.movedIn + list.movedOut > 0 && <span className="muted">Own transfers not counted: {formatIDR(list.movedIn)} in, {formatIDR(list.movedOut)} out</span>}{list.pockets > 0 && <Button kind="text" onClick={() => setCategory('transfer')}>{list.pockets} {list.pockets === 1 ? 'pocket move' : 'pocket moves'} hidden</Button>}</>}</p>
          <div className="filters">
            {(merchant || whole) && <Button icon="close" onClick={() => go('transactions')}>{merchant ? `Only ${list?.rows[0]?.merchant ?? 'one merchant'}` : loan ? `Only payments of ${state.accounts.find((a) => String(a.id) === loan)?.name ?? 'one loan'}` : 'Only one statement'}</Button>}
            <CategorySelect hidden value={category} onChange={(id) => setCategory(id ?? '')} none="All categories" options={[['none', 'Needs a category'], ...(direction ? [] : [['transfer', 'Own transfers'] as [string, string]])]} />
            <Input className="led-search" type="search" aria-label="Search" before={<Icon name="search" size={16} />} placeholder="Name or amount" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
        </div>
        {list ? (
          <Stale when={loading}>
            {!direction && list.moneyIn + list.moneyOut > 0 && (
              <div className="led-sum">
                <dl>
                  <div className="led-in"><dt>In</dt><dd><Money value={list.moneyIn} /></dd></div>
                  <div className="led-out"><dt>Out</dt><dd><Money value={list.moneyOut} /></dd></div>
                </dl>
                <div className="led-bar" aria-hidden="true">{([['in', list.moneyIn], ['out', list.moneyOut]] as const).map(([way, v]) => v > 0 && <i key={way} className={`led-${way}`} style={{ '--v': v } as CSSProperties} />)}</div>
              </div>
            )}
            <TxList rows={list.rows} sort={sort} onSort={setSort} empty="Nothing matches. Try a longer period or fewer filters." />
            <ListEnd {...end} />
          </Stale>
        ) : !error && <Spinner />}
      </Card>
    </>
  );
}

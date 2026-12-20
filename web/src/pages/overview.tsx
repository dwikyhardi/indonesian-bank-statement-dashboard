import { useState, type CSSProperties } from 'react';
import type { Flow, FlowTotals, LedgerRow } from '../../../shared/api.ts';
import { formatDate, formatMonth, monthEnd } from '../../../shared/dates.ts';
import { formatIDR, formatShort } from '../../../shared/money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { Tip, ticks, useWidth } from '../charts.tsx';
import { Sankey, SankeyTable, shareOf, type Pick } from '../sankey.tsx';
import { TxList } from '../tx.tsx';
import { Button, Card, Drawer, Empty, Filters, Icon, Notice, PageHead, Spinner, Stale, Stat } from '../ui.tsx';
import './overview.css';

type Month = FlowTotals & { month: string };
const CALCULATED: Partial<Record<Pick['kind'], string>> = {
  saved: 'This is money that came into the account in this period and did not leave it again. It is what remains after every transaction, so there is no single transaction behind it.',
  drawn: 'More money left this account than came in during this period. The difference was covered by money already there, or by credit on a card. It is calculated, so there is no single transaction behind it.',
  debt: 'More was paid to this card or loan than was charged to it in this period, so the debt became smaller by this amount. It is calculated, so there is no single transaction behind it.',
};
const leftOver = (t: FlowTotals) => t.saved + t.paidDown - t.drawn;

export default function Overview() {
  const { state } = useApp();
  return state.n === 0 ? <Welcome /> : <Filled />;
}

function Filled() {
  const { filter } = useApp();
  const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 820px)').matches;
  const [categories, setCategories] = useState(phone ? 7 : 11);
  const [merchants, setMerchants] = useState(phone ? 7 : 14);
  const [table, setTable] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const query = `${filter}&categories=${categories}&merchants=${merchants}`;
  const flow = useDb<Flow>(`flow?${query}`);
  const f = flow.data;
  return (
    <>
      <PageHead title="Overview" sub="Where your money came from, and where it went." />
      <Filters />
      {flow.error && <Notice tone="bad" action={<Button onClick={flow.reload}>Try again</Button>}>{flow.error}</Notice>}
      {!f ? !flow.error && <Spinner /> : (
        <Stale when={flow.loading}>
          <div className="overview">
            <Summary t={f.totals} />
            <Review t={f.totals} />
            <Card className="flow-card" title="Money flow" sub="Select a name or a band to see its transactions." aside={
              <div className="row flow-controls">
                <select aria-label="Categories shown" value={categories} onChange={(e) => setCategories(Number(e.target.value))}>{[5, 7, 11, 25].map((n) => <option key={n} value={n}>{n === 25 ? 'All categories' : `${n} categories`}</option>)}</select>
                <select aria-label="Merchants shown" value={merchants} onChange={(e) => setMerchants(Number(e.target.value))}>{[5, 7, 14, 25].map((n) => <option key={n} value={n}>{n} merchants</option>)}</select>
                <Button onClick={() => setTable(!table)}>{table ? 'Show the diagram' : 'Show as a table'}</Button>
              </div>
            }>
              {!f.balanced && <Notice tone="bad">The numbers in this diagram do not add up, so do not rely on them. This is a fault in the app, not in your data.</Notice>}
              {!f.links.length ? <Empty>No transactions in this period for these accounts.</Empty> : table ? <SankeyTable flow={f} onPick={setPick} /> : <Sankey flow={f} onPick={setPick} />}
              {f.netted > 0 && <p className="footnote">{formatIDR(f.netted)} went back and forth between your own accounts and cancels out. The bands between accounts show only the difference.</p>}
            </Card>
          </div>
        </Stale>
      )}
      <Months />
      {pick && <Behind pick={pick} query={query} onClose={() => setPick(null)} />}
    </>
  );
}

function Summary({ t }: { t: FlowTotals }) {
  const left = leftOver(t);
  const spent = t.spending + t.fees;
  const share = (v: number) => (t.income > 0 ? `${shareOf(v, t.income)} of income` : undefined);
  // Every part of the sum, so the result can be checked by hand.
  const parts = ([
    ['income', t.income], ['refunds', t.refunds], ['moved in from accounts not shown', t.movedIn], ['spent', -spent], ['debt payments', -t.debt], ['set aside in savings & investments', -t.invested], ['moved to accounts not shown', -t.movedOut],
  ] as [string, number][]).filter(([, v]) => v !== 0);
  return (
    <section className="summary" aria-label="Summary">
      <Stat big label="Left over" value={formatIDR(left)} note={t.income > 0 ? `${left < 0 ? 'More went out than came in: ' : ''}${shareOf(Math.abs(left), t.income)} of income` : 'No income in this period'} />
      <div className="stats">
        <Stat label="Money in" value={formatIDR(t.income)} note={t.uncategorisedIncome > 0 ? `${shareOf(t.uncategorisedIncome, t.income)} needs a category` : 'Income from outside your accounts'} />
        <Stat label="Spending" value={formatIDR(spent)} note={share(spent)} />
        <Stat label="Debt payments" value={formatIDR(t.debt)} note={share(t.debt)} />
      </div>
      <p className="sum">{parts.map(([name, v], i) => <span key={name}>{i > 0 || v < 0 ? (v < 0 ? '− ' : '+ ') : ''}<b>{formatIDR(Math.abs(v))}</b> {name}</span>)}<span>= <b>{formatIDR(left)}</b> left over</span></p>
    </section>
  );
}

function Review({ t }: { t: FlowTotals }) {
  const { state } = useApp();
  const name = (id: number) => state.accounts.find((a) => a.id === id)?.name ?? 'An account';
  const gap = state.gaps[0];
  const todo = t.uncategorised + t.uncategorisedIncome;
  const items = [
    state.mismatches > 0 && { to: 'import', icon: 'warn' as const, title: `${state.mismatches} statement${state.mismatches === 1 ? ' does' : 's do'} not add up`, text: 'Opening balance plus transactions is not the closing balance' },
    state.needs > 0 && { to: 'transactions?tab=needs', icon: 'list' as const, title: `${state.needs} merchant${state.needs === 1 ? ' needs' : 's need'} a category`, text: todo > 0 ? `${formatIDR(todo)} in this period` : 'None in this period' },
    state.suggested > 0 && { to: 'transactions?tab=transfers', icon: 'swap' as const, title: `${state.suggested} possible transfer${state.suggested === 1 ? '' : 's'} to confirm`, text: 'Counted as income and spending until you do' },
    gap && { to: 'import', icon: 'import' as const, title: state.gaps.length === 1 ? 'A statement seems to be missing' : `${state.gaps.length} statements seem to be missing`, text: `${name(gap.accountId)}, after ${formatDate(gap.after)}` },
  ].filter((x) => !!x);
  if (!items.length) return null;
  return (
    <nav className="review" aria-label="To review">
      {items.map((x) => <a key={x.title} href={`#/${x.to}`}><Icon name={x.icon} /><span><b>{x.title}</b><small>{x.text}</small></span><Icon name="right" size={15} /></a>)}
    </nav>
  );
}

function Behind({ pick, query, onClose }: { pick: Pick; query: string; onClose: () => void }) {
  const list = useDb<LedgerRow[]>(`flow/transactions?${query}&key=${encodeURIComponent(pick.key)}`);
  const explain = CALCULATED[pick.kind];
  return (
    <Drawer title={pick.title} sub={`${formatIDR(pick.value)}${list.data?.length ? ` · ${list.data.length} transaction${list.data.length === 1 ? '' : 's'}` : ''}`} onClose={onClose}>
      {list.error ? <Notice tone="bad">{list.error}</Notice> : !list.data ? <Spinner />
        : list.data.length ? <Stale when={list.loading}><TxList rows={list.data} /></Stale>
        : explain ? <p>{explain}</p> : <Empty>These transactions have moved to another place in the diagram.</Empty>}
    </Drawer>
  );
}

const SERIES = [{ key: 'in', name: 'Money in', color: 'var(--c-aqua)', of: (m: Month) => m.income }, { key: 'out', name: 'Spending', color: 'var(--c-orange)', of: (m: Month) => m.spending + m.fees }] as const;

function Months() {
  const { accounts, period, setPeriod } = useApp();
  const months = useDb<Month[]>(`months${accounts.length ? `?accounts=${accounts.join(',')}` : ''}`);
  const [table, setTable] = useState(false);
  const [box, width] = useWidth<HTMLDivElement>();
  const [hot, setHot] = useState<number | null>(null);
  const list = months.data ?? [];
  const choose = (m: Month) => setPeriod({ preset: 'month', from: m.month, to: monthEnd(m.month) });
  const grid = ticks(Math.max(0, ...list.flatMap((m) => SERIES.map((s) => s.of(m)))));
  const top = grid.at(-1) || 1;
  const [left, right, up, plot] = [width < 500 ? 52 : 66, 4, 8, 190];
  const band = (width - left - right) / Math.max(1, list.length);
  const bar = Math.min(22, Math.max(4, band * 0.3));
  const y = (v: number) => up + plot - (v / top) * plot;
  const active = hot === null ? null : list[hot];
  return (
    <Card title="Month by month" sub="Money in and spending. Select a month to look at it alone." aside={<Button onClick={() => setTable(!table)}>{table ? 'Show the chart' : 'Show as a table'}</Button>}>
      {months.error && <Notice tone="bad">{months.error}</Notice>}
      <div ref={box} className="months">
        {table ? (
          <div className="scroll"><table>
            <thead><tr><th scope="col">Month</th><th scope="col" className="num">Money in</th><th scope="col" className="num">Spending</th><th scope="col" className="num">Debt payments</th><th scope="col" className="num">Left over</th></tr></thead>
            <tbody>{[...list].reverse().map((m) => <tr key={m.month}><td><button className="text-link" onClick={() => choose(m)}>{formatMonth(m.month)}</button></td><td className="num">{formatIDR(m.income)}</td><td className="num">{formatIDR(m.spending + m.fees)}</td><td className="num">{formatIDR(m.debt)}</td><td className="num">{formatIDR(leftOver(m))}</td></tr>)}</tbody>
          </table></div>
        ) : (
          <>
            <ul className="legend" aria-label="Colours">{SERIES.map((s) => <li key={s.key}><i style={{ '--c': s.color } as CSSProperties} />{s.name}</li>)}</ul>
            {width > 0 && list.length > 0 && (
              <svg width={width} height={up + plot + 26} role="group" aria-label="Money in and spending by month" onPointerLeave={() => setHot(null)}>
                {grid.map((v) => <g key={v} className="grid"><line x1={left} x2={width - right} y1={y(v)} y2={y(v)} className={v === 0 ? 'base' : undefined} /><text x={left - 8} y={y(v) + 4} textAnchor="end">{formatShort(v).replace('Rp', '')}</text></g>)}
                {list.map((m, i) => {
                  const x = left + i * band, mid = x + band / 2;
                  const chosen = m.month >= period.from && m.month <= period.to;
                  return (
                    <g key={m.month} className={`month${chosen ? ' chosen' : ''}`} role="button" tabIndex={0} aria-label={`${formatMonth(m.month)}: money in ${formatIDR(m.income)}, spending ${formatIDR(m.spending + m.fees)}. Show this month.`}
                      onPointerMove={(e) => e.pointerType !== 'touch' && setHot(i)} onFocus={(e) => e.target.matches(':focus-visible') && setHot(i)} onBlur={() => setHot(null)} onClick={() => choose(m)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose(m))}>
                      <rect className="band" x={x + 1} y={up} width={Math.max(0, band - 2)} height={plot + 26} rx="6" />
                      {hot === i && <line className="cross" x1={mid} x2={mid} y1={up} y2={up + plot} />}
                      {SERIES.map((s, k) => s.of(m) > 0 && <path key={s.key} style={{ fill: s.color }} d={column(k === 0 ? mid - bar - 1 : mid + 1, y(s.of(m)), bar, up + plot)} />)}
                      {(list.length <= 8 || band > 44 || (list.length - 1 - i) % 2 === 0) && <text x={mid} y={up + plot + 18} textAnchor="middle">{band > 62 ? formatMonth(m.month) : formatMonth(m.month).slice(0, 3)}</text>}
                    </g>
                  );
                })}
              </svg>
            )}
            {active && (
              <Tip at={{ x: left + (hot! + 0.5) * band, y: 60 }} width={width}>
                <span>{formatMonth(active.month)}</span>
                {SERIES.map((s) => <span key={s.key} className="key" style={{ '--c': s.color } as CSSProperties}><b>{formatIDR(s.of(active))}</b> {s.name}</span>)}
                <span><b>{formatIDR(leftOver(active))}</b> left over</span>
              </Tip>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/** A column with a rounded top, flat on the baseline. */
function column(x: number, top: number, w: number, base: number) {
  const r = Math.min(4, w / 2, base - top);
  return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${base}Z`;
}

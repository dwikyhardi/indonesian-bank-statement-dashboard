import { useState, type CSSProperties } from 'react';
import type { Flow, FlowTotals, Forecast, GoalsReply, LedgerRow, NetWorthReply } from '../../../shared/api.ts';
import { diffDays, formatDate, formatMonth, monthEnd } from '../../../shared/dates.ts';
import { formatIDR, formatShort } from '../money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { column, useWidth } from '../charts.tsx';
import { GoalBar } from '../goal-bar.tsx';
import { WhatChanged } from './month.tsx';
import { Count, ListEnd, useRows } from '../list.tsx';
import { Sankey, SankeyTable, shareOf, type Pick } from '../sankey.tsx';
import { TxList } from '../tx.tsx';
import { AsTable, Bar, BigMoney, Button, Card, Dialog, Drawer, Empty, Filters, Icon, LinkButton, Money, Notice, PageHead, periodName, Segmented, Spinner, Stale } from '../ui.tsx';
import './overview.css';

type Month = FlowTotals & { month: string };
const CALCULATED: Partial<Record<Pick['kind'], string>> = {
  saved: 'This is what came in during this period and did not go out again. Paying more to a card than you bought with it counts here too. It is what remains after every transaction, so there is no single transaction behind it.',
  drawn: 'More money went out than came in during this period. The difference was covered by money you already had, or by credit on a card. It is calculated, so there is no single transaction behind it.',
};

export default function Overview() {
  const { state } = useApp();
  return state.n === 0 ? <Welcome /> : <Filled />;
}

function Filled() {
  const { accounts, filter, state } = useApp();
  const old = state.last ? diffDays(state.today, state.last) : 0;
  const [detail, setDetail] = useState<'categories' | 'merchants'>('categories');
  const [pick, setPick] = useState<Pick | null>(null);
  const flow = useDb<Flow>(`flow?${filter}`);
  const f = flow.data;
  return (
    <>
      <PageHead title="Overview" sub={state.last && `Up to ${formatDate(state.last)}${old > 7 ? `, ${old} days ago` : ''}`}><Filters /></PageHead>
      {flow.error && <Notice tone="bad" action={<Button onClick={flow.reload}>Try again</Button>}>{flow.error}</Notice>}
      {!f ? !flow.error && <Spinner rows={9} /> : (
        <Stale when={flow.loading}>
          <div className="overview">
            <div className="bento"><Hero t={f.totals} /><InAndOut t={f.totals} /><Worth /></div>
            <Review t={f.totals} />
            <Card className="flow-card" title="Money flow" sub={`Select a name or a band to see its transactions. ${accounts.length ? 'Transfers between the accounts chosen here are left out.' : 'Transfers between your own accounts are left out.'}`} aside={
              <div className="row">
                <Segmented label="Show" value={detail} onChange={setDetail} options={[['categories', 'Categories'], ['merchants', 'With merchants']]} />
                {f.links.length > 0 && <AsTable title="Money flow"><SankeyTable flow={f} onPick={setPick} /></AsTable>}
              </div>
            }>
              {!f.balanced && <Notice tone="bad">The numbers in this diagram do not add up, so do not rely on them. This is a fault in the app, not in your data.</Notice>}
              {!f.links.length ? <Empty>No money came in or went out in this period for these accounts.</Empty> : <Sankey flow={f} merchants={detail === 'merchants'} onPick={setPick} />}
            </Card>
            <div className="pair"><WhatChanged /><ComingUp /></div>
            <Goals />
            <Latest />
          </div>
        </Stale>
      )}
      {pick && <Behind pick={pick} query={filter} onClose={() => setPick(null)} />}
    </>
  );
}

/** What is left of the period, over the months it came from. Pointing at a month shows that month instead. */
function Hero({ t }: { t: FlowTotals }) {
  const { accounts, period, setPeriod } = useApp();
  const months = useDb<Month[]>(`months${accounts.length ? `?accounts=${accounts.join(',')}` : ''}`);
  const [hot, setHot] = useState<number | null>(null);
  const [sum, setSum] = useState(false);
  const [box, width] = useWidth<HTMLDivElement>();
  const list = months.data ?? [];
  const month = hot === null ? null : list[hot] ?? null;
  const shown = month ?? t;
  const choose = (m: Month) => setPeriod({ preset: 'month', from: m.month, to: monthEnd(m.month) });
  const top = Math.max(1, ...list.flatMap((m) => [m.income, m.spent]));
  const [plot, band] = [150, width / Math.max(1, list.length)];
  const bar = Math.min(20, Math.max(4, band * 0.26));
  const y = (v: number) => 6 + plot - (v / top) * plot;
  return (
    <section className="hero" aria-label="Left over">
      <header>
        <p>Left over <span>{month ? formatMonth(month.month) : periodName(period)}</span></p>
        {list.length > 0 && <AsTable title="Month by month">{(close) => <MonthTable list={list} onChoose={(m) => (choose(m), close())} />}</AsTable>}
      </header>
      <BigMoney value={shown.left} />
      <Button className="hero-pill" small onClick={() => setSum(true)}>{shown.movedIn > 0 ? 'How this adds up' : shown.income > 0 ? shown.left < 0 ? 'More went out than came in' : `${shareOf(shown.left, shown.income)} of what came in` : 'No income in this period'}<Icon name="right" size={13} /></Button>
      {months.error && <Notice tone="bad">{months.error}</Notice>}
      <div ref={box} className="hero-months">
        {width > 0 && list.length > 0 && (
          <svg width={width} height={plot + 32} role="group" aria-label="Money in and spending by month" onPointerLeave={() => setHot(null)}>
            {list.map((m, i) => {
              const mid = (i + 0.5) * band;
              const chosen = m.month >= period.from.slice(0, 8).concat('01') && m.month <= period.to;
              return (
                <g key={m.month} className={`month${chosen ? ' chosen' : ''}`} role="button" tabIndex={0} aria-label={`${formatMonth(m.month)}: money in ${formatIDR(m.income)}, spending ${formatIDR(m.spent)}, left over ${formatIDR(m.left)}. Show this month.`}
                  onPointerMove={(e) => e.pointerType !== 'touch' && setHot(i)} onFocus={(e) => e.target.matches(':focus-visible') && setHot(i)} onBlur={() => setHot(null)} onClick={() => choose(m)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose(m))}>
                  <rect className="band" x={i * band + 2} y={0} width={Math.max(0, band - 4)} height={plot + 30} rx="10" />
                  {m.income > 0 && <path className="in" d={column(mid - bar - 1.5, y(m.income), bar, 6 + plot)} />}
                  {m.spent > 0 && <path className="out" d={column(mid + 1.5, y(m.spent), bar, 6 + plot)} />}
                  <text x={mid} y={plot + 23} textAnchor="middle">{formatMonth(m.month).slice(0, band < 30 ? 1 : 3)}</text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      <p className="hero-key"><span className="in">Money in <b>{formatShort(shown.income)}</b></span><span className="out">Spending <b>{formatShort(shown.spent)}</b></span></p>
      {sum && <Sum t={shown} name={month ? formatMonth(month.month) : periodName(period)} onClose={() => setSum(false)} />}
    </section>
  );
}

/** Every part of the sum, so the result can be checked by hand. */
function Sum({ t, name, onClose }: { t: FlowTotals; name: string; onClose: () => void }) {
  const parts = ([
    ['Income', t.income], ['Refunds', t.refunds], ['Moved in from pockets or accounts not shown', t.movedIn], ['Spending', -t.spending], ['Fees and interest', -t.fees], ['Debt payments', -t.debt], ['Set aside in savings and investments', -t.invested], ['Moved to pockets or accounts not shown', -t.movedOut],
  ] as [string, number][]).filter(([, v]) => v !== 0);
  return (
    <Dialog title="How this adds up" sub={name} onClose={onClose}>
      <table className="sum"><tbody>{parts.map(([part, v]) => <tr key={part}><td>{part}</td><td className="num"><Money value={v} sign /></td></tr>)}</tbody><tfoot><tr><th scope="row">Left over</th><td className="num"><Money value={t.left} strong /></td></tr></tfoot></table>
    </Dialog>
  );
}

function InAndOut({ t }: { t: FlowTotals }) {
  const rows: [string, number, string, string?][] = [
    ['Money in', t.income, 'var(--in)', t.uncategorisedIncome > 0 ? `${shareOf(t.uncategorisedIncome, t.income)} needs a category` : undefined],
    ['Spending', t.spent, 'var(--out)'], ['Debt payments', t.debt, 'var(--c-red)'], ['Set aside', t.invested, 'var(--c-green)'],
  ];
  const top = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <Card className="in-out" title="In and out">
      <dl>{rows.map(([name, v, color, note], i) => (
        <div key={name}><dt>{name}{i > 0 && t.income > 0 && !t.movedIn && v > 0 && <span className="share">{shareOf(v, t.income)}</span>}</dt><dd><Money value={v} strong /></dd><Bar value={v / top} color={color} />{note && <small>{note}</small>}</div>
      ))}</dl>
    </Card>
  );
}

const fit = (sen: number) => ({ '--n': formatIDR(sen).length } as CSSProperties);
/** What there is and what is owed, at the end of the newest month. */
function Worth() {
  const { accounts } = useApp();
  const { data } = useDb<NetWorthReply>('networth');
  const last = data?.months.at(-1);
  if (!last) return null;
  return (
    <>
      <a className="card tile" href="#/networth"><span>You have <Icon name="right" size={14} /></span><b style={fit(last.assets)}>{formatIDR(last.assets)}</b><small>{accounts.length ? 'all accounts, ' : ''}on {formatDate(last.date)}</small></a>
      <a className="card tile" href="#/debts"><span>You owe <Icon name="right" size={14} /></span><b style={fit(-last.debts)}>{formatIDR(-last.debts)}</b><small>{accounts.length ? 'all cards and loans' : 'cards and loans'}</small></a>
    </>
  );
}

function ComingUp() {
  const { accounts } = useApp();
  const { data, error } = useDb<{ forecast: Forecast | null }>('forecast');
  const next = data?.forecast?.events.slice(0, 6) ?? [];
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!next.length) return null;
  return (
    <Card className="next-up" title="Coming up" sub={accounts.length > 0 && 'For all accounts'} aside={<LinkButton kind="link" small href="#/forecast">Forecast</LinkButton>}>
      <ul>{next.map((e, i) => {
        const [day, month] = formatDate(e.date).split(' ');
        return <li key={i}><time dateTime={e.date}><b>{day}</b>{month}</time><span><b>{e.name}</b>{e.kind === 'planned' && <small>Planned by you</small>}</span><Money value={e.amount} sign /></li>;
      })}</ul>
    </Card>
  );
}

function Goals() {
  const { data, error } = useDb<GoalsReply>('goals');
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data?.goals.length) return null;
  return (
    <Card title="Goals" aside={<LinkButton kind="link" small href="#/goals">See all</LinkButton>}>
      <ul className="ov-goals">{data.goals.slice(0, 4).map((g) => <li key={g.account_id}><b>{g.name}</b><GoalBar g={g} /></li>)}</ul>
    </Card>
  );
}

function Latest() {
  const { filter } = useApp();
  const { data, loading, error, reload } = useDb<{ rows: LedgerRow[] }>(`transactions?${filter}&limit=7`);
  if (error) return <Notice tone="bad" action={<Button onClick={reload}>Try again</Button>}>{error}</Notice>;
  return <Card title="Latest transactions" aside={<LinkButton kind="link" small href="#/transactions">See all</LinkButton>}>{data ? <Stale when={loading}><TxList rows={data.rows} /></Stale> : <Spinner />}</Card>;
}

function Review({ t }: { t: FlowTotals }) {
  const { state } = useApp();
  const name = (id: number) => state.accounts.find((a) => a.id === id)?.name ?? 'An account';
  const gap = state.gaps[0];
  const todo = t.uncategorised + t.uncategorisedIncome;
  const items = [
    state.mismatches > 0 && { to: 'import?tab=history', icon: 'warn' as const, title: `${state.mismatches} statement${state.mismatches === 1 ? ' does' : 's do'} not add up`, text: 'Opening balance plus transactions is not the closing balance' },
    state.needs > 0 && { to: 'transactions?tab=needs', icon: 'list' as const, title: `${state.needs} merchant${state.needs === 1 ? ' needs' : 's need'} a category`, text: todo > 0 ? `${formatIDR(todo)} in this period` : 'None in this period' },
    state.suggested > 0 && { to: 'transactions?tab=transfers', icon: 'swap' as const, title: `${state.suggested} possible transfer${state.suggested === 1 ? '' : 's'} to confirm`, text: 'Counted as income and spending until you do' },
    gap && { to: 'import?tab=history', icon: 'import' as const, title: state.gaps.length === 1 ? 'A statement seems to be missing' : `${state.gaps.length} statements seem to be missing`, text: `${name(gap.accountId)}, after ${formatDate(gap.after)}` },
  ].filter((x) => !!x);
  if (!items.length) return null;
  return (
    <nav className="review" aria-label="To review">
      {items.map((x) => <a key={x.title} href={`#/${x.to}`}><span className="mark plain"><Icon name={x.icon} /></span><span><b>{x.title}</b><small>{x.text}</small></span><Icon name="right" size={15} /></a>)}
    </nav>
  );
}

function Behind({ pick, query, onClose }: { pick: Pick; query: string; onClose: () => void }) {
  const { list, loading, error, end } = useRows<LedgerRow>(`flow/transactions?${query}&key=${encodeURIComponent(pick.key)}`);
  const explain = CALCULATED[pick.kind];
  return (
    <Drawer title={pick.title} sub={<>{formatIDR(pick.value)}{!!list?.total && <> · <Count shown={list.rows.length} total={list.total} one="transaction" /></>}</>} onClose={onClose}>
      {error ? <Notice tone="bad">{error}</Notice> : !list ? <Spinner />
        : list.rows.length ? <Stale when={loading}><TxList rows={list.rows} /><ListEnd {...end} /></Stale>
        : explain ? <p>{explain}</p> : <Empty>These transactions have moved to another place in the diagram.</Empty>}
    </Drawer>
  );
}

function MonthTable({ list, onChoose }: { list: Month[]; onChoose: (m: Month) => void }) {
  return (
    <div className="scroll flow-table"><table>
      <thead><tr><th scope="col">Month</th><th scope="col" className="num">Money in</th><th scope="col" className="num">Spending</th><th scope="col" className="num">Debt payments</th><th scope="col" className="num">Left over</th></tr></thead>
      <tbody>{[...list].reverse().map((m) => <tr key={m.month}><td><Button kind="text" onClick={() => onChoose(m)}>{formatMonth(m.month)}</Button></td><td className="num">{formatIDR(m.income)}</td><td className="num">{formatIDR(m.spent)}</td><td className="num">{formatIDR(m.debt)}</td><td className="num">{formatIDR(m.left)}</td></tr>)}</tbody>
    </table></div>
  );
}

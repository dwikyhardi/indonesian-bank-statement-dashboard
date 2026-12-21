// The Trends tab of Spending: each category month by month.
import { useState } from 'react';
import type { CategoryTrend, Trend, TrendMonth, Trends as Reply } from '../../../shared/api.ts';
import { formatDate, formatMonth } from '../../../shared/dates.ts';
import { formatIDR, formatShort } from '../../../shared/money.ts';
import { useApp, useDb } from '../app.tsx';
import { column, Tip, ticks, useWidth, type TipAt } from '../charts.tsx';
import { about } from '../lines.tsx';
import { AccountPicker, AsTable, Card, Drawer, Empty, Icon, Notice, Spinner, Stale } from '../ui.tsx';
import './trends.css';

/** The trend in words, so it never depends on colour. */
function said(t: Trend | null) {
  if (!t) return 'No trend yet';
  if (t.word === 'rising') return `Rising: ${about(t.change)} a month more than before`;
  if (t.word === 'falling') return `Falling: ${about(-t.change)} a month less than before`;
  return 'Steady: about the same as before';
}
const short = (m: TrendMonth) => `${formatMonth(m.month).slice(0, 3)}${m.partial ? '*' : ''}`;
const partOf = (m: TrendMonth) => (m.partial ? `Partial month, ${formatDate(m.from)} to ${formatDate(m.to)}` : 'Full month');

export function Trends() {
  const { state, accounts, setAccounts } = useApp();
  const { data, error, loading } = useDb<Reply>(`trends${accounts.length ? `?accounts=${accounts.join(',')}` : ''}`);
  const [open, setOpen] = useState<string | null>(null);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Spinner />;
  const { months, categories, full } = data;
  const [head, tail] = [months[0], months.at(-1)];
  const cut = [head?.partial && `start on ${formatDate(head.from)}`, tail?.partial && `end on ${formatDate(tail.to)}`].filter(Boolean).join(' and ');
  const shown = categories.find((c) => c.id === open);
  return (
    <>
      <div className="filters"><AccountPicker accounts={state.accounts.filter((a) => a.transactions > 0)} chosen={accounts} onChange={setAccounts} /></div>
      <Stale when={loading}>
        <Card title="Month by month"
          sub={<>
            {months.length > 0 && `${formatMonth(months[0]!.month)} to ${formatMonth(months.at(-1)!.month)}, up to your newest transaction. Each row has its own scale; select one to see its months. `}
            {cut && `Lighter columns are partial months: your statements ${cut}. They are left out of the average and the trend. `}
            {months.length > 0 && full < 6 && `A trend needs 6 full months, and there ${full === 1 ? 'is 1' : `are ${full}`} so far. `}
          </>}
          aside={categories.length > 0 && <AsTable title="Spending by category and month"><TrendTable data={data} /></AsTable>}>
          {!categories.length ? <Empty>No spending in these months.</Empty> : (
            <ul className="cats">
              {categories.map((c) => <Row key={c.id} c={c} months={months} onOpen={() => setOpen(c.id)} />)}
            </ul>
          )}
        </Card>
      </Stale>
      {shown && <Detail c={shown} data={data} onClose={() => setOpen(null)} />}
    </>
  );
}

function Row({ c, months, onOpen }: { c: CategoryTrend; months: TrendMonth[]; onOpen: () => void }) {
  const [tip, setTip] = useState<{ i: number; at: TipAt; width: number } | null>(null);
  const [box, width] = useWidth<HTMLSpanElement>();
  const band = width / Math.max(1, months.length);
  const bar = Math.min(16, Math.max(3, band * 0.6));
  const top = Math.max(1, ...c.values);
  return (
    <li className="trend-row">
      <button className="cat trend" aria-haspopup="dialog" onClick={onOpen}>
        <span className="cat-name"><Icon name="right" size={14} />{c.name}</span>
        <span ref={box} className="spark">
          {width > 0 && (
            <svg width={width} height={SPARK} aria-hidden="true" onPointerLeave={() => setTip(null)} onPointerMove={(e) => {
              if (e.pointerType === 'touch') return;
              const svg = e.currentTarget.getBoundingClientRect(), row = e.currentTarget.closest('li')!.getBoundingClientRect();
              const i = Math.min(months.length - 1, Math.max(0, Math.floor((e.clientX - svg.left) / band)));
              setTip({ i, at: { x: svg.left - row.left + (i + 0.5) * band, y: svg.bottom - row.top }, width: row.width });
            }}>
              <line className="base" x1={0} x2={width} y1={SPARK - 0.5} y2={SPARK - 0.5} />
              {c.values.map((v, i) => v > 0 && <path key={i} className={`trend-bar${months[i]!.partial ? ' partial' : ''}${tip?.i === i ? ' hot' : ''}`} d={column((i + 0.5) * band - bar / 2, SPARK - 1 - (v / top) * (SPARK - 3), bar, SPARK - 1)} />)}
            </svg>
          )}
        </span>
        <span className="trend-sum"><span><b className="money">{c.average === null ? '–' : about(c.average)}</b> a month</span><small>{said(c.trend)}</small></span>
      </button>
      {tip && <Tip at={tip.at} width={tip.width}><b>{formatIDR(c.values[tip.i]!)}</b><span>{formatMonth(months[tip.i]!.month)}</span>{months[tip.i]!.partial && <small>{partOf(months[tip.i]!)}</small>}</Tip>}
    </li>
  );
}
const SPARK = 34;

/** One category: every month as a column, then the same numbers as a table. */
function Detail({ c, data, onClose }: { c: CategoryTrend; data: Reply; onClose: () => void }) {
  const { months, full } = data;
  const t = c.trend;
  return (
    <Drawer title={c.name} sub={`${c.average === null ? 'No full month yet' : `${about(c.average)} a month on average over ${full === 1 ? '1 full month' : `${full} full months`}`}. ${said(t)}.`} onClose={onClose}>
      {(t || months.some((m) => m.partial)) && (
        <p className="muted trend-why">
          {t && `The last 3 full months: ${about(t.recent)} a month. The 3 full months before them: ${about(t.before)} a month. `}
          {months.some((m) => m.partial) && 'A month marked * is partial: it is lighter, and not in the average or the trend.'}
        </p>
      )}
      <MonthColumns c={c} months={months} />
      <div className="scroll">
        <table>
          <thead><tr><th scope="col">Month</th><th scope="col" className="num">Spent</th><th scope="col">Data</th></tr></thead>
          <tbody>{months.map((m, i) => <tr key={m.month}><td>{formatMonth(m.month)}</td><td className="num">{formatIDR(c.values[i]!)}</td><td>{partOf(m)}</td></tr>)}</tbody>
        </table>
      </div>
    </Drawer>
  );
}

function MonthColumns({ c, months }: { c: CategoryTrend; months: TrendMonth[] }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hot, setHot] = useState<number | null>(null);
  const grid = ticks(Math.max(0, ...c.values));
  const top = grid.at(-1) || 1;
  const [left, right, up, plot] = [52, 4, 8, 170];
  const band = (width - left - right) / Math.max(1, months.length);
  const bar = Math.min(22, Math.max(4, band * 0.5));
  const y = (v: number) => up + plot - (v / top) * plot;
  return (
    <div ref={box} className="months trend-chart">
      {width > 0 && (
        <svg width={width} height={up + plot + 26} role="group" aria-label={`${c.name} by month`} onPointerLeave={() => setHot(null)}>
          {grid.map((v) => <g key={v} className="grid"><line x1={left} x2={width - right} y1={y(v)} y2={y(v)} className={v === 0 ? 'base' : undefined} /><text x={left - 8} y={y(v) + 4} textAnchor="end">{formatShort(v).replace('Rp', '')}</text></g>)}
          {months.map((m, i) => {
            const x = left + i * band, mid = x + band / 2, v = c.values[i]!;
            return (
              <g key={m.month} className="trend-col" tabIndex={0} role="img" aria-label={`${formatMonth(m.month)}: ${formatIDR(v)}. ${partOf(m)}.`}
                onPointerMove={(e) => e.pointerType !== 'touch' && setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}>
                <rect className="band" x={x + 1} y={up} width={Math.max(0, band - 2)} height={plot + 26} rx="6" />
                {v > 0 && <path className={m.partial ? 'trend-bar partial' : 'trend-bar'} d={column(mid - bar / 2, y(v), bar, up + plot)} />}
                <text x={mid} y={up + plot + 18} textAnchor="middle">{short(m)}</text>
              </g>
            );
          })}
        </svg>
      )}
      {hot !== null && (
        <Tip at={{ x: left + (hot + 0.5) * band, y: 60 }} width={width}>
          <b>{formatIDR(c.values[hot]!)}</b><span>{formatMonth(months[hot]!.month)}</span>{months[hot]!.partial && <small>{partOf(months[hot]!)}</small>}
        </Tip>
      )}
    </div>
  );
}

function TrendTable({ data }: { data: Reply }) {
  return (
    <div className="scroll trend-table">
      <table>
        <thead><tr><th scope="col">Category</th>{data.months.map((m) => <th key={m.month} scope="col" className="num">{formatMonth(m.month)}{m.partial && ' (partial)'}</th>)}<th scope="col" className="num">Average</th><th scope="col">Trend</th></tr></thead>
        <tbody>
          {data.categories.map((c) => (
            <tr key={c.id}><th scope="row">{c.name}</th>{c.values.map((v, i) => <td key={i} className="num">{formatIDR(v)}</td>)}<td className="num">{c.average === null ? '–' : about(c.average)}</td><td>{said(c.trend)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

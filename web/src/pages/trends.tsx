// The Trends tab of Spending: each category month by month. Also the month columns on a hero, which Budgets uses too.
import { useState, type CSSProperties } from 'react';
import type { CategoryTrend, Trend, TrendMonth, Trends as Reply } from '../../../shared/api.ts';
import { formatDate, formatMonth } from '../../../shared/dates.ts';
import { formatIDR, formatShort } from '../money.ts';
import { useApp, useDb } from '../app.tsx';
import { column, Tip, ticks, useWidth } from '../charts.tsx';
import { usually } from '../lines.tsx';
import { CategoryMark, hueOf } from '../marks.tsx';
import { AsTable, BigMoney, Card, Drawer, Empty, Icon, Notice, Spinner, Stale } from '../ui.tsx';
import './trends.css';

/** The trend in words, so it never depends on colour. */
function said(t: Trend | null) {
  if (!t) return 'No trend yet';
  if (t.word === 'rising') return `Rising: ${usually(t.change)} a month more than before`;
  if (t.word === 'once') return 'One month stands out, so there is no trend';
  if (t.word === 'falling') return `Falling: ${usually(-t.change)} a month less than before`;
  return 'Steady: about the same as before';
}
const short = (m: TrendMonth) => `${formatMonth(m.month).slice(0, 3)}${m.partial ? '*' : ''}`;
const partOf = (m: TrendMonth) => (m.partial ? `Partial month, ${formatDate(m.from)} to ${formatDate(m.to)}` : 'Full month');

export function Trends() {
  const { accounts } = useApp();
  const { data, error, loading } = useDb<Reply>(`trends?${accounts.length ? `accounts=${accounts.join(',')}` : ''}`);
  const [open, setOpen] = useState<string | null>(null);
  // One month for the whole page: pointing at it anywhere shows it in every category.
  const [hot, setHot] = useState<number | null>(null);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Spinner rows={9} />;
  const { months, categories, full, all } = data;
  if (!categories.length) return <Card><Empty>No spending in these months.</Empty></Card>;
  const [head, tail] = [months[0], months.at(-1)];
  const cut = [head?.partial && `start on ${formatDate(head.from)}`, tail?.partial && `end on ${formatDate(tail.to)}`].filter(Boolean).join(' and ');
  const month = hot === null ? null : months[hot] ?? null;
  const shown = categories.find((c) => c.id === open);
  const notes = [
    cut && `Lighter columns are partial months: your statements ${cut}. They are left out of the average and the trend.`,
    full < 6 && `A trend needs 6 full months, and there ${full === 1 ? 'is 1' : `are ${full}`} so far.`,
  ].filter(Boolean);
  return (
    <Stale when={loading}>
      <div className="sp">
        <section className="hero" aria-label="Spending by month">
          <header>
            <p>{month ? 'Spending' : 'Spending a month'} <span>{month ? `${formatMonth(month.month)}` : all.average === null ? 'No full month yet' : `average of ${full === 1 ? '1 full month' : `${full} full months`}`}</span></p>
            <AsTable title="Spending by category and month"><TrendTable data={data} /></AsTable>
          </header>
          <BigMoney value={month ? all.values[hot!]! : all.average === null ? all.values.at(-1)! : Math.round(all.average / 1000_00) * 1000_00} />
          <p className="sp-said">{month ? partOf(month) : said(all.trend)}</p>
          <MonthBars months={months} values={all.values} limit={all.average} limitName="Average" hot={hot} onHot={setHot} label="Spending by month" />
          {notes.length > 0 && <p className="sp-note">{notes.join(' ')}</p>}
        </section>
        <Card title="Each category" sub={month ? `${formatMonth(month.month)}. Every category has its own scale.` : 'Average a month. Every category has its own scale.'} className="tr-card">
          <ul className="tr-grid" onPointerLeave={() => setHot(null)}>
            {categories.map((c) => <Cell key={c.id} c={c} months={months} hot={hot} onHot={setHot} onOpen={() => setOpen(c.id)} />)}
          </ul>
        </Card>
      </div>
      {shown && <Detail c={shown} data={data} onClose={() => setOpen(null)} />}
    </Stale>
  );
}

const SPARK = 62;
function Cell({ c, months, hot, onHot, onOpen }: { c: CategoryTrend; months: TrendMonth[]; hot: number | null; onHot: (i: number | null) => void; onOpen: () => void }) {
  const [box, width] = useWidth<HTMLSpanElement>();
  const band = width / Math.max(1, months.length);
  const bar = Math.max(3, Math.min(30, band - 4));
  const top = Math.max(1, ...c.values);
  const t = c.trend;
  return (
    <li>
      <button className="cat tr-cell" aria-haspopup="dialog" style={{ '--c': hueOf(c.id) } as CSSProperties} onClick={onOpen}
        aria-label={`${c.name}. ${c.average === null ? 'No full month yet' : `${usually(c.average)} a month`}. ${said(t)}.`}>
        <span className="tr-top"><CategoryMark id={c.id} small /><b>{c.name}</b>{hot === null ? <b className="money">{c.average === null ? '–' : usually(c.average)}</b> : <b className="money">{formatIDR(c.values[hot] ?? 0)}</b>}</span>
        <span ref={box} className="tr-spark" onPointerMove={(e) => {
          if (e.pointerType === 'touch') return;
          onHot(Math.min(months.length - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / band))));
        }}>
          {width > 0 && (
            <svg width={width} height={SPARK} aria-hidden="true" data-focus={hot !== null || undefined}>
              {c.values.map((v, i) => <path key={i} className={`tr-bar${v ? '' : ' none'}${months[i]!.partial ? ' partial' : ''}${hot === i ? ' lit' : ''}`} d={column((i + 0.5) * band - bar / 2, v ? Math.min(SPARK - 2, SPARK - (v / top) * SPARK) : SPARK - 2, bar, SPARK)} />)}
            </svg>
          )}
        </span>
        <span className="tr-foot"><span>{formatMonth(months[0]!.month).slice(0, 3)}</span>{t && <small className={t.word}>{(t.word === 'rising' || t.word === 'falling') && <Icon name={t.word === 'rising' ? 'up' : 'down'} size={14} />}{t.word === 'steady' ? 'Steady' : t.word === 'once' ? 'One month stands out' : `${t.word === 'rising' ? 'Rising' : 'Falling'} ${usually(Math.abs(t.change))} a month`}</small>}<span>{formatMonth(months.at(-1)!.month).slice(0, 3)}</span></span>
      </button>
    </li>
  );
}

/** Months as columns on a hero, with a dashed line at `limit`. With `onChoose` a month can be selected, and what is above the limit has its own colour. */
export function MonthBars({ months, values, limit, limitName, chosen, hot, onHot, onChoose, label }: {
  months: TrendMonth[]; values: number[]; limit: number | null; limitName: string; chosen?: string; hot?: number | null; onHot?: (i: number | null) => void; onChoose?: (month: string) => void; label: string;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const plot = 130, up = 24;
  const top = Math.max(1, limit ?? 0, ...values);
  const band = width / Math.max(1, months.length), bar = Math.min(56, Math.max(6, band * 0.56));
  const y = (v: number) => up + plot - (v / top) * plot;
  return (
    <div ref={box} className="tr-months">
      {width > 0 && (
        <svg width={width} height={up + plot + 28} role="group" aria-label={label} onPointerLeave={() => onHot?.(null)}>
          {months.map((m, i) => {
            const v = values[i]!, mid = (i + 0.5) * band, over = onChoose && limit !== null && v > limit;
            const lit = chosen ? m.month === chosen : hot == null || hot === i;
            return (
              <g key={m.month} className={`tr-month${lit ? ' lit' : ''}${m.partial ? ' partial' : ''}${onChoose ? ' pick' : ''}`} tabIndex={0} role={onChoose ? 'button' : 'img'} aria-pressed={onChoose && m.month === chosen}
                aria-label={`${formatMonth(m.month)}: ${formatIDR(v)}${over ? `, ${formatIDR(v - limit)} over` : ''}. ${partOf(m)}.`}
                onPointerMove={(e) => e.pointerType !== 'touch' && onHot?.(i)} onFocus={(e) => e.target.matches(':focus-visible') && onHot?.(i)} onBlur={() => onHot?.(null)}
                onClick={() => (onChoose ? onChoose(m.month) : onHot?.(i))} onKeyDown={(e) => onChoose && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onChoose(m.month))}>
                <rect className="band" x={i * band + 2} y={0} width={Math.max(0, band - 4)} height={up + plot + 28} rx="12" />
                {v > 0 && (over ? <><path className="over" d={column(mid - bar / 2, y(v), bar, y(limit) - 1)} /><rect className="bar" x={mid - bar / 2} y={y(limit) + 1} width={bar} height={up + plot - y(limit) - 1} /></> : <path className="bar" d={column(mid - bar / 2, y(v), bar, up + plot)} />)}
                <text x={mid} y={up + plot + 19} textAnchor="middle">{band < 34 ? formatMonth(m.month).slice(0, 1) : short(m)}</text>
              </g>
            );
          })}
          {limit !== null && <line className="limit" x1={0} x2={width} y1={y(limit)} y2={y(limit)} />}
          {/* After the line, so it does not run through an amount. */}
          {band > 62 && months.map((m, i) => <text key={m.month} x={(i + 0.5) * band} y={y(values[i]!) - 10} textAnchor="middle" className="value">{formatShort(values[i]!)}</text>)}
        </svg>
      )}
      {limit !== null && <p className="tr-limit">{limitName} <b>{usually(limit)}</b> a month</p>}
    </div>
  );
}

/** One category: every month as a column, then the same numbers as a table. */
function Detail({ c, data, onClose }: { c: CategoryTrend; data: Reply; onClose: () => void }) {
  const { months, full } = data;
  const t = c.trend;
  return (
    <Drawer title={c.name} sub={`${c.average === null ? 'No full month yet' : `${usually(c.average)} a month on average over ${full === 1 ? '1 full month' : `${full} full months`}`}. ${said(t)}.`} onClose={onClose}>
      {(t || months.some((m) => m.partial)) && (
        <p className="muted tr-why">
          {t && `The last 3 full months: ${usually(t.recent)} a month. The 3 full months before them: ${usually(t.before)} a month. `}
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
  const bar = Math.min(30, Math.max(4, band * 0.6));
  const y = (v: number) => up + plot - (v / top) * plot;
  return (
    <div ref={box} className="months" style={{ '--c': hueOf(c.id) } as CSSProperties}>
      {width > 0 && (
        <svg width={width} height={up + plot + 26} role="group" aria-label={`${c.name} by month`} onPointerLeave={() => setHot(null)}>
          {grid.map((v) => <g key={v} className="grid"><line x1={left} x2={width - right} y1={y(v)} y2={y(v)} className={v === 0 ? 'base' : undefined} /><text x={left - 8} y={y(v) + 4} textAnchor="end">{formatShort(v).replace('Rp', '')}</text></g>)}
          {months.map((m, i) => {
            const x = left + i * band, mid = x + band / 2, v = c.values[i]!;
            return (
              <g key={m.month} className="tr-col" tabIndex={0} role="img" aria-label={`${formatMonth(m.month)}: ${formatIDR(v)}. ${partOf(m)}.`}
                onPointerMove={(e) => e.pointerType !== 'touch' && setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}>
                <rect className="band" x={x + 1} y={up} width={Math.max(0, band - 2)} height={plot + 26} rx="8" />
                {v > 0 && <path className={m.partial ? 'tr-bar partial' : 'tr-bar'} d={column(mid - bar / 2, y(v), bar, up + plot)} />}
                <text x={mid} y={up + plot + 18} textAnchor="middle">{short(m)}</text>
              </g>
            );
          })}
          {c.average !== null && <line className="tr-average" x1={left} x2={width - right} y1={y(c.average)} y2={y(c.average)} />}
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
    <div className="scroll tr-table">
      <table>
        <thead><tr><th scope="col">Category</th>{data.months.map((m) => <th key={m.month} scope="col" className="num">{formatMonth(m.month)}{m.partial && ' (partial)'}</th>)}<th scope="col" className="num">Average</th><th scope="col">Trend</th></tr></thead>
        <tbody>
          {[...data.categories, { ...data.all, id: 'all', name: 'Total' }].map((c) => (
            <tr key={c.id}><th scope="row">{c.name}</th>{c.values.map((v, i) => <td key={i} className="num">{formatIDR(v)}</td>)}<td className="num">{c.average === null ? '–' : usually(c.average)}</td><td>{said(c.trend)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { useId, useState } from 'react';
import { formatIDR, formatShort } from './money.ts';
import { mulDiv } from '../../shared/money.ts';
import { useWidth } from './charts.tsx';
import { ListEnd, useShown } from './list.tsx';
import { AsTable } from './ui.tsx';

export interface Series { name: string; color: string; /** A missing value ends the line. */ values: (number | null)[] }

/** An estimate in whole rupiah: sen would claim a precision it does not have. */
export const about = (sen: number) => formatIDR(mulDiv(sen, 1, 100) * 100);

/** An average or a trend, to the nearest Rp1.000: more digits would claim to know what is usual to the rupiah. */
export const usually = (sen: number) => formatIDR(Math.abs(sen) < 10_000_00 ? mulDiv(sen, 1, 100) * 100 : mulDiv(sen, 1, 1000_00) * 1000_00);

/** Round steps of 1, 2 or 5. Axis only, never used for sums. */
function ticks(min: number, max: number): number[] {
  const rough = (max - min || 100) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v < max + step; v += step) out.push(Math.round(v));
  return out;
}

/** Lines over time with a crosshair, arrow-key reading and the same numbers as a table. */
export function Lines({ series, labels, axis = labels, caption, head, height = 250, format = formatIDR, marks = [], onAt }: { series: Series[]; labels: string[]; /** Shorter labels for the axis. */ axis?: string[]; caption: string; head: string; height?: number; format?: (sen: number) => string; /** Days named on the chart. */ marks?: { at: number; text: string; quiet?: boolean }[]; /** The value being read, or null. */ onAt?: (i: number | null) => void }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const id = useId();
  const [at, set] = useState<number | null>(null);
  const setAt = (i: number | null) => (set(i), onAt?.(i));
  const all = series.flatMap((s) => s.values.filter((v) => v !== null));
  const y = ticks(Math.min(0, ...all), Math.max(0, ...all));
  const [low, high] = [y[0]!, y.at(-1)!];
  const pad = { left: 70, right: 12, top: 10, bottom: 26 };
  const [w, h] = [Math.max(0, width - pad.left - pad.right), height - pad.top - pad.bottom];
  const px = (i: number) => pad.left + (labels.length > 1 ? (i / (labels.length - 1)) * w : w / 2);
  const py = (v: number) => pad.top + ((high - v) / (high - low)) * h;
  const every = Math.max(1, Math.ceil((labels.length - 1) / Math.max(1, Math.floor(w / 92))));
  const path = (values: Series['values']) => values.map((v, i) => (v === null ? '' : `${i ? 'L' : 'M'}${px(i).toFixed(1)} ${py(v).toFixed(1)}`)).join('');
  const last = series[0]!.values.findLastIndex((v) => v !== null);
  const point = (x: number) => setAt(Math.min(labels.length - 1, Math.max(0, Math.round(((x - pad.left) / (w || 1)) * (labels.length - 1)))));
  return (
    <figure className="line-chart">
      <div className="chart-head">
        {series.length > 1 && <ul className="legend">{series.map((s) => <li key={s.name}><i style={{ background: s.color }} />{s.name}</li>)}</ul>}
        <AsTable title={caption.replace(/\.$/, '')}><LinesTable {...{ series, labels, head, format }} /></AsTable>
      </div>
      <div ref={box} className="line-chart-box" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`${caption} Use the arrow keys to read values.`} aria-describedby={id} tabIndex={0}
            onPointerMove={(e) => point(e.clientX - e.currentTarget.getBoundingClientRect().left)} onPointerDown={(e) => point(e.clientX - e.currentTarget.getBoundingClientRect().left)}
            onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onFocus={() => setAt(at ?? 0)}
            onKeyDown={(e) => {
              const step = { ArrowRight: 1, ArrowLeft: -1, PageUp: 7, PageDown: -7, Home: -1e6, End: 1e6 }[e.key];
              if (!step) return;
              e.preventDefault();
              setAt(Math.min(labels.length - 1, Math.max(0, (at ?? 0) + step)));
            }}>
            {y.map((v) => <g key={v}><line x1={pad.left} x2={width - pad.right} y1={py(v)} y2={py(v)} className={v === 0 ? 'axis' : 'grid'} /><text x={pad.left - 9} y={py(v) + 4} textAnchor="end">{formatShort(v)}</text></g>)}
            {axis.map((l, i) => i % every === 0 && <text key={i} x={px(i)} y={height - 6} textAnchor={i === 0 ? 'start' : px(i) > width - 45 ? 'end' : 'middle'}>{l}</text>)}
            {marks.map((m) => {
              const end = px(m.at) > width * 0.7;
              return <g key={m.text} className={m.quiet ? 'pin quiet' : 'pin'}><line x1={px(m.at)} x2={px(m.at)} y1={pad.top} y2={pad.top + h} /><text x={px(m.at) + (end ? -8 : 8)} y={m.quiet ? pad.top + h - 7 : pad.top + 9} textAnchor={end ? 'end' : 'start'}>{m.text}</text></g>;
            })}
            {at !== null && <line x1={px(at)} x2={px(at)} y1={pad.top} y2={pad.top + h} className="cross" />}
            {last > 0 && (
              <>
                <defs><linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopOpacity="0.22" style={{ stopColor: series[0]!.color }} /><stop offset="1" stopOpacity="0" style={{ stopColor: series[0]!.color }} /></linearGradient></defs>
                <path className="area" d={`${path(series[0]!.values)}L${px(last)} ${py(0)}L${px(0)} ${py(0)}Z`} fill={`url(#${id}-fill)`} />
              </>
            )}
            {series.map((s) => <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />)}
            {series.map((s) => {
              const i = at ?? s.values.findLastIndex((v) => v !== null);
              const v = s.values[i] ?? null;
              return v !== null && <circle key={s.name} cx={px(i)} cy={py(v)} r="5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />;
            })}
          </svg>
        )}
        {at !== null && (
          <div className="tip" style={px(at) > width / 2 ? { right: width - px(at) + 12 } : { left: px(at) + 12 }}>
            <span>{labels[at]}</span>
            {series.map((s) => <div key={s.name}><i style={{ background: s.color }} /><b>{s.values[at] == null ? '–' : format(s.values[at]!)}</b><small>{s.name}</small></div>)}
          </div>
        )}
        <span id={id} className="sr" aria-live="polite">{at === null ? '' : `${labels[at]}: ${series.map((s) => `${s.name} ${s.values[at] == null ? 'none' : format(s.values[at]!)}`).join(', ')}`}</span>
      </div>
    </figure>
  );
}

function LinesTable({ series, labels, head, format }: { series: Series[]; labels: string[]; head: string; format: (sen: number) => string }) {
  const { rows, end } = useShown(labels, 60);
  return (
    <>
      <div className="scroll">
        <table>
          <thead><tr><th scope="col">{head}</th>{series.map((s) => <th key={s.name} scope="col" className="num">{s.name}</th>)}</tr></thead>
          <tbody>{rows.map((l, i) => <tr key={i}><td>{l}</td>{series.map((s) => <td key={s.name} className="num">{s.values[i] == null ? '–' : format(s.values[i]!)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ListEnd {...end} />
    </>
  );
}

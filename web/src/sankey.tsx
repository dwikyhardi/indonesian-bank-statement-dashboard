import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { Flow, FlowLink, FlowNode, NodeKind } from '../../shared/api.ts';
import { formatIDR, formatShort } from './money.ts';
import { Tip, useWidth, type TipAt } from './charts.tsx';
import { BAR, place, type Band, type Columns, type Placed } from './sankey-layout.ts';
import { Button } from './controls.tsx';
import { Count, ListEnd, useShown } from './list.tsx';
import { flowColor } from './marks.tsx';

/** What was clicked: the key the server knows it by, and how to name it. */
export interface Pick { key: string; title: string; value: number; kind: NodeKind; isLink: boolean }

/** Links touching a node hold each transaction once, except that categories pass theirs on. */
const countOf = (n: FlowNode, links: FlowLink[]) =>
  links.reduce((t, l) => t + (l.target === n.id || (l.source === n.id && (n.layer === 'source' || n.layer === 'account')) ? l.count : 0), 0);

export const shareOf = (value: number, total: number) => {
  const p = total ? (value * 100) / total : 0;
  return p > 0 && p < 0.1 ? 'under 0,1%' : `${p.toLocaleString('id-ID', { maximumFractionDigits: p < 10 ? 1 : 0 })}%`;
};
export const totalOf = (flow: Flow) => flow.nodes.reduce((t, n) => t + (n.layer === 'source' ? n.value : 0), 0);

/** Money in, your accounts, and what it went to. With `merchants`, the largest ones stand next to their category. */
export function Sankey({ flow, merchants, onPick }: { flow: Flow; merchants: boolean; onPick: (p: Pick) => void }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const inner = { flow, width, onPick };
  const { left: wide, right } = useMemo(() => {
    const widest = (layer: FlowNode['layer'], beside: number) => Math.max(0, ...flow.nodes.filter((n) => n.layer === layer).map((n) => widthOf(n.name, NAME) + beside));
    return { left: Math.max(60, widest('source', 14)), right: widest('category', 0) + BAR + 9 + 24 + 74 }; // 74 holds any short amount
  }, [flow]);
  if (width < 520) {
    // Too narrow for names on both sides of the accounts, so it comes in two halves. The same amount is equally thick in both.
    const source = Math.min(wide, width * 0.55), category = Math.max(width * 0.24, width - right);
    const half = { merchant: null, tall: 210 };
    return (
      <div className="sankey" ref={box}>
        {width > 0 && <>
          <figure><figcaption>Came in</figcaption><Diagram {...inner} {...half} source={{ x: source, out: source + BAR }} account={{ x: width - BAR, out: width }} category={null} name="Came in" /></figure>
          <figure><figcaption>Went to</figcaption><Diagram {...inner} {...half} source={null} account={{ x: 0, out: BAR }} category={{ x: category, out: width }} name="Went to" /></figure>
        </>}
      </div>
    );
  }
  const left = Math.min(wide, width * 0.3), all = merchants && width >= ALL;
  const share = !all && width > 700; // of all money, 56 px next to each amount
  const ends = Math.min(right + (share ? 56 : 0), all ? 270 : width * 0.5);
  const merchant = width - Math.max(230, Math.min(290, width * 0.25));
  const category = all ? merchant - 50 - ends : width - ends;
  const hub = left + (category - left) * 0.45;
  return (
    <div className="sankey" ref={box}>
      <Diagram {...inner} tall={330} head share={share} source={{ x: left, out: left + BAR }} account={{ x: hub, out: hub + BAR }} category={{ x: category, out: all ? category + ends : width }}
        merchant={all ? { x: merchant, out: width } : null} name="Money flow" />
    </div>
  );
}
/** The least width with a column of merchants. The switch on the Overview is hidden below it, in overview.css. */
const ALL = 900;

/** A band between two bars. Its edges are the same curve, so bands that start side by side never cover each other. */
function ribbon(b: Band, least: number): string {
  const [x0, x1, h] = [b.from.out, b.to.x, Math.max(least, b.width) / 2], m = (x0 + x1) / 2;
  return `M${x0},${b.y0 - h}C${m},${b.y0 - h} ${m},${b.y1 - h} ${x1},${b.y1 - h}V${b.y1 + h}C${m},${b.y1 + h} ${m},${b.y0 + h} ${x0},${b.y0 + h}Z`;
}
const NAME = '550 13.5px system-ui', AMOUNT = '400 13px system-ui'; // as in overview.css
let pen: CanvasRenderingContext2D | null = null;
const widthOf = (text: string, font: string) => ((pen ??= document.createElement('canvas').getContext('2d')!), (pen.font = font), pen.measureText(text).width);
function fit(text: string, room: number): string {
  if (widthOf(text, NAME) <= room) return text;
  let cut = text;
  while (cut.length > 1 && widthOf(`${cut}…`, NAME) > room) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function Diagram({ flow, width, tall, source, account, category, merchant, name, head, share: shares, onPick }: Columns & { flow: Flow; width: number; tall: number; name: string; head?: boolean; share?: boolean; onPick: (p: Pick) => void }) {
  const top = head ? 34 : 6;
  const { nodes, bands, height } = useMemo(() => place(flow, { source, account, category, merchant }, tall, top), [flow, width, !!merchant]);
  const [hot, setHot] = useState<{ id: string; at: TipAt } | null>(null);
  const [cursor, setCursor] = useState(0);
  const svg = useRef<SVGSVGElement>(null);
  const total = totalOf(flow);
  /** A band has the colour of where the money came from or went to, never that of the accounts between. A merchant has that of its category. */
  const tint = (n: Placed): string => (n.col === 3 ? tint(bands.find((b) => b.to === n)!.from) : flowColor(n.node.id, n.node.kind));
  const tintOf = (b: Band) => tint(b.to.col === 1 ? b.from : b.to);
  const idOf = (b: Band) => `${b.link.source}>${b.link.target}`;
  // One tab stop for the whole diagram; arrow keys walk through each bar and then its bands.
  const order = [...nodes].sort((a, b) => a.col - b.col || a.y - b.y).flatMap((n) => [n.node.id, ...bands.filter((b) => b.from === n).map(idOf)]);
  const hotNode = nodes.find((n) => n.node.id === hot?.id), hotBand = bands.find((b) => idOf(b) === hot?.id);
  // A category lights up with its merchants, and a merchant with its category.
  const near = (b: Band) => b === hotBand || b.from === hotNode || b.to === hotNode;
  const lit = (b: Band) => !hot || near(b) || (b.to.col === 2 && bands.some((c) => c.from === b.to && near(c))) || (b.from.col === 2 && hotBand?.to === b.from);
  const litNode = (n: Placed) => !hot || n === hotNode || bands.some((b) => lit(b) && (b.from === n || b.to === n));

  const where = (e: PointerEvent): TipAt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const nodePick = (n: Placed): Pick => ({ key: n.node.id, title: n.node.name, value: n.node.value, kind: n.node.kind, isLink: false });
  const bandPick = (b: Band): Pick => ({ key: idOf(b), title: `${b.from.node.name} to ${b.to.node.name}`, value: b.link.value, kind: (b.from.node.kind === 'drawn' ? b.from : b.to).node.kind, isLink: true });
  const on = (id: string, at: TipAt, pick: Pick) => ({
    'data-id': id, role: 'button', tabIndex: order[Math.min(cursor, order.length - 1)] === id ? 0 : -1,
    onPointerMove: (e: PointerEvent) => e.pointerType !== 'touch' && setHot({ id, at: where(e) }),
    onPointerLeave: () => setHot(null),
    onFocus: (e: { target: Element }) => (setCursor(order.indexOf(id)), e.target.matches(':focus-visible') && setHot({ id, at })),
    onBlur: () => setHot(null),
    onClick: () => onPick(pick),
  });
  const onKeyDown = (e: KeyboardEvent) => {
    const i = order.indexOf((e.target as Element).getAttribute('data-id') ?? '');
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: order.length - 1 }[e.key];
    if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), (e.target as SVGElement).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    else if (e.key === 'Escape') setHot(null);
    else if (to !== undefined && order[to]) {
      e.preventDefault();
      [...svg.current!.querySelectorAll<SVGElement>('[data-id]')].find((x) => x.getAttribute('data-id') === order[to])?.focus();
    }
  };
  const tip = hotNode ? { title: hotNode.node.name, value: hotNode.node.value, count: countOf(hotNode.node, flow.links) }
    : hotBand ? { title: `${hotBand.from.node.name} → ${hotBand.to.node.name}`, value: hotBand.link.value, count: hotBand.link.count } : null;
  const say = (title: string, value: number, count: number) => `${title}: ${formatIDR(value)}, ${shareOf(value, total)} of all money, ${count ? `${count} transactions` : 'calculated'}`;
  const hub = nodes.find((n) => n.col === 1);

  return (
    <div className="diagram">
      <svg ref={svg} width={width} height={height + 6} viewBox={`0 0 ${width} ${height + 6}`} role="group" aria-label={`${name}. Use the arrow keys to move and Enter to open transactions. The table view has the same numbers.`} onKeyDown={onKeyDown} className={hot ? 'focus' : undefined}>
        {head && <g className="s-head" aria-hidden="true">
          <text x={source!.out} y={14} textAnchor="end">Came in</text>
          {hub && <text x={hub.x + BAR / 2} y={14} textAnchor="middle">{fit(hub.node.name, category!.x - source!.out - 80)}</text>}
          <text x={category!.x} y={14}>Went to</text>
          {merchant && <text x={merchant.x} y={14}>Largest merchants</text>}
        </g>}
        {bands.map((b) => {
          const id = idOf(b);
          return (
            <g key={id} className={`s-link${lit(b) ? ' lit' : ''}`} {...on(id, { x: (b.from.out + b.to.x) / 2, y: (b.y0 + b.y1) / 2 }, bandPick(b))} aria-label={say(`${b.from.node.name} to ${b.to.node.name}`, b.link.value, b.link.count)}>
              <path d={ribbon(b, 9)} className="hit" />
              <path d={ribbon(b, 1.2)} className="flow" style={{ '--col': b.from.col, fill: tintOf(b) } as CSSProperties} />
            </g>
          );
        })}
        {nodes.map((n) => {
          const h = Math.max(3, n.h), mid = n.y + n.h / 2, amount = formatShort(n.node.value), before = n.col === 0;
          const end = n.out - (n.col === 2 && merchant ? 10 : 0); // where the amount of a row ends
          const share = shares && n.col === 2 ? shareOf(n.node.value, total).replace('under ', '<') : null;
          const label = fit(n.node.name, before ? n.x - 10 : end - n.x - BAR - 24 - widthOf(amount, AMOUNT) - (share ? 56 : 0));
          return (
            <g key={n.node.id} className={`s-node${litNode(n) ? ' lit' : ''}${n.node.kind === 'todo' ? ' todo' : ''}`} style={{ '--c': tint(n) } as CSSProperties}
              {...on(n.node.id, { x: before ? n.x : n.x + BAR, y: mid }, nodePick(n))} aria-label={say(n.node.name, n.node.value, countOf(n.node, flow.links))}>
              {n.col !== 1 && <rect className="hit" x={before ? 0 : n.x} y={mid - Math.max(h, before ? 40 : 24) / 2} width={before ? n.x + BAR : end - n.x} height={Math.max(h, before ? 40 : 24)} rx="6" />}
              <rect className="bar" x={n.x} y={mid - h / 2} width={BAR} height={h} rx={Math.min(3, h / 2)} />
              {before ? <text textAnchor="end" x={n.x - 9} y={mid - 4}>{label}<tspan x={n.x - 9} dy="18" className="amount">{amount}</tspan></text> : n !== hub && (
                <>
                  <text x={n.x + BAR + 9} y={mid + 4.5}>{label}</text>
                  {share && <text textAnchor="end" x={end - 78} y={mid + 4.5} className="amount">{share}</text>}
                  <text textAnchor="end" x={end} y={mid + 4.5} className="amount">{amount}</text>
                </>
              )}
            </g>
          );
        })}
      </svg>
      {hot && tip && (
        <Tip at={hot.at} width={width}>
          <b>{formatIDR(tip.value)}</b>
          <span>{tip.title}</span>
          <small>{shareOf(tip.value, total)} of all money{tip.count ? ` · ${tip.count} transaction${tip.count === 1 ? '' : 's'}` : ''}</small>
        </Tip>
      )}
    </div>
  );
}

const LAYERS = ['source', 'account', 'category', 'merchant'];
export function SankeyTable({ flow, onPick }: { flow: Flow; onPick: (p: Pick) => void }) {
  const node = new Map(flow.nodes.map((n) => [n.id, n]));
  const total = totalOf(flow);
  const rank = (l: FlowLink) => LAYERS.indexOf(node.get(l.source)!.layer) * 10 + LAYERS.indexOf(node.get(l.target)!.layer);
  const { rows, end } = useShown([...flow.links].sort((a, b) => rank(a) - rank(b) || b.value - a.value));
  return (
    <>
      <Count shown={rows.length} total={flow.links.length} one="flow" />
      <div className="scroll flow-table">
        <table>
          <caption>Every flow in the diagram. Shares are of all money that came in, {formatIDR(total)}.</caption>
          <thead><tr><th scope="col">From and to</th><th scope="col" className="num">Amount and share</th><th scope="col" className="num">Transactions</th></tr></thead>
          <tbody>
            {rows.map((l) => {
              const a = node.get(l.source)!, b = node.get(l.target)!;
              return (
                <tr key={`${a.id}>${b.id}`}>
                  <td><b>{a.name}</b><small>to {b.name}</small></td><td className="num">{formatIDR(l.value)}<small>{shareOf(l.value, total)}</small></td>
                  <td className="num">{l.count ? <Button kind="text" aria-label={`Open ${l.count} transaction${l.count === 1 ? '' : 's'} from ${a.name} to ${b.name}`} onClick={() => onPick({ key: `${a.id}>${b.id}`, title: `${a.name} to ${b.name}`, value: l.value, kind: b.kind, isLink: true })}>{l.count}</Button> : <span className="muted">calculated</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ListEnd {...end} />
    </>
  );
}

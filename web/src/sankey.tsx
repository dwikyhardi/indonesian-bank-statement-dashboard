import { sankeyLinkHorizontal } from 'd3-sankey';
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { Flow, FlowLink, FlowNode, NodeKind } from '../../shared/api.ts';
import { formatIDR, formatShort } from '../../shared/money.ts';
import { Tip, useWidth, type TipAt } from './charts.tsx';
import { EDGE, place, readable, stages, wholeFlow, type DraftLink, type DraftNode, type PlacedLink, type PlacedNode } from './sankey-layout.ts';
import { Button } from './controls.tsx';
import { Count, ListEnd, useShown } from './list.tsx';

/** Colour says what something is, never how large it is. */
export const ROLE: Record<NodeKind, { color: string; label: string }> = {
  income: { color: 'var(--c-aqua)', label: 'Income' }, refund: { color: 'var(--c-aqua)', label: 'Income' }, drawn: { color: 'var(--c-yellow)', label: 'From savings or credit' },
  account: { color: 'var(--c-blue)', label: 'Accounts' }, credit: { color: 'var(--c-violet)', label: 'Cards & loans' },
  expense: { color: 'var(--c-orange)', label: 'Spending' }, merchant: { color: 'var(--c-orange)', label: 'Spending' }, fees: { color: 'var(--c-magenta)', label: 'Fees & interest' },
  debt: { color: 'var(--c-red)', label: 'Debt' }, savings: { color: 'var(--c-green)', label: 'Saved' }, saved: { color: 'var(--c-green)', label: 'Saved' },
  own: { color: 'var(--c-grey)', label: 'Grouped or outside' }, other: { color: 'var(--c-grey)', label: 'Grouped or outside' }, todo: { color: 'var(--c-grey)', label: 'Needs a category' },
};

/** What was clicked: the key the server knows it by, and how to name it. */
export interface Pick { key: string; title: string; value: number; kind: NodeKind; isLink: boolean }

/** A link takes the colour of the end that is not an account. */
const tint = (a: FlowNode, b: FlowNode) => ROLE[a.layer === 'account' && b.layer !== 'account' ? b.kind : a.kind].color;

/** Links touching a node hold each transaction once, except that categories pass theirs on. */
const countOf = (n: FlowNode, links: FlowLink[]) =>
  links.reduce((t, l) => t + (l.target === n.id || (l.source === n.id && (n.layer === 'source' || n.layer === 'account')) ? l.count : 0), 0);

export const shareOf = (value: number, total: number) => {
  const p = total ? (value * 100) / total : 0;
  return p > 0 && p < 0.1 ? 'under 0,1%' : `${p.toLocaleString('id-ID', { maximumFractionDigits: p < 10 ? 1 : 0 })}%`;
};
export const totalOf = (flow: Flow) => flow.nodes.reduce((t, n) => t + (n.layer === 'source' ? n.value : 0), 0);

export function Sankey({ flow, onPick }: { flow: Flow; onPick: (p: Pick) => void }) {
  const [box, width] = useWidth<HTMLDivElement>();
  // In the order of ROLE, so the legend reads from sources to what is left.
  const present = new Set(flow.nodes.map((n) => ROLE[n.kind].label));
  const roles = [...new Map(Object.entries(ROLE).map(([kind, r]) => [r.label, { ...r, todo: kind === 'todo' }])).values()].filter((r) => present.has(r.label));
  const steps = useMemo(() => stages(flow), [flow]);
  const most = Math.max(...steps.map((s) => s.total));
  const whole = useMemo(() => wholeFlow(flow), [flow]);
  const right = width > 1000 ? 176 : 150;
  // Long account chains need more columns, so the room per column decides, not the screen alone.
  const narrow = (width - right) / Math.max(...whole.nodes.map((n) => n.col), 1) < 135;
  const perColumn = Math.max(...[...new Set(whole.nodes.map((n) => n.col))].map((c) => whole.nodes.filter((n) => n.col === c).length));
  return (
    <div className="sankey" ref={box}>
      <ul className="legend" aria-label="Colours">{roles.map((r) => <li key={r.label}><i className={r.todo ? 'todo' : ''} style={{ '--c': r.color } as CSSProperties} />{r.label}</li>)}</ul>
      {width > 0 && (narrow ? steps.map((s) => {
        const count = Math.max(s.nodes.filter((n) => n.col === 0).length, s.nodes.filter((n) => n.col === 1).length);
        // The same amount is equally thick in every step.
        return (
          <figure key={s.title}>
            <figcaption>{s.title}</figcaption>
            <Diagram draft={s} flow={flow} onPick={onPick} width={width} height={Math.round((s.total / most) * 230) + (count - 1) * 24 + 2 * EDGE} pad={24} right={0} name={s.title} />
          </figure>
        );
      }) : <Diagram draft={whole} flow={flow} onPick={onPick} width={width} height={Math.min(860, Math.max(440, perColumn * 38))} pad={17} right={right} name="Money flow" />)}
    </div>
  );
}

const line = sankeyLinkHorizontal();
const NAME = '550 13px system-ui', AMOUNT = '400 12.5px system-ui'; // as in overview.css
let pen: CanvasRenderingContext2D | null = null;
function fit(text: string, room: number, font: string): string {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = font;
  if (pen.measureText(text).width <= room) return text;
  let cut = text;
  while (cut.length > 1 && pen.measureText(`${cut}…`).width > room) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}
const widthOf = (text: string, font: string) => (fit('', 0, font), pen!.measureText(text).width);

function Diagram({ draft, flow, width, height, pad, right, name, onPick }: {
  draft: { nodes: DraftNode[]; links: DraftLink[] }; flow: Flow; width: number; height: number; pad: number; right: number; name: string; onPick: (p: Pick) => void;
}) {
  const { nodes, links } = useMemo(() => place(draft, { width, height, right, pad, bar: 11 }), [draft, width, height, right, pad]);
  const [hot, setHot] = useState<{ id: string; at: TipAt } | null>(null);
  const [cursor, setCursor] = useState(0);
  const svg = useRef<SVGSVGElement>(null);
  const total = totalOf(flow);
  const columns = [...new Set(nodes.map((n) => n.x0))].sort((a, b) => a - b);
  const lastX = columns.at(-1)!;
  /** Pixels a label may use before it meets the next column. */
  const roomOf = (n: PlacedNode) => (right === 0 ? width / 2 - 22 : n.x0 === lastX ? right - 10 : columns[columns.indexOf(n.x0) + 1]! - n.x1 - 14);
  const beside = (n: PlacedNode) => roomOf(n) - widthOf(formatShort(n.node.value), AMOUNT) - 6; // what the amount leaves for the name
  const labelled = useMemo(() => readable(nodes, 15.5, (n) => widthOf(n.node.name, NAME) > beside(n)), [nodes]);
  const idOf = (l: PlacedLink) => `${l.source.key}>${l.target.key}`;
  // One tab stop for the whole diagram; arrow keys walk through each node and then its links.
  const order = [...nodes].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0).flatMap((n) => [n.key, ...links.filter((l) => l.source === n).sort((a, b) => a.y0 - b.y0).map(idOf)]);
  const hotNode = nodes.find((n) => n.key === hot?.id), hotLink = links.find((l) => idOf(l) === hot?.id);
  const lit = (l: PlacedLink) => !hot || l === hotLink || l.source === hotNode || l.target === hotNode;
  const litNode = (n: PlacedNode) => !hot || n === hotNode || hotLink?.source === n || hotLink?.target === n || links.some((l) => lit(l) && (l.source === n || l.target === n));

  const where = (e: PointerEvent): TipAt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const nodePick = (n: PlacedNode): Pick => ({ key: n.node.id, title: n.node.name, value: n.node.value, kind: n.node.kind, isLink: false });
  const linkPick = (l: PlacedLink): Pick => ({ key: `${l.link.source}>${l.link.target}`, title: `${l.source.node.name} to ${l.target.node.name}`, value: l.value, kind: (l.source.node.kind === 'drawn' ? l.source : l.target).node.kind, isLink: true });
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
    : hotLink ? { title: `${hotLink.source.node.name} → ${hotLink.target.node.name}`, value: hotLink.value, count: hotLink.link.count } : null;
  const say = (title: string, value: number, count: number) => `${title}: ${formatIDR(value)}, ${shareOf(value, total)} of all money, ${count ? `${count} transactions` : 'calculated'}`;

  return (
    <div className="diagram">
      <svg ref={svg} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${name}. Use the arrow keys to move and Enter to open transactions. The table view has the same numbers.`} onKeyDown={onKeyDown} className={hot ? 'focus' : undefined}>
        {[...links].sort((a, b) => b.value - a.value).map((l) => {
          const id = idOf(l), d = line(l as never)!;
          return (
            <g key={id} className={`s-link${lit(l) ? ' lit' : ''}`} style={{ '--c': tint(l.source.node, l.target.node) } as CSSProperties}
              {...on(id, { x: (l.source.x1 + l.target.x0) / 2, y: (l.y0 + l.y1) / 2 }, linkPick(l))} aria-label={say(`${l.source.node.name} to ${l.target.node.name}`, l.value, l.link.count)}>
              <path d={d} className="hit" strokeWidth={Math.max(9, l.width)} />
              <path d={d} className="flow" strokeWidth={Math.max(1, l.width)} />
            </g>
          );
        })}
        {nodes.map((n) => {
          const end = n.x0 === lastX && right === 0; // no margin to the right, so write leftwards
          const room = roomOf(n), show = labelled.has(n.key), two = labelled.get(n.key) === 2;
          const h = Math.max(2, n.y1 - n.y0), mid = (n.y0 + n.y1) / 2, amount = formatShort(n.node.value);
          const x = end ? n.x0 - 7 : n.x1 + 7;
          const label = fit(n.node.name, two ? room : beside(n), NAME);
          return (
            <g key={n.key} className={`s-node${litNode(n) ? ' lit' : ''}${n.node.kind === 'todo' ? ' todo' : ''}`} style={{ '--c': ROLE[n.node.kind].color } as CSSProperties}
              {...on(n.key, { x: n.x1, y: mid }, nodePick(n))} aria-label={say(n.node.name, n.node.value, countOf(n.node, flow.links))}>
              <rect className="hit" x={end ? n.x0 - room * 0.8 : n.x0} y={mid - Math.max(h, 18) / 2} width={show ? room * 0.8 + 11 : 11} height={Math.max(h, 18)} />
              <rect className="bar" x={n.x0} y={mid - h / 2} width={n.x1 - n.x0} height={h} rx={Math.min(2.5, h / 2)} />
              {show && (two ? (
                <text textAnchor={end ? 'end' : 'start'}><tspan x={x} y={mid - 3}>{label}</tspan><tspan x={x} y={mid + 13} className="amount">{amount}</tspan></text>
              ) : (
                <text textAnchor={end ? 'end' : 'start'} x={x} y={mid + 4.5}>{label}<tspan dx="5" className="amount">{amount}</tspan></text>
              ))}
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

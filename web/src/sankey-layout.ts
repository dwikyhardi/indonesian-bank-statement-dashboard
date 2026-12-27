import type { Flow, FlowLink, FlowNode } from '../../shared/api.ts';

/** A bar with its name. Bands arrive at `x` and leave at `out`; between the two is only the name. */
export interface Placed { node: FlowNode; x: number; out: number; y: number; h: number; col: number }
export interface Band { link: FlowLink; from: Placed; to: Placed; y0: number; y1: number; width: number }
export interface Layout { nodes: Placed[]; bands: Band[]; height: number }
/** `x` and `out` of each column: sources, accounts, categories, merchants. A column left out is not drawn. */
export type Columns = Record<FlowNode['layer'], { x: number; out: number } | null>;

export const BAR = 8;
/** The least height of a row. The name of a source stands above its amount, so it takes two lines. */
const ROW = 25, SOURCE = 42;
const GAP = 7, TIGHT = 1;
/** Money spent comes first, then what is not spending, and what is left closes the list. */
const RANK: Partial<Record<FlowNode['kind'], number>> = { income: 0, expense: 0, merchant: 0, other: 1, refund: 1, todo: 2, own: 3, fees: 3, debt: 4, savings: 5, drawn: 6, saved: 6 };
const order = (a: FlowNode, b: FlowNode) => (RANK[a.kind] ?? 0) - (RANK[b.kind] ?? 0) || b.value - a.value || (a.id < b.id ? -1 : 1);

/**
 * All money passes one bar, and a merchant here belongs to one category. So each column can stand in the order of the
 * one before it and no two bands cross. Every name gets a row of its own, however small its amount.
 */
export function place(flow: Pick<Flow, 'nodes' | 'links'>, columns: Columns, tall: number, top = 0): Layout {
  const of = (layer: FlowNode['layer']) => (columns[layer] ? flow.nodes.filter((n) => n.layer === layer).sort(order) : []);
  const [hub] = flow.nodes.filter((n) => n.layer === 'account');
  if (!hub) return { nodes: [], bands: [], height: top };
  const scale = tall / hub.value;
  const nodes: Placed[] = [];
  const put = (node: FlowNode, middle: number) => nodes.push({ node, ...columns[node.layer]!, y: middle - (node.value * scale) / 2, h: node.value * scale, col: ['source', 'account', 'category', 'merchant'].indexOf(node.layer) });
  const slot = (n: FlowNode) => Math.max(n.layer === 'source' ? SOURCE : ROW, n.value * scale);
  const merchants = Map.groupBy(of('merchant'), (n) => flow.links.find((l) => l.target === n.id)!.source);
  const sum = (list: number[], gap: number) => list.reduce((t, v) => t + v, 0) + gap * Math.max(0, list.length - 1);

  const right = of('category').map((n) => ({ n, inside: merchants.get(n.id) ?? [], room: Math.max(slot(n), sum((merchants.get(n.id) ?? []).map(slot), TIGHT)) }));
  const left = of('source');
  const heights = [sum(right.map((r) => r.room), GAP), sum(left.map(slot), GAP), tall];
  const full = Math.max(...heights);
  let y = top + (full - heights[0]!) / 2;
  for (const { n, inside, room } of right) {
    put(n, y + room / 2);
    let at = y + (room - sum(inside.map(slot), TIGHT)) / 2;
    for (const s of inside) (put(s, at + slot(s) / 2), (at += slot(s) + TIGHT));
    y += room + GAP;
  }
  put(hub, top + full / 2);
  y = top + (full - heights[1]!) / 2;
  for (const n of left) (put(n, y + slot(n) / 2), (y += slot(n) + GAP));

  // Bands leave and arrive in the order of the bars they lead to.
  const at = new Map(nodes.map((n) => [n.node.id, n]));
  const used = new Map<string, number>();
  const next = (n: Placed, side: string, width: number) => {
    const key = `${side}${n.node.id}`, from = used.get(key) ?? n.y;
    used.set(key, from + width);
    return from + width / 2;
  };
  const bands = flow.links.filter((l) => at.has(l.source) && at.has(l.target)).map((link) => ({ link, from: at.get(link.source)!, to: at.get(link.target)! }))
    .sort((a, b) => a.from.y - b.from.y || a.to.y - b.to.y)
    .map((b) => { const width = b.link.value * scale; return { ...b, width, y0: next(b.from, 'out ', width), y1: next(b.to, 'in ', width) }; });
  return { nodes, bands, height: top + full };
}

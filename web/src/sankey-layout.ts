import { sankey, type SankeyLink, type SankeyNode } from 'd3-sankey';
import type { Flow, FlowLink, FlowNode } from '../../shared/api.ts';

export interface DraftNode { key: string; node: FlowNode; col: number }
export interface DraftLink { source: string; target: string; value: number; link: FlowLink }
export type PlacedNode = SankeyNode<DraftNode, DraftLink> & { x0: number; x1: number; y0: number; y1: number };
export type PlacedLink = SankeyLink<DraftNode, DraftLink> & { width: number; y0: number; y1: number; source: PlacedNode; target: PlacedNode };
export interface Layout { nodes: PlacedNode[]; links: PlacedLink[] }

/** Sources, then accounts by how many transfers deep they are, then categories, then merchants. */
export function wholeFlow(flow: Pick<Flow, 'nodes' | 'links'>): { nodes: DraftNode[]; links: DraftLink[] } {
  const isAccount = new Set(flow.nodes.filter((n) => n.layer === 'account').map((n) => n.id));
  const depth = new Map<string, number>();
  const depthOf = (id: string): number => {
    if (!depth.has(id)) depth.set(id, 1 + Math.max(0, ...flow.links.filter((l) => l.target === id && isAccount.has(l.source)).map((l) => depthOf(l.source))));
    return depth.get(id)!;
  };
  const deepest = Math.max(1, ...[...isAccount].map(depthOf));
  const col = (n: FlowNode) => (n.layer === 'source' ? 0 : n.layer === 'account' ? depthOf(n.id) : n.layer === 'category' ? deepest + 1 : deepest + 2);
  return { nodes: flow.nodes.map((node) => ({ key: node.id, node, col: col(node) })), links: flow.links.map((link) => ({ source: link.source, target: link.target, value: link.value, link })) };
}

export interface Stage { title: string; nodes: DraftNode[]; links: DraftLink[]; total: number }

/** The same flow cut into two-column steps, for screens too narrow for the whole diagram. */
export function stages(flow: Pick<Flow, 'nodes' | 'links'>): Stage[] {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const steps: [string, FlowNode['layer'], FlowNode['layer']][] = [
    ['Where money came from', 'source', 'account'], ['Moved between your accounts', 'account', 'account'], ['What it went to', 'account', 'category'], ['Largest merchants', 'category', 'merchant'],
  ];
  return steps.map(([title, from, to]) => {
    const links = flow.links.filter((l) => byId.get(l.source)!.layer === from && byId.get(l.target)!.layer === to);
    const side = (end: 'source' | 'target', col: number) => [...new Set(links.map((l) => l[end]))].map((id) => {
      // An account can stand on both sides here, so its size is what this step moves.
      const value = links.reduce((t, l) => t + (l[end] === id ? l.value : 0), 0);
      return { key: `${col}|${id}`, node: { ...byId.get(id)!, value }, col };
    });
    return {
      title, nodes: [...side('source', 0), ...side('target', 1)], total: links.reduce((t, l) => t + l.value, 0),
      links: links.map((link) => ({ source: `0|${link.source}`, target: `1|${link.target}`, value: link.value, link })),
    };
  }).filter((s) => s.links.length > 0);
}

/** Space above and below, so a two-line label on a thin first or last node is not cut off. */
export const EDGE = 18;
export function place(draft: { nodes: DraftNode[]; links: DraftLink[] }, box: { width: number; height: number; right: number; pad: number; bar: number }): Layout {
  const nodes = draft.nodes.map((n) => ({ ...n })), links = draft.links.map((l) => ({ ...l }));
  // d3-sankey has as many columns as the longest path. Ours can need more, so an empty path
  // reserves them; without it, merchants would slide into the category column.
  const last = Math.max(...nodes.map((n) => n.col));
  const blank = Array.from({ length: last + 1 }, (_, col) => ({ key: `~${col}`, col }) as DraftNode);
  const run = sankey<DraftNode, DraftLink>()
    .nodeId((n) => n.key).nodeAlign((n) => (n as unknown as DraftNode).col).nodeWidth(box.bar).nodePadding(box.pad).iterations(40)
    .extent([[0, EDGE], [box.width - box.right, box.height - EDGE]])({
      nodes: [...nodes, ...blank],
      links: [...links, ...blank.slice(1).map((n, i) => ({ source: `~${i}`, target: n.key, value: 0 }) as DraftLink)],
    });
  return { nodes: run.nodes.filter((n) => !n.key.startsWith('~')) as PlacedNode[], links: run.links.filter((l) => l.value > 0) as PlacedLink[] };
}

/**
 * How many lines each label gets; nodes without room for one are left out. Larger nodes choose
 * first. `long` names get a second line when the space between their neighbours allows it.
 */
export function readable(nodes: PlacedNode[], line: number, long: (n: PlacedNode) => boolean = () => false): Map<string, 1 | 2> {
  const out = new Map<string, 1 | 2>();
  const mid = (n: PlacedNode) => (n.y0 + n.y1) / 2;
  const free = (n: PlacedNode, lines: 1 | 2) => nodes.every((o) => {
    const theirs = out.get(o.key);
    return o === n || o.col !== n.col || !theirs || Math.abs(mid(o) - mid(n)) >= (line * (lines + theirs)) / 2;
  });
  const order = [...nodes].sort((a, b) => b.node.value - a.node.value);
  for (const n of order) {
    const lines = n.y1 - n.y0 >= 34 ? 2 : 1;
    if (free(n, lines)) out.set(n.key, lines);
  }
  for (const n of order) if (out.get(n.key) === 1 && long(n) && free(n, 2)) out.set(n.key, 2);
  return out;
}

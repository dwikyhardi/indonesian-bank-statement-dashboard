import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FlowLink, FlowNode } from '../shared/api.ts';
import { place, readable, stages, wholeFlow } from '../web/src/sankey-layout.ts';

const node = (id: string, layer: FlowNode['layer'], value: number): FlowNode => ({ id, name: id, layer, kind: 'account', value });
const link = (source: string, target: string, value: number): FlowLink => ({ source, target, value, count: 1 });
// The last account in the chain only saves, so the longest path is shorter than the columns needed.
const flow = {
  nodes: [node('s', 'source', 100), node('a1', 'account', 100), node('a2', 'account', 50), node('a3', 'account', 40), node('food', 'category', 60), node('saved', 'category', 40), node('shop', 'merchant', 60)],
  links: [link('s', 'a1', 100), link('a1', 'a2', 50), link('a2', 'a3', 40), link('a1', 'food', 50), link('a2', 'food', 10), link('a3', 'saved', 40), link('food', 'shop', 60)],
};

test('account chains, categories and merchants never share a column', () => {
  const { nodes, links } = place(wholeFlow(flow), { width: 900, height: 500, right: 100, pad: 16, bar: 12 });
  const x = (id: string) => nodes.find((n) => n.key === id)!.x0;
  assert.deepEqual(['s', 'a1', 'a2', 'a3', 'food', 'shop'].map(x).map((v, i, l) => i === 0 || v > l[i - 1]!), Array(6).fill(true));
  assert.equal(x('food'), x('saved'));
  assert.equal(links.length, flow.links.length);
  assert.ok(nodes.every((n) => n.y0 >= 0 && n.y1 <= 500 && n.x1 <= 800));
  assert.equal(readable(nodes, 15).size, nodes.length);
});

test('narrow screens get every flow once, in two-column steps', () => {
  const s = stages(flow);
  assert.deepEqual(s.map((x) => x.links.length), [1, 2, 3, 1]);
  assert.equal(s.flatMap((x) => x.links).reduce((t, l) => t + l.value, 0), flow.links.reduce((t, l) => t + l.value, 0));
  for (const x of s) assert.equal(place(x, { width: 320, height: 300, right: 0, pad: 20, bar: 10 }).links.length, x.links.length);
});

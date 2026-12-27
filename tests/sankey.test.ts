import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FlowLink, FlowNode } from '../shared/api.ts';
import { place, type Band } from '../web/src/sankey-layout.ts';

const node = (id: string, layer: FlowNode['layer'], kind: FlowNode['kind'], value: number): FlowNode => ({ id, name: id, layer, kind, value });
const link = (source: string, target: string, value: number): FlowLink => ({ source, target, value, count: 1 });
const flow = {
  nodes: [node('fees', 'category', 'fees', 1), node('left', 'category', 'saved', 39), node('pay', 'source', 'income', 98), node('interest', 'source', 'income', 2), node('hub', 'account', 'account', 100), node('food', 'category', 'expense', 20), node('rent', 'category', 'expense', 40), node('a', 'merchant', 'merchant', 15), node('b', 'merchant', 'merchant', 4), node('rest', 'merchant', 'other', 1)],
  links: [link('hub', 'fees', 1), link('hub', 'left', 39), link('interest', 'hub', 2), link('pay', 'hub', 98), link('hub', 'food', 20), link('hub', 'rent', 40), link('food', 'rest', 1), link('food', 'b', 4), link('food', 'a', 15)],
};
const columns = { source: { x: 100, out: 108 }, account: { x: 300, out: 308 }, category: { x: 500, out: 700 }, merchant: { x: 800, out: 1000 } };

test('no band crosses another, and every name has a row of its own', () => {
  const { nodes, bands, height } = place(flow, columns, 300, 30);
  assert.equal(bands.length, flow.links.length);
  const crosses = (p: Band, q: Band) => p.from.col === q.from.col && (p.y0 - q.y0) * (p.y1 - q.y1) < 0;
  assert.ok(!bands.some((p) => bands.some((q) => crosses(p, q))));
  for (const col of [0, 2, 3]) {
    const middles = nodes.filter((n) => n.col === col).map((n) => n.y + n.h / 2).sort((x, y) => x - y);
    assert.ok(middles.every((m, i) => i === 0 || m - middles[i - 1]! >= 25), String(middles));
  }
  assert.ok(nodes.every((n) => n.y >= 30 && n.y + n.h <= height + 1e-6));
  assert.deepEqual(nodes.filter((n) => n.col === 2).sort((x, y) => x.y - y.y).map((n) => n.node.id), ['rent', 'food', 'fees', 'left']);
});

test('the bands at a bar fill it exactly', () => {
  const { nodes, bands } = place(flow, columns, 300);
  for (const n of nodes) for (const side of [bands.filter((b) => b.from === n), bands.filter((b) => b.to === n)]) {
    if (side.length) assert.ok(Math.abs(side.reduce((t, b) => t + b.width, 0) - n.h) < 1e-6, n.node.id);
  }
});

test('half of the chart can be drawn on its own, for narrow screens', () => {
  const half = place(flow, { ...columns, source: null, merchant: null }, 200);
  assert.deepEqual([half.nodes.length, half.bands.length], [5, 4]);
  assert.deepEqual(place({ nodes: [], links: [] }, columns, 200).nodes, []);
});

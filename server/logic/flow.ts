import type { CategoryKind } from '../../shared/categories.ts';
import type { ISODate } from '../../shared/dates.ts';
import type { Flow, FlowLink, FlowNode, FlowTotals } from '../../shared/api.ts';
import { assertSen } from '../../shared/money.ts';
import { all, categoryMap, type Db } from '../db.ts';

export interface FlowQuery {
  from: ISODate;
  to: ISODate;
  /** Empty or missing means every account. */
  accounts?: number[];
  maxCategories?: number;
  maxMerchants?: number;
}

interface Entry { id: number; account_id: number; amount: number; category: string | null; merchant_key: string; merchant: string; hint: string | null }
interface Pair {
  id: number; kind: 'own' | 'card' | 'wallet' | 'pocket';
  out_id: number | null; out_account: number | null; out_date: string | null; out_amount: number | null;
  in_id: number | null; in_account: number | null; in_date: string | null; in_amount: number | null;
}
interface Draft { node: Map<string, Omit<FlowNode, 'value'>>; link: Map<string, { source: string; target: string; value: number; ids: Set<number> }> }

const ENDS_HERE = new Set<CategoryKind>(['debt', 'savings', 'fees']);
const OUTSIDE = {
  wallet: 'E-wallets not imported',
  card: 'Cards not imported',
  own: 'Own accounts not imported',
  pocket: 'Pockets',
} as const;
const HUB = 'a:all';

/** Everything the Sankey and the overview show comes from here, so their numbers cannot disagree. */
function draft(db: Db, q: FlowQuery) {
  const accounts = all<{ id: number; name: string }>(db, 'SELECT id, name FROM accounts ORDER BY id');
  const CATEGORY = categoryMap(db);
  const chosen = new Set(q.accounts?.length ? q.accounts : accounts.map((a) => a.id));
  const d: Draft = { node: new Map(), link: new Map() };
  const node = (id: string, name: string, layer: FlowNode['layer'], kind: FlowNode['kind']) => {
    if (!d.node.has(id)) d.node.set(id, { id, name, layer, kind });
    return id;
  };
  const link = (source: string, target: string, value: number, ids: Iterable<number> = []) => {
    if (value <= 0) return;
    const k = `${source}>${target}`;
    const l = d.link.get(k) ?? { source, target, value: 0, ids: new Set<number>() };
    l.value = assertSen(l.value + value);
    for (const i of ids) l.ids.add(i);
    d.link.set(k, l);
  };
  // All accounts are one place. What moves between them is neither money in nor money out.
  const mine = accounts.filter((a) => chosen.has(a.id));
  const hub = () => node(HUB, mine.length === 1 ? mine[0]!.name : 'Your accounts', 'account', 'account');
  const inPeriod = (date: string) => date >= q.from && date <= q.to;

  // 1. Transfers between own accounts. They are never income or spending.
  const pairs = all<Pair>(db,
    `SELECT x.id, IIF((o.id IS NULL OR i.id IS NULL) AND COALESCE(o.hint, i.hint) = 'pocket', 'pocket', x.kind) kind, o.id out_id, o.account_id out_account, o.date out_date, o.amount out_amount, i.id in_id, i.account_id in_account, i.date in_date, i.amount in_amount
     FROM transfers x LEFT JOIN transactions o ON o.id = x.out_id LEFT JOIN transactions i ON i.id = x.in_id WHERE x.status IN ('auto','confirmed')`);
  const isTransfer = new Set<number>();
  const cells = new Map<string, { account: number; category: string | null; key: string; merchant: string; income: boolean; net: number; ids: Set<number> }>();
  const cell = (account: number, category: string | null, key: string, merchant: string, amount: number, id: number, refund = false) => {
    // A refund offsets purchases at the same merchant. Without a category, other money in and money
    // out are not known to belong together, so they stay apart.
    const income = !category && amount > 0 && !refund;
    const k = [account, category ?? (income ? '+' : '-'), key].join('|');
    const c = cells.get(k) ?? { account, category, key, merchant, income, net: 0, ids: new Set<number>() };
    c.net += amount;
    c.ids.add(id);
    cells.set(k, c);
  };
  for (const p of pairs) {
    if (p.out_id) isTransfer.add(p.out_id);
    if (p.in_id) isTransfer.add(p.in_id);
    if (p.out_id && p.in_id) {
      // Both legs count on the day the money left, so a transfer over month-end stays whole.
      if (!inPeriod(p.out_date!)) continue;
      const ids = [p.out_id, p.in_id];
      const moved = p.in_amount!;
      const fee = -p.out_amount! - moved;
      const a = chosen.has(p.out_account!), b = chosen.has(p.in_account!);
      if (a && !b) link(hub(), node('x:to', 'Your other accounts', 'category', 'own'), moved, ids);
      else if (b && !a) link(node('x:from', 'Your other accounts', 'source', 'own'), hub(), moved, ids);
      if (a && fee > 0) cell(p.out_account!, 'bank_fees', 'TRANSFER FEE', 'Transfer fee', -fee, p.out_id);
    } else if (p.out_id) {
      if (inPeriod(p.out_date!) && chosen.has(p.out_account!)) link(hub(), node(`x:to-${p.kind}`, OUTSIDE[p.kind], 'category', p.kind === 'card' ? 'debt' : 'own'), -p.out_amount!, [p.out_id]);
    } else if (p.in_id) {
      if (inPeriod(p.in_date!) && chosen.has(p.in_account!)) link(node(`x:from-${p.kind}`, p.kind === 'card' ? OUTSIDE.own : OUTSIDE[p.kind], 'source', 'own'), hub(), p.in_amount!, [p.in_id]);
    }
  }

  // 2. Everything else, netted per account, category and merchant. A split transaction counts each part in its own category.
  for (const t of all<Entry>(db, 'SELECT id, account_id, amount, category, merchant_key, merchant, hint FROM entries WHERE date BETWEEN ? AND ? ORDER BY id, part_id', q.from, q.to))
    if (chosen.has(t.account_id) && !isTransfer.has(t.id)) cell(t.account_id, t.category, t.merchant_key, t.merchant, t.amount, t.id, t.hint === 'refund');

  const totals: FlowTotals = { income: 0, uncategorisedIncome: 0, refunds: 0, spending: 0, uncategorised: 0, fees: 0, debt: 0, invested: 0, movedIn: 0, movedOut: 0, spent: 0, left: 0 };
  const merchants = new Map<string, number>();
  const categories = new Map<string, number>();
  const spend: typeof cells extends Map<string, infer C> ? C[] : never = [];
  for (const c of cells.values()) {
    if (!c.net) continue;
    const kind = c.category ? CATEGORY.get(c.category)!.kind : null;
    const name = c.category ? CATEGORY.get(c.category)!.name : null;
    if (c.net > 0) {
      const source = kind === 'income' ? node(`s:${c.category}`, name!, 'source', 'income') : c.income ? node('s:none', 'Uncategorised income', 'source', 'todo') : node('s:refunds', 'Refunds', 'source', 'refund');
      link(source, hub(), c.net, c.ids);
      if (kind === 'income') totals.income += c.net;
      else if (c.income) (totals.income += c.net), (totals.uncategorisedIncome += c.net);
      else totals.refunds += c.net;
      continue;
    }
    const value = -c.net;
    if (kind === 'income') {
      link(hub(), node('c:returned', 'Returned income', 'category', 'expense'), value, c.ids);
      totals.spending += value;
    } else if (kind && ENDS_HERE.has(kind)) {
      link(hub(), node(`c:${c.category}`, name!, 'category', kind as 'debt' | 'savings' | 'fees'), value, c.ids);
      if (kind === 'debt') totals.debt += value;
      else if (kind === 'savings') totals.invested += value;
      else totals.fees += value;
    } else {
      spend.push(c);
      totals.spending += value;
      if (!c.category) totals.uncategorised += value;
      const cat = c.category ?? 'none';
      categories.set(cat, (categories.get(cat) ?? 0) + value);
      merchants.set(c.key, (merchants.get(c.key) ?? 0) + value);
    }
  }

  // 3. Keep the largest categories and merchants, and group the rest.
  const ranked = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const keepCat = new Set(ranked(categories).slice(0, q.maxCategories ?? 11).map(([k]) => k));
  if (categories.size - keepCat.size === 1) for (const k of categories.keys()) keepCat.add(k);
  if (categories.has('none')) keepCat.add('none');
  const keepMerchant = new Set(ranked(merchants).slice(0, q.maxMerchants ?? 12).map(([k]) => k));
  const place = (c: { category: string | null }) => (keepCat.has(c.category ?? 'none') ? c.category ?? 'none' : 'small');
  // Merchants stay with their category, so one with both food and clothes stands at both and no bands cross.
  // Where none is large enough to name, the category ends the flow by itself.
  const named = new Set(spend.filter((c) => keepMerchant.has(c.key)).map(place));
  for (const c of spend) {
    const cat = place(c);
    const to = cat === 'small' ? node('c:small', 'Smaller categories', 'category', 'other')
      : cat === 'none' ? node('c:none', 'Needs a category', 'category', 'todo')
      : node(`c:${cat}`, CATEGORY.get(cat)!.name, 'category', 'expense');
    link(hub(), to, -c.net, c.ids);
    if (named.has(cat)) link(to, keepMerchant.has(c.key) ? node(`m:${cat}:${c.key}`, c.merchant, 'merchant', 'merchant') : node(`m:${cat}:*`, 'Other merchants', 'merchant', 'other'), -c.net, c.ids);
  }

  // 4. What is left, or what had to come from money already there, is made visible instead of dropped.
  for (const l of d.link.values()) totals.left += l.target === HUB ? l.value : l.source === HUB ? -l.value : 0;
  if (totals.left > 0) link(HUB, node('z:left', 'Left over', 'category', 'saved'), totals.left);
  else if (totals.left < 0) link(node('z:drawn', 'From savings or credit', 'source', 'drawn'), HUB, -totals.left);
  for (const l of d.link.values()) {
    if (l.source.startsWith('x:')) totals.movedIn += l.value;
    if (l.target.startsWith('x:')) totals.movedOut += l.value;
  }
  totals.spent = totals.spending + totals.fees;
  return { ...d, totals };
}

export function buildFlow(db: Db, q: FlowQuery): Flow {
  const d = draft(db, q);
  const links: FlowLink[] = [...d.link.values()].map((l) => ({ source: l.source, target: l.target, value: l.value, count: l.ids.size }));
  const value = (id: string) => Math.max(links.reduce((t, l) => t + (l.target === id ? l.value : 0), 0), links.reduce((t, l) => t + (l.source === id ? l.value : 0), 0));
  const nodes: FlowNode[] = [...d.node.values()].map((n) => ({ ...n, value: value(n.id) })).filter((n) => n.value > 0);
  return { nodes, links, totals: d.totals, balanced: imbalances({ nodes, links }).length === 0 };
}

/** Nodes where money in differs from money out. Must always be empty. */
export function imbalances(flow: Pick<Flow, 'nodes' | 'links'>): string[] {
  const into = new Map<string, number>(), out = new Map<string, number>();
  for (const l of flow.links) {
    into.set(l.target, (into.get(l.target) ?? 0) + l.value);
    out.set(l.source, (out.get(l.source) ?? 0) + l.value);
  }
  const bad = flow.nodes.filter((n) => into.has(n.id) && out.has(n.id) && into.get(n.id) !== out.get(n.id)).map((n) => n.id);
  const start = [...out].filter(([k]) => !into.has(k)).reduce((t, [, v]) => t + v, 0);
  const end = [...into].filter(([k]) => !out.has(k)).reduce((t, [, v]) => t + v, 0);
  return start === end ? bad : [...bad, 'total'];
}

/** The transactions behind a node ("c:food") or a link ("a:all>c:food"). */
export function flowTransactions(db: Db, q: FlowQuery, key: string): number[] {
  const d = draft(db, q);
  const hit = d.link.get(key);
  if (hit) return [...hit.ids];
  const ids = new Set<number>();
  for (const l of d.link.values()) if (l.source === key || l.target === key) l.ids.forEach((i) => ids.add(i));
  return [...ids];
}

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
  id: number; kind: 'own' | 'card' | 'wallet';
  out_id: number | null; out_account: number | null; out_date: string | null; out_amount: number | null;
  in_id: number | null; in_account: number | null; in_date: string | null; in_amount: number | null;
}
interface Draft { node: Map<string, Omit<FlowNode, 'value'>>; link: Map<string, { source: string; target: string; value: number; ids: Set<number> }> }

const ENDS_HERE = new Set<CategoryKind>(['debt', 'savings', 'fees']);
const OUTSIDE = {
  wallet: 'E-wallets not imported',
  card: 'Cards not imported',
  own: 'Own accounts not imported',
} as const;

/** Everything the Sankey and the overview show comes from here, so their numbers cannot disagree. */
function draft(db: Db, q: FlowQuery) {
  const accounts = all<{ id: number; name: string; type: string }>(db, 'SELECT id, name, type FROM accounts ORDER BY id');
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
  const acct = (id: number) => {
    const a = accounts.find((x) => x.id === id)!;
    return node(`a:${id}`, a.name, 'account', a.type === 'credit' || a.type === 'loan' ? 'credit' : 'account');
  };
  const inPeriod = (date: string) => date >= q.from && date <= q.to;

  // 1. Transfers between own accounts. They are never income or spending.
  const pairs = all<Pair>(db,
    `SELECT x.id, x.kind, o.id out_id, o.account_id out_account, o.date out_date, o.amount out_amount, i.id in_id, i.account_id in_account, i.date in_date, i.amount in_amount
     FROM transfers x LEFT JOIN transactions o ON o.id = x.out_id LEFT JOIN transactions i ON i.id = x.in_id WHERE x.status IN ('auto','confirmed')`);
  const isTransfer = new Set<number>();
  const between = new Map<string, { from: number; to: number; value: number; ids: Set<number> }>();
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
      if (a && b) {
        const k = `${p.out_account}>${p.in_account}`;
        const e = between.get(k) ?? { from: p.out_account!, to: p.in_account!, value: 0, ids: new Set<number>() };
        e.value += moved;
        ids.forEach((i) => e.ids.add(i));
        between.set(k, e);
      } else if (a) link(acct(p.out_account!), node('x:to', 'Your other accounts', 'category', 'own'), moved, ids);
      else if (b) link(node('x:from', 'Your other accounts', 'source', 'own'), acct(p.in_account!), moved, ids);
      if (a && fee > 0) cell(p.out_account!, 'bank_fees', 'TRANSFER FEE', 'Transfer fee', -fee, p.out_id);
    } else if (p.out_id) {
      if (inPeriod(p.out_date!) && chosen.has(p.out_account!)) link(acct(p.out_account!), node(`x:to-${p.kind}`, OUTSIDE[p.kind], 'category', p.kind === 'card' ? 'debt' : 'own'), -p.out_amount!, [p.out_id]);
    } else if (p.in_id) {
      if (inPeriod(p.in_date!) && chosen.has(p.in_account!)) link(node(`x:from-${p.kind}`, p.kind === 'wallet' ? OUTSIDE.wallet : OUTSIDE.own, 'source', 'own'), acct(p.in_account!), p.in_amount!, [p.in_id]);
    }
  }

  // 2. Everything else, netted per account, category and merchant. A split transaction counts each part in its own category.
  for (const t of all<Entry>(db, 'SELECT id, account_id, amount, category, merchant_key, merchant, hint FROM entries WHERE date BETWEEN ? AND ? ORDER BY id, part_id', q.from, q.to))
    if (chosen.has(t.account_id) && !isTransfer.has(t.id)) cell(t.account_id, t.category, t.merchant_key, t.merchant, t.amount, t.id, t.hint === 'refund');

  const totals: FlowTotals = { income: 0, uncategorisedIncome: 0, refunds: 0, spending: 0, uncategorised: 0, fees: 0, debt: 0, invested: 0, movedIn: 0, movedOut: 0, saved: 0, drawn: 0, paidDown: 0 };
  const merchants = new Map<string, number>();
  const categories = new Map<string, number>();
  const spend: typeof cells extends Map<string, infer C> ? C[] : never = [];
  for (const c of cells.values()) {
    if (!c.net) continue;
    const kind = c.category ? CATEGORY.get(c.category)!.kind : null;
    const name = c.category ? CATEGORY.get(c.category)!.name : null;
    if (c.net > 0) {
      const source = kind === 'income' ? node(`s:${c.category}`, name!, 'source', 'income') : c.income ? node('s:none', 'Uncategorised income', 'source', 'todo') : node('s:refunds', 'Refunds', 'source', 'refund');
      link(source, acct(c.account), c.net, c.ids);
      if (kind === 'income') totals.income += c.net;
      else if (c.income) (totals.income += c.net), (totals.uncategorisedIncome += c.net);
      else totals.refunds += c.net;
      continue;
    }
    const value = -c.net;
    if (kind === 'income') {
      link(acct(c.account), node('c:returned', 'Returned income', 'category', 'expense'), value, c.ids);
      totals.spending += value;
    } else if (kind && ENDS_HERE.has(kind)) {
      link(acct(c.account), node(`c:${c.category}`, name!, 'category', kind as 'debt' | 'savings' | 'fees'), value, c.ids);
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
  const keepMerchant = new Set(ranked(merchants).slice(0, q.maxMerchants ?? 14).map(([k]) => k));
  for (const c of spend) {
    const cat = c.category ?? 'none';
    const to = !keepCat.has(cat) ? node('c:small', 'Smaller categories', 'category', 'other')
      : cat === 'none' ? node('c:none', 'Needs a category', 'category', 'todo')
      : node(`c:${cat}`, CATEGORY.get(cat)!.name, 'category', 'expense');
    link(acct(c.account), to, -c.net, c.ids);
    link(to, keepMerchant.has(c.key) ? node(`m:${c.key}`, c.merchant, 'merchant', 'merchant') : node('m:other', 'Other merchants', 'merchant', 'other'), -c.net, c.ids);
  }

  // 4. Transfers between accounts, netted so the diagram has no loops. Taking the same amount off
  // every step of a loop changes no account's result.
  const edge = new Map<string, number>();
  const gross = [...between.values()].reduce((t, e) => t + e.value, 0);
  for (const e of between.values()) edge.set(`${e.from}>${e.to}`, e.value);
  for (let loop = findLoop(edge); loop; loop = findLoop(edge)) {
    const least = Math.min(...loop.map((k) => edge.get(k)!));
    for (const k of loop) edge.get(k)! === least ? edge.delete(k) : edge.set(k, edge.get(k)! - least);
  }
  let shown = 0;
  for (const [k, value] of edge) {
    const [from, to] = k.split('>').map(Number) as [number, number];
    link(acct(from), acct(to), value, [...(between.get(k)?.ids ?? []), ...(between.get(`${to}>${from}`)?.ids ?? [])]);
    shown += value;
  }

  // 5. Whatever does not match in an account is made visible instead of dropped.
  for (const id of [...d.node.values()].filter((n) => n.layer === 'account').map((n) => n.id)) {
    let net = 0;
    for (const l of d.link.values()) net += l.target === id ? l.value : l.source === id ? -l.value : 0;
    if (net > 0 && d.node.get(id)!.kind === 'credit') link(id, node('z:paid', 'Debt paid down', 'category', 'debt'), net), (totals.paidDown += net);
    else if (net > 0) link(id, node('z:saved', 'Saved / unspent', 'category', 'saved'), net), (totals.saved += net);
    else if (net < 0) link(node('z:drawn', 'From savings or credit', 'source', 'drawn'), id, -net), (totals.drawn += -net);
  }
  for (const l of d.link.values()) {
    if (l.source.startsWith('x:')) totals.movedIn += l.value;
    if (l.target.startsWith('x:')) totals.movedOut += l.value;
  }
  return { ...d, totals, netted: gross - shown };
}

function findLoop(edge: Map<string, number>): string[] | null {
  const next = new Map<string, string[]>();
  for (const k of edge.keys()) {
    const [a, b] = k.split('>') as [string, string];
    next.set(a, [...(next.get(a) ?? []), b]);
  }
  const done = new Set<string>();
  const walk = (n: string, path: string[]): string[] | null => {
    const at = path.indexOf(n);
    if (at >= 0) return [...path.slice(at), n].slice(1).map((b, i) => `${path[at + i]}>${b}`);
    if (done.has(n)) return null;
    for (const m of next.get(n) ?? []) {
      const loop = walk(m, [...path, n]);
      if (loop) return loop;
    }
    done.add(n);
    return null;
  };
  for (const n of next.keys()) {
    const loop = walk(n, []);
    if (loop) return loop;
  }
  return null;
}

export function buildFlow(db: Db, q: FlowQuery): Flow {
  const d = draft(db, q);
  const links: FlowLink[] = [...d.link.values()].map((l) => ({ source: l.source, target: l.target, value: l.value, count: l.ids.size }));
  const value = (id: string) => Math.max(links.reduce((t, l) => t + (l.target === id ? l.value : 0), 0), links.reduce((t, l) => t + (l.source === id ? l.value : 0), 0));
  const nodes: FlowNode[] = [...d.node.values()].map((n) => ({ ...n, value: value(n.id) })).filter((n) => n.value > 0);
  return { nodes, links, totals: d.totals, netted: d.netted, balanced: imbalances({ nodes, links }).length === 0 };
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

/** The transactions behind a node ("a:1") or a link ("a:1>c:food"). */
export function flowTransactions(db: Db, q: FlowQuery, key: string): number[] {
  const d = draft(db, q);
  const hit = d.link.get(key);
  if (hit) return [...hit.ids];
  const ids = new Set<number>();
  for (const l of d.link.values()) if (l.source === key || l.target === key) l.ids.forEach((i) => ids.add(i));
  return [...ids];
}

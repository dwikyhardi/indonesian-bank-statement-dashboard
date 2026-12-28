import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DebtsReply, LedgerRow, Planned, Spent, SpentCategory } from '../shared/api.ts';
import { addDays, addMonths, monthEnd, monthStart, todayJakarta } from '../shared/dates.ts';
import { sum } from '../shared/money.ts';
import { all, categories, categoryMap, get, run, tx, VERSION } from './db.ts';
import { closeDb, database, fileOf, onClose } from './databases.ts';
import { sampleCsv, samplePdf } from './demo-files.ts';
import { commitImport, findGaps, plan, removeTransactions, undoImport } from './import/commit.ts';
import { FORMATS } from './import/formats.ts';
import { guessCsvMapping, guessPdfMapping, signatureOf } from './import/guess.ts';
import { csvGrid, MAX_FILE_BYTES, openFile, parseStatement, type Overrides, type SourceFile } from './import/parse.ts';
import { lineText } from './import/pdf.ts';
import { describeLayout } from './import/report.ts';
import { scanState } from './import/statement.ts';
import { typedEntries } from './import/typed.ts';
import { ImportError, type Mapping, type Statement, type StatementRow, type TypedChoice } from './import/types.ts';
import { listAccounts, netWorth } from './logic/balances.ts';
import { comparePlans, minimum } from './logic/debt.ts';
import { buildFlow, flowTransactions } from './logic/flow.ts';
import { forecast } from './logic/forecast.ts';
import { CADENCE_NAMES, recurringPage } from './logic/recurring.ts';
import { dataDir, ensureDataDir } from './paths.ts';
import { accountList, amountOf, categoryOf, changed, COUNTED, date, flowQuery, int, LEDGER, LOAN_PAID, LOAN_PART, oneOf, page, remember, ROW, str, TYPES, UNSORTED, UserError, type Body, type Ctx, type Mode, type Routes } from './input.ts';
import { backupRoutes } from './routes/backup.ts';
import { cashRoutes } from './routes/cash.ts';
import { categoryRoutes } from './routes/categories.ts';
import { goalRoutes } from './routes/goals.ts';
import { PARTS, splitRoutes } from './routes/split.ts';
import { trendRoutes } from './routes/trends.ts';

export { UserError } from './input.ts';
export { closeAll } from './databases.ts';

/** A file download instead of JSON. */
export class Reply {
  type: string; filename: string; body: Buffer;
  constructor(type: string, filename: string, body: Buffer) {
    this.type = type;
    this.filename = filename;
    this.body = body;
  }
}

// ---- databases -------------------------------------------------------------------------------

/** Removes a database with its safety copies. Downloads the user made stay theirs. */
function erase(mode: Mode) {
  closeDb(mode);
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(fileOf(mode) + suffix, { force: true });
  for (const f of fs.readdirSync(dataDir())) if (f.startsWith(`${mode}-before-`) && f.endsWith('.db')) fs.rmSync(path.join(dataDir(), f), { force: true });
  ensureDataDir(); // also removes a half-written backup
}

// ---- files waiting for confirmation, in memory only --------------------------------------------

interface Waiting { mode: Mode; file: SourceFile; hash: string; timer: NodeJS.Timeout }
const files = new Map<string, Waiting>();
const WAIT_MS = 30 * 60_000;
// A file read against a database that is gone must not be saved into the next one.
onClose.add((mode) => {
  for (const [k, s] of files) if (s.mode === mode) forget(k);
});

function forget(id: string) {
  clearTimeout(files.get(id)?.timer);
  files.delete(id);
}

function keep(mode: Mode, file: SourceFile, hash: string): string {
  while (files.size >= 3) forget(files.keys().next().value!);
  const id = randomBytes(16).toString('hex');
  files.set(id, { mode, file, hash, timer: setTimeout(() => forget(id), WAIT_MS).unref() });
  return id;
}

function waiting(mode: Mode, id: unknown): Waiting {
  const w = files.get(String(id));
  if (!w || w.mode !== mode) throw new UserError('This file is no longer open. Choose it again.', 410);
  return w;
}

function checkMapping(v: unknown, kind: 'csv' | 'pdf'): Mapping {
  const m = v as Mapping;
  const col = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 100;
  const opt = (x: unknown) => x === undefined || x === null || col(x);
  const c = m?.columns;
  const fine =
    m && m.kind === kind && c && col(c.date) && Array.isArray(c.description) && c.description.length > 0 && c.description.length < 20 && c.description.every(col) &&
    [c.amount, c.debit, c.credit, c.type, c.balance].every(opt) && ['DMY', 'MDY', 'YMD', 'DM'].includes(m.dateOrder) && ['.', ','].includes(m.decimal) && ['in', 'out'].includes(m.unsigned) &&
    (kind === 'csv'
      ? m.csv && ['utf-8', 'windows-1252', 'utf-16le', 'utf-16be'].includes(m.csv.encoding) && typeof m.csv.delimiter === 'string' && m.csv.delimiter.length === 1 && Number.isInteger(m.csv.headerRow) && m.csv.headerRow >= -1
      : m.pdf && Array.isArray(m.pdf.edges) && m.pdf.edges.length >= 3 && m.pdf.edges.length < 40 && m.pdf.edges.every((e, i, a) => Number.isFinite(e) && (i === 0 || e > a[i - 1]!)) && typeof m.pdf.merge === 'boolean' && Number.isFinite(m.pdf.maxGap));
  if (!fine) throw new UserError('Choose a date column, a description column and an amount column.');
  const given = (x: number | undefined | null) => (x === null ? undefined : x);
  const columns = { date: c.date, description: c.description, amount: given(c.amount), debit: given(c.debit), credit: given(c.credit), type: given(c.type), balance: given(c.balance) };
  if (columns.amount === undefined && columns.debit === undefined && columns.credit === undefined) throw new UserError('Choose an amount column, or a debit and a credit column.');
  return { kind, csv: m.csv, pdf: m.pdf, columns, dateOrder: m.dateOrder, decimal: m.decimal, unsigned: m.unsigned };
}

// ---- routes ----------------------------------------------------------------------------------

export async function api(method: string, route: string, q: URLSearchParams, body: Body | null): Promise<unknown> {
  const [mode, ...rest] = route.split('/');
  if (mode !== 'real' && mode !== 'demo') throw new UserError('Not found.', 404);
  const name = `${method} ${rest.join('/')}`;
  if (name === 'POST erase') {
    if (body?.confirm !== 'DELETE') throw new UserError('Type DELETE to confirm.');
    erase(mode);
    if (mode === 'real') erase('demo');
    return {};
  }
  const handler = routes[name];
  if (!handler) throw new UserError('Not found.', 404);
  return handler({ db: database(mode), mode, q, b: body ?? {} });
}



const routes: Routes = {
  ...splitRoutes, ...categoryRoutes, ...cashRoutes, ...backupRoutes, ...trendRoutes, ...goalRoutes,
  'GET state': ({ db, mode }) => {
    const span = get<{ first: string | null; last: string | null; n: number }>(db, 'SELECT MIN(date) first, MAX(date) last, COUNT(*) n FROM transactions')!;
    return {
      mode, today: todayJakarta(), ...span, accounts: listAccounts(db), categories: categories(db), gaps: findGaps(db),
      suggested: get<{ n: number }>(db, "SELECT COUNT(*) n FROM transfers WHERE status = 'suggested'")!.n,
      needs: get<{ n: number }>(db, `SELECT COUNT(DISTINCT l.merchant_key) n FROM ledger l WHERE ${UNSORTED}`)!.n,
      mismatches: get<{ n: number }>(db, "SELECT COUNT(*) n FROM imports WHERE status = 'mismatch'")!.n,
    };
  },

  'GET flow': ({ db, q }) => buildFlow(db, flowQuery(q)),
  'GET flow/transactions': ({ db, q }) => {
    const key = str(q.get('key'), 'Selection', 400);
    const ids = flowTransactions(db, flowQuery(q), key);
    // A split row shows the part of the category chosen, as the transaction list does.
    const one = /(?:^|>)[csm]:(\w+)/.exec(key)?.[1];
    const [here, hereArgs] = one && categoryMap(db).has(one) ? ['(SELECT SUM(p.amount) FROM parts p WHERE p.transaction_id = l.id AND p.category_id = ?)', [one]] : ['NULL', []];
    const rows = all<LedgerRow>(db, `SELECT ${ROW}, ${PARTS}, ${here} AS here FROM ${LEDGER} WHERE l.id IN (SELECT value FROM json_each(?)) GROUP BY l.id ORDER BY l.date DESC, l.id DESC LIMIT ? OFFSET ?`, ...hereArgs, JSON.stringify(ids), ...page(q));
    return { rows, total: new Set(ids).size };
  },
  'GET months': ({ db, q }) => {
    const last = get<{ d: string | null }>(db, 'SELECT MAX(date) d FROM transactions')?.d;
    if (!last) return [];
    const first = get<{ d: string }>(db, 'SELECT MIN(date) d FROM transactions')!.d;
    return Array.from({ length: 12 }, (_, i) => addMonths(monthStart(last), i - 11)).filter((m) => monthEnd(m) >= first)
      .map((m) => ({ month: m, ...buildFlow(db, { from: m, to: monthEnd(m), accounts: accountList(q) }).totals }));
  },

  'GET spending': ({ db, q }) => {
    const f = flowQuery(q);
    const full = { maxCategories: 1000, maxMerchants: 100_000 };
    const now = buildFlow(db, { ...f, ...full });
    const span = new Date(f.to).getTime() - new Date(f.from).getTime();
    const before = { from: f.from === monthStart(f.from) && f.to === monthEnd(f.to) ? addMonths(f.from, -monthsIn(f.from, f.to)) : addDays(f.from, -Math.round(span / 864e5) - 1), to: addDays(f.from, -1) };
    const earlier = buildFlow(db, { ...f, ...before, ...full }).nodes;
    const then = new Map(earlier.map((n) => [n.id, n.value]));
    // A category with spending only in the earlier period still belongs in the comparison.
    const gone = earlier.filter((n) => !now.nodes.some((x) => x.id === n.id)).map((n) => ({ ...n, value: 0 }));
    const budgets = new Map(all<{ category_id: string; monthly: number }>(db, 'SELECT * FROM budgets').map((b) => [b.category_id, b.monthly]));
    const list = [...now.nodes, ...gone].filter((n) => n.layer === 'category' && (n.kind === 'expense' || n.kind === 'fees' || n.kind === 'todo')).map((n) => {
      const merchants = now.links.filter((l) => l.source === n.id && l.target.startsWith('m:')).map((l) => ({ key: l.target.slice(n.id.length + 1), name: now.nodes.find((x) => x.id === l.target)!.name, value: l.value, count: l.count })).sort((a, b) => b.value - a.value).slice(0, 8);
      return { id: n.id.slice(2), name: n.name, kind: n.kind as SpentCategory['kind'], value: n.value, before: then.get(n.id) ?? 0, budget: budgets.get(n.id.slice(2)) ?? null, merchants, rest: n.value - sum(merchants.map((m) => m.value)) };
    }).sort((a, b) => b.value - a.value);
    const limits = [...budgets].map(([id, monthly]) => {
      const spent = list.find((c) => c.id === id)?.value ?? 0;
      return { id, monthly, spent, left: monthly - spent };
    });
    const [monthly, spent] = [sum(limits.map((l) => l.monthly)), sum(limits.map((l) => l.spent))];
    return { categories: list, total: sum(list.map((c) => c.value)), before: { ...before, total: sum(list.map((c) => c.before)) }, budgets: limits, budgeted: { monthly, spent, left: monthly - spent } } satisfies Spent;
  },
  'POST budgets': ({ db, b }) => {
    const id = categoryOf(db, b.category);
    if (!id) throw new UserError('Choose a category.');
    if (b.monthly === null) run(db, 'DELETE FROM budgets WHERE category_id = ?', id);
    else {
      const monthly = amountOf(b.monthly, 'Budget');
      if (monthly <= 0) throw new UserError('A budget must be more than zero.');
      run(db, 'INSERT INTO budgets VALUES (?, ?) ON CONFLICT (category_id) DO UPDATE SET monthly = excluded.monthly', id, monthly);
    }
  },

  'GET transactions': ({ db, q }) => {
    const where: string[] = ['1 = 1'];
    const args: (string | number)[] = [];
    const add = (sql: string, ...v: (string | number)[]) => (where.push(sql), args.push(...v));
    if (q.get('from')) add('l.date >= ?', date(q.get('from'), 'Start date'));
    if (q.get('to')) add('l.date <= ?', date(q.get('to'), 'End date'));
    const accounts = accountList(q);
    if (accounts.length) add('l.account_id IN (SELECT value FROM json_each(?))', JSON.stringify(accounts));
    const text = (q.get('q') ?? '').trim().slice(0, 100);
    if (text) {
      const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
      const digits = text.replace(/[.\s]/g, '');
      add(`(l.description LIKE ? ESCAPE '\\' OR l.merchant LIKE ? ESCAPE '\\' OR l.note LIKE ? ESCAPE '\\'${/^\d{3,13}$/.test(digits) ? ' OR ABS(l.amount) = ?' : ''})`, like, like, like, ...(/^\d{3,13}$/.test(digits) ? [Number(digits) * 100] : []));
    }
    const category = q.get('category');
    const one = category && category !== 'none' && category !== 'transfer' ? category : null;
    if (category === 'none') add(`l.category IS NULL AND NOT l.split AND ${COUNTED}`);
    else if (category === 'transfer') add(`NOT ${COUNTED}`);
    else if (one) add(`(l.category = ? OR EXISTS (SELECT 1 FROM parts p WHERE p.transaction_id = l.id AND p.category_id = ?)) AND ${COUNTED}`, one, one);
    if (q.get('merchant')) add('l.merchant_key = ?', q.get('merchant')!.slice(0, 200));
    if (q.get('loan')) add(LOAN_PAID, int(q.get('loan'), 'Loan'));
    if (q.get('import')) add('EXISTS (SELECT 1 FROM import_rows r WHERE r.transaction_id = l.id AND r.import_id = ?)', int(q.get('import'), 'Import'));
    const cond = where.join(' AND ');
    // In one category, a split transaction counts with its parts in that category only. The same for what it pays off a loan.
    const here = one ? '(SELECT SUM(p.amount) FROM parts p WHERE p.transaction_id = l.id AND p.category_id = ?)' : q.get('loan') ? LOAN_PART : 'NULL';
    const hereArgs = one ? [one] : [];
    // Own transfers are not income or spending, so they are counted apart, except where they are what was asked for: one statement has to add up as the bank printed it.
    const whole = category === 'transfer' || q.has('import');
    const total = get<{ n: number; i: number; o: number; mi: number; mo: number }>(db, `SELECT COUNT(*) n, COALESCE(SUM(MAX(a, 0) * c), 0) i, COALESCE(SUM(MIN(a, 0) * c), 0) o, COALESCE(SUM(MAX(a, 0) * (1 - c)), 0) mi, COALESCE(SUM(MIN(a, 0) * (1 - c)), 0) mo
      FROM (SELECT COALESCE(${here}, l.amount) a, ${whole ? '1' : `(${COUNTED})`} c FROM ledger l WHERE ${cond})`, ...hereArgs, ...args)!;
    const rows = all<LedgerRow>(db, `SELECT ${ROW}, ${PARTS}, ${here} AS here FROM ${LEDGER} WHERE ${cond} GROUP BY l.id ORDER BY l.date DESC, l.time DESC, l.id DESC LIMIT ? OFFSET ?`, ...hereArgs, ...args, ...page(q));
    return { rows, total: total.n, moneyIn: total.i, moneyOut: -total.o, movedIn: total.mi, movedOut: -total.mo };
  },
  'POST transactions/category': ({ db, b }) => {
    const id = int(b.id, 'Transaction'), category = categoryOf(db, b.category);
    const loan = b.loan === undefined || b.loan === null ? b.loan : int(b.loan, 'Loan');
    if (loan && !get(db, "SELECT 1 FROM accounts WHERE id = ? AND type = 'loan'", loan)) throw new UserError('That loan no longer exists.', 404);
    if (loan && categoryMap(db).get(category ?? '')?.kind !== 'debt') throw new UserError('Only a debt category can belong to a loan.');
    const t = get<{ merchant_key: string }>(db, 'SELECT merchant_key FROM transactions WHERE id = ?', id);
    if (!t) throw new UserError('That transaction no longer exists.', 404);
    // Its own category is kept for when the split is removed.
    if (get(db, 'SELECT 1 FROM parts WHERE transaction_id = ?', id)) throw new UserError('This transaction is split. Change its parts instead.');
    if (oneOf(b.scope, ['once', 'merchant'] as const, 'Scope') === 'once') run(db, 'UPDATE transactions SET own_category = ?, loan_id = ? WHERE id = ?', category, loan ?? null, id);
    else tx(db, () => {
      remember(db, t.merchant_key, category, loan);
      run(db, 'UPDATE transactions SET own_category = NULL, loan_id = NULL WHERE id = ?', id);
    });
  },
  'POST transactions/note': ({ db, b }) => {
    if (typeof b.note !== 'string' || b.note.length > 500) throw new UserError('A note can have up to 500 characters.');
    run(db, 'UPDATE transactions SET note = ? WHERE id = ?', b.note.trim(), int(b.id, 'Transaction'));
  },
  'POST merchants/category': ({ db, b }) => {
    const keys = Array.isArray(b.keys) ? b.keys.slice(0, 500).map((k) => str(k, 'Merchant')) : [];
    if (!keys.length) throw new UserError('Choose a merchant.');
    const category = categoryOf(db, b.category);
    tx(db, () => keys.forEach((k) => remember(db, k, category)));
  },
  'POST merchants/rename': ({ db, b }) => {
    run(db, 'INSERT INTO merchants (key, name) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name', str(b.key, 'Merchant'), str(b.name, 'Name', 80));
  },
  'GET needs': ({ db }) => {
    const rows = all<{ key: string; name: string; count: number; spent: number; received: number; last: string; sample: string; hint: string | null }>(db,
      `SELECT l.merchant_key AS key, l.merchant AS name, COUNT(*) AS count, -SUM(MIN(l.amount, 0)) AS spent, SUM(MAX(l.amount, 0)) AS received, MAX(l.date) AS last, MAX(l.description) AS sample, MAX(l.hint) AS hint
       FROM ledger l WHERE ${UNSORTED} GROUP BY l.merchant_key`);
    // Branches of one shop share their first words, so they can be settled together.
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const first = r.key.split(' ')[0]!;
      const k = first.length >= 5 && r.hint === 'purchase' ? `${first}|${r.received > r.spent}` : `${r.key}|`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    return [...groups.values()].map((m) => {
      m.sort((a, b) => b.spent + b.received - a.spent - a.received);
      const add = (f: 'count' | 'spent' | 'received') => m.reduce((t, r) => t + r[f], 0);
      return { keys: m.map((r) => r.key), names: m.map((r) => r.name), name: m[0]!.name, count: add('count'), spent: add('spent'), received: add('received'), last: m.map((r) => r.last).sort().at(-1), sample: m[0]!.sample, person: m[0]!.hint === 'transfer' };
    }).sort((a, b) => b.spent + b.received - a.spent - a.received);
  },

  'GET transfers': ({ db }) => {
    const rows = all<Record<string, unknown>>(db,
      `SELECT x.id, x.status, x.kind, x.reason, o.id out_id, o.account_id out_account, o.date out_date, o.description out_text, o.amount out_amount,
              i.id in_id, i.account_id in_account, i.date in_date, i.description in_text, i.amount in_amount
       FROM transfers x LEFT JOIN transactions o ON o.id = x.out_id LEFT JOIN transactions i ON i.id = x.in_id
       ORDER BY CASE x.status WHEN 'suggested' THEN 0 ELSE 1 END, COALESCE(o.date, i.date) DESC, x.id DESC`);
    return rows;
  },
  'POST transfers/decide': ({ db, b }) => {
    // Undecided pairs are rebuilt after every change and their ids are used again, so a page that is
    // out of date could hit another pair. Naming the two transactions [out, in] cannot.
    const ids = Array.isArray(b.ids) ? b.ids.slice(0, 2000).map((x) => {
      if (!Array.isArray(x)) return int(x, 'Transfer');
      const [o, i] = x.map((leg) => (leg === null ? null : int(leg, 'Transfer')));
      return get<{ id: number }>(db, 'SELECT id FROM transfers WHERE out_id IS ? AND in_id IS ?', o ?? null, i ?? null)?.id ?? -1;
    }) : [];
    const to = oneOf(b.decision, ['confirmed', 'rejected', 'undecided'] as const, 'Decision');
    changed(db, () => {
      for (const id of ids) {
        const t = get<{ out_id: number | null; in_id: number | null }>(db, 'SELECT out_id, in_id FROM transfers WHERE id = ?', id);
        if (!t) throw new UserError('This list has changed. Reload and try again.', 409);
        if (to === 'undecided') run(db, 'DELETE FROM transfers WHERE id = ?', id);
        else {
          if (to === 'confirmed') run(db, "DELETE FROM transfers WHERE id <> ? AND status IN ('auto','suggested') AND (out_id = ? OR in_id = ?)", id, t.out_id, t.in_id);
          run(db, 'UPDATE transfers SET status = ? WHERE id = ?', to, id);
        }
      }
    });
  },
  'POST transfers/mark': ({ db, b }) => {
    // One transaction, or everything from one name that still counts as income or spending.
    const list = typeof b.key === 'string'
      ? all<{ id: number; amount: number }>(db, `SELECT l.id, l.amount FROM ledger l WHERE l.merchant_key = ? AND ${UNSORTED}`, b.key)
      : all<{ id: number; amount: number }>(db, 'SELECT id, amount FROM transactions WHERE id = ?', int(b.id, 'Transaction'));
    if (!list.length) throw new UserError('That transaction no longer exists.', 404);
    changed(db, () => {
      for (const t of list) {
        run(db, 'DELETE FROM transfers WHERE out_id = ? OR in_id = ?', t.id, t.id);
        run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, ?, 'confirmed', 'own', 'You marked this as your own transfer')", t.amount < 0 ? t.id : null, t.amount < 0 ? null : t.id);
      }
    });
    return { transfers: list.map((t) => (t.amount < 0 ? [t.id, null] : [null, t.id])) };
  },

  'GET recurring': ({ db }) => recurringPage(db, todayJakarta()),
  'POST recurring/mark': ({ db, b }) => {
    const key = str(b.key, 'Merchant'), direction = oneOf(b.direction, ['in', 'out'] as const, 'Direction');
    if (b.verdict === null) run(db, 'DELETE FROM recurring_marks WHERE merchant_key = ? AND direction = ?', key, direction);
    else run(db, 'INSERT INTO recurring_marks VALUES (?, ?, ?) ON CONFLICT (merchant_key, direction) DO UPDATE SET verdict = excluded.verdict', key, direction, oneOf(b.verdict, ['yes', 'no', ...CADENCE_NAMES] as const, 'Choice'));
  },

  'GET debts': ({ db, q }): DebtsReply => {
    const extra = Math.max(0, amountOf(q.get('extra') ?? 0, 'Extra payment'));
    const terms = new Map(all<{ account_id: number; rate_bp: number; rate_period: 'month' | 'year'; min_bp: number; min_amount: number }>(db, 'SELECT * FROM debt_terms').map((t) => [t.account_id, t]));
    const accounts = listAccounts(db).filter((a) => a.type === 'credit' || a.type === 'loan');
    const debts = accounts.map((a) => {
      const t = terms.get(a.id);
      const first = a.type === 'loan' ? get<{ date: string; balance: number }>(db, 'SELECT date, -balance AS balance FROM balances WHERE account_id = ? ORDER BY date LIMIT 1', a.id) ?? null : null;
      const d = { id: a.id, name: a.name, type: a.type, known: a.balance !== null, balanceDate: a.balanceDate, balance: Math.max(0, -(a.balance ?? 0)), ready: !!t, rateBp: t?.rate_bp ?? 0, ratePeriod: t?.rate_period ?? (a.type === 'credit' ? 'month' : 'year'), minBp: t?.min_bp ?? 0, minAmount: t?.min_amount ?? 0 };
      const payments = get<DebtsReply['debts'][number]['payments']>(db, `SELECT COUNT(*) AS count, COALESCE(-SUM(v), 0) AS total, MAX(date) AS last, COALESCE(-SUM(IIF(date > ?, v, 0)), 0) AS since
        FROM (SELECT l.date, COALESCE(${LOAN_PART}, l.amount) AS v FROM ledger l WHERE ${LOAN_PAID})`, a.balanceDate, a.id)!;
      return { ...d, minimum: minimum(d), first, payments };
    });
    const ready = debts.filter((d) => d.ready && d.balance > 0);
    return { debts, plans: ready.length ? comparePlans(ready, extra) : [], minimums: sum(ready.map((d) => d.minimum)) };
  },
  'POST debts/terms': ({ db, b }) => {
    const id = int(b.id, 'Debt'), rate = int(b.rateBp, 'Interest rate'), minBp = int(b.minBp, 'Minimum payment'), minAmount = amountOf(b.minAmount, 'Minimum payment');
    if (!get(db, "SELECT 1 FROM accounts WHERE id = ? AND type IN ('credit','loan')", id)) throw new UserError('That debt no longer exists.', 404);
    if (rate < 0 || rate > 20_000 || minBp < 0 || minBp > 10_000 || minAmount < 0) throw new UserError('Check the interest rate and minimum payment.');
    if (!minBp && !minAmount) throw new UserError('Enter a minimum payment, as a percentage or an amount.');
    run(db, 'INSERT INTO debt_terms VALUES (?, ?, ?, ?, ?) ON CONFLICT (account_id) DO UPDATE SET rate_bp = excluded.rate_bp, rate_period = excluded.rate_period, min_bp = excluded.min_bp, min_amount = excluded.min_amount',
      id, rate, oneOf(b.ratePeriod, ['month', 'year'] as const, 'Rate period'), minBp, minAmount);
  },

  'GET forecast': ({ db }) => ({ forecast: forecast(db, todayJakarta()), planned: all<Planned>(db, 'SELECT * FROM planned ORDER BY next_date') }),
  'POST planned': ({ db, b }) => {
    const amount = amountOf(b.amount, 'Amount');
    if (!amount) throw new UserError('Enter an amount.');
    run(db, 'INSERT INTO planned (name, amount, cadence, next_date) VALUES (?, ?, ?, ?)', str(b.name, 'Name', 80), amount, oneOf(b.cadence, ['once', 'weekly', 'monthly', 'yearly'] as const, 'How often'), date(b.next_date, 'Date'));
  },
  'POST planned/delete': ({ db, b }) => void run(db, 'DELETE FROM planned WHERE id = ?', int(b.id, 'Item')),

  'GET networth': ({ db }) => {
    const last = [get<{ d: string | null }>(db, 'SELECT MAX(date) d FROM transactions')?.d, get<{ d: string | null }>(db, 'SELECT MAX(date) d FROM balances')?.d].filter(Boolean).sort().at(-1);
    return { ...netWorth(db, last ?? todayJakarta()), manual: all(db, 'SELECT account_id, date, balance FROM balances ORDER BY account_id, date DESC') };
  },

  'POST accounts': ({ db, b }) => {
    const name = str(b.name, 'Name', 60), type = oneOf(b.type, TYPES, 'Account type');
    const institution = typeof b.institution === 'string' ? b.institution.trim().slice(0, 60) : '';
    if (b.id) {
      run(db, 'UPDATE accounts SET name = ?, type = ?, institution = ? WHERE id = ?', name, type, institution, int(b.id, 'Account'));
      changed(db, () => {});
      return { id: b.id };
    }
    return { id: Number(run(db, 'INSERT INTO accounts (name, institution, type) VALUES (?, ?, ?)', name, institution, type).lastInsertRowid) };
  },
  'POST accounts/delete': ({ db, b }) => changed(db, () => {
    const id = int(b.id, 'Account');
    removeTransactions(db, 'account_id = ?', id);
    run(db, 'DELETE FROM accounts WHERE id = ?', id);
  }),
  'POST accounts/balance': ({ db, b }) => {
    const id = int(b.id, 'Account'), on = date(b.date, 'Date');
    if (!get(db, 'SELECT 1 FROM accounts WHERE id = ?', id)) throw new UserError('That account no longer exists.', 404);
    if (b.balance === null) run(db, 'DELETE FROM balances WHERE account_id = ? AND date = ?', id, on);
    else run(db, 'INSERT INTO balances VALUES (?, ?, ?) ON CONFLICT (account_id, date) DO UPDATE SET balance = excluded.balance', id, on, amountOf(b.balance, 'Balance'));
  },

  'GET imports': ({ db }) => ({
    imports: all(db, `SELECT i.*, a.name AS account, a.type AS account_type FROM imports i JOIN accounts a ON a.id = i.account_id ORDER BY i.period_end DESC, i.id DESC`)
      .map((r) => ({ ...(r as Body), file_hash: undefined, label: FORMATS.find((f) => f.id === (r as { layout: string }).layout)?.label ?? (r as { layout: string }).layout })),
    gaps: findGaps(db),
    mappings: all(db, 'SELECT id, name, kind FROM mappings ORDER BY name'),
    builtIn: FORMATS.map((f) => f.label),
  }),
  'POST imports/undo': ({ db, b }) => ({ removed: undoImport(db, int(b.id, 'Import')) }),
  'POST mappings/delete': ({ db, b }) => void run(db, 'DELETE FROM mappings WHERE id = ?', int(b.id, 'Layout')),

  'POST import/open': async ({ db, mode, b }) => {
    let bytes: Uint8Array;
    if (mode === 'demo') {
      // Demo data gets thrown away, so it must never take a real statement.
      const month = addMonths(monthStart(todayJakarta()), -1);
      if (b.sample !== 'csv' && b.sample !== 'pdf' && b.sample !== 'locked') throw new UserError('Switch to your own data before importing a file.', 403);
      bytes = b.sample === 'csv' ? sampleCsv(month) : samplePdf(month, b.sample === 'locked' ? 'contoh' : undefined);
    } else {
      const data = typeof b.data === 'string' ? b.data : '';
      if (data.length > MAX_FILE_BYTES * 1.4) throw new UserError('That file is too large. The limit is 20 MB.', 413);
      bytes = new Uint8Array(Buffer.from(data, 'base64'));
    }
    const file = await openFile(bytes, typeof b.password === 'string' && b.password ? b.password.slice(0, 200) : undefined);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const saved = all<{ id: number; signature: string; config: string }>(db, 'SELECT id, signature, config FROM mappings WHERE kind = ? ORDER BY id DESC', file.kind)
      .find((m) => m.signature && signatureOf(JSON.parse(m.config) as Mapping, file.lines, file.kind === 'csv' ? csvGrid(file, (JSON.parse(m.config) as Mapping).csv!) : []) === m.signature);
    const mapping = file.format?.mapping ?? (saved ? (JSON.parse(saved.config) as Mapping) : file.kind === 'csv' ? guessCsvMapping(file.bytes!) : guessPdfMapping(file.lines, file.text!.pages[0]!.width));
    const last4 = file.format ? parseStatement(file, mapping, file.format).last4 : null;
    const accounts = listAccounts(db);
    const account = file.format && (accounts.find((a) => a.institution === file.format!.institution && a.type === file.format!.accountType && a.last4 === last4) ?? null);
    return {
      id: keep(mode, file, hash), kind: file.kind, source: file.format ? 'built-in' : saved ? 'saved' : 'guess', savedId: saved?.id ?? null,
      format: file.format && { label: file.format.label, institution: file.format.institution, accountType: file.format.accountType, last4 },
      mapping, accountId: account?.id ?? null, pages: file.text?.pages ?? null, scanned: !!file.text?.scanned, unread: file.text?.unread ?? [],
      seenBefore: get<{ at: string }>(db, 'SELECT created_at AS at FROM imports WHERE file_hash = ? ORDER BY id DESC', hash)?.at ?? null,
    };
  },
  'POST import/preview': (c) => {
    const w = waiting(c.mode, c.b.id);
    const { statement, mapping, accountId } = readWaiting(c, w);
    const rows = plan(c.db, accountId, statement);
    const typed = typedEntries(c.db, accountId, statement, rows);
    const matched = new Set(typed.map((e) => e.row));
    const grid = mapping.kind === 'csv' ? csvGrid(w.file, mapping.csv!) : null;
    return {
      ...statement, scan: w.file.text?.scanned ? scanState(statement.reconciliation) : null, rows: rows.map((r, i) => ({ ...r, i })).filter((r, i) => i < 3000 || r.status === 'possible' || matched.has(i)), typed, skipped: statement.skipped.slice(0, 500),
      grid: grid && grid.slice(0, Math.max(14, mapping.csv!.headerRow + 9)).map((r) => r.slice(0, 40).map((x) => x.slice(0, 120))), gridRows: grid?.length ?? 0,
      page: mapping.kind === 'pdf' && !w.file.format ? pageOf(w.file, Number(c.b.page) || 1) : null,
    };
  },
  'POST import/commit': (c) => {
    const w = waiting(c.mode, c.b.id);
    const { statement, mapping, accountId } = readWaiting(c, w);
    const scan = w.file.text?.scanned ? scanState(statement.reconciliation) : null;
    if (scan && !scan.ready) throw new ImportError('scan-unchecked', `This was read from a scan and cannot be saved yet. ${scan.reason}`);
    const choices: Record<number, 'add' | 'skip'> = {};
    for (const [k, v] of Object.entries((c.b.choices ?? {}) as Body)) choices[int(k, 'Row')] = oneOf(v, ['add', 'skip'] as const, 'Choice');
    const typed: Record<number, TypedChoice> = {};
    for (const [k, v] of Object.entries((c.b.typed ?? {}) as Body)) typed[int(k, 'Entry')] = typeof v === 'number' ? int(v, 'Row') : oneOf(v, ['delete', 'wait'] as const, 'Choice');
    const saveAs = !w.file.format && typeof c.b.saveAs === 'string' && c.b.saveAs.trim() ? c.b.saveAs.trim().slice(0, 60) : null;
    let id = accountId;
    const made = id === null;
    if (id === null) {
      const n = c.b.newAccount as Body | undefined;
      id = Number(run(c.db, 'INSERT INTO accounts (name, institution, type, last4) VALUES (?, ?, ?, ?)', str(n?.name, 'Account name', 60),
        w.file.format?.institution ?? (typeof n?.institution === 'string' ? n.institution.trim().slice(0, 60) : ''), oneOf(n?.type, TYPES, 'Account type'), statement.last4).lastInsertRowid);
    }
    try {
      const out = commitImport(c.db, { accountId: id, layout: w.file.format?.id ?? saveAs ?? (mapping.kind === 'csv' ? 'CSV file' : 'PDF file'), kind: scan ? 'scan' : mapping.kind, fileHash: w.hash, statement, choices, typed });
      if (saveAs) {
        const signature = signatureOf(mapping, w.file.lines, mapping.kind === 'csv' ? csvGrid(w.file, mapping.csv!) : []);
        run(c.db, 'DELETE FROM mappings WHERE name = ? AND kind = ?', saveAs, mapping.kind);
        run(c.db, 'INSERT INTO mappings (name, kind, signature, config) VALUES (?, ?, ?, ?)', saveAs, mapping.kind, signature, JSON.stringify(mapping));
      }
      forget(String(c.b.id));
      return { ...out, accountId: id, status: statement.reconciliation.status };
    } catch (e) {
      if (made) run(c.db, 'DELETE FROM accounts WHERE id = ?', id);
      throw e;
    }
  },
  'POST import/describe': ({ mode, b }) => ({ text: describeLayout(waiting(mode, b.id).file) }),
  'POST import/close': ({ mode, b }) => {
    if (files.get(String(b.id))?.mode === mode) forget(String(b.id));
  },

  'GET export.json': ({ db, mode }) => {
    const tables = ['accounts', 'balances', 'imports', 'import_rows', 'transactions', 'parts', 'transfers', 'categories', 'merchants', 'budgets', 'debt_terms', 'recurring_marks', 'planned', 'goals', 'mappings'];
    const data = Object.fromEntries(tables.map((t) => [t, all(db, `SELECT * FROM ${t}`)]));
    return new Reply('application/json', `money-export-${mode}-${todayJakarta()}.json`, Buffer.from(JSON.stringify({ app: 'money-dashboard', version: VERSION, unit: 'sen (1/100 rupiah)', exported: todayJakarta(), ...data }, null, 1)));
  },
  'GET export.csv': ({ db, mode }) => {
    const names = new Map(listAccounts(db).map((a) => [a.id, a.name]));
    const category = categoryMap(db);
    const rows = all<LedgerRow>(db, `SELECT ${ROW} FROM ${LEDGER} GROUP BY l.id ORDER BY l.date, l.id`);
    const parts = Map.groupBy(all<{ transaction_id: number; amount: number; category_id: string; note: string }>(db, 'SELECT transaction_id, amount, category_id, note FROM parts ORDER BY id'), (p) => p.transaction_id);
    // A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
    // Spreadsheets set to Indonesian split on ";", which would put such text at the start of a cell again.
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/;/g, ',').replace(/"/g, '""')}"`;
    const money = (n: number) => `${n < 0 ? '-' : ''}${Math.trunc(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, '0')}`;
    const lines = ['date,time,account,amount_idr,merchant,category,transfer,description,note,part', ...rows.flatMap((r) => {
      const moved = r.transfer_status === 'auto' || r.transfer_status === 'confirmed';
      const line = (amount: number, id: string | null, note: string, part = '') =>
        [r.date, r.time ?? '', cell(names.get(r.account_id) ?? ''), money(amount), cell(r.merchant), cell(id ? category.get(id)!.name : ''), moved ? 'yes' : 'no', cell(r.description), cell(note), part].join(',');
      // A split transaction is one line per part, numbered "1 of 2". An applied transfer stays whole: it wins over a split.
      const split = moved ? [] : (parts.get(r.id) ?? []);
      return split.length ? split.map((p, i) => line(p.amount, p.category_id, [r.note, p.note].filter(Boolean).join(' · '), `${i + 1} of ${split.length}`)) : [line(r.amount, r.category, r.note)];
    })];
    return new Reply('text/csv; charset=utf-8', `money-export-${mode}-${todayJakarta()}.csv`, Buffer.from('\ufeff' + lines.join('\r\n')));
  },
  'GET backup.db': ({ db, mode }) => {
    const temp = path.join(dataDir(), `backup-${randomBytes(8).toString('hex')}.db`);
    try {
      db.prepare('VACUUM INTO ?').run(temp);
      return new Reply('application/vnd.sqlite3', `money-backup-${mode}-${todayJakarta()}.db`, fs.readFileSync(temp));
    } finally {
      fs.rmSync(temp, { force: true });
    }
  },
  'POST demo/reset': ({ mode }) => {
    if (mode !== 'demo') throw new UserError('Only demo data can be reset.');
    erase('demo');
    database('demo');
  },
};

const monthsIn = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;


function readWaiting(c: Ctx, w: Waiting): { statement: Statement & { last4: string | null }; mapping: Mapping; accountId: number | null } {
  const mapping = w.file.format?.mapping ?? checkMapping(c.b.mapping, w.file.kind);
  const accountId = c.b.accountId === null || c.b.accountId === undefined ? null : int(c.b.accountId, 'Account');
  const type = accountId === null ? (c.b.newAccount as Body | undefined)?.type : get<{ type: string }>(c.db, 'SELECT type FROM accounts WHERE id = ?', accountId)?.type;
  if (accountId !== null && !type) throw new UserError('Choose an account for this statement.');
  const over = (c.b.overrides ?? {}) as Body;
  const overrides: Overrides = {
    opening: over.opening === null || over.opening === undefined ? null : amountOf(over.opening, 'Opening balance'),
    closing: over.closing === null || over.closing === undefined ? null : amountOf(over.closing, 'Closing balance'),
    periodEnd: over.periodEnd ? date(over.periodEnd, 'Last day') : null,
    liability: type === 'credit' || type === 'loan',
    rows: w.file.text?.scanned && c.b.rows !== undefined ? scanRows(c.b.rows) : undefined,
  };
  return { statement: parseStatement(w.file, mapping, w.file.format, overrides), mapping, accountId };
}

function scanRows(v: unknown): StatementRow[] {
  if (!Array.isArray(v) || v.length > 3000) throw new UserError('The corrected rows are not valid.');
  return v.map((r: Body, i) => {
    const where = `Row ${i + 1}`;
    const amount = amountOf(r?.amount, `${where}: the amount`);
    if (!amount) throw new UserError(`${where}: enter an amount.`);
    return {
      date: date(r.date, `${where}: the date`), time: null, description: str(r.description, `${where}: the description`, 1000), amount,
      balance: r.balance === null || r.balance === undefined ? null : amountOf(r.balance, `${where}: the balance`), src: `row ${i + 1}`,
    };
  });
}

/** One page as positioned text, for drawing column borders on it. */
function pageOf(file: SourceFile, n: number) {
  const p = Math.min(Math.max(1, n), file.text!.pages.length);
  return { n: p, ...file.text!.pages[p - 1]!, lines: file.lines.filter((l) => l.p === p).slice(0, 200).map((l) => ({ y: l.y, text: lineText(l), items: l.items.map((i) => ({ x: i.x, w: i.w, s: i.s })) })) };
}

// What the user says about a transaction: its category, or that it is an own transfer. `choose` does it from the row
// of a list and can be taken back in one step; the other two are for the side panel and the page of new names.
import { randomBytes } from 'node:crypto';
import { onClose } from '../databases.ts';
import { all, categoryMap, get, run, tx, type Db } from '../db.ts';
import { categoryOf, changed, COUNTED, int, oneOf, remember, UNSORTED, UserError, type Body, type Mode, type Routes } from '../input.ts';

interface Before {
  mode: Mode; ids: number[]; own: { id: number; category: string | null; loan: number | null }[];
  /** Only when the choice was for the whole merchant. */
  merchant: { key: string; category: string | null; loan: number | null } | null;
  /** What was confirmed or refused about these transactions; the rest is found again by itself. Null when the choice was only a category. */
  said: { out_id: number | null; in_id: number | null; status: string; kind: string; reason: string }[] | null;
}
/** The last choices, in memory only: taking one back is offered for some seconds. */
const undos = new Map<string, Before>();
const KEPT = 20;
onClose.add((mode) => undos.forEach((u, k) => u.mode === mode && undos.delete(k)));

const TOUCHES = '(out_id IN (SELECT value FROM json_each(?)) OR in_id IN (SELECT value FROM json_each(?)))';
function keepBefore(db: Db, mode: Mode, ids: number[], key: string | null, transfers: boolean): string {
  const list = JSON.stringify(ids), token = randomBytes(12).toString('hex');
  undos.set(token, {
    mode, ids,
    own: all(db, 'SELECT id, own_category AS category, loan_id AS loan FROM transactions WHERE id IN (SELECT value FROM json_each(?))', list),
    merchant: key === null ? null : { key, ...(get<{ category: string | null; loan: number | null }>(db, 'SELECT category_id AS category, loan_id AS loan FROM merchants WHERE key = ?', key) ?? { category: null, loan: null }) },
    said: !transfers ? null : all(db, `SELECT out_id, in_id, status, kind, reason FROM transfers WHERE status IN ('confirmed','rejected') AND ${TOUCHES}`, list, list),
  });
  if (undos.size > KEPT) undos.delete(undos.keys().next().value!);
  return token;
}

const find = (db: Db, id: number) => {
  const t = get<{ id: number; amount: number; merchant_key: string }>(db, 'SELECT id, amount, merchant_key FROM transactions WHERE id = ?', id);
  if (!t) throw new UserError('That transaction no longer exists.', 404);
  return t;
};

/** Call inside a transaction. */
function setCategory(db: Db, b: Body) {
  const id = int(b.id, 'Transaction'), category = categoryOf(db, b.category), scope = oneOf(b.scope, ['once', 'merchant'] as const, 'Scope');
  const loan = b.loan === undefined || b.loan === null ? b.loan : int(b.loan, 'Loan');
  if (loan && !get(db, "SELECT 1 FROM accounts WHERE id = ? AND type = 'loan'", loan)) throw new UserError('That loan no longer exists.', 404);
  if (loan && categoryMap(db).get(category ?? '')?.kind !== 'debt') throw new UserError('Only a debt category can belong to a loan.');
  const t = find(db, id);
  // Its own category is kept for when the split is removed.
  if (get(db, 'SELECT 1 FROM parts WHERE transaction_id = ?', id)) throw new UserError('This transaction is split. Change its parts instead.');
  if (scope === 'once') run(db, 'UPDATE transactions SET own_category = ?, loan_id = ? WHERE id = ?', category, loan ?? null, id);
  else {
    remember(db, t.merchant_key, category, loan);
    run(db, 'UPDATE transactions SET own_category = NULL, loan_id = NULL WHERE id = ?', id);
  }
}

/** Call inside `changed`. */
function markOwn(db: Db, list: { id: number; amount: number }[]) {
  for (const t of list) {
    run(db, 'DELETE FROM transfers WHERE out_id = ? OR in_id = ?', t.id, t.id);
    run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, ?, 'confirmed', 'own', 'You marked this as your own transfer')", t.amount < 0 ? t.id : null, t.amount < 0 ? null : t.id);
  }
}

/** Others from the same name that could be own transfers too: still counted, never refused, and without a category or already suggested alone. */
const ALIKE = `SELECT l.id, l.amount FROM ledger l WHERE l.merchant_key = ? AND l.id <> ? AND NOT l.split AND ${COUNTED}
  AND NOT EXISTS (SELECT 1 FROM transfers y WHERE (y.out_id = l.id OR y.in_id = l.id) AND (y.status = 'rejected' OR y.out_id IS NOT NULL AND y.in_id IS NOT NULL))
  AND (l.category IS NULL OR EXISTS (SELECT 1 FROM transfers y WHERE y.out_id = l.id OR y.in_id = l.id))`;

export const chooseRoutes: Routes = {
  /** `to`: "category" (with category, scope and loan), "own", "alike" (own, and the others from that name) or "counted" (no own transfer). */
  'POST choose': ({ db, mode, b }) => {
    const t = find(db, int(b.id, 'Transaction')), to = oneOf(b.to, ['category', 'own', 'alike', 'counted'] as const, 'Choice');
    const alike = to === 'alike' ? all<{ id: number; amount: number }>(db, ALIKE, t.merchant_key, t.id) : [];
    // The other side changes with it.
    const pair = to === 'counted' ? all<{ id: number }>(db, "SELECT IIF(out_id = ?, in_id, out_id) AS id FROM transfers WHERE status IN ('auto','confirmed') AND ? IN (out_id, in_id) AND out_id IS NOT NULL AND in_id IS NOT NULL", t.id, t.id) : [];
    // One answer can settle more: the other side, and transfers the app now recognises or no longer trusts. The user is told how many.
    const said = [t, ...alike].map((x) => x.id);
    const others = () => get<{ n: number }>(db, `SELECT count(*) AS n FROM ledger l WHERE ${COUNTED} AND l.id NOT IN (SELECT value FROM json_each(?))`, JSON.stringify(said))!.n;
    const before = to === 'category' ? 0 : others();
    const undo = keepBefore(db, mode, [t, ...alike, ...pair].map((x) => x.id), to === 'category' && b.scope === 'merchant' ? t.merchant_key : null, to !== 'category');
    try {
      if (to === 'category') tx(db, () => setCategory(db, b));
      else changed(db, () => {
        if (to === 'counted') run(db, "UPDATE transfers SET status = 'rejected' WHERE status IN ('auto','confirmed') AND ? IN (out_id, in_id)", t.id);
        else markOwn(db, [t, ...alike]);
      });
    } catch (e) {
      undos.delete(undo);
      throw e;
    }
    return { undo, alike: to === 'own' ? all(db, ALIKE, t.merchant_key, t.id).length : 0, also: to === 'category' ? 0 : Math.abs(others() - before) };
  },
  'POST choose/undo': ({ db, mode, b }) => {
    const u = undos.get(String(b.undo));
    if (!u || u.mode !== mode) throw new UserError('This can no longer be taken back here. Open the transaction to change it.', 410);
    const list = JSON.stringify(u.ids), { said } = u;
    const back = () => {
      for (const o of u.own) run(db, 'UPDATE transactions SET own_category = ?, loan_id = ? WHERE id = ?', o.category, o.loan, o.id);
      if (u.merchant) run(db, 'UPDATE merchants SET category_id = ?, loan_id = ? WHERE key = ?', u.merchant.category, u.merchant.loan, u.merchant.key);
    };
    if (!said) tx(db, back);
    else changed(db, () => {
      back();
      // Pairs the app found meanwhile make room for what the user said before. `changed` finds the rest again.
      run(db, `DELETE FROM transfers WHERE status IN ('auto','suggested') OR ${TOUCHES}`, list, list);
      // The cash of a withdrawal goes and comes back as another transaction, so that side can be gone.
      for (const s of said) if ([s.out_id, s.in_id].some((id) => id !== null && get(db, 'SELECT 1 FROM transactions WHERE id = ?', id)))
        run(db, 'INSERT OR IGNORE INTO transfers (out_id, in_id, status, kind, reason) VALUES ((SELECT id FROM transactions WHERE id = ?), (SELECT id FROM transactions WHERE id = ?), ?, ?, ?)', s.out_id, s.in_id, s.status, s.kind, s.reason);
    });
    undos.delete(String(b.undo));
  },

  'POST transactions/category': ({ db, b }) => tx(db, () => setCategory(db, b)),
  'POST transfers/mark': ({ db, b }) => {
    // One transaction, or everything from one name, in all its spellings, that still counts as income or spending.
    const list = Array.isArray(b.keys)
      ? all<{ id: number; amount: number }>(db, `SELECT l.id, l.amount FROM ledger l WHERE l.merchant_key IN (SELECT value FROM json_each(?)) AND ${UNSORTED}`, JSON.stringify(b.keys.map(String)))
      : [find(db, int(b.id, 'Transaction'))];
    if (!list.length) throw new UserError('That transaction no longer exists.', 404);
    changed(db, () => markOwn(db, list));
    return { transfers: list.map((t) => (t.amount < 0 ? [t.id, null] : [null, t.id])) };
  },
};

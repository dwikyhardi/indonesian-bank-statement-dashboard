// Splitting one transaction over several categories.
import { formatIDR, sum } from '../../shared/money.ts';
import { all, get, run } from '../db.ts';
import { amountOf, categoryOf, changed, COUNTED, int, str, UserError, type Body, type Routes } from '../input.ts';

export const splitRoutes: Routes = {
  'GET split': ({ db, q }) => all(db, 'SELECT id, amount, category_id AS category, note FROM parts WHERE transaction_id = ? ORDER BY id', int(q.get('id'), 'Transaction')),
  /** Replaces every part. The transaction's own category stays stored, for when the split is removed. */
  'POST split': ({ db, b }) => {
    const id = int(b.id, 'Transaction');
    const t = get<{ amount: number }>(db, 'SELECT amount FROM transactions WHERE id = ?', id);
    if (!t) throw new UserError('That transaction no longer exists.', 404);
    if (get(db, `SELECT 1 FROM ledger l WHERE l.id = ? AND NOT ${COUNTED}`, id)) throw new UserError('An own transfer is not income or spending, so it cannot be split.');
    if (!Array.isArray(b.parts) || b.parts.length < 2 || b.parts.length > 20) throw new UserError('A split has 2 to 20 parts.');
    const parts = b.parts.map((p: Body, i) => {
      const what = `Part ${i + 1}`;
      const amount = amountOf(p?.amount, `${what}: the amount`);
      if (Math.sign(amount) !== Math.sign(t.amount)) throw new UserError(`${what}: enter an amount of money ${t.amount < 0 ? 'out' : 'in'}, like the transaction.`);
      if (Math.abs(amount) > Math.abs(t.amount)) throw new UserError(`${what} is more than the whole transaction.`);
      if (p.category == null || p.category === '') throw new UserError(`${what}: choose a category.`);
      return { amount, category: categoryOf(db, p.category)!, note: p.note == null || p.note === '' ? '' : str(p.note, `${what}: the note`, 200) };
    });
    const total = sum(parts.map((p) => p.amount));
    if (total !== t.amount) throw new UserError(`The parts add up to ${formatIDR(Math.abs(total))}, but the transaction is ${formatIDR(Math.abs(t.amount))}. Divide the whole amount.`);
    // Through `changed`, so transfers and cash follow: a split withdrawal is not moved into cash.
    changed(db, () => {
      run(db, 'DELETE FROM parts WHERE transaction_id = ?', id);
      for (const p of parts) run(db, 'INSERT INTO parts (transaction_id, amount, category_id, note) VALUES (?, ?, ?, ?)', id, p.amount, p.category, p.note);
    });
  },
  'POST split/remove': ({ db, b }) => {
    const id = int(b.id, 'Transaction');
    if (!get(db, 'SELECT 1 FROM transactions WHERE id = ?', id)) throw new UserError('That transaction no longer exists.', 404);
    changed(db, () => run(db, 'DELETE FROM parts WHERE transaction_id = ?', id));
  },
};

/** How many parts a transaction of the ledger `l` has. 0 when it is not split. */
export const PARTS = '(SELECT COUNT(*) FROM parts p WHERE p.transaction_id = l.id) AS parts';
